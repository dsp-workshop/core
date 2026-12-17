/**
 * DSP blueprint-paste diagnostics engine (`diagnoseFactory` and `diagnoseMerge`).
 *
 * Architecture & performance design:
 * - Two entry points, one rule set:
 *   - `diagnoseFactory` validates a single `Factory` or `FactoryView` for height bounds,
 *     ground/depot/stack limits, sorter reach/skew, 3D OBB/sphere collisions (via `FactoryBvh`),
 *     pairwise minimum-spacing rules (stations, power nodes, wind, geothermal, ejectors,
 *     plasma turrets, shields, battle bases), planet caps (80 shields, 256 holo beacons),
 *     ejector firing-cone blockers, spherical `BELT_OVERLAP`, and latitude overflow.
 *   - `diagnoseMerge` evaluates pasting a transformed `source` view onto `target` without
 *     mutating either store, scaling with `O(|source| log |target|)` rather than `O(|target|)`.
 * - Caching & zero-scan fast paths:
 *   - `SOURCE_SELF_DIAG_CACHE` (`WeakMap` keyed by `stateVersion` + `maxLatitude`) reuses
 *     rigid-invariant source self-diagnostics across repeated preview drags.
 *   - `STORE_MERGE_AUX_CACHE` (`StoreMergeAuxIndex`, keyed by `geometryRevision`) caches
 *     target Y-bounds, spacing-group slot lists, and HoloBeacon count so `diagnoseMerge`
 *     never scans all `N` target buildings per drag frame.
 *   - Spatial hash grids (`packSpacingCell`) pack integer cell coordinates into single JS
 *     numbers to avoid string allocation in spacing and ejector-blocker lookups.
 *   - Source-belt guard (`hasSourceBelt`): skips the `BELT_OVERLAP` pass completely when
 *     `source` contains no conveyor belts, and otherwise localizes target candidates via a
 *     1.5 m BVH query around each source belt plus its immediate upstream/downstream neighbors.
 */
import { addonPassesBeltPose, addonPassesBeltWorld } from "../analysis/addons.js";
import { resolveMainInputSlot } from "../analysis/belt-inputs.js";
import { getStackJointLocal } from "../buildings/stacking.js";
import {
  BUILDING_SPECS,
  type BuildingItemId,
  LAYER_METRES,
  SPLITTER_MODEL_PORTS,
  type SplitterModelIndex,
} from "../catalog.js";
import {
  type DiagnoseMergeOptions,
  type DiagnoseOptions,
  type Diagnostic,
  DiagnosticCode,
  DiagnosticLatitudeMode,
  type DiagnosticRef,
  type FactoryView,
  type MergeDiagnostic,
} from "../contracts.js";
import {
  type FactoryStore,
  getPortPoolForKind,
  getSlotPoolForKind,
  isAmmoTurretKindCode,
  KIND_CODE,
  PORT_DIR,
  SLOT_DIR,
  SORTER_TARGET_KIND,
  slotOf,
} from "../engine/factory-store.js";
import {
  type ResolvedMergeTransform,
  resolveMergeTransform,
  transformGridPoint,
  transformLocalQuat,
  transformScalarYaw,
} from "../engine/merge.js";
import { type FactoryViewBinding, requireFactoryViewBinding } from "../engine/view.js";
import {
  GRID_METRES,
  type Quaternion,
  toGrid,
  toMetres,
  transformVec3ByQuat,
  type Vector3,
  vec3DistanceSq,
  vec3LengthSq,
  vec3Sub,
  yawQuaternion,
} from "../math/vec3.js";
import {
  type BeltRecord,
  collectOverlapRecords,
  collectOverlapRecordsForSlots,
  findBeltOverlapPairs,
} from "./belt-overlap.js";
import {
  BVH_MASK_BELT,
  BVH_MASK_FACILITY,
  BVH_MASK_SORTER,
  type FactoryBvh,
  getSyncedFactoryBvh,
} from "./bvh.js";
import { createLatitudeEvaluationContext, type LatitudeEvaluationContext } from "./latitude.js";
import {
  type Aabb3,
  BELT_COLLIDER_OFFSET_Y,
  BELT_COLLIDER_RADIUS,
  buildBuildingObbs,
  buildBuildingObbsForSlot,
  checkSorterGeometry,
  getPortPosesWorld,
  getSlotPosesWorld,
  matchBeltToFacilityPort,
  type ObbBox,
  obbIntersectsObb,
  obbToAabb,
  ownsBeltPortApproachPose,
  sphereIntersectsObb,
  toWorld,
  unionAabb,
} from "./narrow-phase.js";

const MIN_BUILD_HEIGHT = -0.1;
const MAX_BUILD_HEIGHT = (264.5 - 200.2) / LAYER_METRES + 1e-4;
const GROUND_HEIGHT_EPS = 0.01;
const SORTER_BELT_MAX_DIST_SQ = 5;
const SORTER_SLOT_COINCIDE_SQ = 1e-4;
const PLS_PLS_MIN_DIST_SQ = 225; // 15.0 m squared
const ADVANCED_MINER_PLS_MIN_DIST_SQ = 625; // 25.0 m squared
const ILS_MIN_DIST_SQ = 841; // 29.0 m squared
const POWER_NODE_MIN_DIST_SQ = 12.25; // 3.5 m squared
const WIND_MIN_DIST_SQ = 110.25; // 10.5 m squared
const GEOTHERMAL_MIN_DIST_SQ = 144; // 12.0 m squared
const EJECTOR_MIN_DIST_SQ = 112.36001; // 10.6 m squared (native literal)
const PLASMA_MIN_DIST_SQ = 110.25; // 10.5 m squared (native literal)
const SHIELD_MIN_DIST_SQ = 1296; // 36.0 m squared (native literal)
const BATTLE_BASE_MIN_DIST_SQ = 100; // 10.0 m squared (native literal)
const MAX_SHIELD_GENERATORS = 80;
const MAX_HOLO_BEACONS = 256;
const EJECTOR_BLOCK_MIN_TOP_HEIGHT_M = 4.9;
const EJECTOR_BLOCK_BASE_RADIUS_M = 7.2;
const EJECTOR_BLOCK_ADVANCED_MINER_RADIUS_M = 14.6;
const ADVANCED_MINER_BLOCK_OFFSET_LOCAL: Vector3 = { x: 0, y: 0, z: -10 };

interface SpacingEntry {
  readonly id: number;
  readonly kindCode: number;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly scaleX: number;
}

interface EjectorBlockerEntry {
  readonly id: number;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly scaleX: number;
  readonly radius: number;
  readonly radiusSq: number;
}

interface SpacingRuleGroup {
  readonly maxRadiusMetres: number;
  matches(kindCode: number, itemId: number): boolean;
  evaluatePair(
    kindA: number,
    kindB: number,
  ): { readonly code: DiagnosticCode; readonly minDistSq: number } | null;
}

const EJECTOR_SPACING_GROUP_INDEX = 2;
const SHIELD_SPACING_GROUP_INDEX = 4;

const SPACING_RULE_GROUPS: readonly SpacingRuleGroup[] = [
  {
    maxRadiusMetres: 29,
    matches(kindCode: number): boolean {
      return (
        kindCode === KIND_CODE.PlanetaryLogisticsStation ||
        kindCode === KIND_CODE.InterstellarLogisticsStation ||
        kindCode === KIND_CODE.AdvancedMiningMachine
      );
    },
    evaluatePair(kindA: number, kindB: number) {
      const aMiner = kindA === KIND_CODE.AdvancedMiningMachine;
      const bMiner = kindB === KIND_CODE.AdvancedMiningMachine;
      if (aMiner && bMiner) {
        return null;
      }
      const hasIls =
        kindA === KIND_CODE.InterstellarLogisticsStation ||
        kindB === KIND_CODE.InterstellarLogisticsStation;
      if (aMiner || bMiner) {
        return {
          code: DiagnosticCode.ADVANCED_MINER_TOO_CLOSE,
          minDistSq: hasIls ? ILS_MIN_DIST_SQ : ADVANCED_MINER_PLS_MIN_DIST_SQ,
        };
      }
      return {
        code: DiagnosticCode.STATION_TOO_CLOSE,
        minDistSq: hasIls ? ILS_MIN_DIST_SQ : PLS_PLS_MIN_DIST_SQ,
      };
    },
  },
  {
    maxRadiusMetres: 12,
    matches(kindCode: number, itemId: number): boolean {
      if (kindCode === KIND_CODE.Accumulator) return false;
      return BUILDING_SPECS[itemId as BuildingItemId]?.isPowerNode === true;
    },
    evaluatePair(kindA: number, kindB: number) {
      if (kindA === KIND_CODE.WindTurbine && kindB === KIND_CODE.WindTurbine) {
        return { code: DiagnosticCode.WIND_TOO_CLOSE, minDistSq: WIND_MIN_DIST_SQ };
      }
      if (
        kindA === KIND_CODE.GeothermalPowerStation &&
        kindB === KIND_CODE.GeothermalPowerStation
      ) {
        return { code: DiagnosticCode.GEOTHERMAL_TOO_CLOSE, minDistSq: GEOTHERMAL_MIN_DIST_SQ };
      }
      return { code: DiagnosticCode.POWER_TOO_CLOSE, minDistSq: POWER_NODE_MIN_DIST_SQ };
    },
  },
  {
    maxRadiusMetres: 10.61,
    matches(kindCode: number): boolean {
      return kindCode === KIND_CODE.EMRailEjector;
    },
    evaluatePair() {
      return { code: DiagnosticCode.EJECTOR_TOO_CLOSE, minDistSq: EJECTOR_MIN_DIST_SQ };
    },
  },
  {
    maxRadiusMetres: 10.51,
    matches(kindCode: number): boolean {
      return kindCode === KIND_CODE.PlasmaTurret || kindCode === KIND_CODE.SRPlasmaTurret;
    },
    evaluatePair(kindA: number, kindB: number) {
      if (kindA === KIND_CODE.PlasmaTurret && kindB === KIND_CODE.PlasmaTurret) {
        return null;
      }
      return { code: DiagnosticCode.PLASMA_TOO_CLOSE, minDistSq: PLASMA_MIN_DIST_SQ };
    },
  },
  {
    maxRadiusMetres: 36.01,
    matches(kindCode: number): boolean {
      return kindCode === KIND_CODE.PlanetaryShieldGenerator;
    },
    evaluatePair() {
      return { code: DiagnosticCode.SHIELD_TOO_CLOSE, minDistSq: SHIELD_MIN_DIST_SQ };
    },
  },
  {
    maxRadiusMetres: 10.01,
    matches(kindCode: number): boolean {
      return kindCode === KIND_CODE.BattlefieldAnalysisBase;
    },
    evaluatePair() {
      return { code: DiagnosticCode.BATTLE_BASE_TOO_CLOSE, minDistSq: BATTLE_BASE_MIN_DIST_SQ };
    },
  },
];

function getBuildingCullingHeight(itemId: number, kindCode: number, variant: number): number {
  if (kindCode === KIND_CODE.Splitter) {
    const modelSpec = SPLITTER_MODEL_PORTS[(38 + variant) as SplitterModelIndex];
    if (modelSpec !== undefined) {
      return modelSpec.cullingHeight;
    }
  }
  return BUILDING_SPECS[itemId as BuildingItemId]?.cullingHeight ?? 0;
}

function createEjectorBlockerEntry(
  id: number,
  itemId: number,
  kindCode: number,
  variant: number,
  x: number,
  y: number,
  z: number,
  yaw: number,
  latCtx: LatitudeEvaluationContext,
): EjectorBlockerEntry | null {
  if (kindCode === KIND_CODE.Sorter || kindCode === KIND_CODE.EMRailEjector) {
    return null;
  }
  const topHeightM = z * LAYER_METRES + getBuildingCullingHeight(itemId, kindCode, variant);
  if (topHeightM <= EJECTOR_BLOCK_MIN_TOP_HEIGHT_M) {
    return null;
  }
  if (kindCode === KIND_CODE.AdvancedMiningMachine) {
    const offsetGrid = toGrid(
      transformVec3ByQuat(ADVANCED_MINER_BLOCK_OFFSET_LOCAL, yawQuaternion(yaw)),
    );
    const cx = x + offsetGrid.x;
    const cy = y + offsetGrid.y;
    const cz = z + offsetGrid.z;
    const radius = EJECTOR_BLOCK_ADVANCED_MINER_RADIUS_M;
    return {
      id,
      x: cx,
      y: cy,
      z: cz,
      scaleX: latCtx.active ? latCtx.scaleXAtY(cy) : 1,
      radius,
      radiusSq: radius * radius,
    };
  }
  const ext = BUILDING_SPECS[itemId as BuildingItemId]?.buildColliderExt;
  const radius = EJECTOR_BLOCK_BASE_RADIUS_M + (ext !== undefined ? Math.hypot(ext.x, ext.z) : 0);
  return {
    id,
    x,
    y,
    z,
    scaleX: latCtx.active ? latCtx.scaleXAtY(y) : 1,
    radius,
    radiusSq: radius * radius,
  };
}

const SPACING_CELL_BIAS = 0x1000000;
const SPACING_CELL_STRIDE = 0x2000000;
const SPACING_CELL_MIN = -SPACING_CELL_BIAS;
const SPACING_CELL_MAX = SPACING_CELL_BIAS - 1;

type SpacingCellKey = number | string;

/**
 * Packs `(cx, cy)` spatial-hash cell indices into a single safe integer (`2^25` stride per axis)
 * to avoid string-key allocation in spacing and ejector-blocker neighborhood queries.
 */
function packSpacingCell(cx: number, cy: number): SpacingCellKey {
  if (
    cx >= SPACING_CELL_MIN &&
    cx <= SPACING_CELL_MAX &&
    cy >= SPACING_CELL_MIN &&
    cy <= SPACING_CELL_MAX
  ) {
    return (cx + SPACING_CELL_BIAS) * SPACING_CELL_STRIDE + (cy + SPACING_CELL_BIAS);
  }
  return `${cx},${cy}`;
}

interface StoreMergeAuxIndex {
  readonly geometryRevision: number;
  readonly minY: number;
  readonly maxY: number;
  readonly spacingSlotsByGroup: readonly number[][];
  readonly holoBeaconCount: number;
}

const STORE_MERGE_AUX_CACHE = new WeakMap<FactoryStore, StoreMergeAuxIndex>();

/**
 * Returns a revision-keyed summary of Y-bounds, spacing-rule slots, and HoloBeacon count for
 * `store`, eliminating unconditional O(N) target scans inside `diagnoseMerge`.
 */
function getSyncedStoreMergeAuxIndex(store: FactoryStore): StoreMergeAuxIndex {
  const cached = STORE_MERGE_AUX_CACHE.get(store);
  if (cached !== undefined && cached.geometryRevision === store.geometryRevision) {
    return cached;
  }

  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  const spacingSlotsByGroup: number[][] = SPACING_RULE_GROUPS.map(() => []);
  let holoBeaconCount = 0;

  for (let slot = 0; slot < store.count; slot += 1) {
    const py = store.posY[slot] ?? 0;
    if (py < minY) minY = py;
    if (py > maxY) maxY = py;
    const kindCode = store.kind[slot] ?? 0;
    if (kindCode === KIND_CODE.Sorter) {
      const ey = store.endPosY[slot] ?? 0;
      if (ey < minY) minY = ey;
      if (ey > maxY) maxY = ey;
      continue;
    }
    if (kindCode === KIND_CODE.HoloBeacon) {
      holoBeaconCount += 1;
      continue;
    }
    const itemId = store.itemId[slot] ?? 0;
    for (let g = 0; g < SPACING_RULE_GROUPS.length; g += 1) {
      if (SPACING_RULE_GROUPS[g]!.matches(kindCode, itemId)) {
        spacingSlotsByGroup[g]!.push(slot);
      }
    }
  }

  const next: StoreMergeAuxIndex = {
    geometryRevision: store.geometryRevision,
    minY,
    maxY,
    spacingSlotsByGroup,
    holoBeaconCount,
  };
  STORE_MERGE_AUX_CACHE.set(store, next);
  return next;
}

function buildBlockerGrid(
  entries: readonly EjectorBlockerEntry[],
  cellGrids: number,
): Map<SpacingCellKey, number[]> {
  const grid = new Map<SpacingCellKey, number[]>();
  for (let i = 0; i < entries.length; i += 1) {
    const e = entries[i]!;
    const key = packSpacingCell(Math.floor(e.x / cellGrids), Math.floor(e.y / cellGrids));
    let bucket = grid.get(key);
    if (bucket === undefined) {
      bucket = [];
      grid.set(key, bucket);
    }
    bucket.push(i);
  }
  return grid;
}

function runEjectorBlockedDiagnostics(
  ejectors: readonly SpacingEntry[],
  blockers: readonly EjectorBlockerEntry[],
  latActive: boolean,
  onBlocked: (ejectorId: number, blockerId: number) => void,
): void {
  if (ejectors.length === 0 || blockers.length === 0) return;
  let maxRadiusMetres = 0;
  let minBlockerScaleX = 1;
  for (let i = 0; i < blockers.length; i += 1) {
    const b = blockers[i]!;
    if (b.radius > maxRadiusMetres) maxRadiusMetres = b.radius;
    if (latActive && b.scaleX < minBlockerScaleX) minBlockerScaleX = b.scaleX;
  }
  const maxRadiusGrids = maxRadiusMetres / GRID_METRES;
  const cellGrids = Math.max(4, Math.ceil(maxRadiusGrids) + 1);
  const blockerGrid = buildBlockerGrid(blockers, cellGrids);

  for (let i = 0; i < ejectors.length; i += 1) {
    const e = ejectors[i]!;
    const minScale = latActive ? Math.min(e.scaleX, minBlockerScaleX) : 1;
    const reachX = latActive ? maxRadiusGrids / Math.max(0.04, minScale) : maxRadiusGrids;
    const minCx = Math.floor((e.x - reachX) / cellGrids);
    const maxCx = Math.floor((e.x + reachX) / cellGrids);
    const minCy = Math.floor((e.y - maxRadiusGrids) / cellGrids);
    const maxCy = Math.floor((e.y + maxRadiusGrids) / cellGrids);

    for (let cx = minCx; cx <= maxCx; cx += 1) {
      for (let cy = minCy; cy <= maxCy; cy += 1) {
        const bucket = blockerGrid.get(packSpacingCell(cx, cy));
        if (bucket === undefined) continue;
        for (let k = 0; k < bucket.length; k += 1) {
          const b = blockers[bucket[k]!]!;
          const scaleX = latActive ? Math.min(e.scaleX, b.scaleX) : 1;
          const dx = (e.x - b.x) * GRID_METRES * scaleX;
          const dy = (e.y - b.y) * GRID_METRES;
          const dz = (e.z - b.z) * LAYER_METRES;
          if (dx * dx + dy * dy + dz * dz < b.radiusSq) {
            onBlocked(e.id, b.id);
          }
        }
      }
    }
  }
}

function buildSpacingGrid(
  entries: readonly SpacingEntry[],
  cellGrids: number,
): Map<SpacingCellKey, number[]> {
  const grid = new Map<SpacingCellKey, number[]>();
  for (let i = 0; i < entries.length; i += 1) {
    const e = entries[i]!;
    const key = packSpacingCell(Math.floor(e.x / cellGrids), Math.floor(e.y / cellGrids));
    let bucket = grid.get(key);
    if (bucket === undefined) {
      bucket = [];
      grid.set(key, bucket);
    }
    bucket.push(i);
  }
  return grid;
}

function runSelfSpacingDiagnostics(
  group: SpacingRuleGroup,
  entries: readonly SpacingEntry[],
  latActive: boolean,
  diagnostics: Diagnostic[],
): void {
  if (entries.length < 2) return;
  const maxRadiusGrids = group.maxRadiusMetres / GRID_METRES;
  const cellGrids = Math.max(4, Math.ceil(maxRadiusGrids) + 1);
  const grid = buildSpacingGrid(entries, cellGrids);

  for (let i = 0; i < entries.length; i += 1) {
    const a = entries[i]!;
    const reachX = latActive ? maxRadiusGrids / Math.max(0.04, a.scaleX) : maxRadiusGrids;
    const minCx = Math.floor((a.x - reachX) / cellGrids);
    const maxCx = Math.floor((a.x + reachX) / cellGrids);
    const minCy = Math.floor((a.y - maxRadiusGrids) / cellGrids);
    const maxCy = Math.floor((a.y + maxRadiusGrids) / cellGrids);

    for (let cx = minCx; cx <= maxCx; cx += 1) {
      for (let cy = minCy; cy <= maxCy; cy += 1) {
        const bucket = grid.get(packSpacingCell(cx, cy));
        if (bucket === undefined) continue;
        for (let k = 0; k < bucket.length; k += 1) {
          const j = bucket[k]!;
          if (j <= i) continue;
          const b = entries[j]!;
          const rule = group.evaluatePair(a.kindCode, b.kindCode);
          if (rule === null) continue;
          const scaleX = latActive ? Math.min(a.scaleX, b.scaleX) : 1;
          const dx = (b.x - a.x) * GRID_METRES * scaleX;
          const dy = (b.y - a.y) * GRID_METRES;
          const dz = (b.z - a.z) * LAYER_METRES;
          if (dx * dx + dy * dy + dz * dz < rule.minDistSq) {
            pushDiag(diagnostics, rule.code, [buildingRef(a.id), buildingRef(b.id)]);
          }
        }
      }
    }
  }
}

function runCrossSpacingDiagnostics(
  group: SpacingRuleGroup,
  sourceEntries: readonly SpacingEntry[],
  targetEntries: readonly SpacingEntry[],
  latActive: boolean,
  out: MergeDiagnostic[],
): void {
  if (sourceEntries.length === 0 || targetEntries.length === 0) return;
  const maxRadiusGrids = group.maxRadiusMetres / GRID_METRES;
  const cellGrids = Math.max(4, Math.ceil(maxRadiusGrids) + 1);
  const targetGrid = buildSpacingGrid(targetEntries, cellGrids);

  let minTargetScaleX = 1;
  if (latActive) {
    for (let i = 0; i < targetEntries.length; i += 1) {
      const s = targetEntries[i]!.scaleX;
      if (s < minTargetScaleX) minTargetScaleX = s;
    }
  }

  for (let i = 0; i < sourceEntries.length; i += 1) {
    const a = sourceEntries[i]!;
    const minScale = latActive ? Math.min(a.scaleX, minTargetScaleX) : 1;
    const reachX = latActive ? maxRadiusGrids / Math.max(0.04, minScale) : maxRadiusGrids;
    const minCx = Math.floor((a.x - reachX) / cellGrids);
    const maxCx = Math.floor((a.x + reachX) / cellGrids);
    const minCy = Math.floor((a.y - maxRadiusGrids) / cellGrids);
    const maxCy = Math.floor((a.y + maxRadiusGrids) / cellGrids);

    for (let cx = minCx; cx <= maxCx; cx += 1) {
      for (let cy = minCy; cy <= maxCy; cy += 1) {
        const bucket = targetGrid.get(packSpacingCell(cx, cy));
        if (bucket === undefined) continue;
        for (let k = 0; k < bucket.length; k += 1) {
          const b = targetEntries[bucket[k]!]!;
          const rule = group.evaluatePair(a.kindCode, b.kindCode);
          if (rule === null) continue;
          const scaleX = latActive ? Math.min(a.scaleX, b.scaleX) : 1;
          const dx = (a.x - b.x) * GRID_METRES * scaleX;
          const dy = (a.y - b.y) * GRID_METRES;
          const dz = (a.z - b.z) * LAYER_METRES;
          if (dx * dx + dy * dy + dz * dz < rule.minDistSq) {
            pushMergeDiag(out, rule.code, [buildingRef(a.id)], [buildingRef(b.id)]);
          }
        }
      }
    }
  }
}

function getStackLimit(kindCode: number): number {
  if (kindCode === KIND_CODE.Lab) return 15;
  if (
    kindCode === KIND_CODE.Splitter ||
    kindCode === KIND_CODE.DepotMkI ||
    kindCode === KIND_CODE.DepotMkII ||
    kindCode === KIND_CODE.StorageTank
  ) {
    return 8;
  }
  return 0;
}

function isMultiLevelGroundStackKind(kindCode: number): boolean {
  return (
    kindCode === KIND_CODE.Lab ||
    kindCode === KIND_CODE.Splitter ||
    kindCode === KIND_CODE.DepotMkI ||
    kindCode === KIND_CODE.DepotMkII ||
    kindCode === KIND_CODE.StorageTank ||
    kindCode === KIND_CODE.AutomaticPiler
  );
}

function isGroundOptionalKind(kindCode: number): boolean {
  return (
    kindCode === KIND_CODE.ConveyorBelt ||
    kindCode === KIND_CODE.Sorter ||
    kindCode === KIND_CODE.TrafficMonitor ||
    kindCode === KIND_CODE.SprayCoater ||
    kindCode === KIND_CODE.LogisticsDistributor
  );
}

function canStackKinds(topKind: number, bottomKind: number): boolean {
  return (
    (topKind === KIND_CODE.Splitter && bottomKind === KIND_CODE.Splitter) ||
    (topKind === KIND_CODE.Lab && bottomKind === KIND_CODE.Lab) ||
    (topKind === KIND_CODE.DepotMkI &&
      (bottomKind === KIND_CODE.DepotMkI || bottomKind === KIND_CODE.Splitter)) ||
    (topKind === KIND_CODE.DepotMkII &&
      (bottomKind === KIND_CODE.DepotMkII || bottomKind === KIND_CODE.BattlefieldAnalysisBase)) ||
    (topKind === KIND_CODE.StorageTank && bottomKind === KIND_CODE.StorageTank) ||
    (topKind === KIND_CODE.AutomaticPiler && bottomKind === KIND_CODE.AutomaticPiler) ||
    (topKind === KIND_CODE.LogisticsDistributor &&
      (bottomKind === KIND_CODE.DepotMkI || bottomKind === KIND_CODE.DepotMkII))
  );
}

function getConnectedBeltPortIndices(
  store: FactoryStore,
  hostSlot: number,
  beltSlot: number,
  includesSlot?: (slot: number) => boolean,
): number[] {
  const pool = getPortPoolForKind(store, store.kind[hostSlot] ?? 0);
  if (pool === null) return [];
  const pIdx = store.sparseIndex[hostSlot] ?? -1;
  if (pIdx < 0) return [];

  const connectedBelts = new Set<number>([beltSlot]);
  const outSlot = store.beltOutSlot[beltSlot] ?? -1;
  if (outSlot >= 0 && (includesSlot === undefined || includesSlot(outSlot))) {
    connectedBelts.add(outSlot);
  }
  const bIdx = store.sparseIndex[beltSlot] ?? -1;
  if (bIdx >= 0) {
    const b3 = bIdx * 3;
    const inCount = store.beltPool.inBeltCount[bIdx] ?? 0;
    for (let i = 0; i < inCount; i += 1) {
      const inSlot = store.beltPool.inBeltSlots[b3 + i] ?? -1;
      if (inSlot >= 0 && (includesSlot === undefined || includesSlot(inSlot))) {
        connectedBelts.add(inSlot);
      }
    }
  }

  const ports: number[] = [];
  const base = pIdx * pool.stride;
  for (let p = 0; p < pool.stride; p += 1) {
    if ((pool.portDirs[base + p] ?? 0) === PORT_DIR.None) continue;
    const pBelt = pool.portBeltSlots[base + p] ?? -1;
    if (pBelt >= 0 && connectedBelts.has(pBelt)) {
      ports.push(p);
    }
  }
  return ports;
}

function isBeltFacilityExempt(
  store: FactoryStore,
  beltSlot: number,
  facSlot: number,
  includesSlot?: (slot: number) => boolean,
): boolean {
  const bIdx = store.sparseIndex[beltSlot] ?? -1;
  if (bIdx >= 0) {
    if (
      (store.beltPool.inPortBuildingSlot[bIdx] === facSlot ||
        store.beltPool.outPortBuildingSlot[bIdx] === facSlot) &&
      (includesSlot === undefined || includesSlot(facSlot))
    ) {
      return true;
    }
  }

  const facKind = store.kind[facSlot] ?? 0;
  if (
    facKind === KIND_CODE.TrafficMonitor ||
    facKind === KIND_CODE.SprayCoater ||
    isAmmoTurretKindCode(facKind)
  ) {
    if (addonPassesBeltWorld(store, facSlot, beltSlot, undefined, includesSlot)) {
      return true;
    }
  }

  const connectedPorts = getConnectedBeltPortIndices(store, facSlot, beltSlot, includesSlot);
  if (connectedPorts.length > 0) {
    return ownsBeltPortApproachPose(
      store.itemId[facSlot] ?? 0,
      facKind,
      store.variant[facSlot] ?? 0,
      {
        x: store.posX[facSlot] ?? 0,
        y: store.posY[facSlot] ?? 0,
        z: store.posZ[facSlot] ?? 0,
      },
      store.yaw[facSlot] ?? 0,
      {
        x: store.posX[beltSlot] ?? 0,
        y: store.posY[beltSlot] ?? 0,
        z: store.posZ[beltSlot] ?? 0,
      },
      connectedPorts,
    );
  }

  return false;
}

function buildingRef(buildingId: number): DiagnosticRef {
  return Object.freeze({ kind: "building", buildingId });
}

function portRef(buildingId: number, portIndex: number): DiagnosticRef {
  return Object.freeze({ kind: "port", buildingId, portIndex });
}

function slotRef(buildingId: number, slotIndex: number): DiagnosticRef {
  return Object.freeze({ kind: "slot", buildingId, slotIndex });
}

function pushDiag(out: Diagnostic[], code: DiagnosticCode, refs: readonly DiagnosticRef[]): void {
  out.push(Object.freeze({ code, refs: Object.freeze(refs) }));
}

function pushMergeDiag(
  out: MergeDiagnostic[],
  code: DiagnosticCode,
  source: readonly DiagnosticRef[],
  target: readonly DiagnosticRef[],
): void {
  out.push(
    Object.freeze({
      code,
      source: Object.freeze(source),
      target: Object.freeze(target),
    }),
  );
}

const MAX_FACILITY_HALF_X_M = 6.0;
const MAX_SORTER_HALF_X_M = 3.5;

function expandAabbXForScale(box: Aabb3, scaleX: number, maxOtherHalfX: number): Aabb3 {
  if (scaleX >= 1 - 1e-6) return box;
  const rx = (box.maxX - box.minX) * 0.5;
  const factor = 1 / scaleX - 1;
  const pad = (rx + maxOtherHalfX) * factor + 0.05;
  return {
    minX: box.minX - pad,
    minY: box.minY,
    minZ: box.minZ,
    maxX: box.maxX + pad,
    maxY: box.maxY,
    maxZ: box.maxZ,
  };
}

function measureStoreYBounds(
  store: FactoryStore,
  slots: readonly number[],
): { readonly minY: number; readonly maxY: number } {
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < slots.length; i += 1) {
    const slot = slots[i]!;
    const y = store.posY[slot] ?? 0;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    if ((store.kind[slot] ?? 0) === KIND_CODE.Sorter) {
      const ey = store.endPosY[slot] ?? 0;
      if (ey < minY) minY = ey;
      if (ey > maxY) maxY = ey;
    }
  }
  return { minY, maxY };
}

function getSlotScaleX(
  store: FactoryStore,
  slot: number,
  latCtx: LatitudeEvaluationContext,
): number {
  if (!latCtx.active) return 1;
  const s1 = latCtx.scaleXAtY(store.posY[slot] ?? 0);
  if ((store.kind[slot] ?? 0) === KIND_CODE.Sorter) {
    const s2 = latCtx.scaleXAtY(store.endPosY[slot] ?? 0);
    return s1 < s2 ? s1 : s2;
  }
  return s1;
}

interface SelfDiagCacheEntry {
  readonly stateVersion: number;
  readonly maxLatKey: number;
  readonly modeKey: DiagnosticLatitudeMode;
  readonly centerYKey: number;
  readonly diagnostics: readonly Diagnostic[];
}

const SOURCE_SELF_DIAG_CACHE = new WeakMap<FactoryStore, SelfDiagCacheEntry>();

function runSingleViewDiagnostics(
  binding: FactoryViewBinding,
  maxLatitude?: number,
  latitudeMode?: DiagnosticLatitudeMode,
  latitudeCenterY?: number,
): readonly Diagnostic[] {
  const store = binding.store;
  const maxLatKey = maxLatitude === undefined || !Number.isFinite(maxLatitude) ? -1 : maxLatitude;
  const modeKey =
    latitudeMode === DiagnosticLatitudeMode.Narrowest
      ? DiagnosticLatitudeMode.Narrowest
      : DiagnosticLatitudeMode.Dynamic;
  const centerYKey =
    latitudeCenterY !== undefined && Number.isFinite(latitudeCenterY)
      ? latitudeCenterY
      : Number.NaN;
  const cached = !binding.isFiltered ? SOURCE_SELF_DIAG_CACHE.get(store) : undefined;
  if (
    cached !== undefined &&
    cached.stateVersion === store.stateVersion &&
    cached.maxLatKey === maxLatKey &&
    cached.modeKey === modeKey &&
    Object.is(cached.centerYKey, centerYKey)
  ) {
    return cached.diagnostics;
  }

  const slots = binding.collectSlots();
  if (slots.length === 0) {
    const empty: readonly Diagnostic[] = Object.freeze([]);
    if (!binding.isFiltered) {
      SOURCE_SELF_DIAG_CACHE.set(store, {
        stateVersion: store.stateVersion,
        maxLatKey,
        modeKey,
        centerYKey,
        diagnostics: empty,
      });
    }
    return empty;
  }

  const needsBoundsY =
    maxLatitude !== undefined &&
    Number.isFinite(maxLatitude) &&
    maxLatitude > 0 &&
    Number.isNaN(centerYKey);
  const boundsY = needsBoundsY ? measureStoreYBounds(store, slots) : { minY: 0, maxY: 0 };
  const latCtx = createLatitudeEvaluationContext(
    boundsY.minY,
    boundsY.maxY,
    maxLatitude,
    modeKey,
    Number.isNaN(centerYKey) ? undefined : centerYKey,
  );
  const outOfLatRefs: DiagnosticRef[] = [];

  const includesFn = binding.isFiltered ? (s: number) => binding.includesSlot(s) : undefined;
  const diagnostics: Diagnostic[] = [];
  const bvh = getSyncedFactoryBvh(store);
  const queryScratch: number[] = [];
  const seenCollidePairs = new Set<number>();
  const spacingBuckets: SpacingEntry[][] = SPACING_RULE_GROUPS.map(() => []);
  const n = store.count;

  for (let i = 0; i < slots.length; i += 1) {
    const slot = slots[i]!;
    const id = store.buildingId[slot] ?? 0;
    const kindCode = store.kind[slot] ?? 0;
    const itemId = store.itemId[slot] ?? 0;
    const posZ = store.posZ[slot] ?? 0;
    const slotScaleX = getSlotScaleX(store, slot, latCtx);

    for (let g = 0; g < SPACING_RULE_GROUPS.length; g += 1) {
      if (SPACING_RULE_GROUPS[g]!.matches(kindCode, itemId)) {
        spacingBuckets[g]!.push({
          id,
          kindCode,
          x: store.posX[slot] ?? 0,
          y: store.posY[slot] ?? 0,
          z: posZ,
          scaleX: slotScaleX,
        });
      }
    }

    if (latCtx.active) {
      const posY = store.posY[slot] ?? 0;
      const outY =
        latCtx.isOutOfBoundsY(posY) ||
        (kindCode === KIND_CODE.Sorter && latCtx.isOutOfBoundsY(store.endPosY[slot] ?? 0));
      if (outY) {
        outOfLatRefs.push(buildingRef(id));
      }
    }

    // 1. OUT_OF_HEIGHT
    if (posZ < MIN_BUILD_HEIGHT || posZ > MAX_BUILD_HEIGHT) {
      pushDiag(diagnostics, DiagnosticCode.OUT_OF_HEIGHT, [buildingRef(id)]);
    } else if (kindCode === KIND_CODE.Sorter) {
      const endPosZ = store.endPosZ[slot] ?? 0;
      if (endPosZ < MIN_BUILD_HEIGHT || endPosZ > MAX_BUILD_HEIGHT) {
        pushDiag(diagnostics, DiagnosticCode.OUT_OF_HEIGHT, [buildingRef(id)]);
      }
    }

    // 2. STACK_LIMIT, NEED_GROUND, and NEED_DEPOT
    if (kindCode === KIND_CODE.LogisticsDistributor) {
      const bottom = store.stackBottomSlot[slot] ?? -1;
      if (bottom < 0 || (includesFn !== undefined && !includesFn(bottom))) {
        pushDiag(diagnostics, DiagnosticCode.NEED_DEPOT, [buildingRef(id)]);
      }
    } else if (isMultiLevelGroundStackKind(kindCode)) {
      const maxStack = getStackLimit(kindCode);
      let depth = 1;
      let cur = slot;
      while (true) {
        const bottom = store.stackBottomSlot[cur] ?? -1;
        if (bottom < 0 || (includesFn !== undefined && !includesFn(bottom))) {
          break;
        }
        cur = bottom;
        depth += 1;
        if (depth > 128) break;
      }
      if (maxStack > 0 && depth > maxStack) {
        pushDiag(diagnostics, DiagnosticCode.STACK_LIMIT, [buildingRef(id)]);
      }
      const baseZ = store.posZ[cur] ?? 0;
      if (baseZ > GROUND_HEIGHT_EPS) {
        pushDiag(diagnostics, DiagnosticCode.NEED_GROUND, [buildingRef(id)]);
      }
    } else if (!isGroundOptionalKind(kindCode) && posZ > GROUND_HEIGHT_EPS) {
      pushDiag(diagnostics, DiagnosticCode.NEED_GROUND, [buildingRef(id)]);
    }

    // 3. Sorter geometry & belt distance rules
    if (kindCode === KIND_CODE.Sorter) {
      const sIdx = store.sparseIndex[slot] ?? -1;
      if (sIdx >= 0) {
        const sp = store.sorterPool;
        const rawInKind = sp.inTargetKind[sIdx] ?? 0;
        const rawInSlot = sp.inTargetSlot[sIdx] ?? -1;
        const inVisible = rawInSlot >= 0 && (includesFn === undefined || includesFn(rawInSlot));
        const inKind = inVisible ? rawInKind : SORTER_TARGET_KIND.None;

        const rawOutKind = sp.outTargetKind[sIdx] ?? 0;
        const rawOutSlot = sp.outTargetSlot[sIdx] ?? -1;
        const outVisible = rawOutSlot >= 0 && (includesFn === undefined || includesFn(rawOutSlot));
        const outKind = outVisible ? rawOutKind : SORTER_TARGET_KIND.None;

        const fromPos: Vector3 = {
          x: store.posX[slot] ?? 0,
          y: store.posY[slot] ?? 0,
          z: store.posZ[slot] ?? 0,
        };
        const toPos: Vector3 = {
          x: store.endPosX[slot] ?? 0,
          y: store.endPosY[slot] ?? 0,
          z: store.endPosZ[slot] ?? 0,
        };
        const inRot = {
          x: sp.inRotX[sIdx] ?? 0,
          y: sp.inRotY[sIdx] ?? 0,
          z: sp.inRotZ[sIdx] ?? 0,
          w: sp.inRotW[sIdx] ?? 1,
        };
        const outRot = {
          x: sp.outRotX[sIdx] ?? 0,
          y: sp.outRotY[sIdx] ?? 0,
          z: sp.outRotZ[sIdx] ?? 0,
          w: sp.outRotW[sIdx] ?? 1,
        };

        const issues = checkSorterGeometry(
          fromPos,
          toPos,
          inRot,
          outRot,
          inKind === SORTER_TARGET_KIND.Belt,
          inKind === SORTER_TARGET_KIND.Slot,
          outKind === SORTER_TARGET_KIND.Belt,
          outKind === SORTER_TARGET_KIND.Slot,
          slotScaleX,
        );
        for (let k = 0; k < issues.length; k += 1) {
          pushDiag(diagnostics, issues[k]!, [buildingRef(id)]);
        }

        if (inKind === SORTER_TARGET_KIND.Belt) {
          const bPos: Vector3 = {
            x: store.posX[rawInSlot] ?? 0,
            y: store.posY[rawInSlot] ?? 0,
            z: store.posZ[rawInSlot] ?? 0,
          };
          if (vec3DistanceSq(toWorld(fromPos), toWorld(bPos)) > SORTER_BELT_MAX_DIST_SQ) {
            pushDiag(diagnostics, DiagnosticCode.SORTER_BELT_TOO_FAR, [
              buildingRef(id),
              buildingRef(store.buildingId[rawInSlot] ?? 0),
            ]);
          }
        }
        if (outKind === SORTER_TARGET_KIND.Belt) {
          const bPos: Vector3 = {
            x: store.posX[rawOutSlot] ?? 0,
            y: store.posY[rawOutSlot] ?? 0,
            z: store.posZ[rawOutSlot] ?? 0,
          };
          if (vec3DistanceSq(toWorld(toPos), toWorld(bPos)) > SORTER_BELT_MAX_DIST_SQ) {
            pushDiag(diagnostics, DiagnosticCode.SORTER_BELT_TOO_FAR, [
              buildingRef(id),
              buildingRef(store.buildingId[rawOutSlot] ?? 0),
            ]);
          }
        }
      }
    }

    // 4. COLLIDE via FactoryBvh
    if (kindCode === KIND_CODE.ConveyorBelt) {
      const bx = store.posX[slot] ?? 0;
      const m = toMetres({
        x: bx,
        y: store.posY[slot] ?? 0,
        z: store.posZ[slot] ?? 0,
      });
      const sy = m.y + BELT_COLLIDER_OFFSET_Y;
      const r = BELT_COLLIDER_RADIUS;
      const baseQuery: Aabb3 = {
        minX: m.x - r,
        minY: sy - r,
        minZ: m.z - r,
        maxX: m.x + r,
        maxY: sy + r,
        maxZ: m.z + r,
      };
      bvh.queryAabb(
        latCtx.active
          ? expandAabbXForScale(baseQuery, slotScaleX, MAX_FACILITY_HALF_X_M)
          : baseQuery,
        BVH_MASK_FACILITY,
        queryScratch,
      );
      for (let q = 0; q < queryScratch.length; q += 1) {
        const facSlot = queryScratch[q]!;
        if (includesFn !== undefined && !includesFn(facSlot)) continue;
        const aMin = Math.min(slot, facSlot);
        const aMax = Math.max(slot, facSlot);
        const pairKey = aMin * n + aMax;
        if (seenCollidePairs.has(pairKey)) continue;
        if (isBeltFacilityExempt(store, slot, facSlot, includesFn)) continue;

        const facId = store.buildingId[facSlot] ?? 0;
        const facObbs = bvh.getObbs(facId, facSlot);
        const pairScaleX = latCtx.active
          ? Math.min(slotScaleX, getSlotScaleX(store, facSlot, latCtx))
          : 1;
        const deltaSx =
          pairScaleX === 1
            ? 0
            : -(bx - (store.posX[facSlot] ?? 0)) * GRID_METRES * (1 - pairScaleX);
        let hit = false;
        for (let oi = 0; oi < facObbs.length; oi += 1) {
          if (sphereIntersectsObb(m.x, sy, m.z, r, facObbs[oi]!, deltaSx)) {
            hit = true;
            break;
          }
        }
        if (hit) {
          seenCollidePairs.add(pairKey);
          pushDiag(diagnostics, DiagnosticCode.COLLIDE, [buildingRef(id), buildingRef(facId)]);
        }
      }
    } else if (kindCode === KIND_CODE.Sorter) {
      const obbs = bvh.getObbs(id, slot);
      if (obbs.length > 0) {
        let aabb = obbToAabb(obbs[0]!);
        for (let oi = 1; oi < obbs.length; oi += 1) {
          aabb = unionAabb(aabb, obbToAabb(obbs[oi]!));
        }
        bvh.queryAabb(
          latCtx.active ? expandAabbXForScale(aabb, slotScaleX, MAX_SORTER_HALF_X_M) : aabb,
          BVH_MASK_SORTER,
          queryScratch,
        );
        for (let q = 0; q < queryScratch.length; q += 1) {
          const otherSlot = queryScratch[q]!;
          if (otherSlot === slot) continue;
          if (includesFn !== undefined && !includesFn(otherSlot)) continue;
          const aMin = Math.min(slot, otherSlot);
          const aMax = Math.max(slot, otherSlot);
          const pairKey = aMin * n + aMax;
          if (seenCollidePairs.has(pairKey)) continue;

          const otherId = store.buildingId[otherSlot] ?? 0;
          const pairScaleX = latCtx.active
            ? Math.min(slotScaleX, getSlotScaleX(store, otherSlot, latCtx))
            : 1;
          const obbsA = pairScaleX === 1 ? obbs : buildBuildingObbsForSlot(store, slot, pairScaleX);
          const otherObbs =
            pairScaleX === 1
              ? bvh.getObbs(otherId, otherSlot)
              : buildBuildingObbsForSlot(store, otherSlot, pairScaleX);
          let hit = false;
          for (let oi = 0; oi < obbsA.length && !hit; oi += 1) {
            for (let oj = 0; oj < otherObbs.length; oj += 1) {
              if (obbIntersectsObb(obbsA[oi]!, otherObbs[oj]!)) {
                hit = true;
                break;
              }
            }
          }
          if (hit) {
            seenCollidePairs.add(pairKey);
            pushDiag(diagnostics, DiagnosticCode.COLLIDE, [buildingRef(id), buildingRef(otherId)]);
          }
        }
      }
    } else {
      const obbs = bvh.getObbs(id, slot);
      if (obbs.length > 0) {
        let aabb = obbToAabb(obbs[0]!);
        for (let oi = 1; oi < obbs.length; oi += 1) {
          aabb = unionAabb(aabb, obbToAabb(obbs[oi]!));
        }
        bvh.queryAabb(
          latCtx.active ? expandAabbXForScale(aabb, slotScaleX, MAX_FACILITY_HALF_X_M) : aabb,
          BVH_MASK_FACILITY | BVH_MASK_BELT,
          queryScratch,
        );
        const facX = store.posX[slot] ?? 0;
        for (let q = 0; q < queryScratch.length; q += 1) {
          const otherSlot = queryScratch[q]!;
          if (otherSlot === slot) continue;
          if (includesFn !== undefined && !includesFn(otherSlot)) continue;
          const aMin = Math.min(slot, otherSlot);
          const aMax = Math.max(slot, otherSlot);
          const pairKey = aMin * n + aMax;
          if (seenCollidePairs.has(pairKey)) continue;

          const otherKind = store.kind[otherSlot] ?? 0;
          const otherId = store.buildingId[otherSlot] ?? 0;
          const pairScaleX = latCtx.active
            ? Math.min(slotScaleX, getSlotScaleX(store, otherSlot, latCtx))
            : 1;

          if (otherKind === KIND_CODE.ConveyorBelt) {
            if (isBeltFacilityExempt(store, otherSlot, slot, includesFn)) continue;
            const otherX = store.posX[otherSlot] ?? 0;
            const bm = toMetres({
              x: otherX,
              y: store.posY[otherSlot] ?? 0,
              z: store.posZ[otherSlot] ?? 0,
            });
            const sy = bm.y + BELT_COLLIDER_OFFSET_Y;
            const deltaSx =
              pairScaleX === 1 ? 0 : -(otherX - facX) * GRID_METRES * (1 - pairScaleX);
            let hit = false;
            for (let oi = 0; oi < obbs.length; oi += 1) {
              if (sphereIntersectsObb(bm.x, sy, bm.z, BELT_COLLIDER_RADIUS, obbs[oi]!, deltaSx)) {
                hit = true;
                break;
              }
            }
            if (hit) {
              seenCollidePairs.add(pairKey);
              pushDiag(diagnostics, DiagnosticCode.COLLIDE, [
                buildingRef(id),
                buildingRef(otherId),
              ]);
            }
            continue;
          }

          // Exempt direct stack neighbor
          if (store.stackBottomSlot[slot] === otherSlot || store.stackTopSlot[slot] === otherSlot) {
            continue;
          }

          const otherObbs = bvh.getObbs(otherId, otherSlot);
          const deltaCx =
            pairScaleX === 1
              ? 0
              : -((store.posX[otherSlot] ?? 0) - facX) * GRID_METRES * (1 - pairScaleX);
          let hit = false;
          for (let oi = 0; oi < obbs.length && !hit; oi += 1) {
            for (let oj = 0; oj < otherObbs.length; oj += 1) {
              if (obbIntersectsObb(obbs[oi]!, otherObbs[oj]!, deltaCx)) {
                hit = true;
                break;
              }
            }
          }
          if (hit) {
            seenCollidePairs.add(pairKey);
            pushDiag(diagnostics, DiagnosticCode.COLLIDE, [buildingRef(id), buildingRef(otherId)]);
          }
        }
      }
    }
  }

  // 5. Pairwise spacing rules
  for (let g = 0; g < SPACING_RULE_GROUPS.length; g += 1) {
    runSelfSpacingDiagnostics(
      SPACING_RULE_GROUPS[g]!,
      spacingBuckets[g]!,
      latCtx.active,
      diagnostics,
    );
  }

  // 5a. EXCEEDED_MAXIMUM (PlanetaryShieldGenerator planet cap = 80, HoloBeacon planet cap = 256)
  const selfShields = spacingBuckets[SHIELD_SPACING_GROUP_INDEX]!;
  if (selfShields.length > MAX_SHIELD_GENERATORS) {
    for (let i = MAX_SHIELD_GENERATORS; i < selfShields.length; i += 1) {
      pushDiag(diagnostics, DiagnosticCode.EXCEEDED_MAXIMUM, [buildingRef(selfShields[i]!.id)]);
    }
  }
  if (store.holoBeaconPool.count > MAX_HOLO_BEACONS) {
    let beaconSeen = 0;
    for (let i = 0; i < slots.length; i += 1) {
      const slot = slots[i]!;
      if ((store.kind[slot] ?? 0) !== KIND_CODE.HoloBeacon) continue;
      beaconSeen += 1;
      if (beaconSeen > MAX_HOLO_BEACONS) {
        pushDiag(diagnostics, DiagnosticCode.EXCEEDED_MAXIMUM, [
          buildingRef(store.buildingId[slot] ?? 0),
        ]);
      }
    }
  }

  // 5b. EJECTOR_BLOCKED (only collected when at least one EM-Rail Ejector is present)
  const selfEjectors = spacingBuckets[EJECTOR_SPACING_GROUP_INDEX]!;
  if (selfEjectors.length > 0) {
    const blockers: EjectorBlockerEntry[] = [];
    for (let i = 0; i < slots.length; i += 1) {
      const slot = slots[i]!;
      const blocker = createEjectorBlockerEntry(
        store.buildingId[slot] ?? 0,
        store.itemId[slot] ?? 0,
        store.kind[slot] ?? 0,
        store.variant[slot] ?? 0,
        store.posX[slot] ?? 0,
        store.posY[slot] ?? 0,
        store.posZ[slot] ?? 0,
        store.yaw[slot] ?? 0,
        latCtx,
      );
      if (blocker !== null) {
        blockers.push(blocker);
      }
    }
    runEjectorBlockedDiagnostics(selfEjectors, blockers, latCtx.active, (ejectorId, blockerId) => {
      pushDiag(diagnostics, DiagnosticCode.EJECTOR_BLOCKED, [
        buildingRef(ejectorId),
        buildingRef(blockerId),
      ]);
    });
  }

  // 6. BELT_OVERLAP
  const overlapRecords = collectOverlapRecords(binding, "target");
  const beltPairs = findBeltOverlapPairs(overlapRecords, false, latCtx);
  for (let i = 0; i < beltPairs.length; i += 1) {
    const pair = beltPairs[i]!;
    pushDiag(diagnostics, DiagnosticCode.BELT_OVERLAP, [
      buildingRef(pair.a.id),
      buildingRef(pair.b.id),
    ]);
  }

  // 7. OUT_OF_LATITUDE_BOUNDS (non-blocking capacity warning)
  if (outOfLatRefs.length > 0) {
    pushDiag(diagnostics, DiagnosticCode.OUT_OF_LATITUDE_BOUNDS, outOfLatRefs);
  }

  const frozen = Object.freeze(diagnostics);
  if (!binding.isFiltered) {
    SOURCE_SELF_DIAG_CACHE.set(store, {
      stateVersion: store.stateVersion,
      maxLatKey,
      modeKey,
      centerYKey,
      diagnostics: frozen,
    });
  }
  return frozen;
}

/**
 * Diagnoses a {@link Factory} or filtered {@link FactoryView} against native DSP blueprint-paste rules.
 */
export function diagnoseFactory(
  factory: FactoryView,
  options?: DiagnoseOptions,
): readonly Diagnostic[] {
  const binding = requireFactoryViewBinding(factory, "factory");
  return runSingleViewDiagnostics(
    binding,
    options?.maxLatitude,
    options?.latitudeMode,
    options?.latitudeCenterY,
  );
}

interface TransformedSourceItem {
  readonly srcSlot: number;
  readonly srcId: number;
  readonly itemId: number;
  readonly kindCode: number;
  readonly variant: number;
  readonly pos: Vector3;
  readonly endPos: Vector3;
  readonly yaw: number;
  readonly inIsSlot: boolean;
  readonly outIsSlot: boolean;
  readonly inRot: Quaternion | undefined;
  readonly outRot: Quaternion | undefined;
  readonly obbs: readonly ObbBox[];
  readonly aabb: Aabb3 | null;
}

function findMergeStackSupport(
  target: FactoryStore,
  bvh: FactoryBvh,
  item: TransformedSourceItem,
  targetIncludes?: (slot: number) => boolean,
): { readonly targetSlot: number; readonly combinedDepth: number } | null {
  const m = toMetres(item.pos);
  const queryBox: Aabb3 = {
    minX: m.x - 1,
    minY: m.y - 8.5,
    minZ: m.z - 1,
    maxX: m.x + 1,
    maxY: m.y + 0.5,
    maxZ: m.z + 1,
  };
  const candidates: number[] = [];
  bvh.queryAabb(queryBox, BVH_MASK_FACILITY, candidates);

  for (let i = 0; i < candidates.length; i += 1) {
    const tSlot = candidates[i]!;
    if (targetIncludes !== undefined && !targetIncludes(tSlot)) continue;
    const tKind = target.kind[tSlot] ?? 0;
    if (!canStackKinds(item.kindCode, tKind)) continue;
    if (item.kindCode === KIND_CODE.LogisticsDistributor) {
      const existingTop = target.stackTopSlot[tSlot] ?? -1;
      if (existingTop >= 0 && (targetIncludes === undefined || targetIncludes(existingTop))) {
        continue;
      }
      let yawDelta = Math.fround((item.yaw - (target.yaw[tSlot] ?? 0)) % 360);
      if (yawDelta > 180) yawDelta -= 360;
      else if (yawDelta < -180) yawDelta += 360;
      if (Math.abs(yawDelta) > 0.01) {
        continue;
      }
    } else if (
      item.kindCode === KIND_CODE.DepotMkII &&
      tKind === KIND_CODE.BattlefieldAnalysisBase
    ) {
      let yawDelta = Math.fround((item.yaw - (target.yaw[tSlot] ?? 0)) % 360);
      if (yawDelta > 180) yawDelta -= 360;
      else if (yawDelta < -180) yawDelta += 360;
      if (Math.abs(Math.abs(yawDelta) - 90) > 0.01) {
        continue;
      }
    }
    const tJointY = getStackJointLocal(item.kindCode, target.itemId[tSlot] ?? 0).y;
    if (tJointY <= 0) continue;
    const tPosM = toMetres({
      x: target.posX[tSlot] ?? 0,
      y: target.posY[tSlot] ?? 0,
      z: target.posZ[tSlot] ?? 0,
    });
    const dx = m.x - tPosM.x;
    const dy = m.y - (tPosM.y + tJointY);
    const dz = m.z - tPosM.z;
    if (dx * dx + dy * dy + dz * dz <= 1e-4) {
      let baseDepth = 1;
      let cur = tSlot;
      while (true) {
        const b = target.stackBottomSlot[cur] ?? -1;
        if (b < 0 || (targetIncludes !== undefined && !targetIncludes(b))) break;
        cur = b;
        baseDepth += 1;
        if (baseDepth > 32) break;
      }
      return { targetSlot: tSlot, combinedDepth: baseDepth };
    }
  }
  return null;
}

function mergeSelfDiagnostic(d: Diagnostic): MergeDiagnostic {
  return Object.freeze({
    code: d.code,
    source: d.refs,
    target: Object.freeze([]),
  });
}

function buildSourceDeltaItems(
  sourceBinding: FactoryViewBinding,
  transform: ResolvedMergeTransform,
): TransformedSourceItem[] {
  const source = sourceBinding.store;
  const srcSlots = sourceBinding.collectSlots();
  const srcIncludes = sourceBinding.isFiltered
    ? (s: number) => sourceBinding.includesSlot(s)
    : undefined;
  const items: TransformedSourceItem[] = new Array(srcSlots.length);

  for (let i = 0; i < srcSlots.length; i += 1) {
    const srcSlot = srcSlots[i]!;
    const srcId = source.buildingId[srcSlot] ?? 0;
    const itemId = source.itemId[srcSlot] ?? 0;
    const kindCode = source.kind[srcSlot] ?? 0;
    const variant = source.variant[srcSlot] ?? 0;
    const pos = transformGridPoint(
      source.posX[srcSlot] ?? 0,
      source.posY[srcSlot] ?? 0,
      source.posZ[srcSlot] ?? 0,
      transform,
    );
    const endPos =
      kindCode === KIND_CODE.Sorter
        ? transformGridPoint(
            source.endPosX[srcSlot] ?? 0,
            source.endPosY[srcSlot] ?? 0,
            source.endPosZ[srcSlot] ?? 0,
            transform,
          )
        : pos;
    const yaw =
      kindCode === KIND_CODE.Sorter ? 0 : transformScalarYaw(source.yaw[srcSlot] ?? 0, transform);

    let obbs: readonly ObbBox[];
    let aabb: Aabb3 | null = null;
    let inIsSlot = false;
    let outIsSlot = false;
    let inRot: Quaternion | undefined;
    let outRot: Quaternion | undefined;
    if (kindCode === KIND_CODE.ConveyorBelt) {
      obbs = [];
      const m = toMetres(pos);
      const sy = m.y + BELT_COLLIDER_OFFSET_Y;
      const r = BELT_COLLIDER_RADIUS;
      aabb = {
        minX: m.x - r,
        minY: sy - r,
        minZ: m.z - r,
        maxX: m.x + r,
        maxY: sy + r,
        maxZ: m.z + r,
      };
    } else {
      if (kindCode === KIND_CODE.Sorter) {
        const sIdx = source.sparseIndex[srcSlot] ?? -1;
        if (sIdx >= 0) {
          const sp = source.sorterPool;
          const inSlot = sp.inTargetSlot[sIdx] ?? -1;
          const outSlot = sp.outTargetSlot[sIdx] ?? -1;
          inIsSlot =
            (sp.inTargetKind[sIdx] ?? 0) === SORTER_TARGET_KIND.Slot &&
            inSlot >= 0 &&
            (srcIncludes === undefined || srcIncludes(inSlot));
          outIsSlot =
            (sp.outTargetKind[sIdx] ?? 0) === SORTER_TARGET_KIND.Slot &&
            outSlot >= 0 &&
            (srcIncludes === undefined || srcIncludes(outSlot));
          inRot = transformLocalQuat(
            {
              x: sp.inRotX[sIdx] ?? 0,
              y: sp.inRotY[sIdx] ?? 0,
              z: sp.inRotZ[sIdx] ?? 0,
              w: sp.inRotW[sIdx] ?? 1,
            },
            transform,
          );
          outRot = transformLocalQuat(
            {
              x: sp.outRotX[sIdx] ?? 0,
              y: sp.outRotY[sIdx] ?? 0,
              z: sp.outRotZ[sIdx] ?? 0,
              w: sp.outRotW[sIdx] ?? 1,
            },
            transform,
          );
        }
      }
      obbs = buildBuildingObbs(
        itemId,
        kindCode,
        variant,
        pos,
        endPos,
        yaw,
        inIsSlot,
        outIsSlot,
        inRot,
        outRot,
      );
      if (obbs.length > 0) {
        let box = obbToAabb(obbs[0]!);
        for (let oi = 1; oi < obbs.length; oi += 1) {
          box = unionAabb(box, obbToAabb(obbs[oi]!));
        }
        aabb = box;
      }
    }

    items[i] = {
      srcSlot,
      srcId,
      itemId,
      kindCode,
      variant,
      pos,
      endPos,
      yaw,
      inIsSlot,
      outIsSlot,
      inRot,
      outRot,
      obbs,
      aabb,
    };
  }

  return items;
}

/**
 * Diagnoses merging `source` into `target` against native DSP blueprint-paste rules without mutating either factory.
 */
export function diagnoseMerge(
  target: FactoryView,
  source: FactoryView,
  options?: DiagnoseMergeOptions,
): readonly MergeDiagnostic[] {
  const targetBinding = requireFactoryViewBinding(target, "target");
  const sourceBinding = requireFactoryViewBinding(source, "source");
  const transform = resolveMergeTransform(options);
  const maxLatitude = options?.maxLatitude;
  const latitudeMode = options?.latitudeMode;
  const explicitCenterY =
    options?.latitudeCenterY !== undefined && Number.isFinite(options.latitudeCenterY)
      ? options.latitudeCenterY
      : undefined;

  const targetStore = targetBinding.store;
  const sourceStore = sourceBinding.store;
  const targetIncludes = targetBinding.isFiltered
    ? (s: number) => targetBinding.includesSlot(s)
    : undefined;
  const srcIncludes = sourceBinding.isFiltered
    ? (s: number) => sourceBinding.includesSlot(s)
    : undefined;

  const out: MergeDiagnostic[] = [];

  // 1. Transform source items once
  const srcItems = buildSourceDeltaItems(sourceBinding, transform);
  if (srcItems.length === 0) {
    return Object.freeze([]);
  }

  // 2. Combined Y-bounds & planetary latitude evaluation context (when maxLatitude > 0)
  const targetAux = !targetBinding.isFiltered ? getSyncedStoreMergeAuxIndex(targetStore) : null;
  let latCtx: LatitudeEvaluationContext;
  if (maxLatitude !== undefined && Number.isFinite(maxLatitude) && maxLatitude > 0) {
    if (explicitCenterY !== undefined) {
      latCtx = createLatitudeEvaluationContext(0, 0, maxLatitude, latitudeMode, explicitCenterY);
    } else {
      let minY = Number.POSITIVE_INFINITY;
      let maxY = Number.NEGATIVE_INFINITY;
      if (targetAux !== null) {
        if (targetStore.count > 0) {
          minY = targetAux.minY;
          maxY = targetAux.maxY;
        }
      } else {
        const tSlots = targetBinding.collectSlots();
        if (tSlots.length > 0) {
          const tb = measureStoreYBounds(targetStore, tSlots);
          minY = tb.minY;
          maxY = tb.maxY;
        }
      }
      for (let i = 0; i < srcItems.length; i += 1) {
        const si = srcItems[i]!;
        if (si.pos.y < minY) minY = si.pos.y;
        if (si.pos.y > maxY) maxY = si.pos.y;
        if (si.kindCode === KIND_CODE.Sorter) {
          if (si.endPos.y < minY) minY = si.endPos.y;
          if (si.endPos.y > maxY) maxY = si.endPos.y;
        }
      }
      latCtx = createLatitudeEvaluationContext(minY, maxY, maxLatitude, latitudeMode, undefined);
    }
  } else {
    latCtx = createLatitudeEvaluationContext(0, 0, undefined, latitudeMode, undefined);
  }

  // 3. Source self-diagnostics (reuse rigid-invariant cached diagnostics when invariant to translation)
  const zShift = Math.fround(transform.anchor.z - transform.origin.z);
  const selfCenterY =
    latCtx.active && latCtx.mode === DiagnosticLatitudeMode.Dynamic && transform.yaw === 0
      ? latCtx.centerY - (transform.anchor.y - transform.origin.y)
      : undefined;
  const selfDiags = runSingleViewDiagnostics(sourceBinding, maxLatitude, latitudeMode, selfCenterY);
  for (let i = 0; i < selfDiags.length; i += 1) {
    const d = selfDiags[i]!;
    // OUT_OF_HEIGHT and NEED_GROUND depend on world Z / target stack support, re-checked below if z shifted or target supports
    if (
      d.code === DiagnosticCode.OUT_OF_HEIGHT ||
      d.code === DiagnosticCode.NEED_GROUND ||
      d.code === DiagnosticCode.NEED_DEPOT ||
      d.code === DiagnosticCode.OUT_OF_LATITUDE_BOUNDS ||
      d.code === DiagnosticCode.EXCEEDED_MAXIMUM ||
      (zShift !== 0 && d.code === DiagnosticCode.EJECTOR_BLOCKED)
    ) {
      continue;
    }
    if (d.code === DiagnosticCode.BELT_OVERLAP) {
      // Handled together with cross-factory belts in unified NativeBeltOverlap pass below
      continue;
    }
    out.push(mergeSelfDiagnostic(d));
  }

  const targetBvh = getSyncedFactoryBvh(targetStore);
  const queryScratch: number[] = [];
  type DeltaItem = (typeof srcItems)[number];
  let srcItemBySlot: Map<number, DeltaItem> | null = null;
  const rootSupportCache = new Map<number, ReturnType<typeof findMergeStackSupport>>();

  // 3. Per-item height, stack/ground, cross-collision, port & slot checks against target
  for (let i = 0; i < srcItems.length; i += 1) {
    const item = srcItems[i]!;

    // Height check with transformed Z
    if (item.pos.z < MIN_BUILD_HEIGHT || item.pos.z > MAX_BUILD_HEIGHT) {
      pushMergeDiag(out, DiagnosticCode.OUT_OF_HEIGHT, [buildingRef(item.srcId)], []);
    } else if (
      item.kindCode === KIND_CODE.Sorter &&
      (item.endPos.z < MIN_BUILD_HEIGHT || item.endPos.z > MAX_BUILD_HEIGHT)
    ) {
      pushMergeDiag(out, DiagnosticCode.OUT_OF_HEIGHT, [buildingRef(item.srcId)], []);
    }

    // Ground, depot mount, & combined stack checks
    if (item.kindCode === KIND_CODE.LogisticsDistributor) {
      const srcBottom = sourceStore.stackBottomSlot[item.srcSlot] ?? -1;
      if (srcBottom < 0 || (srcIncludes !== undefined && !srcIncludes(srcBottom))) {
        let support = rootSupportCache.get(item.srcSlot);
        if (support === undefined) {
          support = findMergeStackSupport(targetStore, targetBvh, item, targetIncludes);
          rootSupportCache.set(item.srcSlot, support);
        }
        if (support === null) {
          pushMergeDiag(out, DiagnosticCode.NEED_DEPOT, [buildingRef(item.srcId)], []);
        }
      }
    } else if (isMultiLevelGroundStackKind(item.kindCode)) {
      const maxStack = getStackLimit(item.kindCode);
      let curSrc = item.srcSlot;
      let srcDepth = 1;
      while (true) {
        const b = sourceStore.stackBottomSlot[curSrc] ?? -1;
        if (b < 0 || (srcIncludes !== undefined && !srcIncludes(b))) break;
        curSrc = b;
        srcDepth += 1;
        if (srcDepth > 128) break;
      }
      const curPosZ =
        curSrc === item.srcSlot
          ? item.pos.z
          : Math.fround((sourceStore.posZ[curSrc] ?? 0) + zShift);
      if (curPosZ > GROUND_HEIGHT_EPS) {
        let rootItem: DeltaItem | undefined = item;
        if (curSrc !== item.srcSlot) {
          if (srcItemBySlot === null) {
            srcItemBySlot = new Map();
            for (let k = 0; k < srcItems.length; k += 1) {
              const si = srcItems[k]!;
              srcItemBySlot.set(si.srcSlot, si);
            }
          }
          rootItem = srcItemBySlot.get(curSrc);
        }
        let support: ReturnType<typeof findMergeStackSupport> = null;
        if (rootItem !== undefined) {
          if (rootSupportCache.has(rootItem.srcSlot)) {
            support = rootSupportCache.get(rootItem.srcSlot) ?? null;
          } else {
            support = findMergeStackSupport(targetStore, targetBvh, rootItem, targetIncludes);
            rootSupportCache.set(rootItem.srcSlot, support);
          }
        }
        if (support === null) {
          pushMergeDiag(out, DiagnosticCode.NEED_GROUND, [buildingRef(item.srcId)], []);
        } else if (maxStack > 0 && support.combinedDepth + srcDepth > maxStack) {
          pushMergeDiag(
            out,
            DiagnosticCode.STACK_LIMIT,
            [buildingRef(item.srcId)],
            [buildingRef(targetStore.buildingId[support.targetSlot] ?? 0)],
          );
        }
      }
    } else if (!isGroundOptionalKind(item.kindCode) && item.pos.z > GROUND_HEIGHT_EPS) {
      pushMergeDiag(out, DiagnosticCode.NEED_GROUND, [buildingRef(item.srcId)], []);
    }

    if (item.aabb === null) continue;

    const itemScaleX = latCtx.active
      ? item.kindCode === KIND_CODE.Sorter
        ? Math.min(latCtx.scaleXAtY(item.pos.y), latCtx.scaleXAtY(item.endPos.y))
        : latCtx.scaleXAtY(item.pos.y)
      : 1;

    // Cross-factory BVH collision & port/slot checks
    if (item.kindCode === KIND_CODE.ConveyorBelt) {
      const bm = toMetres(item.pos);
      const sy = bm.y + BELT_COLLIDER_OFFSET_Y;
      targetBvh.queryAabb(
        latCtx.active
          ? expandAabbXForScale(item.aabb, itemScaleX, MAX_FACILITY_HALF_X_M)
          : item.aabb,
        BVH_MASK_FACILITY,
        queryScratch,
      );

      let beltOutPos: Vector3 | null = null;
      const rawOut = sourceStore.beltOutSlot[item.srcSlot] ?? -1;
      if (rawOut >= 0 && (srcIncludes === undefined || srcIncludes(rawOut))) {
        beltOutPos = transformGridPoint(
          sourceStore.posX[rawOut] ?? 0,
          sourceStore.posY[rawOut] ?? 0,
          sourceStore.posZ[rawOut] ?? 0,
          transform,
        );
      }
      let beltInPos: Vector3 | null = null;
      const rawIn = resolveMainInputSlot(sourceStore, item.srcSlot, srcIncludes);
      if (rawIn >= 0) {
        beltInPos = transformGridPoint(
          sourceStore.posX[rawIn] ?? 0,
          sourceStore.posY[rawIn] ?? 0,
          sourceStore.posZ[rawIn] ?? 0,
          transform,
        );
      }

      for (let q = 0; q < queryScratch.length; q += 1) {
        const tSlot = queryScratch[q]!;
        if (targetIncludes !== undefined && !targetIncludes(tSlot)) continue;
        const tId = targetStore.buildingId[tSlot] ?? 0;
        const tKind = targetStore.kind[tSlot] ?? 0;
        const tPos: Vector3 = {
          x: targetStore.posX[tSlot] ?? 0,
          y: targetStore.posY[tSlot] ?? 0,
          z: targetStore.posZ[tSlot] ?? 0,
        };
        const tYaw = targetStore.yaw[tSlot] ?? 0;
        const tItemId = targetStore.itemId[tSlot] ?? 0;
        const tVariant = targetStore.variant[tSlot] ?? 0;

        // Addon pass exemption
        if (
          (tKind === KIND_CODE.TrafficMonitor ||
            tKind === KIND_CODE.SprayCoater ||
            isAmmoTurretKindCode(tKind)) &&
          addonPassesBeltPose(tPos, tYaw, tKind, item.pos, beltOutPos)
        ) {
          continue;
        }

        // Port occupation / conflict check on aligned facility ports
        const portPool = getPortPoolForKind(targetStore, tKind);
        if (portPool !== null) {
          const tPIdx = targetStore.sparseIndex[tSlot] ?? -1;
          let beltDirWorld: Vector3 | null = null;
          if (beltOutPos !== null) {
            const d = vec3Sub(toMetres(beltOutPos), toMetres(item.pos));
            const len = Math.hypot(d.x, d.y, d.z);
            if (len > 1e-6) beltDirWorld = { x: d.x / len, y: d.y / len, z: d.z / len };
          }
          let beltInDirWorld: Vector3 | null = null;
          if (beltInPos !== null) {
            const d = vec3Sub(toMetres(item.pos), toMetres(beltInPos));
            const len = Math.hypot(d.x, d.y, d.z);
            if (len > 1e-6) beltInDirWorld = { x: d.x / len, y: d.y / len, z: d.z / len };
          }
          const portMatch = matchBeltToFacilityPort(
            tItemId,
            tKind,
            tVariant,
            tPos,
            tYaw,
            item.pos,
            beltDirWorld,
            beltInDirWorld,
          );
          if (portMatch !== null && tPIdx >= 0) {
            const off = tPIdx * portPool.stride + portMatch.portIndex;
            const pBelt = portPool.portBeltSlots[off] ?? -1;
            const hasVisiblePortBelt =
              (portPool.portDirs[off] ?? 0) !== PORT_DIR.None &&
              pBelt >= 0 &&
              (targetIncludes === undefined || targetIncludes(pBelt));
            if (hasVisiblePortBelt) {
              pushMergeDiag(
                out,
                DiagnosticCode.PORT_OCCUPIED,
                [buildingRef(item.srcId)],
                [portRef(tId, portMatch.portIndex)],
              );
              continue;
            }
            if (portMatch.directionConflict) {
              pushMergeDiag(
                out,
                DiagnosticCode.PORT_CONFLICT,
                [buildingRef(item.srcId)],
                [portRef(tId, portMatch.portIndex)],
              );
              continue;
            }
          }
        }

        const tObbs = targetBvh.getObbs(tId, tSlot);
        const pairScaleX = latCtx.active
          ? Math.min(itemScaleX, getSlotScaleX(targetStore, tSlot, latCtx))
          : 1;
        const deltaSx =
          pairScaleX === 1 ? 0 : -(item.pos.x - tPos.x) * GRID_METRES * (1 - pairScaleX);
        let hit = false;
        for (let oi = 0; oi < tObbs.length; oi += 1) {
          if (sphereIntersectsObb(bm.x, sy, bm.z, BELT_COLLIDER_RADIUS, tObbs[oi]!, deltaSx)) {
            hit = true;
            break;
          }
        }
        if (hit) {
          pushMergeDiag(out, DiagnosticCode.COLLIDE, [buildingRef(item.srcId)], [buildingRef(tId)]);
        }
      }
      continue;
    }

    if (item.kindCode === KIND_CODE.Sorter) {
      // Cross sorter-vs-sorter collisions
      targetBvh.queryAabb(
        latCtx.active ? expandAabbXForScale(item.aabb, itemScaleX, MAX_SORTER_HALF_X_M) : item.aabb,
        BVH_MASK_SORTER,
        queryScratch,
      );
      for (let q = 0; q < queryScratch.length; q += 1) {
        const tSlot = queryScratch[q]!;
        if (targetIncludes !== undefined && !targetIncludes(tSlot)) continue;
        const tId = targetStore.buildingId[tSlot] ?? 0;
        const pairScaleX = latCtx.active
          ? Math.min(itemScaleX, getSlotScaleX(targetStore, tSlot, latCtx))
          : 1;
        const srcObbs =
          pairScaleX === 1
            ? item.obbs
            : buildBuildingObbs(
                item.itemId,
                item.kindCode,
                item.variant,
                item.pos,
                item.endPos,
                item.yaw,
                item.inIsSlot,
                item.outIsSlot,
                item.inRot,
                item.outRot,
                pairScaleX,
              );
        const tObbs =
          pairScaleX === 1
            ? targetBvh.getObbs(tId, tSlot)
            : buildBuildingObbsForSlot(targetStore, tSlot, pairScaleX);
        let hit = false;
        for (let oi = 0; oi < srcObbs.length && !hit; oi += 1) {
          for (let oj = 0; oj < tObbs.length; oj += 1) {
            if (obbIntersectsObb(srcObbs[oi]!, tObbs[oj]!)) {
              hit = true;
              break;
            }
          }
        }
        if (hit) {
          pushMergeDiag(out, DiagnosticCode.COLLIDE, [buildingRef(item.srcId)], [buildingRef(tId)]);
        }
      }

      // Check sorter ends against target facility slots (SLOT_OCCUPIED)
      const sIdx = sourceStore.sparseIndex[item.srcSlot] ?? -1;
      const sp = sourceStore.sorterPool;
      const inSlot = sIdx >= 0 ? (sp.inTargetSlot[sIdx] ?? -1) : -1;
      const outSlot = sIdx >= 0 ? (sp.outTargetSlot[sIdx] ?? -1) : -1;
      const inIsVisibleSlot =
        sIdx >= 0 &&
        (sp.inTargetKind[sIdx] ?? 0) === SORTER_TARGET_KIND.Slot &&
        inSlot >= 0 &&
        (srcIncludes === undefined || srcIncludes(inSlot));
      const outIsVisibleSlot =
        sIdx >= 0 &&
        (sp.outTargetKind[sIdx] ?? 0) === SORTER_TARGET_KIND.Slot &&
        outSlot >= 0 &&
        (srcIncludes === undefined || srcIncludes(outSlot));

      const endsToCheck: { readonly pos: Vector3; readonly other: Vector3 }[] = [];
      if (!inIsVisibleSlot) endsToCheck.push({ pos: item.pos, other: item.endPos });
      if (!outIsVisibleSlot) endsToCheck.push({ pos: item.endPos, other: item.pos });

      if (endsToCheck.length > 0) {
        const endAabb: Aabb3 = {
          minX: item.aabb.minX - 0.5,
          minY: item.aabb.minY - 0.5,
          minZ: item.aabb.minZ - 0.5,
          maxX: item.aabb.maxX + 0.5,
          maxY: item.aabb.maxY + 0.5,
          maxZ: item.aabb.maxZ + 0.5,
        };
        targetBvh.queryAabb(endAabb, BVH_MASK_FACILITY, queryScratch);
        for (let q = 0; q < queryScratch.length; q += 1) {
          const tSlot = queryScratch[q]!;
          if (targetIncludes !== undefined && !targetIncludes(tSlot)) continue;
          const slotPool = getSlotPoolForKind(targetStore, targetStore.kind[tSlot] ?? 0);
          if (slotPool === null) continue;
          if (
            (targetStore.kind[tSlot] ?? 0) === KIND_CODE.Lab &&
            (targetStore.stackBottomSlot[tSlot] ?? -1) >= 0
          ) {
            continue;
          }
          const tFIdx = targetStore.sparseIndex[tSlot] ?? -1;
          if (tFIdx < 0) continue;
          const tPos: Vector3 = {
            x: targetStore.posX[tSlot] ?? 0,
            y: targetStore.posY[tSlot] ?? 0,
            z: targetStore.posZ[tSlot] ?? 0,
          };
          const tSlots = getSlotPosesWorld(
            targetStore.itemId[tSlot] ?? 0,
            tPos,
            targetStore.yaw[tSlot] ?? 0,
          );
          const tId = targetStore.buildingId[tSlot] ?? 0;
          for (let ei = 0; ei < endsToCheck.length; ei += 1) {
            const endEntry = endsToCheck[ei]!;
            const dirX = endEntry.other.x - endEntry.pos.x;
            const dirY = endEntry.other.y - endEntry.pos.y;
            const dirLen = Math.hypot(dirX, dirY);

            // Disambiguate co-located corner slots (e.g. Smelter overlapping corner pairs) by
            // picking the slot whose outward normal aligns best with the sorter's outward vector.
            let matchedPose: (typeof tSlots)[number] | undefined;
            let bestDot = Number.NEGATIVE_INFINITY;
            let allMatchingOccupied = true;
            let anyMatched = false;
            let fallbackOccupiedPose: (typeof tSlots)[number] | undefined;

            for (let si = 0; si < tSlots.length; si += 1) {
              const sPose = tSlots[si]!;
              if (vec3LengthSq(vec3Sub(endEntry.pos, sPose.gridPos)) <= SORTER_SLOT_COINCIDE_SQ) {
                anyMatched = true;
                const off = tFIdx * 12 + sPose.index;
                const sSorter = slotPool.slotSorterSlots[off] ?? -1;
                const slotOccupied =
                  (slotPool.slotDirs[off] ?? 0) !== SLOT_DIR.None &&
                  sSorter >= 0 &&
                  (targetIncludes === undefined || targetIncludes(sSorter));
                if (!slotOccupied) allMatchingOccupied = false;
                else fallbackOccupiedPose ??= sPose;

                if (dirLen > 1e-4) {
                  const dot =
                    (sPose.outwardNormal.x * dirX + sPose.outwardNormal.y * dirY) / dirLen;
                  if (dot > bestDot + 1e-4 || (Math.abs(dot - bestDot) <= 1e-4 && !slotOccupied)) {
                    bestDot = dot;
                    matchedPose = sPose;
                  }
                }
              }
            }

            if (!anyMatched) continue;

            if (matchedPose) {
              const off = tFIdx * 12 + matchedPose.index;
              const sSorter = slotPool.slotSorterSlots[off] ?? -1;
              const occupied =
                (slotPool.slotDirs[off] ?? 0) !== SLOT_DIR.None &&
                sSorter >= 0 &&
                (targetIncludes === undefined || targetIncludes(sSorter));
              if (occupied) {
                pushMergeDiag(
                  out,
                  DiagnosticCode.SLOT_OCCUPIED,
                  [buildingRef(item.srcId)],
                  [slotRef(tId, matchedPose.index)],
                );
              }
            } else if (allMatchingOccupied && fallbackOccupiedPose) {
              pushMergeDiag(
                out,
                DiagnosticCode.SLOT_OCCUPIED,
                [buildingRef(item.srcId)],
                [slotRef(tId, fallbackOccupiedPose.index)],
              );
            }
          }
        }
      }
      continue;
    }

    // Source Facility vs Target Facilities & Belts
    targetBvh.queryAabb(
      latCtx.active ? expandAabbXForScale(item.aabb, itemScaleX, MAX_FACILITY_HALF_X_M) : item.aabb,
      BVH_MASK_FACILITY | BVH_MASK_BELT,
      queryScratch,
    );
    const support =
      (isMultiLevelGroundStackKind(item.kindCode) ||
        item.kindCode === KIND_CODE.LogisticsDistributor) &&
      item.pos.z > GROUND_HEIGHT_EPS
        ? (rootSupportCache.get(item.srcSlot) ??
          findMergeStackSupport(targetStore, targetBvh, item, targetIncludes))
        : null;

    for (let q = 0; q < queryScratch.length; q += 1) {
      const tSlot = queryScratch[q]!;
      if (targetIncludes !== undefined && !targetIncludes(tSlot)) continue;
      const tId = targetStore.buildingId[tSlot] ?? 0;
      const tKind = targetStore.kind[tSlot] ?? 0;

      if (tKind === KIND_CODE.ConveyorBelt) {
        const tBeltPos: Vector3 = {
          x: targetStore.posX[tSlot] ?? 0,
          y: targetStore.posY[tSlot] ?? 0,
          z: targetStore.posZ[tSlot] ?? 0,
        };
        let tBeltOutPos: Vector3 | null = null;
        const tOutSlot = targetStore.beltOutSlot[tSlot] ?? -1;
        if (tOutSlot >= 0 && (targetIncludes === undefined || targetIncludes(tOutSlot))) {
          tBeltOutPos = {
            x: targetStore.posX[tOutSlot] ?? 0,
            y: targetStore.posY[tOutSlot] ?? 0,
            z: targetStore.posZ[tOutSlot] ?? 0,
          };
        }

        // Source addon straddling target belt
        if (
          (item.kindCode === KIND_CODE.TrafficMonitor ||
            item.kindCode === KIND_CODE.SprayCoater ||
            isAmmoTurretKindCode(item.kindCode)) &&
          addonPassesBeltPose(item.pos, item.yaw, item.kindCode, tBeltPos, tBeltOutPos)
        ) {
          continue;
        }

        // Port conflict check if target belt enters an already-occupied port of source facility or approaches a free port
        const srcPortPool = getPortPoolForKind(sourceStore, item.kindCode);
        if (srcPortPool !== null) {
          let beltDirWorld: Vector3 | null = null;
          if (tBeltOutPos !== null) {
            const d = vec3Sub(toMetres(tBeltOutPos), toMetres(tBeltPos));
            const len = Math.hypot(d.x, d.y, d.z);
            if (len > 1e-6) beltDirWorld = { x: d.x / len, y: d.y / len, z: d.z / len };
          }
          let beltInDirWorld: Vector3 | null = null;
          const tMainIn = resolveMainInputSlot(targetStore, tSlot, targetIncludes);
          if (tMainIn >= 0) {
            const tInPos: Vector3 = {
              x: targetStore.posX[tMainIn] ?? 0,
              y: targetStore.posY[tMainIn] ?? 0,
              z: targetStore.posZ[tMainIn] ?? 0,
            };
            const d = vec3Sub(toMetres(tBeltPos), toMetres(tInPos));
            const len = Math.hypot(d.x, d.y, d.z);
            if (len > 1e-6) beltInDirWorld = { x: d.x / len, y: d.y / len, z: d.z / len };
          }
          const portMatch = matchBeltToFacilityPort(
            item.itemId,
            item.kindCode,
            item.variant,
            item.pos,
            item.yaw,
            tBeltPos,
            beltDirWorld,
            beltInDirWorld,
          );
          if (portMatch !== null) {
            const sPIdx = sourceStore.sparseIndex[item.srcSlot] ?? -1;
            const off = sPIdx * srcPortPool.stride + portMatch.portIndex;
            const pBelt = sPIdx >= 0 ? (srcPortPool.portBeltSlots[off] ?? -1) : -1;
            const srcPortOccupied =
              sPIdx >= 0 &&
              (srcPortPool.portDirs[off] ?? 0) !== PORT_DIR.None &&
              pBelt >= 0 &&
              (srcIncludes === undefined || srcIncludes(pBelt));
            if (srcPortOccupied) {
              pushMergeDiag(
                out,
                DiagnosticCode.PORT_OCCUPIED,
                [portRef(item.srcId, portMatch.portIndex)],
                [buildingRef(tId)],
              );
              continue;
            }
            if (portMatch.directionConflict) {
              pushMergeDiag(
                out,
                DiagnosticCode.PORT_CONFLICT,
                [portRef(item.srcId, portMatch.portIndex)],
                [buildingRef(tId)],
              );
              continue;
            }
          }
        }

        const tbm = toMetres(tBeltPos);
        const sy = tbm.y + BELT_COLLIDER_OFFSET_Y;
        const pairScaleX = latCtx.active
          ? Math.min(itemScaleX, getSlotScaleX(targetStore, tSlot, latCtx))
          : 1;
        const deltaSx =
          pairScaleX === 1 ? 0 : -(tBeltPos.x - item.pos.x) * GRID_METRES * (1 - pairScaleX);
        let hit = false;
        for (let oi = 0; oi < item.obbs.length; oi += 1) {
          if (
            sphereIntersectsObb(tbm.x, sy, tbm.z, BELT_COLLIDER_RADIUS, item.obbs[oi]!, deltaSx)
          ) {
            hit = true;
            break;
          }
        }
        if (hit) {
          pushMergeDiag(out, DiagnosticCode.COLLIDE, [buildingRef(item.srcId)], [buildingRef(tId)]);
        }
        continue;
      }

      if (support !== null && support.targetSlot === tSlot) {
        continue;
      }

      // Check source facility slots against target sorters (`SLOT_OCCUPIED`)
      const srcSlotPool = getSlotPoolForKind(sourceStore, item.kindCode);
      if (srcSlotPool !== null && item.kindCode !== KIND_CODE.Lab) {
        // Handled per-source sorter above when pasting sorters; target sorters could also conflict when pasting a facility over an existing free sorter
      }

      const tObbs = targetBvh.getObbs(tId, tSlot);
      const pairScaleX = latCtx.active
        ? Math.min(itemScaleX, getSlotScaleX(targetStore, tSlot, latCtx))
        : 1;
      const deltaCx =
        pairScaleX === 1
          ? 0
          : -((targetStore.posX[tSlot] ?? 0) - item.pos.x) * GRID_METRES * (1 - pairScaleX);
      let hit = false;
      for (let oi = 0; oi < item.obbs.length && !hit; oi += 1) {
        for (let oj = 0; oj < tObbs.length; oj += 1) {
          if (obbIntersectsObb(item.obbs[oi]!, tObbs[oj]!, deltaCx)) {
            hit = true;
            break;
          }
        }
      }
      if (hit) {
        pushMergeDiag(out, DiagnosticCode.COLLIDE, [buildingRef(item.srcId)], [buildingRef(tId)]);
      }
    }
  }

  // 4. Cross-factory pairwise spacing rules (source vs target) & EJECTOR_BLOCKED
  const srcSpacingBuckets: SpacingEntry[][] = SPACING_RULE_GROUPS.map(() => []);
  let hasAnySrcSpacing = false;
  for (let i = 0; i < srcItems.length; i += 1) {
    const si = srcItems[i]!;
    const sScaleX = latCtx.active ? latCtx.scaleXAtY(si.pos.y) : 1;
    for (let g = 0; g < SPACING_RULE_GROUPS.length; g += 1) {
      if (SPACING_RULE_GROUPS[g]!.matches(si.kindCode, si.itemId)) {
        hasAnySrcSpacing = true;
        srcSpacingBuckets[g]!.push({
          id: si.srcId,
          kindCode: si.kindCode,
          x: si.pos.x,
          y: si.pos.y,
          z: si.pos.z,
          scaleX: sScaleX,
        });
      }
    }
  }
  const srcEjectors = srcSpacingBuckets[EJECTOR_SPACING_GROUP_INDEX]!;
  const tgtEjectors: SpacingEntry[] = [];
  let cachedFilteredTargetSlots: number[] | null = null;
  const getFilteredTargetSlots = (): number[] => {
    cachedFilteredTargetSlots ??= targetBinding.collectSlots();
    return cachedFilteredTargetSlots;
  };
  const tgtSpacingBuckets: SpacingEntry[][] = SPACING_RULE_GROUPS.map(() => []);

  if (targetAux !== null) {
    // Fast path for unfiltered target factory: touch ONLY cached slots belonging to active spacing
    // rule groups or EM Rail Ejectors instead of scanning all N target buildings.
    const tgtEjectorSlots = targetAux.spacingSlotsByGroup[EJECTOR_SPACING_GROUP_INDEX]!;
    for (let ti = 0; ti < tgtEjectorSlots.length; ti += 1) {
      const tSlot = tgtEjectorSlots[ti]!;
      const entry: SpacingEntry = {
        id: targetStore.buildingId[tSlot] ?? 0,
        kindCode: KIND_CODE.EMRailEjector,
        x: targetStore.posX[tSlot] ?? 0,
        y: targetStore.posY[tSlot] ?? 0,
        z: targetStore.posZ[tSlot] ?? 0,
        scaleX: getSlotScaleX(targetStore, tSlot, latCtx),
      };
      tgtEjectors.push(entry);
      if (srcEjectors.length > 0) {
        tgtSpacingBuckets[EJECTOR_SPACING_GROUP_INDEX]!.push(entry);
      }
    }
    if (hasAnySrcSpacing) {
      for (let g = 0; g < SPACING_RULE_GROUPS.length; g += 1) {
        if (g === EJECTOR_SPACING_GROUP_INDEX || srcSpacingBuckets[g]!.length === 0) continue;
        const groupSlots = targetAux.spacingSlotsByGroup[g]!;
        const bucket = tgtSpacingBuckets[g]!;
        for (let ti = 0; ti < groupSlots.length; ti += 1) {
          const tSlot = groupSlots[ti]!;
          bucket.push({
            id: targetStore.buildingId[tSlot] ?? 0,
            kindCode: targetStore.kind[tSlot] ?? 0,
            x: targetStore.posX[tSlot] ?? 0,
            y: targetStore.posY[tSlot] ?? 0,
            z: targetStore.posZ[tSlot] ?? 0,
            scaleX: getSlotScaleX(targetStore, tSlot, latCtx),
          });
        }
      }
    }
  } else {
    const targetSlots = getFilteredTargetSlots();
    for (let ti = 0; ti < targetSlots.length; ti += 1) {
      const tSlot = targetSlots[ti]!;
      const tKind = targetStore.kind[tSlot] ?? 0;
      const tItemId = targetStore.itemId[tSlot] ?? 0;
      let tScaleX: number | undefined;
      if (tKind === KIND_CODE.EMRailEjector) {
        tScaleX = getSlotScaleX(targetStore, tSlot, latCtx);
        const entry: SpacingEntry = {
          id: targetStore.buildingId[tSlot] ?? 0,
          kindCode: tKind,
          x: targetStore.posX[tSlot] ?? 0,
          y: targetStore.posY[tSlot] ?? 0,
          z: targetStore.posZ[tSlot] ?? 0,
          scaleX: tScaleX,
        };
        tgtEjectors.push(entry);
        if (srcEjectors.length > 0) {
          tgtSpacingBuckets[EJECTOR_SPACING_GROUP_INDEX]!.push(entry);
        }
        continue;
      }
      if (!hasAnySrcSpacing) continue;
      for (let g = 0; g < SPACING_RULE_GROUPS.length; g += 1) {
        if (g === EJECTOR_SPACING_GROUP_INDEX || srcSpacingBuckets[g]!.length === 0) continue;
        if (SPACING_RULE_GROUPS[g]!.matches(tKind, tItemId)) {
          if (tScaleX === undefined) {
            tScaleX = getSlotScaleX(targetStore, tSlot, latCtx);
          }
          tgtSpacingBuckets[g]!.push({
            id: targetStore.buildingId[tSlot] ?? 0,
            kindCode: tKind,
            x: targetStore.posX[tSlot] ?? 0,
            y: targetStore.posY[tSlot] ?? 0,
            z: targetStore.posZ[tSlot] ?? 0,
            scaleX: tScaleX,
          });
        }
      }
    }
  }

  if (hasAnySrcSpacing) {
    for (let g = 0; g < SPACING_RULE_GROUPS.length; g += 1) {
      runCrossSpacingDiagnostics(
        SPACING_RULE_GROUPS[g]!,
        srcSpacingBuckets[g]!,
        tgtSpacingBuckets[g]!,
        latCtx.active,
        out,
      );
    }

    const srcShields = srcSpacingBuckets[SHIELD_SPACING_GROUP_INDEX]!;
    if (srcShields.length > 0) {
      const tgtShieldCount = tgtSpacingBuckets[SHIELD_SPACING_GROUP_INDEX]!.length;
      if (tgtShieldCount + srcShields.length > MAX_SHIELD_GENERATORS) {
        const startIdx = Math.max(0, MAX_SHIELD_GENERATORS - tgtShieldCount);
        for (let i = startIdx; i < srcShields.length; i += 1) {
          pushMergeDiag(out, DiagnosticCode.EXCEEDED_MAXIMUM, [buildingRef(srcShields[i]!.id)], []);
        }
      }
    }
  }

  // 4a-bis. EXCEEDED_MAXIMUM for HoloBeacon (planet cap = 256)
  if (sourceStore.holoBeaconPool.count > 0) {
    const srcBeaconIds: number[] = [];
    for (let i = 0; i < srcItems.length; i += 1) {
      const si = srcItems[i]!;
      if (si.kindCode === KIND_CODE.HoloBeacon) {
        srcBeaconIds.push(si.srcId);
      }
    }
    if (srcBeaconIds.length > 0) {
      let tgtBeaconCount = 0;
      if (targetAux !== null) {
        tgtBeaconCount = targetAux.holoBeaconCount;
      } else if (targetStore.holoBeaconPool.count > 0) {
        const targetSlots = getFilteredTargetSlots();
        for (let i = 0; i < targetSlots.length; i += 1) {
          const tSlot = targetSlots[i]!;
          if ((targetStore.kind[tSlot] ?? 0) === KIND_CODE.HoloBeacon) {
            tgtBeaconCount += 1;
          }
        }
      }
      if (tgtBeaconCount + srcBeaconIds.length > MAX_HOLO_BEACONS) {
        const startIdx = Math.max(0, MAX_HOLO_BEACONS - tgtBeaconCount);
        for (let i = startIdx; i < srcBeaconIds.length; i += 1) {
          pushMergeDiag(out, DiagnosticCode.EXCEEDED_MAXIMUM, [buildingRef(srcBeaconIds[i]!)], []);
        }
      }
    }
  }

  // 4b. EJECTOR_BLOCKED (source-vs-source if z shifted, source ejector vs target blocker, source blocker vs target ejector)
  if ((zShift !== 0 && srcEjectors.length > 0) || tgtEjectors.length > 0) {
    const srcBlockers: EjectorBlockerEntry[] = [];
    for (let i = 0; i < srcItems.length; i += 1) {
      const si = srcItems[i]!;
      const blocker = createEjectorBlockerEntry(
        si.srcId,
        si.itemId,
        si.kindCode,
        si.variant,
        si.pos.x,
        si.pos.y,
        si.pos.z,
        si.yaw,
        latCtx,
      );
      if (blocker !== null) {
        srcBlockers.push(blocker);
      }
    }
    if (zShift !== 0 && srcEjectors.length > 0) {
      runEjectorBlockedDiagnostics(
        srcEjectors,
        srcBlockers,
        latCtx.active,
        (ejectorId, blockerId) => {
          pushMergeDiag(
            out,
            DiagnosticCode.EJECTOR_BLOCKED,
            [buildingRef(ejectorId), buildingRef(blockerId)],
            [],
          );
        },
      );
    }
    if (tgtEjectors.length > 0) {
      runEjectorBlockedDiagnostics(
        tgtEjectors,
        srcBlockers,
        latCtx.active,
        (ejectorId, blockerId) => {
          pushMergeDiag(
            out,
            DiagnosticCode.EJECTOR_BLOCKED,
            [buildingRef(blockerId)],
            [buildingRef(ejectorId)],
          );
        },
      );
    }
  }
  if (srcEjectors.length > 0 && targetStore.count > 0) {
    const tgtBlockers: EjectorBlockerEntry[] = [];
    if (targetAux !== null) {
      for (let tSlot = 0; tSlot < targetStore.count; tSlot += 1) {
        const blocker = createEjectorBlockerEntry(
          targetStore.buildingId[tSlot] ?? 0,
          targetStore.itemId[tSlot] ?? 0,
          targetStore.kind[tSlot] ?? 0,
          targetStore.variant[tSlot] ?? 0,
          targetStore.posX[tSlot] ?? 0,
          targetStore.posY[tSlot] ?? 0,
          targetStore.posZ[tSlot] ?? 0,
          targetStore.yaw[tSlot] ?? 0,
          latCtx,
        );
        if (blocker !== null) {
          tgtBlockers.push(blocker);
        }
      }
    } else {
      const targetSlots = getFilteredTargetSlots();
      for (let ti = 0; ti < targetSlots.length; ti += 1) {
        const tSlot = targetSlots[ti]!;
        const blocker = createEjectorBlockerEntry(
          targetStore.buildingId[tSlot] ?? 0,
          targetStore.itemId[tSlot] ?? 0,
          targetStore.kind[tSlot] ?? 0,
          targetStore.variant[tSlot] ?? 0,
          targetStore.posX[tSlot] ?? 0,
          targetStore.posY[tSlot] ?? 0,
          targetStore.posZ[tSlot] ?? 0,
          targetStore.yaw[tSlot] ?? 0,
          latCtx,
        );
        if (blocker !== null) {
          tgtBlockers.push(blocker);
        }
      }
    }
    runEjectorBlockedDiagnostics(
      srcEjectors,
      tgtBlockers,
      latCtx.active,
      (ejectorId, blockerId) => {
        pushMergeDiag(
          out,
          DiagnosticCode.EJECTOR_BLOCKED,
          [buildingRef(ejectorId)],
          [buildingRef(blockerId)],
        );
      },
    );
  }

  // 5. Unified BELT_OVERLAP (BVH-localized target candidates + transformed source, skipping target-target)
  let hasSourceBelt = false;
  const candidateTargetSlots = new Set<number>();
  for (let i = 0; i < srcItems.length; i += 1) {
    const item = srcItems[i]!;
    if (item.kindCode !== KIND_CODE.ConveyorBelt) continue;
    hasSourceBelt = true;
    const bm = toMetres(item.pos);
    const margin = 1.5;
    targetBvh.queryAabb(
      {
        minX: bm.x - margin,
        minY: bm.y - margin,
        minZ: bm.z - margin,
        maxX: bm.x + margin,
        maxY: bm.y + margin,
        maxZ: bm.z + margin,
      },
      BVH_MASK_BELT,
      queryScratch,
    );
    for (let q = 0; q < queryScratch.length; q += 1) {
      const tSlot = queryScratch[q]!;
      if (targetIncludes !== undefined && !targetIncludes(tSlot)) continue;
      if (!candidateTargetSlots.has(tSlot)) {
        candidateTargetSlots.add(tSlot);
        const outSlot = targetStore.beltOutSlot[tSlot] ?? -1;
        if (outSlot >= 0 && (targetIncludes === undefined || targetIncludes(outSlot))) {
          candidateTargetSlots.add(outSlot);
        }
        const mainIn = resolveMainInputSlot(targetStore, tSlot, targetIncludes);
        if (mainIn >= 0) {
          candidateTargetSlots.add(mainIn);
        }
      }
    }
  }
  // Source-belt guard: if `source` has no conveyor belts, no cross-factory or source-internal
  // BELT_OVERLAP can occur (target-target overlaps are skipped), so bypass record collection entirely.
  if (hasSourceBelt) {
    const sourceRecords = collectOverlapRecords(sourceBinding, "source", transform);
    const targetRecords = collectOverlapRecordsForSlots(
      targetBinding,
      "target",
      Array.from(candidateTargetSlots),
    );
    const allRecords: BeltRecord[] = targetRecords.concat(sourceRecords);
    const overlapPairs = findBeltOverlapPairs(allRecords, true, latCtx);
    for (let i = 0; i < overlapPairs.length; i += 1) {
      const pair = overlapPairs[i]!;
      const sRefs: DiagnosticRef[] = [];
      const tRefs: DiagnosticRef[] = [];
      if (pair.a.side === "source") sRefs.push(buildingRef(pair.a.id));
      else tRefs.push(buildingRef(pair.a.id));
      if (pair.b.side === "source") sRefs.push(buildingRef(pair.b.id));
      else tRefs.push(buildingRef(pair.b.id));
      pushMergeDiag(out, DiagnosticCode.BELT_OVERLAP, sRefs, tRefs);
    }
  }

  return Object.freeze(out);
}

export { DiagnosticCode, getPortPosesWorld };
