/**
 * Unified spherical DSP blueprint-paste diagnostics engine (`diagnoseFactory` and `diagnoseMerge`).
 *
 * Architecture & performance design:
 * - Two entry points, one unified planetary rule set:
 *   - `diagnoseFactory` validates a `Factory` or `FactoryView` directly at its real planetary
 *     coordinates `(x_eq, y_lat, z)` using 3D `toWorld()` spherical geometry for bounds,
 *     ground/depot/stack limits, sorter reach/skew, OBB/sphere collisions (via `FactoryBvh`),
 *     pairwise minimum-spacing rules, planet caps (80 shields, 256 holo beacons), and 3D
 *     `BELT_OVERLAP`.
 *   - `diagnoseMerge` evaluates placing a transformed `source` view onto `target` (which may be
 *     an empty `Factory` for standalone cross-latitude compatibility checks) without mutating
 *     either store. Automatically rescales single-band sources onto the destination band,
 *     enforces native `SnapTropic` rules for multi-band sources, and checks cross-factory
 *     ejector muzzle blockers (`EJECTOR_BLOCKED`).
 * - All spatial hashes (`FactoryBvh`, spacing, ejector blockers, belt overlap) index 3D
 *   `toWorld()` metre coordinates directly, handling `0 / 1000` longitude wraparound and
 *   cross-pole spacing/coverage natively via 3D spherical chord distances.
 */
import {
  addonPass2ExemptsBeltPose,
  addonPassesBeltPose,
  addonPassesBeltWorld,
} from "../analysis/addons.js";
import { resolveMainInputSlot } from "../analysis/belt-inputs.js";
import { getStackJointLocal } from "../buildings/stacking.js";
import {
  BUILDING_SPECS,
  type BuildingItemId,
  SPLITTER_MODEL_PORTS,
  type SplitterModelIndex,
} from "../catalog.js";
import {
  type Diagnostic,
  DiagnosticCode,
  type DiagnosticRef,
  type FactoryMergeOptions,
  type FactoryView,
  type MergeDiagnostic,
} from "../contracts.js";
import { FactoryError, FactoryErrorCode } from "../engine/error.js";
import {
  type FactoryStore,
  getPortPoolForKind,
  getSlotPoolForKind,
  isAmmoTurretKindCode,
  KIND_CODE,
  SLOT_DIR,
  SORTER_TARGET_KIND,
  slotOf,
  subscribeCommit,
} from "../engine/factory-store.js";
import {
  type ResolvedMergeTransform,
  resolvePlanetMergeTransform,
  snapTransformedSorterPose,
  type TransformedSorterBeltHost,
  type TransformedSorterSlotHost,
  transformGridPoint,
  transformLocalQuat,
  transformScalarYaw,
} from "../engine/merge.js";
import { type FactoryViewBinding, requireFactoryViewBinding } from "../engine/view.js";
import {
  clampZoneIndexForY,
  EQUATORIAL_GRIDS,
  isBuildableY,
  isPoleY,
  isTwoZoneTropicCompatible,
  localOffsetToWorld,
  PLANET_ZONES,
  TROPIC_OFFSET_EQ_EPSILON,
  wrapLongitude,
} from "../math/planet.js";
import {
  LAYER_METRES,
  type Quaternion,
  SURFACE_RADIUS,
  toWorld,
  type Vector3,
  vec3DistanceSq,
  vec3Normalize,
  vec3Sub,
} from "../math/vec3.js";
import {
  collectOverlapRecords,
  collectOverlapRecordsForSlots,
  findBeltOverlapPairs,
  findLocalBeltOverlaps,
  findSingleFactoryBeltOverlaps,
} from "./belt-overlap.js";
import { BVH_MASK_BELT, BVH_MASK_FACILITY, BVH_MASK_SORTER, getSyncedFactoryBvh } from "./bvh.js";
import {
  type Aabb3,
  BELT_COLLIDER_OFFSET_Y,
  BELT_COLLIDER_RADIUS,
  beltColliderIntersectsObbs,
  buildBuildingObbs,
  buildBuildingObbsForSlot,
  capsuleIntersectsObb,
  checkSorterGeometry,
  createBeltColliderShape,
  fillBeltCollider,
  fillObbsAabb,
  fillSlotPosesWorldPacked,
  type MutableAabb3,
  matchBeltToFacilityPort,
  type ObbBox,
  obbIntersectsObb,
  obbToAabb,
  sphereIntersectsObb,
  unionAabb,
} from "./narrow-phase.js";
import {
  buildTargetSorterDedupIndex,
  type CachedSorterDedupIndex,
  computeSorterDedupVectorWorld,
  findMergeSorterOverlaps,
  findSingleFactorySorterOverlaps,
  probeTargetSorterDedupIndex,
  SORTER_DEDUP_BUCKET_EDGE,
  SORTER_DEDUP_CELL_M,
  type SorterOverlapEntry,
  sorterDedupCellKey,
} from "./sorter-overlap.js";

const SLOT_POSE_PACKED_SCRATCH = new Float64Array(12 * 6);
const SLOT_OCCUPIED_QUERY_PAD_M = 5.0;

const BELT_SHAPE_SCRATCH = createBeltColliderShape();

function fillBeltSphereAabb(beltWorld: Vector3, radius: number, out: MutableAabb3): void {
  const mag = Math.hypot(beltWorld.x, beltWorld.y, beltWorld.z);
  const invMag = mag > 0 ? 1 / mag : 0;
  const sx = beltWorld.x + beltWorld.x * invMag * BELT_COLLIDER_OFFSET_Y;
  const sy = beltWorld.y + beltWorld.y * invMag * BELT_COLLIDER_OFFSET_Y;
  const sz = beltWorld.z + beltWorld.z * invMag * BELT_COLLIDER_OFFSET_Y;
  out.minX = sx - radius;
  out.minY = sy - radius;
  out.minZ = sz - radius;
  out.maxX = sx + radius;
  out.maxY = sy + radius;
  out.maxZ = sz + radius;
}

function fillBeltColliderForSlot(
  store: FactoryStore,
  beltSlot: number,
  beltWorld: Vector3,
  includesSlot?: (slot: number) => boolean,
): void {
  const inSlot = resolveMainInputSlot(store, beltSlot, includesSlot);
  const rawOutSlot = store.beltOutSlot[beltSlot] ?? -1;
  const outSlot =
    rawOutSlot >= 0 && (includesSlot === undefined || includesSlot(rawOutSlot)) ? rawOutSlot : -1;
  const inW =
    inSlot >= 0
      ? toWorld({
          x: store.posX[inSlot] ?? 0,
          y: store.posY[inSlot] ?? 0,
          z: store.posZ[inSlot] ?? 0,
        })
      : null;
  const outW =
    outSlot >= 0
      ? toWorld({
          x: store.posX[outSlot] ?? 0,
          y: store.posY[outSlot] ?? 0,
          z: store.posZ[outSlot] ?? 0,
        })
      : null;
  fillBeltCollider(beltWorld, inW, outW, BELT_SHAPE_SCRATCH);
}

/**
 * Checks whether a store-backed belt collides with `obbs` under DSP's two-pass rule.
 *
 * Why: Pass 1 tests the raw sphere first and only computes the Pass 2 capsule when a sphere hit
 * actually occurs, keeping the common non-colliding path fast and avoiding outer-corner false
 * positives.
 */
function beltSlotCollidesWithObbs(
  store: FactoryStore,
  beltSlot: number,
  beltWorld: Vector3,
  obbs: readonly ObbBox[],
  includesSlot?: (slot: number) => boolean,
): boolean {
  const mag = Math.hypot(beltWorld.x, beltWorld.y, beltWorld.z);
  const invMag = mag > 0 ? 1 / mag : 0;
  const sx = beltWorld.x + beltWorld.x * invMag * BELT_COLLIDER_OFFSET_Y;
  const sy = beltWorld.y + beltWorld.y * invMag * BELT_COLLIDER_OFFSET_Y;
  const sz = beltWorld.z + beltWorld.z * invMag * BELT_COLLIDER_OFFSET_Y;
  let sphereHit = false;
  for (let oi = 0; oi < obbs.length; oi += 1) {
    if (sphereIntersectsObb(sx, sy, sz, BELT_COLLIDER_RADIUS, obbs[oi]!)) {
      sphereHit = true;
      break;
    }
  }
  if (!sphereHit) return false;
  fillBeltColliderForSlot(store, beltSlot, beltWorld, includesSlot);
  if (!BELT_SHAPE_SCRATCH.isCapsule) return true;
  for (let oi = 0; oi < obbs.length; oi += 1) {
    if (
      capsuleIntersectsObb(
        BELT_SHAPE_SCRATCH.ax,
        BELT_SHAPE_SCRATCH.ay,
        BELT_SHAPE_SCRATCH.az,
        BELT_SHAPE_SCRATCH.bx,
        BELT_SHAPE_SCRATCH.by,
        BELT_SHAPE_SCRATCH.bz,
        BELT_COLLIDER_RADIUS,
        obbs[oi]!,
      )
    ) {
      return true;
    }
  }
  return false;
}

// DSP BuildTool_BlueprintPaste.CheckBuildConditions: rejects planet-center degeneracy (r < 1 m) and
// altitudes above 264.5 m (buildMaxHeight 64 + 0.5 + realRadius 200). No -0.1 lower bound exists
// in blueprint paste.
const MIN_BUILD_RADIUS_M = 1.0;
const MAX_BUILD_RADIUS_M = 264.5;
// DSP BuildTool_BlueprintPaste.CheckBuildConditions allows 0.5 m land tolerance on flat terrain (0.375 layers).
const GROUND_HEIGHT_TOLERANCE = 0.5 / LAYER_METRES;

function isOutOfBuildHeight(z: number): boolean {
  const r = SURFACE_RADIUS + z * LAYER_METRES;
  return r < MIN_BUILD_RADIUS_M || r > MAX_BUILD_RADIUS_M;
}
const SORTER_BELT_MAX_DIST_SQ = 5;
const SORTER_SLOT_COINCIDE_WORLD_SQ = 1e-4;
const STACK_JOINT_WORLD_SQ = 1e-4;
const PLS_PLS_MIN_DIST_SQ = 225; // 15.0 m squared
const ADVANCED_MINER_PLS_MIN_DIST_SQ = 625; // 25.0 m squared
const ILS_MIN_DIST_SQ = 841; // 29.0 m squared
const POWER_NODE_MIN_DIST_SQ = 12.25; // 3.5 m squared
const WIND_MIN_DIST_SQ = 110.25; // 10.5 m squared
const GEOTHERMAL_MIN_DIST_SQ = 144; // 12.0 m squared
const EJECTOR_MIN_DIST_SQ = 112.36001; // 10.6 m squared
const PLASMA_MIN_DIST_SQ = 110.25; // 10.5 m squared
const SHIELD_MIN_DIST_SQ = 1296; // 36.0 m squared
const BATTLE_BASE_MIN_DIST_SQ = 100; // 10.0 m squared
const MAX_SHIELD_GENERATORS = 80;
const MAX_HOLO_BEACONS = 256;
const EJECTOR_BLOCK_MIN_TOP_HEIGHT_M = 4.9;
const EJECTOR_BLOCK_BASE_RADIUS_M = 7.2;
const EJECTOR_BLOCK_ADVANCED_MINER_RADIUS_M = 14.6;
const ADVANCED_MINER_BLOCK_OFFSET_LOCAL: Vector3 = { x: 0, y: 0, z: -10 };

interface SpacingEntry {
  readonly id: number;
  readonly kindCode: number;
  readonly worldPos: Vector3;
}

interface EjectorBlockerEntry {
  readonly id: number;
  readonly centerWorld: Vector3;
  readonly radius: number;
  readonly radiusSq: number;
}

interface SpacingRuleGroup {
  readonly maxRadiusMetres: number;
  matches(kindCode: number, itemId: number): boolean;
  skipIncoming?(kindCode: number): boolean;
  evaluatePair(
    kindA: number,
    kindB: number,
  ): { readonly code: DiagnosticCode; readonly minDistSq: number } | null;
}

// Indices into SPACING_RULE_GROUPS for rules that also feed ejector-blocker and planet-cap passes.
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
      // DSP allows two Advanced Mining Machines to overlap their spacing radii; only miner-to-station is checked.
      if (aMiner && bMiner) return null;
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
    matches(_kindCode: number, itemId: number): boolean {
      return BUILDING_SPECS[itemId as BuildingItemId]?.isPowerNode === true;
    },
    skipIncoming(kindCode: number): boolean {
      // DSP BuildTool_BlueprintPaste.CheckBuildConditions skips incoming Accumulators in the power spacing pass.
      return kindCode === KIND_CODE.Accumulator;
    },
    evaluatePair(kindA: number, kindB: number) {
      // Accumulators do not conflict with each other, but DSP still checks non-accumulator power
      // nodes against accumulators (BuildTool_BlueprintPaste.CheckBuildConditions).
      if (kindA === KIND_CODE.Accumulator && kindB === KIND_CODE.Accumulator) return null;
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
      // Long-range PlasmaTurret pairs are exempt; PLASMA_TOO_CLOSE applies only when an SRPlasmaTurret is involved.
      if (kindA === KIND_CODE.PlasmaTurret && kindB === KIND_CODE.PlasmaTurret) return null;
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

const CELL3D_BIAS = 0x10000;
const CELL3D_STRIDE = 0x20000;
type CellKey3D = number | string;

function packCell3D(cx: number, cy: number, cz: number): CellKey3D {
  if (
    cx >= -CELL3D_BIAS &&
    cx < CELL3D_BIAS &&
    cy >= -CELL3D_BIAS &&
    cy < CELL3D_BIAS &&
    cz >= -CELL3D_BIAS &&
    cz < CELL3D_BIAS
  ) {
    return (
      ((cx + CELL3D_BIAS) * CELL3D_STRIDE + (cy + CELL3D_BIAS)) * CELL3D_STRIDE + (cz + CELL3D_BIAS)
    );
  }
  return `${cx},${cy},${cz}`;
}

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
  pos: Vector3,
  yaw: number,
  worldPos?: Vector3,
): EjectorBlockerEntry | null {
  if (kindCode === KIND_CODE.Sorter || kindCode === KIND_CODE.EMRailEjector) {
    return null;
  }
  // DSP BuildTool_BlueprintPaste.CheckBuildConditions measures pos.magnitude - realRadius (200) + cullingHeight > 4.9.
  const topHeightM =
    SURFACE_RADIUS -
    200 +
    pos.z * LAYER_METRES +
    getBuildingCullingHeight(itemId, kindCode, variant);
  if (topHeightM <= EJECTOR_BLOCK_MIN_TOP_HEIGHT_M) {
    return null;
  }
  if (kindCode === KIND_CODE.AdvancedMiningMachine) {
    const centerWorld = localOffsetToWorld(pos, yaw, ADVANCED_MINER_BLOCK_OFFSET_LOCAL);
    const radius = EJECTOR_BLOCK_ADVANCED_MINER_RADIUS_M;
    return { id, centerWorld, radius, radiusSq: radius * radius };
  }
  const ext = BUILDING_SPECS[itemId as BuildingItemId]?.buildColliderExt;
  const radius = EJECTOR_BLOCK_BASE_RADIUS_M + (ext !== undefined ? Math.hypot(ext.x, ext.z) : 0);
  return { id, centerWorld: worldPos ?? toWorld(pos), radius, radiusSq: radius * radius };
}

function buildSpacingGrid3D(
  entries: readonly SpacingEntry[],
  cellMetres: number,
): Map<CellKey3D, number[]> {
  const grid = new Map<CellKey3D, number[]>();
  for (let i = 0; i < entries.length; i += 1) {
    const w = entries[i]!.worldPos;
    const key = packCell3D(
      Math.floor(w.x / cellMetres),
      Math.floor(w.y / cellMetres),
      Math.floor(w.z / cellMetres),
    );
    let bucket = grid.get(key);
    if (bucket === undefined) {
      bucket = [i];
      grid.set(key, bucket);
    } else {
      bucket.push(i);
    }
  }
  return grid;
}

function buildBlockerGrid3D(
  entries: readonly EjectorBlockerEntry[],
  cellMetres: number,
): Map<CellKey3D, number[]> {
  const grid = new Map<CellKey3D, number[]>();
  for (let i = 0; i < entries.length; i += 1) {
    const w = entries[i]!.centerWorld;
    const key = packCell3D(
      Math.floor(w.x / cellMetres),
      Math.floor(w.y / cellMetres),
      Math.floor(w.z / cellMetres),
    );
    let bucket = grid.get(key);
    if (bucket === undefined) {
      bucket = [i];
      grid.set(key, bucket);
    } else {
      bucket.push(i);
    }
  }
  return grid;
}

function runEjectorBlockedDiagnostics(
  ejectors: readonly SpacingEntry[],
  blockers: readonly EjectorBlockerEntry[],
  onBlocked: (ejectorId: number, blockerId: number) => void,
): void {
  if (ejectors.length === 0 || blockers.length === 0) return;
  let maxRadiusM = 0;
  for (let i = 0; i < blockers.length; i += 1) {
    if (blockers[i]!.radius > maxRadiusM) maxRadiusM = blockers[i]!.radius;
  }
  const cellMetres = Math.max(8, Math.ceil(maxRadiusM) + 1);
  const grid = buildBlockerGrid3D(blockers, cellMetres);

  for (let i = 0; i < ejectors.length; i += 1) {
    const e = ejectors[i]!;
    const w = e.worldPos;
    const cx = Math.floor(w.x / cellMetres);
    const cy = Math.floor(w.y / cellMetres);
    const cz = Math.floor(w.z / cellMetres);
    for (let dx = -1; dx <= 1; dx += 1) {
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dz = -1; dz <= 1; dz += 1) {
          const bucket = grid.get(packCell3D(cx + dx, cy + dy, cz + dz));
          if (bucket === undefined) continue;
          for (let k = 0; k < bucket.length; k += 1) {
            const b = blockers[bucket[k]!]!;
            if (vec3DistanceSq(w, b.centerWorld) < b.radiusSq) {
              onBlocked(e.id, b.id);
            }
          }
        }
      }
    }
  }
}

function runSelfSpacingDiagnostics(
  group: SpacingRuleGroup,
  entries: readonly SpacingEntry[],
  diagnostics: Diagnostic[],
): void {
  if (entries.length < 2) return;
  const cellMetres = Math.max(4, Math.ceil(group.maxRadiusMetres) + 1);
  const grid = buildSpacingGrid3D(entries, cellMetres);

  for (let i = 0; i < entries.length; i += 1) {
    const a = entries[i]!;
    const w = a.worldPos;
    const cx = Math.floor(w.x / cellMetres);
    const cy = Math.floor(w.y / cellMetres);
    const cz = Math.floor(w.z / cellMetres);
    for (let dx = -1; dx <= 1; dx += 1) {
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dz = -1; dz <= 1; dz += 1) {
          const bucket = grid.get(packCell3D(cx + dx, cy + dy, cz + dz));
          if (bucket === undefined) continue;
          for (let k = 0; k < bucket.length; k += 1) {
            const j = bucket[k]!;
            if (j <= i) continue;
            const b = entries[j]!;
            const rule = group.evaluatePair(a.kindCode, b.kindCode);
            if (rule === null) continue;
            if (vec3DistanceSq(w, b.worldPos) < rule.minDistSq) {
              pushDiag(diagnostics, rule.code, [buildingRef(a.id), buildingRef(b.id)]);
            }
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
  out: MergeDiagnostic[],
): void {
  if (sourceEntries.length === 0 || targetEntries.length === 0) return;
  const cellMetres = Math.max(4, Math.ceil(group.maxRadiusMetres) + 1);
  const targetGrid = buildSpacingGrid3D(targetEntries, cellMetres);

  for (let i = 0; i < sourceEntries.length; i += 1) {
    const a = sourceEntries[i]!;
    if (group.skipIncoming?.(a.kindCode)) continue;
    const w = a.worldPos;
    const cx = Math.floor(w.x / cellMetres);
    const cy = Math.floor(w.y / cellMetres);
    const cz = Math.floor(w.z / cellMetres);
    for (let dx = -1; dx <= 1; dx += 1) {
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dz = -1; dz <= 1; dz += 1) {
          const bucket = targetGrid.get(packCell3D(cx + dx, cy + dy, cz + dz));
          if (bucket === undefined) continue;
          for (let k = 0; k < bucket.length; k += 1) {
            const b = targetEntries[bucket[k]!]!;
            const rule = group.evaluatePair(a.kindCode, b.kindCode);
            if (rule === null) continue;
            if (vec3DistanceSq(w, b.worldPos) < rule.minDistSq) {
              pushMergeDiag(out, rule.code, [buildingRef(a.id)], [buildingRef(b.id)]);
            }
          }
        }
      }
    }
  }
}

interface CachedSpacingGrid {
  readonly entries: readonly SpacingEntry[];
  readonly grid: Map<CellKey3D, number[]>;
  readonly cellMetres: number;
}

interface CachedBlockerGrid {
  readonly blockers: readonly EjectorBlockerEntry[];
  readonly grid: Map<CellKey3D, number[]>;
  readonly cellMetres: number;
}

// Keyed on geometryRevision because spacing groups, HoloBeacon count, and ejector blockers depend
// only on building geometry/kind/variant and are unaffected by in-place tier upgrades or topology-only edits.
interface StoreMergeAuxIndex {
  readonly geometryRevision: number;
  readonly spacingSlotsByGroup: readonly number[][];
  readonly spacingGridByGroup: (CachedSpacingGrid | undefined)[];
  blockerGrid: CachedBlockerGrid | undefined;
  sorterDedupIndex: CachedSorterDedupIndex | undefined;
  readonly slotPosesWorldCache: Map<number, Float64Array>;
  readonly holoBeaconCount: number;
}

const STORE_MERGE_AUX_CACHE = new WeakMap<FactoryStore, StoreMergeAuxIndex>();

function getSyncedStoreMergeAuxIndex(store: FactoryStore): StoreMergeAuxIndex {
  const cached = STORE_MERGE_AUX_CACHE.get(store);
  if (cached !== undefined && cached.geometryRevision === store.geometryRevision) {
    return cached;
  }
  const spacingSlotsByGroup: number[][] = SPACING_RULE_GROUPS.map(() => []);
  let holoBeaconCount = 0;
  for (let slot = 0; slot < store.count; slot += 1) {
    const kindCode = store.kind[slot] ?? 0;
    if (kindCode === KIND_CODE.Sorter) continue;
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
    spacingSlotsByGroup,
    spacingGridByGroup: new Array<CachedSpacingGrid | undefined>(SPACING_RULE_GROUPS.length),
    blockerGrid: undefined,
    sorterDedupIndex: undefined,
    slotPosesWorldCache: new Map<number, Float64Array>(),
    holoBeaconCount,
  };
  STORE_MERGE_AUX_CACHE.set(store, next);
  return next;
}

function getCachedTargetSorterDedupIndex(
  store: FactoryStore,
  aux: StoreMergeAuxIndex,
): CachedSorterDedupIndex {
  if (aux.sorterDedupIndex === undefined) {
    aux.sorterDedupIndex = buildTargetSorterDedupIndex(store);
  }
  return aux.sorterDedupIndex;
}

function getCachedTargetSlotPosesPacked(
  store: FactoryStore,
  aux: StoreMergeAuxIndex,
  tSlot: number,
  tItemId: number,
): Float64Array {
  let packed = aux.slotPosesWorldCache.get(tSlot);
  if (packed !== undefined) return packed;
  const spec = BUILDING_SPECS[tItemId as BuildingItemId];
  const len = spec.slotPoses.length;
  packed = new Float64Array(len * 6);
  fillSlotPosesWorldPacked(
    tItemId,
    store.posX[tSlot] ?? 0,
    store.posY[tSlot] ?? 0,
    store.posZ[tSlot] ?? 0,
    store.yaw[tSlot] ?? 0,
    packed,
  );
  aux.slotPosesWorldCache.set(tSlot, packed);
  return packed;
}

interface SourceSpanCacheEntry {
  readonly geometryRevision: number;
  readonly spanEq: number;
}
const SOURCE_SPAN_CACHE = new WeakMap<FactoryStore, SourceSpanCacheEntry>();

function getCachedSourceSpanEq(
  store: FactoryStore,
  isFiltered: boolean,
  srcItems: readonly SourceItem[],
): number {
  if (!isFiltered) {
    const cached = SOURCE_SPAN_CACHE.get(store);
    if (cached !== undefined && cached.geometryRevision === store.geometryRevision) {
      return cached.spanEq;
    }
  }
  const srcXs: number[] = [];
  for (let i = 0; i < srcItems.length; i += 1) {
    const item = srcItems[i]!;
    const srcY1 = store.posY[item.slot] ?? 0;
    if (!isPoleY(srcY1)) {
      srcXs.push(wrapLongitude(store.posX[item.slot] ?? 0));
    }
    if (item.kindCode === KIND_CODE.Sorter) {
      const srcY2 = store.endPosY[item.slot] ?? srcY1;
      if (!isPoleY(srcY2)) {
        srcXs.push(wrapLongitude(store.endPosX[item.slot] ?? 0));
      }
    }
  }
  let spanEq = 0;
  if (srcXs.length > 1) {
    srcXs.sort((a, b) => a - b);
    let maxGap = -1;
    for (let i = 0; i < srcXs.length; i += 1) {
      const next = i + 1 < srcXs.length ? srcXs[i + 1]! : srcXs[0]! + EQUATORIAL_GRIDS;
      if (next - srcXs[i]! > maxGap) maxGap = next - srcXs[i]!;
    }
    spanEq = EQUATORIAL_GRIDS - maxGap;
  }
  if (!isFiltered) {
    SOURCE_SPAN_CACHE.set(store, { geometryRevision: store.geometryRevision, spanEq });
  }
  return spanEq;
}

interface SourceSelfDiagCacheEntry {
  readonly key: string;
  readonly diags: readonly MergeDiagnostic[];
}
const SOURCE_SELF_DIAG_LRU = new WeakMap<FactoryStore, SourceSelfDiagCacheEntry[]>();

function lookupSourceSelfDiagCache(
  store: FactoryStore,
  key: string,
): readonly MergeDiagnostic[] | undefined {
  const list = SOURCE_SELF_DIAG_LRU.get(store);
  if (list === undefined) return undefined;
  for (let i = 0; i < list.length; i += 1) {
    if (list[i]!.key === key) {
      return list[i]!.diags;
    }
  }
  return undefined;
}

function storeSourceSelfDiagCache(
  store: FactoryStore,
  key: string,
  diags: readonly MergeDiagnostic[],
): void {
  let list = SOURCE_SELF_DIAG_LRU.get(store);
  if (list === undefined) {
    list = [];
    SOURCE_SELF_DIAG_LRU.set(store, list);
  }
  list.unshift({ key, diags });
  if (list.length > 4) list.length = 4;
}

function getCachedTargetSpacingGrid(
  store: FactoryStore,
  aux: StoreMergeAuxIndex,
  groupIndex: number,
): CachedSpacingGrid {
  const existing = aux.spacingGridByGroup[groupIndex];
  if (existing !== undefined) return existing;
  const slots = aux.spacingSlotsByGroup[groupIndex]!;
  const entries: SpacingEntry[] = new Array(slots.length);
  for (let k = 0; k < slots.length; k += 1) {
    const ts = slots[k]!;
    entries[k] = {
      id: store.buildingId[ts] ?? 0,
      kindCode: store.kind[ts] ?? 0,
      worldPos: toWorld({
        x: store.posX[ts] ?? 0,
        y: store.posY[ts] ?? 0,
        z: store.posZ[ts] ?? 0,
      }),
    };
  }
  const cellMetres = Math.max(4, Math.ceil(SPACING_RULE_GROUPS[groupIndex]!.maxRadiusMetres) + 1);
  const built: CachedSpacingGrid = {
    entries,
    grid: buildSpacingGrid3D(entries, cellMetres),
    cellMetres,
  };
  aux.spacingGridByGroup[groupIndex] = built;
  return built;
}

function getCachedTargetBlockerGrid(
  store: FactoryStore,
  aux: StoreMergeAuxIndex,
): CachedBlockerGrid {
  if (aux.blockerGrid !== undefined) return aux.blockerGrid;
  const blockers: EjectorBlockerEntry[] = [];
  let maxRadiusM = 0;
  for (let ts = 0; ts < store.count; ts += 1) {
    const b = createEjectorBlockerEntry(
      store.buildingId[ts] ?? 0,
      store.itemId[ts] ?? 0,
      store.kind[ts] ?? 0,
      store.variant[ts] ?? 0,
      {
        x: store.posX[ts] ?? 0,
        y: store.posY[ts] ?? 0,
        z: store.posZ[ts] ?? 0,
      },
      store.yaw[ts] ?? 0,
    );
    if (b !== null) {
      blockers.push(b);
      if (b.radius > maxRadiusM) maxRadiusM = b.radius;
    }
  }
  const cellMetres = Math.max(8, Math.ceil(maxRadiusM) + 1);
  const built: CachedBlockerGrid = {
    blockers,
    grid: buildBlockerGrid3D(blockers, cellMetres),
    cellMetres,
  };
  aux.blockerGrid = built;
  return built;
}

function runCrossSpacingWithGrid(
  group: SpacingRuleGroup,
  sourceEntries: readonly SpacingEntry[],
  targetEntries: readonly SpacingEntry[],
  targetGrid: Map<CellKey3D, number[]>,
  cellMetres: number,
  out: MergeDiagnostic[],
): void {
  if (sourceEntries.length === 0 || targetEntries.length === 0) return;
  for (let i = 0; i < sourceEntries.length; i += 1) {
    const a = sourceEntries[i]!;
    if (group.skipIncoming?.(a.kindCode)) continue;
    const w = a.worldPos;
    const cx = Math.floor(w.x / cellMetres);
    const cy = Math.floor(w.y / cellMetres);
    const cz = Math.floor(w.z / cellMetres);
    for (let dx = -1; dx <= 1; dx += 1) {
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dz = -1; dz <= 1; dz += 1) {
          const bucket = targetGrid.get(packCell3D(cx + dx, cy + dy, cz + dz));
          if (bucket === undefined) continue;
          for (let k = 0; k < bucket.length; k += 1) {
            const b = targetEntries[bucket[k]!]!;
            const rule = group.evaluatePair(a.kindCode, b.kindCode);
            if (rule === null) continue;
            if (vec3DistanceSq(w, b.worldPos) < rule.minDistSq) {
              pushMergeDiag(out, rule.code, [buildingRef(a.id)], [buildingRef(b.id)]);
            }
          }
        }
      }
    }
  }
}

function runEjectorBlockedWithGrid(
  ejectors: readonly SpacingEntry[],
  blockers: readonly EjectorBlockerEntry[],
  blockerGrid: Map<CellKey3D, number[]>,
  cellMetres: number,
  onBlocked: (ejectorId: number, blockerId: number) => void,
): void {
  if (ejectors.length === 0 || blockers.length === 0) return;
  for (let i = 0; i < ejectors.length; i += 1) {
    const e = ejectors[i]!;
    const w = e.worldPos;
    const cx = Math.floor(w.x / cellMetres);
    const cy = Math.floor(w.y / cellMetres);
    const cz = Math.floor(w.z / cellMetres);
    for (let dx = -1; dx <= 1; dx += 1) {
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dz = -1; dz <= 1; dz += 1) {
          const bucket = blockerGrid.get(packCell3D(cx + dx, cy + dy, cz + dz));
          if (bucket === undefined) continue;
          for (let k = 0; k < bucket.length; k += 1) {
            const b = blockers[bucket[k]!]!;
            if (vec3DistanceSq(w, b.centerWorld) < b.radiusSq) {
              onBlocked(e.id, b.id);
            }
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

function getStackAltitudeStepMetres(kindCode: number): number {
  if (
    kindCode === KIND_CODE.Lab ||
    kindCode === KIND_CODE.DepotMkII ||
    kindCode === KIND_CODE.StorageTank
  ) {
    return 4;
  }
  if (kindCode === KIND_CODE.DepotMkI || kindCode === KIND_CODE.Splitter) {
    return 2.666667;
  }
  return 0;
}

// Match DSP BuildTool_BlueprintPaste.CheckBuildConditions altitude-index limit while preserving link depth.
function exceedsStackLimit(kindCode: number, posZ: number, depth: number): boolean {
  const limit = getStackLimit(kindCode);
  if (limit <= 0) return false;
  const step = getStackAltitudeStepMetres(kindCode);
  if (step > 0 && Math.round((posZ * LAYER_METRES) / step) >= limit) {
    return true;
  }
  return depth > limit;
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
    (topKind === KIND_CODE.SprayCoater && bottomKind === KIND_CODE.SprayCoater) ||
    (topKind === KIND_CODE.LogisticsDistributor &&
      (bottomKind === KIND_CODE.DepotMkI || bottomKind === KIND_CODE.DepotMkII))
  );
}

// Mirrors DSP's BuildTool_BlueprintPaste.cs belt-to-facility collision exemption:
// a belt is exempt from colliding with a facility (or a Splitter's direct stack partner at 0/1 hop)
// when it connects to that facility port directly (0-hop) or via 1 or 2 hops along its outgoing
// or incoming belt chain.
function isBeltConnectedToFacilityWithin2Hops(
  store: FactoryStore,
  beltSlot: number,
  facSlot: number,
  includesSlot?: (slot: number) => boolean,
): boolean {
  const isSplitter = (store.kind[facSlot] ?? 0) === KIND_CODE.Splitter;
  let splitterTop = -1;
  let splitterBottom = -1;
  if (isSplitter) {
    const t = store.stackTopSlot[facSlot] ?? -1;
    if (t >= 0 && (includesSlot === undefined || includesSlot(t))) splitterTop = t;
    const b = store.stackBottomSlot[facSlot] ?? -1;
    if (b >= 0 && (includesSlot === undefined || includesSlot(b))) splitterBottom = b;
  }

  const isDirectlyOnFac = (bSlot: number, includeSplitterStack: boolean): boolean => {
    const bIdx = store.sparseIndex[bSlot] ?? -1;
    if (bIdx < 0) return false;
    const inFac = store.beltPool.inPortBuildingSlot[bIdx] ?? -1;
    const outFac = store.beltPool.outPortBuildingSlot[bIdx] ?? -1;
    if (
      (inFac === facSlot || outFac === facSlot) &&
      (includesSlot === undefined || includesSlot(facSlot))
    ) {
      return true;
    }
    if (includeSplitterStack) {
      if (splitterTop >= 0 && (inFac === splitterTop || outFac === splitterTop)) {
        return true;
      }
      if (splitterBottom >= 0 && (inFac === splitterBottom || outFac === splitterBottom)) {
        return true;
      }
    }
    return false;
  };

  if (isDirectlyOnFac(beltSlot, true)) return true;

  // Outgoing chain: 1-hop and 2-hop
  const out1 = store.beltOutSlot[beltSlot] ?? -1;
  if (out1 >= 0 && (includesSlot === undefined || includesSlot(out1))) {
    if (isDirectlyOnFac(out1, true)) return true;
    const out2 = store.beltOutSlot[out1] ?? -1;
    if (
      out2 >= 0 &&
      (includesSlot === undefined || includesSlot(out2)) &&
      isDirectlyOnFac(out2, false)
    ) {
      return true;
    }
  }

  // Incoming chain: 1-hop and 2-hop
  const bIdx = store.sparseIndex[beltSlot] ?? -1;
  if (bIdx >= 0) {
    const b3 = bIdx * 3;
    const inCount = store.beltPool.inBeltCount[bIdx] ?? 0;
    for (let i1 = 0; i1 < inCount; i1 += 1) {
      const in1 = store.beltPool.inBeltSlots[b3 + i1] ?? -1;
      if (in1 < 0 || (includesSlot !== undefined && !includesSlot(in1))) continue;
      if (isDirectlyOnFac(in1, true)) return true;
      const in1Idx = store.sparseIndex[in1] ?? -1;
      if (in1Idx >= 0) {
        const in1Base = in1Idx * 3;
        const in2Count = store.beltPool.inBeltCount[in1Idx] ?? 0;
        for (let i2 = 0; i2 < in2Count; i2 += 1) {
          const in2 = store.beltPool.inBeltSlots[in1Base + i2] ?? -1;
          if (in2 < 0 || (includesSlot !== undefined && !includesSlot(in2))) continue;
          if (isDirectlyOnFac(in2, false)) return true;
        }
      }
    }
  }

  return false;
}

function isBeltFacilityExempt(
  store: FactoryStore,
  beltSlot: number,
  facSlot: number,
  includesSlot?: (slot: number) => boolean,
): boolean {
  const facKind = store.kind[facSlot] ?? 0;
  if (
    facKind === KIND_CODE.TrafficMonitor ||
    facKind === KIND_CODE.SprayCoater ||
    isAmmoTurretKindCode(facKind)
  ) {
    if (addonPassesBeltWorld(store, facSlot, beltSlot, undefined, includesSlot)) {
      return true;
    }
    const facPos: Vector3 = {
      x: store.posX[facSlot] ?? 0,
      y: store.posY[facSlot] ?? 0,
      z: store.posZ[facSlot] ?? 0,
    };
    const beltW = toWorld({
      x: store.posX[beltSlot] ?? 0,
      y: store.posY[beltSlot] ?? 0,
      z: store.posZ[beltSlot] ?? 0,
    });
    if (addonPass2ExemptsBeltPose(facPos, store.yaw[facSlot] ?? 0, facKind, beltW)) {
      return true;
    }
  }

  return isBeltConnectedToFacilityWithin2Hops(store, beltSlot, facSlot, includesSlot);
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

function assertNotEditing(binding: FactoryViewBinding, label: string): void {
  if (binding.store.activeEdit !== null) {
    throw new FactoryError(
      FactoryErrorCode.EDIT_ACTIVE,
      `Cannot diagnose ${label} while an edit transaction is active.`,
    );
  }
}

interface SelfDiagCacheEntry {
  readonly diagnosticRevision: number;
  readonly diagnostics: readonly Diagnostic[];
}

const SOURCE_SELF_DIAG_CACHE = new WeakMap<FactoryStore, SelfDiagCacheEntry>();

// Non-reentrant module-level scratch AABB reused across synchronous single-pass broad-phase queries.
const SCRATCH_AABB: MutableAabb3 = {
  minX: 0,
  minY: 0,
  minZ: 0,
  maxX: 0,
  maxY: 0,
  maxZ: 0,
};

const EMPTY_DIAGNOSTICS: readonly Diagnostic[] = Object.freeze([]);

function runSingleViewDiagnostics(binding: FactoryViewBinding): readonly Diagnostic[] {
  const store = binding.store;
  const cached = !binding.isFiltered ? SOURCE_SELF_DIAG_CACHE.get(store) : undefined;
  if (cached !== undefined && cached.diagnosticRevision === store.diagnosticRevision) {
    return cached.diagnostics;
  }

  const slots = binding.collectSlots();
  if (slots.length === 0) {
    // Allocate a fresh frozen empty array per diagnosticRevision so callers caching by reference
    // identity observe revision changes consistently across clean rebuilds.
    const empty = Object.freeze([] as Diagnostic[]);
    if (!binding.isFiltered) {
      SOURCE_SELF_DIAG_CACHE.set(store, {
        diagnosticRevision: store.diagnosticRevision,
        diagnostics: empty,
      });
    }
    return empty;
  }

  const includesFn = binding.isFiltered ? (s: number) => binding.includesSlot(s) : undefined;
  const diagnostics: Diagnostic[] = [];
  // For sparse filtered views (under 1/8 of the store), a 12 m local hash grid avoids syncing
  // and traversing the full-store FactoryBvh.
  const useSparseRoi = binding.isFiltered && slots.length * 8 < store.count;
  const bvh = useSparseRoi ? null : getSyncedFactoryBvh(store);
  const queryScratch: number[] = [];
  const localCellM = 12;
  let localGrid: Map<CellKey3D, number[]> | null = null;
  let localObbsBySlot: Map<number, readonly ObbBox[]> | null = null;
  if (useSparseRoi) {
    localGrid = new Map();
    localObbsBySlot = new Map();
    const insertLocalBox = (slotIdx: number, box: Aabb3): void => {
      const x0 = Math.floor(box.minX / localCellM);
      const x1 = Math.floor(box.maxX / localCellM);
      const y0 = Math.floor(box.minY / localCellM);
      const y1 = Math.floor(box.maxY / localCellM);
      const z0 = Math.floor(box.minZ / localCellM);
      const z1 = Math.floor(box.maxZ / localCellM);
      for (let cx = x0; cx <= x1; cx += 1) {
        for (let cy = y0; cy <= y1; cy += 1) {
          for (let cz = z0; cz <= z1; cz += 1) {
            const key = packCell3D(cx, cy, cz);
            const bucket = localGrid!.get(key);
            if (bucket !== undefined) bucket.push(slotIdx);
            else localGrid!.set(key, [slotIdx]);
          }
        }
      }
    };
    for (let i = 0; i < slots.length; i += 1) {
      const slot = slots[i]!;
      const kindCode = store.kind[slot] ?? 0;
      if (kindCode === KIND_CODE.ConveyorBelt) {
        const bw = toWorld({
          x: store.posX[slot] ?? 0,
          y: store.posY[slot] ?? 0,
          z: store.posZ[slot] ?? 0,
        });
        fillBeltSphereAabb(bw, BELT_COLLIDER_RADIUS, SCRATCH_AABB);
        insertLocalBox(slot, SCRATCH_AABB);
      } else {
        const obbs = buildBuildingObbsForSlot(store, slot, includesFn);
        localObbsBySlot.set(slot, obbs);
        if (obbs.length > 0) {
          fillObbsAabb(obbs, SCRATCH_AABB);
          insertLocalBox(slot, SCRATCH_AABB);
        }
      }
    }
  }
  const queryLocalCandidates = (box: Aabb3, outSlots: number[]): void => {
    outSlots.length = 0;
    const x0 = Math.floor(box.minX / localCellM);
    const x1 = Math.floor(box.maxX / localCellM);
    const y0 = Math.floor(box.minY / localCellM);
    const y1 = Math.floor(box.maxY / localCellM);
    const z0 = Math.floor(box.minZ / localCellM);
    const z1 = Math.floor(box.maxZ / localCellM);
    const singleCell = x0 === x1 && y0 === y1 && z0 === z1;
    let seen: Set<number> | null = null;
    for (let cx = x0; cx <= x1; cx += 1) {
      for (let cy = y0; cy <= y1; cy += 1) {
        for (let cz = z0; cz <= z1; cz += 1) {
          const bucket = localGrid!.get(packCell3D(cx, cy, cz));
          if (bucket === undefined) continue;
          for (let k = 0; k < bucket.length; k += 1) {
            const s = bucket[k]!;
            if (singleCell) {
              outSlots.push(s);
            } else {
              if (seen === null) seen = new Set();
              if (!seen.has(s)) {
                seen.add(s);
                outSlots.push(s);
              }
            }
          }
        }
      }
    }
  };
  const spacingBuckets: SpacingEntry[][] = SPACING_RULE_GROUPS.map(() => []);
  const outOfLatRefs: DiagnosticRef[] = [];
  const shieldIds: number[] = [];
  const holoBeaconIds: number[] = [];

  for (let i = 0; i < slots.length; i += 1) {
    const slot = slots[i]!;
    const id = store.buildingId[slot] ?? 0;
    const kindCode = store.kind[slot] ?? 0;
    const itemId = store.itemId[slot] ?? 0;
    const variant = store.variant[slot] ?? 0;
    const pos: Vector3 = {
      x: store.posX[slot] ?? 0,
      y: store.posY[slot] ?? 0,
      z: store.posZ[slot] ?? 0,
    };
    const yaw = store.yaw[slot] ?? 0;

    // Latitude bounds check ([-250, +250])
    const outY =
      !isBuildableY(pos.y) ||
      (kindCode === KIND_CODE.Sorter && !isBuildableY(store.endPosY[slot] ?? 0));
    if (outY) {
      outOfLatRefs.push(buildingRef(id));
    }

    // Planet caps
    if (kindCode === KIND_CODE.PlanetaryShieldGenerator) shieldIds.push(id);
    if (kindCode === KIND_CODE.HoloBeacon) holoBeaconIds.push(id);

    // Spacing (compute toWorld lazily only when needed)
    let worldPos: Vector3 | undefined;
    if (kindCode !== KIND_CODE.ConveyorBelt) {
      for (let g = 0; g < SPACING_RULE_GROUPS.length; g += 1) {
        if (SPACING_RULE_GROUPS[g]!.matches(kindCode, itemId)) {
          if (worldPos === undefined) worldPos = toWorld(pos);
          spacingBuckets[g]!.push({ id, kindCode, worldPos });
        }
      }
    }

    // 1. OUT_OF_HEIGHT (primary pos.z only; no -0.1 lower bound in DSP blueprint paste)
    if (isOutOfBuildHeight(pos.z)) {
      pushDiag(diagnostics, DiagnosticCode.OUT_OF_HEIGHT, [buildingRef(id)]);
    }

    // 2. STACK_LIMIT, NEED_GROUND, NEED_DEPOT
    if (kindCode === KIND_CODE.LogisticsDistributor) {
      const bottom = store.stackBottomSlot[slot] ?? -1;
      if (
        bottom < 0 ||
        (includesFn !== undefined && !includesFn(bottom)) ||
        yawDeltaDegrees(yaw, store.yaw[bottom] ?? 0) > 0.01
      ) {
        pushDiag(diagnostics, DiagnosticCode.NEED_DEPOT, [buildingRef(id)]);
      }
    } else if (isMultiLevelGroundStackKind(kindCode)) {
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
      if (exceedsStackLimit(kindCode, pos.z, depth)) {
        pushDiag(diagnostics, DiagnosticCode.STACK_LIMIT, [buildingRef(id)]);
      }
      const baseZ = store.posZ[cur] ?? 0;
      if (Math.abs(baseZ) > GROUND_HEIGHT_TOLERANCE) {
        pushDiag(diagnostics, DiagnosticCode.NEED_GROUND, [buildingRef(id)]);
      }
    } else if (!isGroundOptionalKind(kindCode) && Math.abs(pos.z) > GROUND_HEIGHT_TOLERANCE) {
      pushDiag(diagnostics, DiagnosticCode.NEED_GROUND, [buildingRef(id)]);
    }

    // 3. Sorter geometry & belt distance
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

        const toPos: Vector3 = {
          x: store.endPosX[slot] ?? 0,
          y: store.endPosY[slot] ?? 0,
          z: store.endPosZ[slot] ?? 0,
        };
        const inRot: Quaternion = {
          x: sp.inRotX[sIdx] ?? 0,
          y: sp.inRotY[sIdx] ?? 0,
          z: sp.inRotZ[sIdx] ?? 0,
          w: sp.inRotW[sIdx] ?? 1,
        };
        const outRot: Quaternion = {
          x: sp.outRotX[sIdx] ?? 0,
          y: sp.outRotY[sIdx] ?? 0,
          z: sp.outRotZ[sIdx] ?? 0,
          w: sp.outRotW[sIdx] ?? 1,
        };

        const inIsBelt = inKind === SORTER_TARGET_KIND.Belt;
        const outIsBelt = outKind === SORTER_TARGET_KIND.Belt;
        let sorterRefWorld: Vector3 | undefined;
        if (inIsBelt && !outIsBelt && outVisible) {
          sorterRefWorld = toWorld({
            x: store.posX[rawOutSlot] ?? 0,
            y: store.posY[rawOutSlot] ?? 0,
            z: store.posZ[rawOutSlot] ?? 0,
          });
        } else if (!inIsBelt && outIsBelt && inVisible) {
          sorterRefWorld = toWorld({
            x: store.posX[rawInSlot] ?? 0,
            y: store.posY[rawInSlot] ?? 0,
            z: store.posZ[rawInSlot] ?? 0,
          });
        } else if (inVisible && outVisible) {
          // DSP BuildTool_BlueprintPaste.CheckBuildConditions passes the midpoint of both target centers
          // for slot-to-slot and belt-to-belt sorters.
          const inW = toWorld({
            x: store.posX[rawInSlot] ?? 0,
            y: store.posY[rawInSlot] ?? 0,
            z: store.posZ[rawInSlot] ?? 0,
          });
          const outW = toWorld({
            x: store.posX[rawOutSlot] ?? 0,
            y: store.posY[rawOutSlot] ?? 0,
            z: store.posZ[rawOutSlot] ?? 0,
          });
          sorterRefWorld = {
            x: (inW.x + outW.x) * 0.5,
            y: (inW.y + outW.y) * 0.5,
            z: (inW.z + outW.z) * 0.5,
          };
        }

        const issues = checkSorterGeometry(
          pos,
          toPos,
          inRot,
          outRot,
          inIsBelt,
          inKind === SORTER_TARGET_KIND.Slot,
          outIsBelt,
          outKind === SORTER_TARGET_KIND.Slot,
          sorterRefWorld,
        );
        for (let k = 0; k < issues.length; k += 1) {
          pushDiag(diagnostics, issues[k]!, [buildingRef(id)]);
        }

        if (inKind === SORTER_TARGET_KIND.Belt) {
          const beltWorld = toWorld({
            x: store.posX[rawInSlot] ?? 0,
            y: store.posY[rawInSlot] ?? 0,
            z: store.posZ[rawInSlot] ?? 0,
          });
          if (vec3DistanceSq(worldPos ?? toWorld(pos), beltWorld) > SORTER_BELT_MAX_DIST_SQ) {
            pushDiag(diagnostics, DiagnosticCode.SORTER_BELT_TOO_FAR, [
              buildingRef(id),
              buildingRef(store.buildingId[rawInSlot] ?? 0),
            ]);
          }
        }
        if (outKind === SORTER_TARGET_KIND.Belt) {
          const beltWorld = toWorld({
            x: store.posX[rawOutSlot] ?? 0,
            y: store.posY[rawOutSlot] ?? 0,
            z: store.posZ[rawOutSlot] ?? 0,
          });
          if (vec3DistanceSq(toWorld(toPos), beltWorld) > SORTER_BELT_MAX_DIST_SQ) {
            pushDiag(diagnostics, DiagnosticCode.SORTER_BELT_TOO_FAR, [
              buildingRef(id),
              buildingRef(store.buildingId[rawOutSlot] ?? 0),
            ]);
          }
        }
      }
    }

    // 4. COLLIDE via 3D spherical FactoryBvh (each symmetric pair evaluated once via otherSlot > slot).
    if (kindCode === KIND_CODE.ConveyorBelt) {
      // Belt-vs-facility pairs are checked from the facility branch below (`BVH_MASK_FACILITY | BVH_MASK_BELT`).
      continue;
    }
    if (kindCode === KIND_CODE.Sorter) {
      // Filtered views rebuild sorter OBBs with includesFn because the cached BVH OBBs reflect
      // the full store (coupled with the 0.72 m leaf pad in bvh.ts for slot-attached endpoints).
      const obbs =
        localObbsBySlot !== null
          ? (localObbsBySlot.get(slot) ?? [])
          : includesFn !== undefined
            ? buildBuildingObbsForSlot(store, slot, includesFn)
            : bvh!.getObbs(id, slot);
      if (obbs.length > 0) {
        fillObbsAabb(obbs, SCRATCH_AABB);
        if (localGrid !== null) {
          queryLocalCandidates(SCRATCH_AABB, queryScratch);
        } else {
          bvh!.queryAabb(SCRATCH_AABB, BVH_MASK_SORTER, queryScratch);
        }
        for (let q = 0; q < queryScratch.length; q += 1) {
          const otherSlot = queryScratch[q]!;
          if (otherSlot <= slot) continue;
          if ((store.kind[otherSlot] ?? 0) !== KIND_CODE.Sorter) continue;
          if (includesFn !== undefined && !includesFn(otherSlot)) continue;
          const otherId = store.buildingId[otherSlot] ?? 0;
          const otherObbs =
            localObbsBySlot !== null
              ? (localObbsBySlot.get(otherSlot) ?? [])
              : includesFn === undefined
                ? bvh!.getObbs(otherId, otherSlot)
                : buildBuildingObbsForSlot(store, otherSlot, includesFn);
          let hit = false;
          for (let oi = 0; oi < obbs.length && !hit; oi += 1) {
            for (let oj = 0; oj < otherObbs.length; oj += 1) {
              if (obbIntersectsObb(obbs[oi]!, otherObbs[oj]!)) {
                hit = true;
                break;
              }
            }
          }
          if (hit) {
            pushDiag(diagnostics, DiagnosticCode.COLLIDE, [buildingRef(id), buildingRef(otherId)]);
          }
        }
      }
    } else {
      const obbs =
        localObbsBySlot !== null ? (localObbsBySlot.get(slot) ?? []) : bvh!.getObbs(id, slot);
      if (obbs.length > 0) {
        fillObbsAabb(obbs, SCRATCH_AABB);
        if (localGrid !== null) {
          queryLocalCandidates(SCRATCH_AABB, queryScratch);
        } else {
          bvh!.queryAabb(SCRATCH_AABB, BVH_MASK_FACILITY | BVH_MASK_BELT, queryScratch);
        }
        const portPool = getPortPoolForKind(store, kindCode);
        for (let q = 0; q < queryScratch.length; q += 1) {
          const otherSlot = queryScratch[q]!;
          if (otherSlot === slot) continue;
          const otherKind = store.kind[otherSlot] ?? 0;
          if (otherKind === KIND_CODE.Sorter) continue;
          if (includesFn !== undefined && !includesFn(otherSlot)) continue;
          const otherId = store.buildingId[otherSlot] ?? 0;
          if (otherKind === KIND_CODE.ConveyorBelt) {
            if (isBeltFacilityExempt(store, otherSlot, slot, includesFn)) continue;
            const beltPos: Vector3 = {
              x: store.posX[otherSlot] ?? 0,
              y: store.posY[otherSlot] ?? 0,
              z: store.posZ[otherSlot] ?? 0,
            };
            const bw = toWorld(beltPos);
            // Gate PORT_OCCUPIED / PORT_CONFLICT behind actual OBB overlap in diagnoseFactory so
            // nearby non-colliding belts do not emit false diagnostics on valid blueprints.
            if (!beltSlotCollidesWithObbs(store, otherSlot, bw, obbs, includesFn)) {
              continue;
            }
            if (portPool !== null) {
              const bDirs = getBeltDirectionWorld(store, otherSlot, includesFn);
              const portMatch = matchBeltToFacilityPort(
                itemId,
                kindCode,
                variant,
                pos,
                yaw,
                beltPos,
                bDirs.outDir,
                bDirs.inDir,
              );
              if (portMatch !== null) {
                const pIdx = store.sparseIndex[slot] ?? -1;
                if (pIdx >= 0) {
                  const pBelt =
                    portPool.portBeltSlots[pIdx * portPool.stride + portMatch.portIndex] ?? -1;
                  if (pBelt >= 0 && (includesFn === undefined || includesFn(pBelt))) {
                    pushDiag(diagnostics, DiagnosticCode.PORT_OCCUPIED, [
                      buildingRef(otherId),
                      portRef(id, portMatch.portIndex),
                    ]);
                    continue;
                  }
                }
                if (portMatch.directionConflict) {
                  pushDiag(diagnostics, DiagnosticCode.PORT_CONFLICT, [
                    buildingRef(otherId),
                    portRef(id, portMatch.portIndex),
                  ]);
                }
                continue;
              }
            }
            pushDiag(diagnostics, DiagnosticCode.COLLIDE, [buildingRef(id), buildingRef(otherId)]);
            continue;
          }
          if (otherSlot <= slot) continue;
          if (store.stackBottomSlot[slot] === otherSlot || store.stackTopSlot[slot] === otherSlot) {
            continue;
          }
          const otherObbs =
            localObbsBySlot !== null
              ? (localObbsBySlot.get(otherSlot) ?? [])
              : bvh!.getObbs(otherId, otherSlot);
          let hit = false;
          for (let oi = 0; oi < obbs.length && !hit; oi += 1) {
            for (let oj = 0; oj < otherObbs.length; oj += 1) {
              if (obbIntersectsObb(obbs[oi]!, otherObbs[oj]!)) {
                hit = true;
                break;
              }
            }
          }
          if (hit) {
            pushDiag(diagnostics, DiagnosticCode.COLLIDE, [buildingRef(id), buildingRef(otherId)]);
          }
        }
      }
    }
  }

  if (outOfLatRefs.length > 0) {
    pushDiag(diagnostics, DiagnosticCode.OUT_OF_LATITUDE_BOUNDS, outOfLatRefs);
  }
  for (let g = 0; g < SPACING_RULE_GROUPS.length; g += 1) {
    runSelfSpacingDiagnostics(SPACING_RULE_GROUPS[g]!, spacingBuckets[g]!, diagnostics);
  }
  // EJECTOR_BLOCKED is NOT checked intra-blueprint in DSP BuildTool_BlueprintPaste.CheckBuildConditions;
  // only EJECTOR_TOO_CLOSE (10.6 m) applies within a single blueprint, while EJECTOR_BLOCKED
  // applies against existing factory buildings in diagnoseMerge.
  if (shieldIds.length > MAX_SHIELD_GENERATORS) {
    // Sort by ascending immutable buildingId so reported excess refs stay deterministic across
    // FactoryStore swap-remove slot churn.
    const sorted = shieldIds.slice().sort((a, b) => a - b);
    pushDiag(
      diagnostics,
      DiagnosticCode.EXCEEDED_MAXIMUM,
      sorted.slice(MAX_SHIELD_GENERATORS).map(buildingRef),
    );
  }
  if (holoBeaconIds.length > MAX_HOLO_BEACONS) {
    const sorted = holoBeaconIds.slice().sort((a, b) => a - b);
    pushDiag(
      diagnostics,
      DiagnosticCode.EXCEEDED_MAXIMUM,
      sorted.slice(MAX_HOLO_BEACONS).map(buildingRef),
    );
  }

  // 3D spherical belt deduplication overlap (zero-record TypedArray fast path)
  findSingleFactoryBeltOverlaps(store, slots, includesFn, (idA, idB) => {
    pushDiag(
      diagnostics,
      DiagnosticCode.BELT_OVERLAP,
      idA <= idB ? [buildingRef(idA), buildingRef(idB)] : [buildingRef(idB), buildingRef(idA)],
    );
  });

  // 3D spherical sorter deduplication overlap (native ArrangeOverlapBP; independent of roll)
  findSingleFactorySorterOverlaps(store, slots, (idA, idB) => {
    pushDiag(
      diagnostics,
      DiagnosticCode.SORTER_OVERLAP,
      idA <= idB ? [buildingRef(idA), buildingRef(idB)] : [buildingRef(idB), buildingRef(idA)],
    );
  });

  if (diagnostics.length === 0) {
    // Fresh frozen empty array per diagnosticRevision to match the reference-identity cache contract.
    const empty = Object.freeze([]);
    if (!binding.isFiltered) {
      SOURCE_SELF_DIAG_CACHE.set(store, {
        diagnosticRevision: store.diagnosticRevision,
        diagnostics: empty,
      });
    }
    return empty;
  }
  for (let i = 0; i < diagnostics.length; i += 1) {
    const d = diagnostics[i]!;
    if (
      d.refs.length === 2 &&
      SYMMETRIC_PAIR_CODES.has(d.code) &&
      d.refs[0]!.buildingId > d.refs[1]!.buildingId
    ) {
      diagnostics[i] = Object.freeze({
        code: d.code,
        refs: Object.freeze([d.refs[1]!, d.refs[0]!]),
      });
    }
  }
  diagnostics.sort(compareDiagnostics);
  const frozen = Object.freeze(diagnostics);
  if (!binding.isFiltered) {
    SOURCE_SELF_DIAG_CACHE.set(store, {
      diagnosticRevision: store.diagnosticRevision,
      diagnostics: frozen,
    });
  }
  return frozen;
}

interface IncrementalDiagState {
  needsFullRebuild: boolean;
  lastDiagnosticRevision: number;
  readonly dirtyIds: Set<number>;
  readonly removedIds: Set<number>;
  readonly unaryById: Map<number, Diagnostic[]>;
  readonly pairByKey: Map<string, Diagnostic>;
  readonly pairKeysById: Map<number, Set<string>>;
  readonly outOfLatIds: Set<number>;
  readonly shieldIds: Set<number>;
  readonly holoBeaconIds: Set<number>;
  readonly sorterDedupCellById: Map<number, string>;
  readonly sorterDedupBuckets: Map<string, Set<number>>;
  cachedResult: readonly Diagnostic[];
}

const INCREMENTAL_DIAG_MAP = new WeakMap<FactoryStore, IncrementalDiagState>();

function getIncrementalDiagState(store: FactoryStore): IncrementalDiagState {
  let state = INCREMENTAL_DIAG_MAP.get(store);
  if (state !== undefined) return state;
  state = {
    needsFullRebuild: true,
    lastDiagnosticRevision: -1,
    dirtyIds: new Set(),
    removedIds: new Set(),
    unaryById: new Map(),
    pairByKey: new Map(),
    pairKeysById: new Map(),
    outOfLatIds: new Set(),
    shieldIds: new Set(),
    holoBeaconIds: new Set(),
    sorterDedupCellById: new Map(),
    sorterDedupBuckets: new Map(),
    cachedResult: EMPTY_DIAGNOSTICS,
  };
  INCREMENTAL_DIAG_MAP.set(store, state);
  subscribeCommit(store, (_patch, _origin, delta) => {
    if (state!.needsFullRebuild) return;
    for (let i = 0; i < delta.removedIds.length; i += 1) {
      const id = delta.removedIds[i]!;
      state!.dirtyIds.delete(id);
      state!.removedIds.add(id);
    }
    for (let i = 0; i < delta.addedIds.length; i += 1) {
      const id = delta.addedIds[i]!;
      state!.removedIds.delete(id);
      state!.dirtyIds.add(id);
    }
    for (let i = 0; i < delta.updatedIds.length; i += 1) {
      state!.dirtyIds.add(delta.updatedIds[i]!);
    }
    // Fall back to a full rebuild once the dirty + removed set exceeds max(128, 5% of store).
    if (state!.dirtyIds.size + state!.removedIds.size > Math.max(128, store.count * 0.05)) {
      state!.needsFullRebuild = true;
    }
  });
  return state;
}

// Unordered (code, minId, maxId) keys are unambiguous for both symmetric and directed pairs
// because incremental diagnostics track at most one diagnostic per (code, building pair).
function makeDiagPairKey(code: DiagnosticCode, idA: number, idB: number): string {
  return idA <= idB ? `${code}:${idA}:${idB}` : `${code}:${idB}:${idA}`;
}

function clearIncrementalDiagForId(state: IncrementalDiagState, id: number): void {
  state.unaryById.delete(id);
  state.outOfLatIds.delete(id);
  state.shieldIds.delete(id);
  state.holoBeaconIds.delete(id);
  const oldSorterCell = state.sorterDedupCellById.get(id);
  if (oldSorterCell !== undefined) {
    state.sorterDedupCellById.delete(id);
    const bucket = state.sorterDedupBuckets.get(oldSorterCell);
    if (bucket !== undefined) {
      bucket.delete(id);
      if (bucket.size === 0) state.sorterDedupBuckets.delete(oldSorterCell);
    }
  }
  const keys = state.pairKeysById.get(id);
  if (keys !== undefined) {
    for (const key of keys) {
      const diag = state.pairByKey.get(key);
      if (diag !== undefined) {
        state.pairByKey.delete(key);
        for (let r = 0; r < diag.refs.length; r += 1) {
          const partnerId = diag.refs[r]!.buildingId;
          if (partnerId === id) continue;
          const partnerKeys = state.pairKeysById.get(partnerId);
          if (partnerKeys !== undefined) {
            partnerKeys.delete(key);
            if (partnerKeys.size === 0) {
              state.pairKeysById.delete(partnerId);
            }
          }
        }
      }
    }
    state.pairKeysById.delete(id);
  }
}

// Codes whose two building refs are order-independent and canonicalized by ascending buildingId.
// Directed codes (EJECTOR_BLOCKED, SORTER_BELT_TOO_FAR, port/slot codes) preserve semantic role order.
const SYMMETRIC_PAIR_CODES: ReadonlySet<DiagnosticCode> = new Set<DiagnosticCode>([
  DiagnosticCode.COLLIDE,
  DiagnosticCode.BELT_OVERLAP,
  DiagnosticCode.SORTER_OVERLAP,
  DiagnosticCode.STATION_TOO_CLOSE,
  DiagnosticCode.ADVANCED_MINER_TOO_CLOSE,
  DiagnosticCode.EJECTOR_TOO_CLOSE,
  DiagnosticCode.POWER_TOO_CLOSE,
  DiagnosticCode.WIND_TOO_CLOSE,
  DiagnosticCode.GEOTHERMAL_TOO_CLOSE,
  DiagnosticCode.PLASMA_TOO_CLOSE,
  DiagnosticCode.SHIELD_TOO_CLOSE,
  DiagnosticCode.BATTLE_BASE_TOO_CLOSE,
]);

function normalizeDiagRefs(
  code: DiagnosticCode,
  refs: readonly DiagnosticRef[],
): readonly DiagnosticRef[] {
  if (
    refs.length === 2 &&
    SYMMETRIC_PAIR_CODES.has(code) &&
    refs[0]!.buildingId > refs[1]!.buildingId
  ) {
    return Object.freeze([refs[1]!, refs[0]!]);
  }
  return Object.isFrozen(refs) ? refs : Object.freeze(refs);
}

function compareDiagnostics(a: Diagnostic, b: Diagnostic): number {
  if (a.code !== b.code) return a.code < b.code ? -1 : 1;
  const a0 = a.refs[0]?.buildingId ?? -1;
  const b0 = b.refs[0]?.buildingId ?? -1;
  if (a0 !== b0) return a0 - b0;
  const a1 = a.refs[1]?.buildingId ?? -1;
  const b1 = b.refs[1]?.buildingId ?? -1;
  if (a1 !== b1) return a1 - b1;
  return a.refs.length - b.refs.length;
}

function recordIncrementalPair(
  state: IncrementalDiagState,
  code: DiagnosticCode,
  idA: number,
  idB: number,
  refs: readonly DiagnosticRef[],
): void {
  const key = makeDiagPairKey(code, idA, idB);
  if (state.pairByKey.has(key)) return;
  const diag = Object.freeze({ code, refs: normalizeDiagRefs(code, refs) });
  state.pairByKey.set(key, diag);
  let setA = state.pairKeysById.get(idA);
  if (setA === undefined) {
    setA = new Set();
    state.pairKeysById.set(idA, setA);
  }
  setA.add(key);
  let setB = state.pairKeysById.get(idB);
  if (setB === undefined) {
    setB = new Set();
    state.pairKeysById.set(idB, setB);
  }
  setB.add(key);
}

function assembleIncrementalDiagnostics(state: IncrementalDiagState): readonly Diagnostic[] {
  if (
    state.unaryById.size === 0 &&
    state.pairByKey.size === 0 &&
    state.outOfLatIds.size === 0 &&
    state.shieldIds.size <= MAX_SHIELD_GENERATORS &&
    state.holoBeaconIds.size <= MAX_HOLO_BEACONS
  ) {
    // Reuse the shared empty singleton here because incremental callers already gate on diagnosticRevision.
    return EMPTY_DIAGNOSTICS;
  }
  const out: Diagnostic[] = [];
  for (const list of state.unaryById.values()) {
    for (let i = 0; i < list.length; i += 1) {
      out.push(list[i]!);
    }
  }
  for (const diag of state.pairByKey.values()) {
    out.push(diag);
  }
  if (state.outOfLatIds.size > 0) {
    const refs: DiagnosticRef[] = [];
    for (const id of state.outOfLatIds) refs.push(buildingRef(id));
    pushDiag(out, DiagnosticCode.OUT_OF_LATITUDE_BOUNDS, refs);
  }
  if (state.shieldIds.size > MAX_SHIELD_GENERATORS) {
    // Ascending ID order matches runSingleViewDiagnostics regardless of swap-remove slot churn.
    const sorted = [...state.shieldIds].sort((a, b) => a - b);
    pushDiag(
      out,
      DiagnosticCode.EXCEEDED_MAXIMUM,
      sorted.slice(MAX_SHIELD_GENERATORS).map(buildingRef),
    );
  }
  if (state.holoBeaconIds.size > MAX_HOLO_BEACONS) {
    const sorted = [...state.holoBeaconIds].sort((a, b) => a - b);
    pushDiag(out, DiagnosticCode.EXCEEDED_MAXIMUM, sorted.slice(MAX_HOLO_BEACONS).map(buildingRef));
  }
  out.sort(compareDiagnostics);
  return Object.freeze(out);
}

function rebuildIncrementalDiagState(
  binding: FactoryViewBinding,
  state: IncrementalDiagState,
): readonly Diagnostic[] {
  const store = binding.store;
  const full = runSingleViewDiagnostics(binding);
  state.dirtyIds.clear();
  state.removedIds.clear();
  state.unaryById.clear();
  state.pairByKey.clear();
  state.pairKeysById.clear();
  state.outOfLatIds.clear();
  state.shieldIds.clear();
  state.holoBeaconIds.clear();
  state.sorterDedupCellById.clear();
  state.sorterDedupBuckets.clear();

  for (let slot = 0; slot < store.count; slot += 1) {
    const kindCode = store.kind[slot] ?? 0;
    if (kindCode === KIND_CODE.PlanetaryShieldGenerator) {
      state.shieldIds.add(store.buildingId[slot] ?? 0);
    } else if (kindCode === KIND_CODE.HoloBeacon) {
      state.holoBeaconIds.add(store.buildingId[slot] ?? 0);
    } else if (kindCode === KIND_CODE.Sorter) {
      const sId = store.buildingId[slot] ?? 0;
      const itemId = store.itemId[slot] ?? 0;
      const [vx, vy, vz] = computeSorterDedupVectorWorld(
        store.posX[slot] ?? 0,
        store.posY[slot] ?? 0,
        store.posZ[slot] ?? 0,
        store.endPosX[slot] ?? 0,
        store.endPosY[slot] ?? 0,
        store.endPosZ[slot] ?? 0,
      );
      const key = sorterDedupCellKey(
        itemId,
        Math.floor(vx / SORTER_DEDUP_CELL_M),
        Math.floor(vy / SORTER_DEDUP_CELL_M),
        Math.floor(vz / SORTER_DEDUP_CELL_M),
      );
      state.sorterDedupCellById.set(sId, key);
      let bucket = state.sorterDedupBuckets.get(key);
      if (bucket === undefined) {
        bucket = new Set();
        state.sorterDedupBuckets.set(key, bucket);
      }
      bucket.add(sId);
    }
  }

  for (let i = 0; i < full.length; i += 1) {
    const d = full[i]!;
    if (d.code === DiagnosticCode.OUT_OF_LATITUDE_BOUNDS) {
      for (let r = 0; r < d.refs.length; r += 1) {
        state.outOfLatIds.add(d.refs[r]!.buildingId);
      }
      continue;
    }
    if (d.code === DiagnosticCode.EXCEEDED_MAXIMUM) {
      continue;
    }
    if (d.refs.length >= 2) {
      recordIncrementalPair(state, d.code, d.refs[0]!.buildingId, d.refs[1]!.buildingId, d.refs);
    } else if (d.refs.length === 1) {
      const id = d.refs[0]!.buildingId;
      const list = state.unaryById.get(id);
      if (list !== undefined) list.push(d);
      else state.unaryById.set(id, [d]);
    }
  }

  state.needsFullRebuild = false;
  state.lastDiagnosticRevision = store.diagnosticRevision;
  state.cachedResult = full;
  return full;
}

function evaluateSingleBeltVsFacility(
  store: FactoryStore,
  state: IncrementalDiagState,
  facId: number,
  facSlot: number,
  facItemId: number,
  facKind: number,
  facVariant: number,
  facPos: Vector3,
  facYaw: number,
  facObbs: readonly ObbBox[],
  beltSlot: number,
  beltId: number,
): void {
  if (isBeltFacilityExempt(store, beltSlot, facSlot)) return;
  const beltPos: Vector3 = {
    x: store.posX[beltSlot] ?? 0,
    y: store.posY[beltSlot] ?? 0,
    z: store.posZ[beltSlot] ?? 0,
  };
  const bw = toWorld(beltPos);
  if (!beltSlotCollidesWithObbs(store, beltSlot, bw, facObbs)) {
    return;
  }
  const portPool = getPortPoolForKind(store, facKind);
  if (portPool !== null) {
    const bDirs = getBeltDirectionWorld(store, beltSlot);
    const portMatch = matchBeltToFacilityPort(
      facItemId,
      facKind,
      facVariant,
      facPos,
      facYaw,
      beltPos,
      bDirs.outDir,
      bDirs.inDir,
    );
    if (portMatch !== null) {
      const pIdx = store.sparseIndex[facSlot] ?? -1;
      if (pIdx >= 0) {
        const pBelt = portPool.portBeltSlots[pIdx * portPool.stride + portMatch.portIndex] ?? -1;
        if (pBelt >= 0) {
          recordIncrementalPair(state, DiagnosticCode.PORT_OCCUPIED, beltId, facId, [
            buildingRef(beltId),
            portRef(facId, portMatch.portIndex),
          ]);
          return;
        }
      }
      if (portMatch.directionConflict) {
        recordIncrementalPair(state, DiagnosticCode.PORT_CONFLICT, beltId, facId, [
          buildingRef(beltId),
          portRef(facId, portMatch.portIndex),
        ]);
      }
      return;
    }
  }
  recordIncrementalPair(state, DiagnosticCode.COLLIDE, facId, beltId, [
    buildingRef(facId),
    buildingRef(beltId),
  ]);
}

function updateIncrementalDiagState(
  store: FactoryStore,
  state: IncrementalDiagState,
): readonly Diagnostic[] {
  const bvh = getSyncedFactoryBvh(store);
  const queryScratch: number[] = [];
  const recomputeIds = new Set<number>();

  // 1. Collect live partners of removed IDs before clearing removed IDs so any partner whose pair
  //    diagnostic is removed gets re-evaluated against remaining neighbors and support chains.
  for (const id of state.removedIds) {
    const keys = state.pairKeysById.get(id);
    if (keys !== undefined) {
      for (const key of keys) {
        const diag = state.pairByKey.get(key);
        if (diag === undefined) continue;
        for (let r = 0; r < diag.refs.length; r += 1) {
          const partnerId = diag.refs[r]!.buildingId;
          if (partnerId !== id && slotOf(store, partnerId) >= 0) {
            recomputeIds.add(partnerId);
          }
        }
      }
    }
  }

  for (const id of state.dirtyIds) {
    if (slotOf(store, id) >= 0) {
      recomputeIds.add(id);
    }
  }

  // 2. Expand strictly along full stack chains (depth/ground rules) and 1-hop belt neighbors
  //    (port-approach exemption ownership).
  const queue = [...recomputeIds];
  for (let i = 0; i < queue.length; i += 1) {
    const slot = slotOf(store, queue[i]!);
    if (slot < 0) continue;
    const bBot = store.stackBottomSlot[slot] ?? -1;
    if (bBot >= 0) {
      const bid = store.buildingId[bBot] ?? 0;
      if (!recomputeIds.has(bid)) {
        recomputeIds.add(bid);
        queue.push(bid);
      }
    }
    const bTop = store.stackTopSlot[slot] ?? -1;
    if (bTop >= 0) {
      const tid = store.buildingId[bTop] ?? 0;
      if (!recomputeIds.has(tid)) {
        recomputeIds.add(tid);
        queue.push(tid);
      }
    }
  }
  // Expand from dirty port-host facilities to their connected belts because port hosts
  // contribute to weighted BELT_OVERLAP centroids and dead-end addon alignment.
  for (const id of recomputeIds) {
    const slot = slotOf(store, id);
    if (slot < 0) continue;
    const pool = getPortPoolForKind(store, store.kind[slot] ?? 0);
    if (pool === null) continue;
    const pIdx = store.sparseIndex[slot] ?? -1;
    if (pIdx < 0) continue;
    const base = pIdx * pool.stride;
    for (let p = 0; p < pool.stride; p += 1) {
      const pbSlot = pool.portBeltSlots[base + p] ?? -1;
      if (pbSlot >= 0) {
        const pbId = store.buildingId[pbSlot] ?? 0;
        recomputeIds.add(pbId);
      }
    }
  }
  const beltSeedIds: number[] = [];
  for (const id of recomputeIds) {
    const slot = slotOf(store, id);
    if (slot >= 0 && (store.kind[slot] ?? 0) === KIND_CODE.ConveyorBelt) {
      beltSeedIds.push(id);
    }
  }
  for (let i = 0; i < beltSeedIds.length; i += 1) {
    const slot = slotOf(store, beltSeedIds[i]!);
    if (slot < 0) continue;
    const outSlot = store.beltOutSlot[slot] ?? -1;
    if (outSlot >= 0) {
      recomputeIds.add(store.buildingId[outSlot] ?? 0);
    }
    const bIdx = store.sparseIndex[slot] ?? -1;
    if (bIdx >= 0) {
      const b3 = bIdx * 3;
      const inCount = store.beltPool.inBeltCount[bIdx] ?? 0;
      for (let k = 0; k < inCount; k += 1) {
        const inSlot = store.beltPool.inBeltSlots[b3 + k] ?? -1;
        if (inSlot >= 0) {
          recomputeIds.add(store.buildingId[inSlot] ?? 0);
        }
      }
    }
  }

  // 3. Clear ONLY removedIds and recomputeIds.
  for (const id of state.removedIds) {
    clearIncrementalDiagForId(state, id);
  }
  for (const id of recomputeIds) {
    clearIncrementalDiagForId(state, id);
  }

  let hasDirtyBelt = false;
  const dirtyBeltSlots: number[] = [];

  for (const id of recomputeIds) {
    const slot = slotOf(store, id);
    if (slot < 0) continue;

    const kindCode = store.kind[slot] ?? 0;
    const itemId = store.itemId[slot] ?? 0;
    const variant = store.variant[slot] ?? 0;
    const pos: Vector3 = {
      x: store.posX[slot] ?? 0,
      y: store.posY[slot] ?? 0,
      z: store.posZ[slot] ?? 0,
    };
    const yaw = store.yaw[slot] ?? 0;

    if (
      !isBuildableY(pos.y) ||
      (kindCode === KIND_CODE.Sorter && !isBuildableY(store.endPosY[slot] ?? 0))
    ) {
      state.outOfLatIds.add(id);
    }
    if (kindCode === KIND_CODE.PlanetaryShieldGenerator) state.shieldIds.add(id);
    if (kindCode === KIND_CODE.HoloBeacon) state.holoBeaconIds.add(id);

    const unary: Diagnostic[] = [];
    if (isOutOfBuildHeight(pos.z)) {
      pushDiag(unary, DiagnosticCode.OUT_OF_HEIGHT, [buildingRef(id)]);
    }

    if (kindCode === KIND_CODE.LogisticsDistributor) {
      const bottom = store.stackBottomSlot[slot] ?? -1;
      if (bottom < 0 || yawDeltaDegrees(yaw, store.yaw[bottom] ?? 0) > 0.01) {
        pushDiag(unary, DiagnosticCode.NEED_DEPOT, [buildingRef(id)]);
      }
    } else if (isMultiLevelGroundStackKind(kindCode)) {
      let depth = 1;
      let cur = slot;
      while (true) {
        const bottom = store.stackBottomSlot[cur] ?? -1;
        if (bottom < 0) break;
        cur = bottom;
        depth += 1;
        if (depth > 128) break;
      }
      if (exceedsStackLimit(kindCode, pos.z, depth)) {
        pushDiag(unary, DiagnosticCode.STACK_LIMIT, [buildingRef(id)]);
      }
      if (Math.abs(store.posZ[cur] ?? 0) > GROUND_HEIGHT_TOLERANCE) {
        pushDiag(unary, DiagnosticCode.NEED_GROUND, [buildingRef(id)]);
      }
    } else if (!isGroundOptionalKind(kindCode) && Math.abs(pos.z) > GROUND_HEIGHT_TOLERANCE) {
      pushDiag(unary, DiagnosticCode.NEED_GROUND, [buildingRef(id)]);
    }

    let worldPos: Vector3 | undefined;
    if (kindCode === KIND_CODE.Sorter) {
      const sIdx = store.sparseIndex[slot] ?? -1;
      if (sIdx >= 0) {
        const sp = store.sorterPool;
        const inKind = (sp.inTargetSlot[sIdx] ?? -1) >= 0 ? (sp.inTargetKind[sIdx] ?? 0) : 0;
        const outKind = (sp.outTargetSlot[sIdx] ?? -1) >= 0 ? (sp.outTargetKind[sIdx] ?? 0) : 0;
        const toPos: Vector3 = {
          x: store.endPosX[slot] ?? 0,
          y: store.endPosY[slot] ?? 0,
          z: store.endPosZ[slot] ?? 0,
        };
        const inRot: Quaternion = {
          x: sp.inRotX[sIdx] ?? 0,
          y: sp.inRotY[sIdx] ?? 0,
          z: sp.inRotZ[sIdx] ?? 0,
          w: sp.inRotW[sIdx] ?? 1,
        };
        const outRot: Quaternion = {
          x: sp.outRotX[sIdx] ?? 0,
          y: sp.outRotY[sIdx] ?? 0,
          z: sp.outRotZ[sIdx] ?? 0,
          w: sp.outRotW[sIdx] ?? 1,
        };
        const inIsBelt = inKind === SORTER_TARGET_KIND.Belt;
        const outIsBelt = outKind === SORTER_TARGET_KIND.Belt;
        let sorterRefWorld: Vector3 | undefined;
        if (inIsBelt && !outIsBelt && (sp.outTargetSlot[sIdx] ?? -1) >= 0) {
          const outSlot = sp.outTargetSlot[sIdx]!;
          sorterRefWorld = toWorld({
            x: store.posX[outSlot] ?? 0,
            y: store.posY[outSlot] ?? 0,
            z: store.posZ[outSlot] ?? 0,
          });
        } else if (!inIsBelt && outIsBelt && (sp.inTargetSlot[sIdx] ?? -1) >= 0) {
          const inSlot = sp.inTargetSlot[sIdx]!;
          sorterRefWorld = toWorld({
            x: store.posX[inSlot] ?? 0,
            y: store.posY[inSlot] ?? 0,
            z: store.posZ[inSlot] ?? 0,
          });
        } else if ((sp.inTargetSlot[sIdx] ?? -1) >= 0 && (sp.outTargetSlot[sIdx] ?? -1) >= 0) {
          const inSlot = sp.inTargetSlot[sIdx]!;
          const outSlot = sp.outTargetSlot[sIdx]!;
          const inW = toWorld({
            x: store.posX[inSlot] ?? 0,
            y: store.posY[inSlot] ?? 0,
            z: store.posZ[inSlot] ?? 0,
          });
          const outW = toWorld({
            x: store.posX[outSlot] ?? 0,
            y: store.posY[outSlot] ?? 0,
            z: store.posZ[outSlot] ?? 0,
          });
          sorterRefWorld = {
            x: (inW.x + outW.x) * 0.5,
            y: (inW.y + outW.y) * 0.5,
            z: (inW.z + outW.z) * 0.5,
          };
        }
        const issues = checkSorterGeometry(
          pos,
          toPos,
          inRot,
          outRot,
          inIsBelt,
          inKind === SORTER_TARGET_KIND.Slot,
          outIsBelt,
          outKind === SORTER_TARGET_KIND.Slot,
          sorterRefWorld,
        );
        for (let k = 0; k < issues.length; k += 1) {
          pushDiag(unary, issues[k]!, [buildingRef(id)]);
        }
        if (inKind === SORTER_TARGET_KIND.Belt) {
          worldPos = worldPos ?? toWorld(pos);
          const inSlot = sp.inTargetSlot[sIdx]!;
          const bw = toWorld({
            x: store.posX[inSlot] ?? 0,
            y: store.posY[inSlot] ?? 0,
            z: store.posZ[inSlot] ?? 0,
          });
          if (vec3DistanceSq(worldPos, bw) > SORTER_BELT_MAX_DIST_SQ) {
            recordIncrementalPair(
              state,
              DiagnosticCode.SORTER_BELT_TOO_FAR,
              id,
              store.buildingId[inSlot] ?? 0,
              [buildingRef(id), buildingRef(store.buildingId[inSlot] ?? 0)],
            );
          }
        }
        if (outKind === SORTER_TARGET_KIND.Belt) {
          const outSlot = sp.outTargetSlot[sIdx]!;
          const bw = toWorld({
            x: store.posX[outSlot] ?? 0,
            y: store.posY[outSlot] ?? 0,
            z: store.posZ[outSlot] ?? 0,
          });
          if (vec3DistanceSq(toWorld(toPos), bw) > SORTER_BELT_MAX_DIST_SQ) {
            recordIncrementalPair(
              state,
              DiagnosticCode.SORTER_BELT_TOO_FAR,
              id,
              store.buildingId[outSlot] ?? 0,
              [buildingRef(id), buildingRef(store.buildingId[outSlot] ?? 0)],
            );
          }
        }
      }
    }

    if (unary.length > 0) {
      state.unaryById.set(id, unary);
    }

    // Broad-phase / narrow-phase collisions & belt port checks
    if (kindCode === KIND_CODE.Sorter) {
      const [vx, vy, vz] = computeSorterDedupVectorWorld(
        pos.x,
        pos.y,
        pos.z,
        store.endPosX[slot] ?? 0,
        store.endPosY[slot] ?? 0,
        store.endPosZ[slot] ?? 0,
      );
      const cx = Math.floor(vx / SORTER_DEDUP_CELL_M);
      const cy = Math.floor(vy / SORTER_DEDUP_CELL_M);
      const cz = Math.floor(vz / SORTER_DEDUP_CELL_M);
      const key = sorterDedupCellKey(itemId, cx, cy, cz);
      state.sorterDedupCellById.set(id, key);
      let selfBucket = state.sorterDedupBuckets.get(key);
      if (selfBucket === undefined) {
        selfBucket = new Set();
        state.sorterDedupBuckets.set(key, selfBucket);
      }
      selfBucket.add(id);
      for (let dx = -1; dx <= 1; dx += 1) {
        for (let dy = -1; dy <= 1; dy += 1) {
          for (let dz = -1; dz <= 1; dz += 1) {
            const nBucket = state.sorterDedupBuckets.get(
              sorterDedupCellKey(itemId, cx + dx, cy + dy, cz + dz),
            );
            if (nBucket === undefined) continue;
            for (const otherId of nBucket) {
              if (otherId === id) continue;
              const oSlot = slotOf(store, otherId);
              if (oSlot < 0) continue;
              const [ovx, ovy, ovz] = computeSorterDedupVectorWorld(
                store.posX[oSlot] ?? 0,
                store.posY[oSlot] ?? 0,
                store.posZ[oSlot] ?? 0,
                store.endPosX[oSlot] ?? 0,
                store.endPosY[oSlot] ?? 0,
                store.endPosZ[oSlot] ?? 0,
              );
              if (
                Math.abs(vx - ovx) <= SORTER_DEDUP_BUCKET_EDGE &&
                Math.abs(vy - ovy) <= SORTER_DEDUP_BUCKET_EDGE &&
                Math.abs(vz - ovz) <= SORTER_DEDUP_BUCKET_EDGE
              ) {
                recordIncrementalPair(state, DiagnosticCode.SORTER_OVERLAP, id, otherId, [
                  buildingRef(id),
                  buildingRef(otherId),
                ]);
              }
            }
          }
        }
      }
    }
    if (kindCode === KIND_CODE.ConveyorBelt) {
      hasDirtyBelt = true;
      dirtyBeltSlots.push(slot);
      const bw = toWorld(pos);
      // Pad the belt query by +0.5 m beyond BELT_COLLIDER_RADIUS to cover facility port corridors.
      fillBeltSphereAabb(bw, BELT_COLLIDER_RADIUS + 0.5, SCRATCH_AABB);
      bvh.queryAabb(SCRATCH_AABB, BVH_MASK_FACILITY, queryScratch);
      for (let q = 0; q < queryScratch.length; q += 1) {
        const facSlot = queryScratch[q]!;
        const facId = store.buildingId[facSlot] ?? 0;
        const facObbs = bvh.getObbs(facId, facSlot);
        if (facObbs.length === 0) continue;
        evaluateSingleBeltVsFacility(
          store,
          state,
          facId,
          facSlot,
          store.itemId[facSlot] ?? 0,
          store.kind[facSlot] ?? 0,
          store.variant[facSlot] ?? 0,
          {
            x: store.posX[facSlot] ?? 0,
            y: store.posY[facSlot] ?? 0,
            z: store.posZ[facSlot] ?? 0,
          },
          store.yaw[facSlot] ?? 0,
          facObbs,
          slot,
          id,
        );
      }
      continue;
    }

    // Spacing rules against ALL live neighbors via BVH
    worldPos = worldPos ?? toWorld(pos);
    for (let g = 0; g < SPACING_RULE_GROUPS.length; g += 1) {
      const group = SPACING_RULE_GROUPS[g]!;
      if (!group.matches(kindCode, itemId)) continue;
      const r = group.maxRadiusMetres + 1;
      SCRATCH_AABB.minX = worldPos.x - r;
      SCRATCH_AABB.minY = worldPos.y - r;
      SCRATCH_AABB.minZ = worldPos.z - r;
      SCRATCH_AABB.maxX = worldPos.x + r;
      SCRATCH_AABB.maxY = worldPos.y + r;
      SCRATCH_AABB.maxZ = worldPos.z + r;
      bvh.queryAabb(SCRATCH_AABB, BVH_MASK_FACILITY, queryScratch);
      for (let q = 0; q < queryScratch.length; q += 1) {
        const otherSlot = queryScratch[q]!;
        if (otherSlot === slot) continue;
        const otherKind = store.kind[otherSlot] ?? 0;
        const otherItemId = store.itemId[otherSlot] ?? 0;
        if (!group.matches(otherKind, otherItemId)) continue;
        const rule = group.evaluatePair(kindCode, otherKind);
        if (rule === null) continue;
        const otherW = toWorld({
          x: store.posX[otherSlot] ?? 0,
          y: store.posY[otherSlot] ?? 0,
          z: store.posZ[otherSlot] ?? 0,
        });
        if (vec3DistanceSq(worldPos, otherW) < rule.minDistSq) {
          const otherId = store.buildingId[otherSlot] ?? 0;
          recordIncrementalPair(state, rule.code, id, otherId, [
            buildingRef(id),
            buildingRef(otherId),
          ]);
        }
      }
    }

    // EJECTOR_BLOCKED is only checked against existing factory buildings in diagnoseMerge
    // (matching DSP BuildTool_BlueprintPaste.CheckBuildConditions).

    const obbs = bvh.getObbs(id, slot);
    if (obbs.length === 0) continue;
    fillObbsAabb(obbs, SCRATCH_AABB);
    if (kindCode === KIND_CODE.Sorter) {
      bvh.queryAabb(SCRATCH_AABB, BVH_MASK_SORTER, queryScratch);
      for (let q = 0; q < queryScratch.length; q += 1) {
        const otherSlot = queryScratch[q]!;
        if (otherSlot === slot) continue;
        const otherId = store.buildingId[otherSlot] ?? 0;
        const otherObbs = bvh.getObbs(otherId, otherSlot);
        let hit = false;
        for (let oi = 0; oi < obbs.length && !hit; oi += 1) {
          for (let oj = 0; oj < otherObbs.length; oj += 1) {
            if (obbIntersectsObb(obbs[oi]!, otherObbs[oj]!)) {
              hit = true;
              break;
            }
          }
        }
        if (hit) {
          recordIncrementalPair(state, DiagnosticCode.COLLIDE, id, otherId, [
            buildingRef(id),
            buildingRef(otherId),
          ]);
        }
      }
    } else {
      bvh.queryAabb(SCRATCH_AABB, BVH_MASK_FACILITY | BVH_MASK_BELT, queryScratch);
      for (let q = 0; q < queryScratch.length; q += 1) {
        const otherSlot = queryScratch[q]!;
        if (otherSlot === slot) continue;
        const otherKind = store.kind[otherSlot] ?? 0;
        const otherId = store.buildingId[otherSlot] ?? 0;
        if (otherKind === KIND_CODE.ConveyorBelt) {
          evaluateSingleBeltVsFacility(
            store,
            state,
            id,
            slot,
            itemId,
            kindCode,
            variant,
            pos,
            yaw,
            obbs,
            otherSlot,
            otherId,
          );
          continue;
        }
        if (store.stackBottomSlot[slot] === otherSlot || store.stackTopSlot[slot] === otherSlot) {
          continue;
        }
        const otherObbs = bvh.getObbs(otherId, otherSlot);
        let hit = false;
        for (let oi = 0; oi < obbs.length && !hit; oi += 1) {
          for (let oj = 0; oj < otherObbs.length; oj += 1) {
            if (obbIntersectsObb(obbs[oi]!, otherObbs[oj]!)) {
              hit = true;
              break;
            }
          }
        }
        if (hit) {
          recordIncrementalPair(state, DiagnosticCode.COLLIDE, id, otherId, [
            buildingRef(id),
            buildingRef(otherId),
          ]);
        }
      }
    }
  }

  // 4. Local 3D spherical belt overlap ONLY when recomputeIds contains a ConveyorBelt
  if (hasDirtyBelt) {
    const beltSlotSet = new Set<number>();
    for (let i = 0; i < dirtyBeltSlots.length; i += 1) {
      const slot = dirtyBeltSlots[i]!;
      beltSlotSet.add(slot);
      const w = toWorld({
        x: store.posX[slot] ?? 0,
        y: store.posY[slot] ?? 0,
        z: store.posZ[slot] ?? 0,
      });
      // 1.5 m window gathers neighboring belts for bucket overlap; findLocalBeltOverlaps reads
      // full-store topology so only pairs touching recomputeIds are recorded.
      const r = 1.5;
      SCRATCH_AABB.minX = w.x - r;
      SCRATCH_AABB.minY = w.y - r;
      SCRATCH_AABB.minZ = w.z - r;
      SCRATCH_AABB.maxX = w.x + r;
      SCRATCH_AABB.maxY = w.y + r;
      SCRATCH_AABB.maxZ = w.z + r;
      bvh.queryAabb(SCRATCH_AABB, BVH_MASK_BELT, queryScratch);
      for (let q = 0; q < queryScratch.length; q += 1) {
        beltSlotSet.add(queryScratch[q]!);
      }
    }
    const localBelts = [...beltSlotSet];
    findLocalBeltOverlaps(store, localBelts, (idA, idB) => {
      if (recomputeIds.has(idA) || recomputeIds.has(idB)) {
        recordIncrementalPair(state, DiagnosticCode.BELT_OVERLAP, idA, idB, [
          buildingRef(idA),
          buildingRef(idB),
        ]);
      }
    });
  }

  state.dirtyIds.clear();
  state.removedIds.clear();
  state.lastDiagnosticRevision = store.diagnosticRevision;
  const assembled = assembleIncrementalDiagnostics(state);
  state.cachedResult = assembled;
  return assembled;
}

/**
 * Diagnoses a {@link Factory} or filtered {@link FactoryView} at its actual unified planetary
 * coordinates `(x_eq, y_lat, z)` against native DSP spherical blueprint-paste collision, belt
 * deduplication bucket overlap, ground/stack support, elevation, planetary latitude bounds
 * (`[-250, +250]`), sorter, and spacing rules.
 *
 * Buildings outside a filtered {@link FactoryView} are ignored.
 *
 * @param factory - Full factory or filtered ROI view to diagnose.
 * @returns Structured diagnostics (empty when clean).
 * @throws {@link FactoryError} (`EDIT_ACTIVE` | `INVALID_ARGUMENT`) if an edit is active or `factory` is invalid.
 */
export function diagnoseFactory(factory: FactoryView): readonly Diagnostic[] {
  const binding = requireFactoryViewBinding(factory, "factory");
  assertNotEditing(binding, "factory");
  if (binding.isFiltered) {
    return runSingleViewDiagnostics(binding);
  }
  const store = binding.store;
  const state = getIncrementalDiagState(store);
  if (!state.needsFullRebuild && state.lastDiagnosticRevision === store.diagnosticRevision) {
    return state.cachedResult;
  }
  // Small factories (< 1024 buildings) scan faster outright than maintaining the incremental closure.
  if (state.needsFullRebuild || store.count < 1024) {
    return rebuildIncrementalDiagState(binding, state);
  }
  return updateIncrementalDiagState(store, state);
}

interface SourceItem {
  readonly id: number;
  readonly slot: number;
  readonly kindCode: number;
  readonly itemId: number;
  readonly variant: number;
  readonly pos: Vector3;
  readonly endPos: Vector3;
  readonly worldPos: Vector3;
  readonly yaw: number;
  readonly inRot?: Quaternion;
  readonly outRot?: Quaternion;
  readonly inIsBelt: boolean;
  readonly inIsSlot: boolean;
  readonly outIsBelt: boolean;
  readonly outIsSlot: boolean;
  readonly obbs: readonly ObbBox[];
}

function yawDeltaDegrees(upperYaw: number, lowerYaw: number): number {
  let delta = Math.fround((upperYaw - lowerYaw) % 360);
  if (delta > 180) delta -= 360;
  else if (delta < -180) delta += 360;
  return Math.abs(delta);
}

interface SpatialTargetIndex {
  queryAabb(bounds: Aabb3, mask: number, outSlots: number[]): void;
  getObbs(id: number, slot: number): readonly ObbBox[];
}

const EMPTY_SPATIAL_TARGET_INDEX: SpatialTargetIndex = {
  queryAabb(_bounds: Aabb3, _mask: number, outSlots: number[]): void {
    outSlots.length = 0;
  },
  getObbs(): readonly ObbBox[] {
    return [];
  },
};

function createSparseTargetSpatialIndex(
  store: FactoryStore,
  slots: readonly number[],
  includesFn: (s: number) => boolean,
): SpatialTargetIndex {
  const cellM = 12;
  const grid = new Map<CellKey3D, number[]>();
  const obbsBySlot = new Map<number, readonly ObbBox[]>();

  const insertBox = (slot: number, box: Aabb3): void => {
    const x0 = Math.floor(box.minX / cellM);
    const x1 = Math.floor(box.maxX / cellM);
    const y0 = Math.floor(box.minY / cellM);
    const y1 = Math.floor(box.maxY / cellM);
    const z0 = Math.floor(box.minZ / cellM);
    const z1 = Math.floor(box.maxZ / cellM);
    for (let cx = x0; cx <= x1; cx += 1) {
      for (let cy = y0; cy <= y1; cy += 1) {
        for (let cz = z0; cz <= z1; cz += 1) {
          const key = packCell3D(cx, cy, cz);
          const bucket = grid.get(key);
          if (bucket !== undefined) bucket.push(slot);
          else grid.set(key, [slot]);
        }
      }
    }
  };

  for (let i = 0; i < slots.length; i += 1) {
    const slot = slots[i]!;
    const kindCode = store.kind[slot] ?? 0;
    if (kindCode === KIND_CODE.ConveyorBelt) {
      const bw = toWorld({
        x: store.posX[slot] ?? 0,
        y: store.posY[slot] ?? 0,
        z: store.posZ[slot] ?? 0,
      });
      fillBeltSphereAabb(bw, BELT_COLLIDER_RADIUS, SCRATCH_AABB);
      insertBox(slot, SCRATCH_AABB);
    } else {
      const obbs = buildBuildingObbsForSlot(store, slot, includesFn);
      obbsBySlot.set(slot, obbs);
      if (obbs.length > 0) {
        fillObbsAabb(obbs, SCRATCH_AABB);
        insertBox(slot, SCRATCH_AABB);
      }
    }
  }

  return {
    queryAabb(bounds: Aabb3, mask: number, outSlots: number[]): void {
      outSlots.length = 0;
      const x0 = Math.floor(bounds.minX / cellM);
      const x1 = Math.floor(bounds.maxX / cellM);
      const y0 = Math.floor(bounds.minY / cellM);
      const y1 = Math.floor(bounds.maxY / cellM);
      const z0 = Math.floor(bounds.minZ / cellM);
      const z1 = Math.floor(bounds.maxZ / cellM);
      const singleCell = x0 === x1 && y0 === y1 && z0 === z1;
      let seen: Set<number> | null = null;
      for (let cx = x0; cx <= x1; cx += 1) {
        for (let cy = y0; cy <= y1; cy += 1) {
          for (let cz = z0; cz <= z1; cz += 1) {
            const bucket = grid.get(packCell3D(cx, cy, cz));
            if (bucket === undefined) continue;
            for (let k = 0; k < bucket.length; k += 1) {
              const s = bucket[k]!;
              const kc = store.kind[s] ?? 0;
              const bit =
                kc === KIND_CODE.ConveyorBelt
                  ? BVH_MASK_BELT
                  : kc === KIND_CODE.Sorter
                    ? BVH_MASK_SORTER
                    : BVH_MASK_FACILITY;
              if ((bit & mask) === 0) continue;
              if (singleCell) {
                outSlots.push(s);
              } else {
                if (seen === null) seen = new Set();
                if (!seen.has(s)) {
                  seen.add(s);
                  outSlots.push(s);
                }
              }
            }
          }
        }
      }
    },
    getObbs(_id: number, slot: number): readonly ObbBox[] {
      return obbsBySlot.get(slot) ?? [];
    },
  };
}

function buildSparseTargetAuxIndex(
  store: FactoryStore,
  slots: readonly number[],
): StoreMergeAuxIndex {
  const spacingSlotsByGroup: number[][] = SPACING_RULE_GROUPS.map(() => []);
  let holoBeaconCount = 0;
  for (let i = 0; i < slots.length; i += 1) {
    const slot = slots[i]!;
    const kindCode = store.kind[slot] ?? 0;
    if (kindCode === KIND_CODE.Sorter) continue;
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
  return {
    geometryRevision: store.geometryRevision,
    spacingSlotsByGroup,
    spacingGridByGroup: new Array<CachedSpacingGrid | undefined>(SPACING_RULE_GROUPS.length),
    blockerGrid: undefined,
    sorterDedupIndex: undefined,
    slotPosesWorldCache: new Map<number, Float64Array>(),
    holoBeaconCount,
  };
}

function findMergeStackSupport(
  tgtStore: FactoryStore,
  tgtBvh: SpatialTargetIndex,
  item: SourceItem,
  tgtIncludes: ((s: number) => boolean) | undefined,
  queryScratch: number[],
): { readonly supported: boolean; readonly baseDepth: number; readonly baseGrounded: boolean } {
  const box: Aabb3 = {
    minX: item.worldPos.x - 4,
    minY: item.worldPos.y - 4,
    minZ: item.worldPos.z - 4,
    maxX: item.worldPos.x + 4,
    maxY: item.worldPos.y + 4,
    maxZ: item.worldPos.z + 4,
  };
  tgtBvh.queryAabb(box, BVH_MASK_FACILITY, queryScratch);
  for (let q = 0; q < queryScratch.length; q += 1) {
    const tSlot = queryScratch[q]!;
    if (tgtIncludes !== undefined && !tgtIncludes(tSlot)) continue;
    const tKind = tgtStore.kind[tSlot] ?? 0;
    if (!canStackKinds(item.kindCode, tKind)) continue;
    const tPos: Vector3 = {
      x: tgtStore.posX[tSlot] ?? 0,
      y: tgtStore.posY[tSlot] ?? 0,
      z: tgtStore.posZ[tSlot] ?? 0,
    };
    const tYaw = tgtStore.yaw[tSlot] ?? 0;
    const expected = localOffsetToWorld(
      tPos,
      tYaw,
      getStackJointLocal(item.kindCode, tgtStore.itemId[tSlot] ?? 0),
    );
    if (vec3DistanceSq(item.worldPos, expected) > STACK_JOINT_WORLD_SQ) continue;

    // Only LogisticsDistributor requires <= 0.01 deg yaw match onto an existing storage depot;
    // multi-level upper stacks allow arbitrary yaw in DSP blueprint paste.
    if (
      item.kindCode === KIND_CODE.LogisticsDistributor &&
      yawDeltaDegrees(item.yaw, tYaw) > 0.01
    ) {
      continue;
    }

    let depth = 1;
    let cur = tSlot;
    while (true) {
      const bottom = tgtStore.stackBottomSlot[cur] ?? -1;
      if (bottom < 0 || (tgtIncludes !== undefined && !tgtIncludes(bottom))) break;
      cur = bottom;
      depth += 1;
      if (depth > 128) break;
    }
    const baseGrounded = Math.abs(tgtStore.posZ[cur] ?? 0) <= GROUND_HEIGHT_TOLERANCE;
    return { supported: true, baseDepth: depth, baseGrounded };
  }
  return { supported: false, baseDepth: 0, baseGrounded: false };
}

function getBeltDirectionWorld(
  store: FactoryStore,
  slot: number,
  includesFn?: (s: number) => boolean,
): { readonly outDir: Vector3 | null; readonly inDir: Vector3 | null } {
  const posWorld = toWorld({
    x: store.posX[slot] ?? 0,
    y: store.posY[slot] ?? 0,
    z: store.posZ[slot] ?? 0,
  });
  let outDir: Vector3 | null = null;
  const outSlot = store.beltOutSlot[slot] ?? -1;
  if (outSlot >= 0 && (includesFn === undefined || includesFn(outSlot))) {
    const d = vec3Sub(
      toWorld({
        x: store.posX[outSlot] ?? 0,
        y: store.posY[outSlot] ?? 0,
        z: store.posZ[outSlot] ?? 0,
      }),
      posWorld,
    );
    if (d.x * d.x + d.y * d.y + d.z * d.z > 1e-8) outDir = vec3Normalize(d);
  }
  let inDir: Vector3 | null = null;
  const inSlot = resolveMainInputSlot(store, slot, includesFn);
  if (inSlot >= 0) {
    const d = vec3Sub(
      posWorld,
      toWorld({
        x: store.posX[inSlot] ?? 0,
        y: store.posY[inSlot] ?? 0,
        z: store.posZ[inSlot] ?? 0,
      }),
    );
    if (d.x * d.x + d.y * d.y + d.z * d.z > 1e-8) inDir = vec3Normalize(d);
  }
  return { outDir, inDir };
}

function scanMultiBandDestZones(sourceItems: readonly SourceItem[]): {
  readonly outOfPolarRefs: DiagnosticRef[];
  readonly destMinZone: number;
  readonly destMaxZone: number;
} {
  let destMinZone = PLANET_ZONES.length - 1;
  let destMaxZone = 0;
  const outOfPolarRefs: DiagnosticRef[] = [];
  for (let i = 0; i < sourceItems.length; i += 1) {
    const item = sourceItems[i]!;
    if (
      !isBuildableY(item.pos.y) ||
      (item.kindCode === KIND_CODE.Sorter && !isBuildableY(item.endPos.y))
    ) {
      outOfPolarRefs.push(buildingRef(item.id));
    }
    const z1 = clampZoneIndexForY(item.pos.y);
    if (z1 < destMinZone) destMinZone = z1;
    if (z1 > destMaxZone) destMaxZone = z1;
    if (item.kindCode === KIND_CODE.Sorter) {
      const z2 = clampZoneIndexForY(item.endPos.y);
      if (z2 < destMinZone) destMinZone = z2;
      if (z2 > destMaxZone) destMaxZone = z2;
    }
  }
  return { outOfPolarRefs, destMinZone, destMaxZone };
}

function checkTropicMeridianAlignment(
  startZoneIdx: number,
  areaCount: number,
  rawShiftEq: number,
  out: MergeDiagnostic[],
): void {
  const shiftEq = wrapLongitude(rawShiftEq);
  for (let j = 0; j < areaCount; j += 1) {
    const z = PLANET_ZONES[startZoneIdx + j]!;
    const localShift = shiftEq / z.stepX;
    if (Math.abs(localShift - Math.round(localShift)) > TROPIC_OFFSET_EQ_EPSILON) {
      pushMergeDiag(out, DiagnosticCode.BLUEPRINT_NOT_ALIGN_TROPIC_ANCHOR, [], []);
      return;
    }
  }
}

function checkMultiBandTropicPlacement(
  sourceItems: readonly SourceItem[],
  transform: ResolvedMergeTransform,
  out: MergeDiagnostic[],
): void {
  const srcMin = transform.sourceMinZoneIdx;
  const srcMax = transform.sourceMaxZoneIdx;
  const areaCount = srcMax - srcMin + 1;

  if (transform.isSamePolePivot) {
    // A same-pole pivot spin preserves every building's latitude zone; validate polar bounds and
    // shared meridian alignment for the effective longitude shift `poleSpinDeltaX`.
    const { outOfPolarRefs } = scanMultiBandDestZones(sourceItems);
    if (outOfPolarRefs.length > 0) {
      pushMergeDiag(out, DiagnosticCode.BLUEPRINT_AREA_NOT_ENOUGH_SPACE, outOfPolarRefs, []);
      return;
    }
    checkTropicMeridianAlignment(srcMin, areaCount, transform.poleSpinDeltaX, out);
    return;
  }

  const normYaw = ((Math.round(transform.yaw) % 360) + 360) % 360;
  const yawDiff = Math.abs(transform.yaw - Math.round(transform.yaw));
  if (yawDiff > 1e-3 || (normYaw !== 0 && normYaw !== 180)) {
    pushMergeDiag(out, DiagnosticCode.BLUEPRINT_WRONG_TROPIC_RATIO, [], []);
    return;
  }

  const flipped = normYaw === 180;
  const { outOfPolarRefs, destMinZone, destMaxZone } = scanMultiBandDestZones(sourceItems);
  if (outOfPolarRefs.length > 0) {
    pushMergeDiag(out, DiagnosticCode.BLUEPRINT_AREA_NOT_ENOUGH_SPACE, outOfPolarRefs, []);
    return;
  }

  if (destMaxZone - destMinZone + 1 !== areaCount) {
    pushMergeDiag(out, DiagnosticCode.BLUEPRINT_AREA_NOT_ENOUGH_SPACE, [], []);
    return;
  }

  // Check 2-area ratio compatibility (polar-cap sources require exact match) or exact segment sequence (3+ areas)
  if (areaCount === 2) {
    const srcZ0 = PLANET_ZONES[flipped ? srcMax : srcMin]!;
    const srcZ1 = PLANET_ZONES[flipped ? srcMin : srcMax]!;
    const dstZ0 = PLANET_ZONES[destMinZone]!;
    const dstZ1 = PLANET_ZONES[destMaxZone]!;
    if (!isTwoZoneTropicCompatible(srcZ0, srcZ1, dstZ0, dstZ1)) {
      pushMergeDiag(out, DiagnosticCode.BLUEPRINT_WRONG_TROPIC_RATIO, [], []);
      return;
    }
  } else {
    for (let j = 0; j < areaCount; j += 1) {
      const srcIdx = flipped ? srcMax - j : srcMin + j;
      if (PLANET_ZONES[srcIdx]!.areaSegments !== PLANET_ZONES[destMinZone + j]!.areaSegments) {
        pushMergeDiag(out, DiagnosticCode.BLUEPRINT_WRONG_TROPIC_RATIO, [], []);
        return;
      }
    }
  }

  // Check shared meridian alignment across every destination tropic boundary.
  // Works for same-segment, 2-area ratio-rescaled (`xScale != 1`), and 180-degree flipped pastes.
  checkTropicMeridianAlignment(
    destMinZone,
    areaCount,
    transform.anchor.x - transform.origin.x * transform.cosYaw * transform.xScale,
    out,
  );
}

/**
 * Diagnoses merging `source` into `target` under planetary placement `options` (`origin`,
 * `anchor`, `yaw`) against native DSP spherical blueprint-paste collision, belt deduplication,
 * support/stack, port/slot conflict (`PORT_OCCUPIED` / `SLOT_OCCUPIED`), sorter, spacing, and
 * tropic alignment/ratio/space rules without mutating either factory.
 *
 * Single-band sources automatically rescale local longitude pitch onto the destination latitude
 * band (supporting `0°/90°/180°/270°` rotation and slot-sorter re-snapping); multi-band sources
 * evaluate native `SnapTropic` rules (ratio reuse for non-polar-cap 2-area sources whose pole-side
 * `areaSegments > 4`, exact segment equality for polar-cap 2-area sources and 3+ areas, shared
 * meridian anchor alignment, and `180°` hemisphere flip). Pivoting around the same exact pole
 * (`±250`) applies a rigid 3D spin around the planet's polar axis. Pass an empty `target` to test
 * placing `source` at any latitude band or orientation without copying or mutating it.
 *
 * @param target - Existing destination factory or filtered ROI view (may be empty for standalone compatibility checks).
 * @param source - Incoming source factory or filtered ROI view.
 * @param options - Optional planetary placement transform (`origin`, `anchor`, `yaw`).
 * @returns Structured two-sided diagnostics (empty when clean to merge).
 * @throws {@link FactoryError} (`EDIT_ACTIVE` | `INVALID_ARGUMENT`) if an edit is active on either factory or `options` are invalid.
 */
export function diagnoseMerge(
  target: FactoryView,
  source: FactoryView,
  options?: FactoryMergeOptions,
): readonly MergeDiagnostic[] {
  const targetBinding = requireFactoryViewBinding(target, "target");
  const sourceBinding = requireFactoryViewBinding(source, "source");
  assertNotEditing(targetBinding, "target");
  assertNotEditing(sourceBinding, "source");

  const srcSlots = sourceBinding.collectSlots();
  const transform = resolvePlanetMergeTransform(sourceBinding, options, srcSlots);
  if (srcSlots.length === 0) {
    return Object.freeze([]);
  }

  const srcStore = sourceBinding.store;
  const tgtStore = targetBinding.store;
  const srcIncludes = sourceBinding.isFiltered
    ? (s: number) => sourceBinding.includesSlot(s)
    : undefined;
  const tgtIncludes = targetBinding.isFiltered
    ? (s: number) => targetBinding.includesSlot(s)
    : undefined;

  const out: MergeDiagnostic[] = [];
  const filteredTargetSlots = targetBinding.isFiltered ? targetBinding.collectSlots() : null;
  const targetIsEmpty =
    tgtStore.count === 0 || (filteredTargetSlots !== null && filteredTargetSlots.length === 0);
  const useSparseTarget =
    filteredTargetSlots !== null && filteredTargetSlots.length * 8 < tgtStore.count;
  const targetBvh: SpatialTargetIndex = targetIsEmpty
    ? EMPTY_SPATIAL_TARGET_INDEX
    : useSparseTarget
      ? createSparseTargetSpatialIndex(tgtStore, filteredTargetSlots, tgtIncludes!)
      : getSyncedFactoryBvh(tgtStore);
  const aux: StoreMergeAuxIndex | null = targetIsEmpty
    ? null
    : useSparseTarget
      ? (buildSparseTargetAuxIndex(tgtStore, filteredTargetSlots) as StoreMergeAuxIndex)
      : getSyncedStoreMergeAuxIndex(tgtStore);
  const queryScratch: number[] = [];

  // 1. A pure east-west rigid shift (or a same-pole rigid spin with zero Z change) rotates around
  //    the planet's polar axis, which is a 3D isometry: pairwise distances, OBB overlaps, and
  //    sorter geometry stay invariant, so we reuse cached self-diagnostics and strip only the
  //    target/placement-dependent codes below.
  const isPureEastWestRigidShift =
    transform.isIdentity ||
    (transform.isSamePolePivot && Math.abs(transform.anchor.z - transform.origin.z) <= 1e-6) ||
    (!transform.hasRotation &&
      Math.abs(transform.xScale - 1) <= 1e-6 &&
      Math.abs(transform.anchor.y - transform.origin.y) <= 1e-6 &&
      Math.abs(transform.anchor.z - transform.origin.z) <= 1e-6);
  const selfDiagCacheKey =
    !sourceBinding.isFiltered && !isPureEastWestRigidShift
      ? `${srcStore.diagnosticRevision}:${Math.round((transform.anchor.y - transform.origin.y) * 1000)}:${Math.round(transform.yaw * 1000)}:${Math.round((transform.anchor.z - transform.origin.z) * 1000)}:${Math.round(transform.xScale * 1e6)}`
      : null;
  const cachedNonRigidSelfDiags =
    selfDiagCacheKey !== null ? lookupSourceSelfDiagCache(srcStore, selfDiagCacheKey) : undefined;
  const runNonRigidSelfChecks = !isPureEastWestRigidShift && cachedNonRigidSelfDiags === undefined;
  const nonRigidSelfOut: MergeDiagnostic[] | null =
    runNonRigidSelfChecks && selfDiagCacheKey !== null ? [] : null;
  const selfDiagTarget = nonRigidSelfOut ?? out;

  if (isPureEastWestRigidShift) {
    const selfDiags = runSingleViewDiagnostics(sourceBinding);
    for (let i = 0; i < selfDiags.length; i += 1) {
      const d = selfDiags[i]!;
      if (
        d.code === DiagnosticCode.OUT_OF_LATITUDE_BOUNDS ||
        d.code === DiagnosticCode.NEED_DEPOT ||
        d.code === DiagnosticCode.NEED_GROUND ||
        d.code === DiagnosticCode.STACK_LIMIT ||
        d.code === DiagnosticCode.EXCEEDED_MAXIMUM ||
        d.code === DiagnosticCode.SORTER_OVERLAP
      ) {
        continue;
      }
      pushMergeDiag(out, d.code, d.refs, []);
    }
  } else if (cachedNonRigidSelfDiags !== undefined) {
    for (let i = 0; i < cachedNonRigidSelfDiags.length; i += 1) {
      out.push(cachedNonRigidSelfDiags[i]!);
    }
  }

  // 2. Transform source items into destination planetary coordinates and re-snap slot sorters.
  const srcItems: SourceItem[] = new Array(srcSlots.length);
  const srcIsUnfiltered = !sourceBinding.isFiltered;
  const srcSlotToIdx = srcIsUnfiltered ? null : new Map<number, number>();
  if (srcSlotToIdx !== null) {
    for (let i = 0; i < srcSlots.length; i += 1) {
      srcSlotToIdx.set(srcSlots[i]!, i);
    }
  }
  const getSrcIdx = (slot: number): number | undefined => {
    if (slot < 0) return undefined;
    if (srcSlotToIdx === null) return slot < srcSlots.length ? slot : undefined;
    return srcSlotToIdx.get(slot);
  };

  const transformedPosByIdx = new Array<Vector3>(srcSlots.length);
  const transformedEndByIdx = new Array<Vector3>(srcSlots.length);
  const transformedYawByIdx = new Array<number>(srcSlots.length);
  const transformedInRotByIdx = new Array<Quaternion | undefined>(srcSlots.length);
  const transformedOutRotByIdx = new Array<Quaternion | undefined>(srcSlots.length);

  for (let i = 0; i < srcSlots.length; i += 1) {
    const slot = srcSlots[i]!;
    const kindCode = srcStore.kind[slot] ?? 0;
    const p = transformGridPoint(
      srcStore.posX[slot] ?? 0,
      srcStore.posY[slot] ?? 0,
      srcStore.posZ[slot] ?? 0,
      transform,
    );
    transformedPosByIdx[i] = p;
    if (kindCode === KIND_CODE.Sorter) {
      const endP = transformGridPoint(
        srcStore.endPosX[slot] ?? 0,
        srcStore.endPosY[slot] ?? 0,
        srcStore.endPosZ[slot] ?? 0,
        transform,
      );
      transformedEndByIdx[i] = endP;
      transformedYawByIdx[i] = srcStore.yaw[slot] ?? 0;
      const sIdx = srcStore.sparseIndex[slot] ?? -1;
      if (sIdx >= 0) {
        const sp = srcStore.sorterPool;
        transformedInRotByIdx[i] = transformLocalQuat(
          {
            x: sp.inRotX[sIdx] ?? 0,
            y: sp.inRotY[sIdx] ?? 0,
            z: sp.inRotZ[sIdx] ?? 0,
            w: sp.inRotW[sIdx] ?? 1,
          },
          transform,
          srcStore.posY[slot] ?? 0,
          p,
        );
        transformedOutRotByIdx[i] = transformLocalQuat(
          {
            x: sp.outRotX[sIdx] ?? 0,
            y: sp.outRotY[sIdx] ?? 0,
            z: sp.outRotZ[sIdx] ?? 0,
            w: sp.outRotW[sIdx] ?? 1,
          },
          transform,
          srcStore.endPosY[slot] ?? srcStore.posY[slot] ?? 0,
          endP,
        );
      }
    } else {
      transformedEndByIdx[i] = p;
      transformedYawByIdx[i] = transformScalarYaw(
        srcStore.yaw[slot] ?? 0,
        transform,
        srcStore.posY[slot] ?? 0,
        p,
      );
    }
  }

  // Re-snap slot-attached sorter endpoints and laterally slide opposite perpendicular belt
  // endpoints in transformed preview space using the exact same helper as `mergeIntoDraft`.
  if (!transform.isIdentity) {
    for (let i = 0; i < srcSlots.length; i += 1) {
      const slot = srcSlots[i]!;
      if ((srcStore.kind[slot] ?? 0) !== KIND_CODE.Sorter) continue;
      const sIdx = srcStore.sparseIndex[slot] ?? -1;
      if (sIdx < 0) continue;
      const sp = srcStore.sorterPool;

      let inSlotHost: TransformedSorterSlotHost | undefined;
      let inBeltHost: TransformedSorterBeltHost | undefined;
      const inTargetIdx = getSrcIdx(sp.inTargetSlot[sIdx] ?? -1);
      if (inTargetIdx !== undefined) {
        if (sp.inTargetKind[sIdx] === SORTER_TARGET_KIND.Slot) {
          const facSlot = srcSlots[inTargetIdx]!;
          inSlotHost = {
            pos: transformedPosByIdx[inTargetIdx]!,
            yaw: transformedYawByIdx[inTargetIdx]!,
            itemId: srcStore.itemId[facSlot] ?? 0,
            slotIndex: sp.inTargetSubIndex[sIdx] ?? 0,
          };
        } else if (sp.inTargetKind[sIdx] === SORTER_TARGET_KIND.Belt) {
          inBeltHost = {
            pos: transformedPosByIdx[inTargetIdx]!,
            yaw: transformedYawByIdx[inTargetIdx]!,
          };
        }
      }

      let outSlotHost: TransformedSorterSlotHost | undefined;
      let outBeltHost: TransformedSorterBeltHost | undefined;
      const outTargetIdx = getSrcIdx(sp.outTargetSlot[sIdx] ?? -1);
      if (outTargetIdx !== undefined) {
        if (sp.outTargetKind[sIdx] === SORTER_TARGET_KIND.Slot) {
          const facSlot = srcSlots[outTargetIdx]!;
          outSlotHost = {
            pos: transformedPosByIdx[outTargetIdx]!,
            yaw: transformedYawByIdx[outTargetIdx]!,
            itemId: srcStore.itemId[facSlot] ?? 0,
            slotIndex: sp.outTargetSubIndex[sIdx] ?? 0,
          };
        } else if (sp.outTargetKind[sIdx] === SORTER_TARGET_KIND.Belt) {
          outBeltHost = {
            pos: transformedPosByIdx[outTargetIdx]!,
            yaw: transformedYawByIdx[outTargetIdx]!,
          };
        }
      }

      if (inSlotHost === undefined && outSlotHost === undefined) continue;
      const snapped = snapTransformedSorterPose(
        transformedPosByIdx[i]!,
        transformedInRotByIdx[i] ?? { x: 0, y: 0, z: 0, w: 1 },
        transformedEndByIdx[i]!,
        transformedOutRotByIdx[i] ?? { x: 0, y: 0, z: 0, w: 1 },
        inSlotHost,
        outSlotHost,
        inBeltHost,
        outBeltHost,
      );
      transformedPosByIdx[i] = snapped.inPos;
      transformedEndByIdx[i] = snapped.outPos;
      transformedInRotByIdx[i] = snapped.inRot;
      transformedOutRotByIdx[i] = snapped.outRot;
    }
  }

  const sourceSpacingBuckets: SpacingEntry[][] = SPACING_RULE_GROUPS.map(() => []);
  const sourceEjectorBlockers: EjectorBlockerEntry[] = [];
  const sourceShieldIds: number[] = [];
  const sourceHoloBeaconIds: number[] = [];

  for (let i = 0; i < srcSlots.length; i += 1) {
    const slot = srcSlots[i]!;
    const id = srcStore.buildingId[slot] ?? 0;
    const kindCode = srcStore.kind[slot] ?? 0;
    const itemId = srcStore.itemId[slot] ?? 0;
    const variant = srcStore.variant[slot] ?? 0;
    const pos = transformedPosByIdx[i]!;
    const endPos = transformedEndByIdx[i]!;
    const yaw = transformedYawByIdx[i]!;
    const worldPos = toWorld(pos);

    let inIsBelt = false;
    let inIsSlot = false;
    let outIsBelt = false;
    let outIsSlot = false;
    let inRot: Quaternion | undefined;
    let outRot: Quaternion | undefined;

    if (kindCode === KIND_CODE.Sorter) {
      const sIdx = srcStore.sparseIndex[slot] ?? -1;
      if (sIdx >= 0) {
        const sp = srcStore.sorterPool;
        const inSlot = sp.inTargetSlot[sIdx] ?? -1;
        const outSlot = sp.outTargetSlot[sIdx] ?? -1;
        const inVis = inSlot >= 0 && (srcIncludes === undefined || srcIncludes(inSlot));
        const outVis = outSlot >= 0 && (srcIncludes === undefined || srcIncludes(outSlot));
        inIsBelt = inVis && sp.inTargetKind[sIdx] === SORTER_TARGET_KIND.Belt;
        inIsSlot = inVis && sp.inTargetKind[sIdx] === SORTER_TARGET_KIND.Slot;
        outIsBelt = outVis && sp.outTargetKind[sIdx] === SORTER_TARGET_KIND.Belt;
        outIsSlot = outVis && sp.outTargetKind[sIdx] === SORTER_TARGET_KIND.Slot;
        inRot = transformedInRotByIdx[i];
        outRot = transformedOutRotByIdx[i];
      }
    }

    const obbs =
      kindCode === KIND_CODE.ConveyorBelt
        ? []
        : buildBuildingObbs(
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

    const item: SourceItem = {
      id,
      slot,
      kindCode,
      itemId,
      variant,
      pos,
      endPos,
      worldPos,
      yaw,
      inRot,
      outRot,
      inIsBelt,
      inIsSlot,
      outIsBelt,
      outIsSlot,
      obbs,
    };
    srcItems[i] = item;

    if (kindCode === KIND_CODE.PlanetaryShieldGenerator) sourceShieldIds.push(id);
    if (kindCode === KIND_CODE.HoloBeacon) sourceHoloBeaconIds.push(id);
    for (let g = 0; g < SPACING_RULE_GROUPS.length; g += 1) {
      if (SPACING_RULE_GROUPS[g]!.matches(kindCode, itemId)) {
        sourceSpacingBuckets[g]!.push({ id, kindCode, worldPos });
      }
    }
    const blocker = createEjectorBlockerEntry(id, itemId, kindCode, variant, pos, yaw);
    if (blocker !== null) sourceEjectorBlockers.push(blocker);
  }

  // 3. Planetary placement checks (single-band vs multi-band)
  if (transform.isSingleZone) {
    const outOfLatRefs: DiagnosticRef[] = [];
    const crossTropicRefs: DiagnosticRef[] = [];
    const anchorZoneIdx = transform.isSamePolePivot
      ? transform.sourcePrimaryZoneIdx
      : clampZoneIndexForY(transform.anchor.y);
    const anchorZone = PLANET_ZONES[anchorZoneIdx]!;
    const srcZone = PLANET_ZONES[transform.sourcePrimaryZoneIdx]!;

    for (let i = 0; i < srcItems.length; i += 1) {
      const item = srcItems[i]!;
      if (
        !isBuildableY(item.pos.y) ||
        (item.kindCode === KIND_CODE.Sorter && !isBuildableY(item.endPos.y))
      ) {
        outOfLatRefs.push(buildingRef(item.id));
      } else {
        const z1 = clampZoneIndexForY(item.pos.y);
        const z2 = item.kindCode === KIND_CODE.Sorter ? clampZoneIndexForY(item.endPos.y) : z1;
        if (z1 !== anchorZoneIdx || z2 !== anchorZoneIdx) {
          crossTropicRefs.push(buildingRef(item.id));
        }
      }
    }
    if (outOfLatRefs.length > 0) {
      pushMergeDiag(out, DiagnosticCode.OUT_OF_LATITUDE_BOUNDS, outOfLatRefs, []);
    }
    if (crossTropicRefs.length > 0 && !transform.isIdentity) {
      pushMergeDiag(out, DiagnosticCode.BLUEPRINT_AREA_CROSS_TROPIC, crossTropicRefs, []);
    }
    const spanEq = getCachedSourceSpanEq(srcStore, sourceBinding.isFiltered, srcItems);
    if (spanEq > 0) {
      const spanLocal = spanEq / srcZone.stepX;
      if (spanLocal >= anchorZone.longitudeGrids) {
        pushMergeDiag(
          out,
          DiagnosticCode.OUT_OF_LONGITUDE_BOUNDS,
          srcItems.map((it) => buildingRef(it.id)),
          [],
        );
      }
    }
  } else if (!transform.isIdentity) {
    checkMultiBandTropicPlacement(srcItems, transform, out);
  }

  // Re-evaluate transformed source self-checks whenever placement is not a pure E-W rigid shift.
  if (runNonRigidSelfChecks) {
    for (let i = 0; i < srcItems.length; i += 1) {
      const item = srcItems[i]!;
      if (isOutOfBuildHeight(item.pos.z)) {
        pushMergeDiag(selfDiagTarget, DiagnosticCode.OUT_OF_HEIGHT, [buildingRef(item.id)], []);
      }
      if (item.kindCode === KIND_CODE.Sorter && item.inRot && item.outRot) {
        const sp = srcStore.sorterPool;
        const sIdx = srcStore.sparseIndex[item.slot] ?? -1;
        let sorterRefWorld: Vector3 | undefined;
        if (sIdx >= 0) {
          const inSlot = sp.inTargetSlot[sIdx] ?? -1;
          const outSlot = sp.outTargetSlot[sIdx] ?? -1;
          const inIdx = getSrcIdx(inSlot);
          const outIdx = getSrcIdx(outSlot);
          if (item.inIsBelt && !item.outIsBelt && outIdx !== undefined) {
            sorterRefWorld = srcItems[outIdx]!.worldPos;
          } else if (!item.inIsBelt && item.outIsBelt && inIdx !== undefined) {
            sorterRefWorld = srcItems[inIdx]!.worldPos;
          } else if (inIdx !== undefined && outIdx !== undefined) {
            const inW = srcItems[inIdx]!.worldPos;
            const outW = srcItems[outIdx]!.worldPos;
            sorterRefWorld = {
              x: (inW.x + outW.x) * 0.5,
              y: (inW.y + outW.y) * 0.5,
              z: (inW.z + outW.z) * 0.5,
            };
          }
        }
        const issues = checkSorterGeometry(
          item.pos,
          item.endPos,
          item.inRot,
          item.outRot,
          item.inIsBelt,
          item.inIsSlot,
          item.outIsBelt,
          item.outIsSlot,
          sorterRefWorld,
        );
        for (let k = 0; k < issues.length; k += 1) {
          pushMergeDiag(selfDiagTarget, issues[k]!, [buildingRef(item.id)], []);
        }
        if (sIdx >= 0) {
          if (item.inIsBelt) {
            const bIdx = getSrcIdx(sp.inTargetSlot[sIdx] ?? -1);
            if (
              bIdx !== undefined &&
              vec3DistanceSq(item.worldPos, srcItems[bIdx]!.worldPos) > SORTER_BELT_MAX_DIST_SQ
            ) {
              pushMergeDiag(
                selfDiagTarget,
                DiagnosticCode.SORTER_BELT_TOO_FAR,
                [buildingRef(item.id)],
                [],
              );
            }
          }
          if (item.outIsBelt) {
            const bIdx = getSrcIdx(sp.outTargetSlot[sIdx] ?? -1);
            if (
              bIdx !== undefined &&
              vec3DistanceSq(toWorld(item.endPos), srcItems[bIdx]!.worldPos) >
                SORTER_BELT_MAX_DIST_SQ
            ) {
              pushMergeDiag(
                selfDiagTarget,
                DiagnosticCode.SORTER_BELT_TOO_FAR,
                [buildingRef(item.id)],
                [],
              );
            }
          }
        }
      }
    }
    for (let g = 0; g < SPACING_RULE_GROUPS.length; g += 1) {
      const selfSpacing: Diagnostic[] = [];
      runSelfSpacingDiagnostics(SPACING_RULE_GROUPS[g]!, sourceSpacingBuckets[g]!, selfSpacing);
      for (let k = 0; k < selfSpacing.length; k += 1) {
        const d = selfSpacing[k]!;
        pushMergeDiag(selfDiagTarget, d.code, d.refs, []);
      }
    }
    // Intra-source EJECTOR_BLOCKED is skipped to match DSP BuildTool_BlueprintPaste.CheckBuildConditions.
    const selfCellM = 12;
    const selfGrid = new Map<CellKey3D, number[]>();
    const selfCount = srcItems.length;
    const seenSelfPair = new Set<number>();
    for (let i = 0; i < selfCount; i += 1) {
      const a = srcItems[i]!;
      if (a.obbs.length === 0) continue;
      let aabb = obbToAabb(a.obbs[0]!);
      for (let oi = 1; oi < a.obbs.length; oi += 1) aabb = unionAabb(aabb, obbToAabb(a.obbs[oi]!));
      const x0 = Math.floor(aabb.minX / selfCellM);
      const x1 = Math.floor(aabb.maxX / selfCellM);
      const y0 = Math.floor(aabb.minY / selfCellM);
      const y1 = Math.floor(aabb.maxY / selfCellM);
      const z0 = Math.floor(aabb.minZ / selfCellM);
      const z1 = Math.floor(aabb.maxZ / selfCellM);
      const multiCell = x0 !== x1 || y0 !== y1 || z0 !== z1;
      for (let cx = x0; cx <= x1; cx += 1) {
        for (let cy = y0; cy <= y1; cy += 1) {
          for (let cz = z0; cz <= z1; cz += 1) {
            const key = packCell3D(cx, cy, cz);
            const bucket = selfGrid.get(key);
            if (bucket !== undefined) {
              for (let k = 0; k < bucket.length; k += 1) {
                const j = bucket[k]!;
                const b = srcItems[j]!;
                if (a.kindCode === KIND_CODE.Sorter && b.kindCode !== KIND_CODE.Sorter) continue;
                if (b.kindCode === KIND_CODE.Sorter && a.kindCode !== KIND_CODE.Sorter) continue;
                if (
                  srcStore.stackBottomSlot[a.slot] === b.slot ||
                  srcStore.stackTopSlot[a.slot] === b.slot
                ) {
                  continue;
                }
                const pairKey = j * selfCount + i;
                if (multiCell && seenSelfPair.has(pairKey)) continue;
                let hit = false;
                for (let oi = 0; oi < a.obbs.length && !hit; oi += 1) {
                  for (let oj = 0; oj < b.obbs.length; oj += 1) {
                    if (obbIntersectsObb(a.obbs[oi]!, b.obbs[oj]!)) {
                      hit = true;
                      break;
                    }
                  }
                }
                if (hit) {
                  seenSelfPair.add(pairKey);
                  pushMergeDiag(
                    selfDiagTarget,
                    DiagnosticCode.COLLIDE,
                    [buildingRef(b.id), buildingRef(a.id)],
                    [],
                  );
                }
              }
              bucket.push(i);
            } else {
              selfGrid.set(key, [i]);
            }
          }
        }
      }
    }
  }

  // Unified NEED_DEPOT / NEED_GROUND / STACK_LIMIT checks for every incoming source building.
  const supportCache = new Map<
    number,
    { readonly supported: boolean; readonly baseDepth: number; readonly baseGrounded: boolean }
  >();
  const getCachedSupport = (idx: number) => {
    const cached = supportCache.get(idx);
    if (cached !== undefined) return cached;
    const res = targetIsEmpty
      ? { supported: false, baseDepth: 0, baseGrounded: false }
      : findMergeStackSupport(tgtStore, targetBvh, srcItems[idx]!, tgtIncludes, queryScratch);
    supportCache.set(idx, res);
    return res;
  };
  for (let i = 0; i < srcItems.length; i += 1) {
    const item = srcItems[i]!;
    if (item.kindCode === KIND_CODE.LogisticsDistributor) {
      const bottom = srcStore.stackBottomSlot[item.slot] ?? -1;
      const hasVisibleSrcSupport =
        bottom >= 0 &&
        (srcIncludes === undefined || srcIncludes(bottom)) &&
        yawDeltaDegrees(item.yaw, srcStore.yaw[bottom] ?? 0) <= 0.01;
      if (!hasVisibleSrcSupport && !getCachedSupport(i).supported) {
        pushMergeDiag(out, DiagnosticCode.NEED_DEPOT, [buildingRef(item.id)], []);
      }
    } else if (isMultiLevelGroundStackKind(item.kindCode)) {
      let depthInSrc = 1;
      let curSlot = item.slot;
      while (true) {
        const bottom = srcStore.stackBottomSlot[curSlot] ?? -1;
        if (bottom < 0 || (srcIncludes !== undefined && !srcIncludes(bottom))) break;
        curSlot = bottom;
        depthInSrc += 1;
        if (depthInSrc > 128) break;
      }
      const baseIdx = getSrcIdx(curSlot) ?? i;
      const baseItem = srcItems[baseIdx]!;
      if (Math.abs(baseItem.pos.z) <= GROUND_HEIGHT_TOLERANCE) {
        if (exceedsStackLimit(item.kindCode, item.pos.z, depthInSrc)) {
          pushMergeDiag(out, DiagnosticCode.STACK_LIMIT, [buildingRef(item.id)], []);
        }
      } else {
        const support = getCachedSupport(baseIdx);
        if (!support.supported) {
          pushMergeDiag(out, DiagnosticCode.NEED_GROUND, [buildingRef(item.id)], []);
          if (exceedsStackLimit(item.kindCode, item.pos.z, depthInSrc)) {
            pushMergeDiag(out, DiagnosticCode.STACK_LIMIT, [buildingRef(item.id)], []);
          }
        } else {
          if (!support.baseGrounded) {
            pushMergeDiag(out, DiagnosticCode.NEED_GROUND, [buildingRef(item.id)], []);
          }
          if (exceedsStackLimit(item.kindCode, item.pos.z, support.baseDepth + depthInSrc)) {
            pushMergeDiag(out, DiagnosticCode.STACK_LIMIT, [buildingRef(item.id)], []);
          }
        }
      }
    } else if (
      !isGroundOptionalKind(item.kindCode) &&
      Math.abs(item.pos.z) > GROUND_HEIGHT_TOLERANCE
    ) {
      pushMergeDiag(out, DiagnosticCode.NEED_GROUND, [buildingRef(item.id)], []);
    }
  }

  // 3b. For non-rigid transforms, re-evaluate source-internal BELT_OVERLAP, SORTER_OVERLAP &
  //     belt-vs-facility port/collision rules in transformed planetary coordinates before empty-target fast exit.
  if (runNonRigidSelfChecks) {
    const srcOverlapRecords = collectOverlapRecords(sourceBinding, "source", transform);
    const srcOverlapPairs = findBeltOverlapPairs(srcOverlapRecords, false, false);
    for (let k = 0; k < srcOverlapPairs.length; k += 1) {
      const { a, b } = srcOverlapPairs[k]!;
      pushMergeDiag(
        selfDiagTarget,
        DiagnosticCode.BELT_OVERLAP,
        [buildingRef(a.id), buildingRef(b.id)],
        [],
      );
    }

    const srcSorterEntries: SorterOverlapEntry[] = [];
    for (let k = 0; k < srcItems.length; k += 1) {
      const sItem = srcItems[k]!;
      if (sItem.kindCode !== KIND_CODE.Sorter) continue;
      const [vx, vy, vz] = computeSorterDedupVectorWorld(
        sItem.pos.x,
        sItem.pos.y,
        sItem.pos.z,
        sItem.endPos.x,
        sItem.endPos.y,
        sItem.endPos.z,
      );
      srcSorterEntries.push({ side: "source", id: sItem.id, itemId: sItem.itemId, vx, vy, vz });
    }
    if (srcSorterEntries.length >= 2) {
      findMergeSorterOverlaps(srcSorterEntries, (a, b) => {
        pushMergeDiag(
          selfDiagTarget,
          DiagnosticCode.SORTER_OVERLAP,
          [buildingRef(a.id), buildingRef(b.id)],
          [],
        );
      });
    }

    const facCellM = 12;
    const srcFacGrid = new Map<CellKey3D, number[]>();
    let srcBeltCount = 0;
    for (let i = 0; i < srcItems.length; i += 1) {
      const a = srcItems[i]!;
      if (a.kindCode === KIND_CODE.ConveyorBelt) {
        srcBeltCount += 1;
        continue;
      }
      if (a.kindCode === KIND_CODE.Sorter || a.obbs.length === 0) continue;
      let aabb = obbToAabb(a.obbs[0]!);
      for (let oi = 1; oi < a.obbs.length; oi += 1) aabb = unionAabb(aabb, obbToAabb(a.obbs[oi]!));
      const x0 = Math.floor(aabb.minX / facCellM);
      const x1 = Math.floor(aabb.maxX / facCellM);
      const y0 = Math.floor(aabb.minY / facCellM);
      const y1 = Math.floor(aabb.maxY / facCellM);
      const z0 = Math.floor(aabb.minZ / facCellM);
      const z1 = Math.floor(aabb.maxZ / facCellM);
      for (let cx = x0; cx <= x1; cx += 1) {
        for (let cy = y0; cy <= y1; cy += 1) {
          for (let cz = z0; cz <= z1; cz += 1) {
            const key = packCell3D(cx, cy, cz);
            const bucket = srcFacGrid.get(key);
            if (bucket !== undefined) bucket.push(i);
            else srcFacGrid.set(key, [i]);
          }
        }
      }
    }

    if (srcBeltCount > 0 && srcFacGrid.size > 0) {
      const seenSelfBeltFac = new Set<number>();
      for (let i = 0; i < srcItems.length; i += 1) {
        const beltItem = srcItems[i]!;
        if (beltItem.kindCode !== KIND_CODE.ConveyorBelt) continue;
        const rawOutSlot = srcStore.beltOutSlot[beltItem.slot] ?? -1;
        const outVis = rawOutSlot >= 0 && (srcIncludes === undefined || srcIncludes(rawOutSlot));
        const outIdx = outVis ? getSrcIdx(rawOutSlot) : undefined;
        const tBeltOutPos = outIdx !== undefined ? transformedPosByIdx[outIdx]! : null;
        const tBeltOutWorld = outIdx !== undefined ? srcItems[outIdx]!.worldPos : null;
        const tOutDir =
          tBeltOutWorld !== null
            ? (() => {
                const d = vec3Sub(tBeltOutWorld, beltItem.worldPos);
                return d.x * d.x + d.y * d.y + d.z * d.z > 1e-8 ? vec3Normalize(d) : null;
              })()
            : null;
        const rawInSlot = resolveMainInputSlot(srcStore, beltItem.slot, srcIncludes);
        const inIdx = rawInSlot >= 0 ? getSrcIdx(rawInSlot) : undefined;
        const tBeltInWorld = inIdx !== undefined ? srcItems[inIdx]!.worldPos : null;
        const tInDir =
          tBeltInWorld !== null
            ? (() => {
                const d = vec3Sub(beltItem.worldPos, tBeltInWorld);
                return d.x * d.x + d.y * d.y + d.z * d.z > 1e-8 ? vec3Normalize(d) : null;
              })()
            : null;
        fillBeltCollider(beltItem.worldPos, tBeltInWorld, tBeltOutWorld, BELT_SHAPE_SCRATCH);
        const r = BELT_COLLIDER_RADIUS;
        const x0 = Math.floor((BELT_SHAPE_SCRATCH.sx - r) / facCellM);
        const x1 = Math.floor((BELT_SHAPE_SCRATCH.sx + r) / facCellM);
        const y0 = Math.floor((BELT_SHAPE_SCRATCH.sy - r) / facCellM);
        const y1 = Math.floor((BELT_SHAPE_SCRATCH.sy + r) / facCellM);
        const z0 = Math.floor((BELT_SHAPE_SCRATCH.sz - r) / facCellM);
        const z1 = Math.floor((BELT_SHAPE_SCRATCH.sz + r) / facCellM);

        for (let cx = x0; cx <= x1; cx += 1) {
          for (let cy = y0; cy <= y1; cy += 1) {
            for (let cz = z0; cz <= z1; cz += 1) {
              const bucket = srcFacGrid.get(packCell3D(cx, cy, cz));
              if (bucket === undefined) continue;
              for (let k = 0; k < bucket.length; k += 1) {
                const fIdx = bucket[k]!;
                const pairKey = i * srcItems.length + fIdx;
                if (seenSelfBeltFac.has(pairKey)) continue;
                seenSelfBeltFac.add(pairKey);
                const fac = srcItems[fIdx]!;

                const bIdx = srcStore.sparseIndex[beltItem.slot] ?? -1;
                if (
                  bIdx >= 0 &&
                  (srcStore.beltPool.inPortBuildingSlot[bIdx] === fac.slot ||
                    srcStore.beltPool.outPortBuildingSlot[bIdx] === fac.slot)
                ) {
                  continue;
                }
                if (
                  fac.kindCode === KIND_CODE.TrafficMonitor ||
                  fac.kindCode === KIND_CODE.SprayCoater ||
                  isAmmoTurretKindCode(fac.kindCode)
                ) {
                  const rawInPort =
                    bIdx >= 0 ? (srcStore.beltPool.inPortBuildingSlot[bIdx] ?? -1) : -1;
                  const inPortVis =
                    rawInPort >= 0 && (srcIncludes === undefined || srcIncludes(rawInPort));
                  const inPortIdx = inPortVis ? getSrcIdx(rawInPort) : undefined;
                  const srcBeltInPortPos =
                    inPortIdx !== undefined ? transformedPosByIdx[inPortIdx]! : null;
                  if (
                    addonPassesBeltPose(
                      fac.pos,
                      fac.yaw,
                      fac.kindCode,
                      beltItem.pos,
                      tBeltOutPos,
                      undefined,
                      srcBeltInPortPos,
                    ) ||
                    addonPass2ExemptsBeltPose(fac.pos, fac.yaw, fac.kindCode, beltItem.worldPos)
                  ) {
                    continue;
                  }
                }
                if (
                  isBeltConnectedToFacilityWithin2Hops(
                    srcStore,
                    beltItem.slot,
                    fac.slot,
                    srcIncludes,
                  )
                ) {
                  continue;
                }
                if (!beltColliderIntersectsObbs(BELT_SHAPE_SCRATCH, fac.obbs)) {
                  continue;
                }
                const portPool = getPortPoolForKind(srcStore, fac.kindCode);
                if (portPool !== null) {
                  const portMatch = matchBeltToFacilityPort(
                    fac.itemId,
                    fac.kindCode,
                    fac.variant,
                    fac.pos,
                    fac.yaw,
                    beltItem.pos,
                    tOutDir,
                    tInDir,
                  );
                  if (portMatch !== null) {
                    const pIdx = srcStore.sparseIndex[fac.slot] ?? -1;
                    if (pIdx >= 0) {
                      const pBelt =
                        portPool.portBeltSlots[pIdx * portPool.stride + portMatch.portIndex] ?? -1;
                      if (pBelt >= 0 && (srcIncludes === undefined || srcIncludes(pBelt))) {
                        pushMergeDiag(
                          selfDiagTarget,
                          DiagnosticCode.PORT_OCCUPIED,
                          [buildingRef(beltItem.id), portRef(fac.id, portMatch.portIndex)],
                          [],
                        );
                        continue;
                      }
                    }
                    if (portMatch.directionConflict) {
                      pushMergeDiag(
                        selfDiagTarget,
                        DiagnosticCode.PORT_CONFLICT,
                        [buildingRef(beltItem.id), portRef(fac.id, portMatch.portIndex)],
                        [],
                      );
                    }
                    continue;
                  }
                }
                pushMergeDiag(
                  selfDiagTarget,
                  DiagnosticCode.COLLIDE,
                  [buildingRef(fac.id), buildingRef(beltItem.id)],
                  [],
                );
              }
            }
          }
        }
      }
    }
  }
  if (nonRigidSelfOut !== null && selfDiagCacheKey !== null) {
    storeSourceSelfDiagCache(srcStore, selfDiagCacheKey, nonRigidSelfOut);
    for (let i = 0; i < nonRigidSelfOut.length; i += 1) {
      out.push(nonRigidSelfOut[i]!);
    }
  }

  // Fast exit when target is empty (pure standalone compatibility check)
  if (targetIsEmpty) {
    if (sourceShieldIds.length > MAX_SHIELD_GENERATORS) {
      pushMergeDiag(
        out,
        DiagnosticCode.EXCEEDED_MAXIMUM,
        sourceShieldIds.slice(MAX_SHIELD_GENERATORS).map(buildingRef),
        [],
      );
    }
    if (sourceHoloBeaconIds.length > MAX_HOLO_BEACONS) {
      pushMergeDiag(
        out,
        DiagnosticCode.EXCEEDED_MAXIMUM,
        sourceHoloBeaconIds.slice(MAX_HOLO_BEACONS).map(buildingRef),
        [],
      );
    }
    return Object.freeze(out);
  }

  // 4. Cross source-vs-target checks via 3D spherical BVH
  const hasSourceBelt = srcItems.some((it) => it.kindCode === KIND_CODE.ConveyorBelt);
  const seenCollide = new Set<number>();
  const targetBeltSlotsForOverlap = new Set<number>();
  const sourceBeltSlotsNearTarget = new Set<number>();
  const useCachedTargetAux = aux !== null && tgtIncludes === undefined;

  for (let i = 0; i < srcItems.length; i += 1) {
    const item = srcItems[i]!;
    if (item.kindCode === KIND_CODE.ConveyorBelt) {
      const rawOutSlot = srcStore.beltOutSlot[item.slot] ?? -1;
      const outVis = rawOutSlot >= 0 && (srcIncludes === undefined || srcIncludes(rawOutSlot));
      const outIdx = outVis ? getSrcIdx(rawOutSlot) : undefined;
      const srcBeltOutPos = outIdx !== undefined ? transformedPosByIdx[outIdx]! : null;
      const srcBeltOutWorld = outIdx !== undefined ? srcItems[outIdx]!.worldPos : null;
      const transformedOutDir =
        srcBeltOutWorld !== null
          ? (() => {
              const d = vec3Sub(srcBeltOutWorld, item.worldPos);
              return d.x * d.x + d.y * d.y + d.z * d.z > 1e-8 ? vec3Normalize(d) : null;
            })()
          : null;
      const rawInSlot = resolveMainInputSlot(srcStore, item.slot, srcIncludes);
      const inIdx = rawInSlot >= 0 ? getSrcIdx(rawInSlot) : undefined;
      const srcBeltInWorld = inIdx !== undefined ? srcItems[inIdx]!.worldPos : null;
      const transformedInDir =
        srcBeltInWorld !== null
          ? (() => {
              const d = vec3Sub(item.worldPos, srcBeltInWorld);
              return d.x * d.x + d.y * d.y + d.z * d.z > 1e-8 ? vec3Normalize(d) : null;
            })()
          : null;
      fillBeltCollider(item.worldPos, srcBeltInWorld, srcBeltOutWorld, BELT_SHAPE_SCRATCH);
      const r = BELT_COLLIDER_RADIUS;
      const box: Aabb3 = {
        minX: BELT_SHAPE_SCRATCH.sx - r,
        minY: BELT_SHAPE_SCRATCH.sy - r,
        minZ: BELT_SHAPE_SCRATCH.sz - r,
        maxX: BELT_SHAPE_SCRATCH.sx + r,
        maxY: BELT_SHAPE_SCRATCH.sy + r,
        maxZ: BELT_SHAPE_SCRATCH.sz + r,
      };
      targetBvh.queryAabb(box, BVH_MASK_FACILITY, queryScratch);

      for (let q = 0; q < queryScratch.length; q += 1) {
        const tSlot = queryScratch[q]!;
        if (tgtIncludes !== undefined && !tgtIncludes(tSlot)) continue;
        const tKind = tgtStore.kind[tSlot] ?? 0;
        const tItemId = tgtStore.itemId[tSlot] ?? 0;
        const tVariant = tgtStore.variant[tSlot] ?? 0;
        const tId = tgtStore.buildingId[tSlot] ?? 0;
        const tPos: Vector3 = {
          x: tgtStore.posX[tSlot] ?? 0,
          y: tgtStore.posY[tSlot] ?? 0,
          z: tgtStore.posZ[tSlot] ?? 0,
        };
        const tYaw = tgtStore.yaw[tSlot] ?? 0;

        // Addon pass-through exemption (requires planetary grid coordinates).
        // Only port-fed dead-end belts (inPortBuildingSlot) supply beltInPos to match DSP AddonPass.
        if (
          tKind === KIND_CODE.TrafficMonitor ||
          tKind === KIND_CODE.SprayCoater ||
          isAmmoTurretKindCode(tKind)
        ) {
          const bIdx = srcStore.sparseIndex[item.slot] ?? -1;
          const rawInPort = bIdx >= 0 ? (srcStore.beltPool.inPortBuildingSlot[bIdx] ?? -1) : -1;
          const inPortVis = rawInPort >= 0 && (srcIncludes === undefined || srcIncludes(rawInPort));
          const inPortIdx = inPortVis ? getSrcIdx(rawInPort) : undefined;
          const srcBeltInPortPos = inPortIdx !== undefined ? transformedPosByIdx[inPortIdx]! : null;
          if (
            addonPassesBeltPose(
              tPos,
              tYaw,
              tKind,
              item.pos,
              srcBeltOutPos,
              undefined,
              srcBeltInPortPos,
            )
          ) {
            continue;
          }
        }

        const portMatch = matchBeltToFacilityPort(
          tItemId,
          tKind,
          tVariant,
          tPos,
          tYaw,
          item.pos,
          transformedOutDir,
          transformedInDir,
        );
        if (portMatch !== null) {
          const pool = getPortPoolForKind(tgtStore, tKind);
          const pIdx = tgtStore.sparseIndex[tSlot] ?? -1;
          if (pool !== null && pIdx >= 0) {
            const pBelt = pool.portBeltSlots[pIdx * pool.stride + portMatch.portIndex] ?? -1;
            if (pBelt >= 0 && (tgtIncludes === undefined || tgtIncludes(pBelt))) {
              pushMergeDiag(
                out,
                DiagnosticCode.PORT_OCCUPIED,
                [buildingRef(item.id)],
                [portRef(tId, portMatch.portIndex)],
              );
              continue;
            }
          }
          if (portMatch.directionConflict) {
            pushMergeDiag(
              out,
              DiagnosticCode.PORT_CONFLICT,
              [buildingRef(item.id)],
              [portRef(tId, portMatch.portIndex)],
            );
          }
          continue;
        }

        const tObbs =
          tKind === KIND_CODE.Sorter && tgtIncludes !== undefined
            ? buildBuildingObbsForSlot(tgtStore, tSlot, tgtIncludes)
            : targetBvh.getObbs(tId, tSlot);
        if (beltColliderIntersectsObbs(BELT_SHAPE_SCRATCH, tObbs)) {
          const key = i * tgtStore.count + tSlot;
          if (!seenCollide.has(key)) {
            seenCollide.add(key);
            pushMergeDiag(out, DiagnosticCode.COLLIDE, [buildingRef(item.id)], [buildingRef(tId)]);
          }
        }
      }

      // Collect nearby target belts for localized 3D deduplication overlap
      const overlapBox: Aabb3 = {
        minX: item.worldPos.x - 1.5,
        minY: item.worldPos.y - 1.5,
        minZ: item.worldPos.z - 1.5,
        maxX: item.worldPos.x + 1.5,
        maxY: item.worldPos.y + 1.5,
        maxZ: item.worldPos.z + 1.5,
      };
      targetBvh.queryAabb(overlapBox, BVH_MASK_BELT, queryScratch);
      let hitAnyTargetBelt = false;
      for (let q = 0; q < queryScratch.length; q += 1) {
        const ts = queryScratch[q]!;
        if (tgtIncludes !== undefined && !tgtIncludes(ts)) continue;
        targetBeltSlotsForOverlap.add(ts);
        hitAnyTargetBelt = true;
      }
      if (hitAnyTargetBelt) {
        sourceBeltSlotsNearTarget.add(item.slot);
      }
      continue;
    }

    if (item.obbs.length === 0) continue;
    let aabb = obbToAabb(item.obbs[0]!);
    for (let oi = 1; oi < item.obbs.length; oi += 1)
      aabb = unionAabb(aabb, obbToAabb(item.obbs[oi]!));

    const mask =
      item.kindCode === KIND_CODE.Sorter ? BVH_MASK_SORTER : BVH_MASK_FACILITY | BVH_MASK_BELT;
    targetBvh.queryAabb(aabb, mask, queryScratch);

    for (let q = 0; q < queryScratch.length; q += 1) {
      const tSlot = queryScratch[q]!;
      if (tgtIncludes !== undefined && !tgtIncludes(tSlot)) continue;
      const tKind = tgtStore.kind[tSlot] ?? 0;
      const tId = tgtStore.buildingId[tSlot] ?? 0;

      if (tKind === KIND_CODE.ConveyorBelt) {
        const tBeltPos: Vector3 = {
          x: tgtStore.posX[tSlot] ?? 0,
          y: tgtStore.posY[tSlot] ?? 0,
          z: tgtStore.posZ[tSlot] ?? 0,
        };
        const rawTOut = tgtStore.beltOutSlot[tSlot] ?? -1;
        const tOutVis = rawTOut >= 0 && (tgtIncludes === undefined || tgtIncludes(rawTOut));
        const tBeltOutPos: Vector3 | null = tOutVis
          ? {
              x: tgtStore.posX[rawTOut] ?? 0,
              y: tgtStore.posY[rawTOut] ?? 0,
              z: tgtStore.posZ[rawTOut] ?? 0,
            }
          : null;

        // Symmetric addon pass-through exemption (source addon placed over existing target belt).
        // Only port-fed dead-end belts (inPortBuildingSlot) supply beltInPos to match DSP AddonPass.
        if (
          item.kindCode === KIND_CODE.TrafficMonitor ||
          item.kindCode === KIND_CODE.SprayCoater ||
          isAmmoTurretKindCode(item.kindCode)
        ) {
          const tBIdx = tgtStore.sparseIndex[tSlot] ?? -1;
          const rawTInPort = tBIdx >= 0 ? (tgtStore.beltPool.inPortBuildingSlot[tBIdx] ?? -1) : -1;
          const tInPortVis =
            rawTInPort >= 0 && (tgtIncludes === undefined || tgtIncludes(rawTInPort));
          const tBeltInPortPos: Vector3 | null = tInPortVis
            ? {
                x: tgtStore.posX[rawTInPort] ?? 0,
                y: tgtStore.posY[rawTInPort] ?? 0,
                z: tgtStore.posZ[rawTInPort] ?? 0,
              }
            : null;
          if (
            addonPassesBeltPose(
              item.pos,
              item.yaw,
              item.kindCode,
              tBeltPos,
              tBeltOutPos,
              undefined,
              tBeltInPortPos,
            )
          ) {
            continue;
          }
        }

        // Symmetric facility port check (source port building placed over existing target belt)
        const srcPortPool = getPortPoolForKind(srcStore, item.kindCode);
        if (srcPortPool !== null) {
          const tBeltDirs = getBeltDirectionWorld(tgtStore, tSlot, tgtIncludes);
          const portMatch = matchBeltToFacilityPort(
            item.itemId,
            item.kindCode,
            item.variant,
            item.pos,
            item.yaw,
            tBeltPos,
            tBeltDirs.outDir,
            tBeltDirs.inDir,
          );
          if (portMatch !== null) {
            const pIdx = srcStore.sparseIndex[item.slot] ?? -1;
            if (pIdx >= 0) {
              const pBelt =
                srcPortPool.portBeltSlots[pIdx * srcPortPool.stride + portMatch.portIndex] ?? -1;
              if (pBelt >= 0 && (srcIncludes === undefined || srcIncludes(pBelt))) {
                pushMergeDiag(
                  out,
                  DiagnosticCode.PORT_OCCUPIED,
                  [portRef(item.id, portMatch.portIndex)],
                  [buildingRef(tId)],
                );
                continue;
              }
            }
            if (portMatch.directionConflict) {
              pushMergeDiag(
                out,
                DiagnosticCode.PORT_CONFLICT,
                [portRef(item.id, portMatch.portIndex)],
                [buildingRef(tId)],
              );
            }
            continue;
          }
        }

        const bw = toWorld(tBeltPos);
        if (beltSlotCollidesWithObbs(tgtStore, tSlot, bw, item.obbs, tgtIncludes)) {
          const key = i * tgtStore.count + tSlot;
          if (!seenCollide.has(key)) {
            seenCollide.add(key);
            pushMergeDiag(out, DiagnosticCode.COLLIDE, [buildingRef(item.id)], [buildingRef(tId)]);
          }
        }
        continue;
      }

      // Allow valid vertical stack placement directly on top of a compatible target building
      if (canStackKinds(item.kindCode, tKind)) {
        const tPos: Vector3 = {
          x: tgtStore.posX[tSlot] ?? 0,
          y: tgtStore.posY[tSlot] ?? 0,
          z: tgtStore.posZ[tSlot] ?? 0,
        };
        const expected = localOffsetToWorld(
          tPos,
          tgtStore.yaw[tSlot] ?? 0,
          getStackJointLocal(item.kindCode, tgtStore.itemId[tSlot] ?? 0),
        );
        if (vec3DistanceSq(item.worldPos, expected) <= STACK_JOINT_WORLD_SQ) {
          continue;
        }
      }

      // Filtered target views rebuild sorter OBBs with tgtIncludes so endpoints attached outside
      // the ROI are excluded; unfiltered views reuse the cached BVH OBBs.
      const tObbs =
        tKind === KIND_CODE.Sorter && tgtIncludes !== undefined
          ? buildBuildingObbsForSlot(tgtStore, tSlot, tgtIncludes)
          : targetBvh.getObbs(tId, tSlot);
      let hit = false;
      for (let oi = 0; oi < item.obbs.length && !hit; oi += 1) {
        for (let oj = 0; oj < tObbs.length; oj += 1) {
          if (obbIntersectsObb(item.obbs[oi]!, tObbs[oj]!)) {
            hit = true;
            break;
          }
        }
      }
      if (hit) {
        const key = i * tgtStore.count + tSlot;
        if (!seenCollide.has(key)) {
          seenCollide.add(key);
          pushMergeDiag(out, DiagnosticCode.COLLIDE, [buildingRef(item.id)], [buildingRef(tId)]);
        }
      }
    }

    // Check SLOT_OCCUPIED for incoming sorters against target facilities
    if (item.kindCode === KIND_CODE.Sorter) {
      const endWorld = toWorld(item.endPos);
      const endBox: Aabb3 = {
        minX: Math.min(item.worldPos.x, endWorld.x) - SLOT_OCCUPIED_QUERY_PAD_M,
        minY: Math.min(item.worldPos.y, endWorld.y) - SLOT_OCCUPIED_QUERY_PAD_M,
        minZ: Math.min(item.worldPos.z, endWorld.z) - SLOT_OCCUPIED_QUERY_PAD_M,
        maxX: Math.max(item.worldPos.x, endWorld.x) + SLOT_OCCUPIED_QUERY_PAD_M,
        maxY: Math.max(item.worldPos.y, endWorld.y) + SLOT_OCCUPIED_QUERY_PAD_M,
        maxZ: Math.max(item.worldPos.z, endWorld.z) + SLOT_OCCUPIED_QUERY_PAD_M,
      };
      targetBvh.queryAabb(endBox, BVH_MASK_FACILITY, queryScratch);
      if (queryScratch.length === 0) continue;

      const sLx = endWorld.x - item.worldPos.x;
      const sLy = endWorld.y - item.worldPos.y;
      const sLz = endWorld.z - item.worldPos.z;
      const sorterLen = Math.hypot(sLx, sLy, sLz);
      const hasDir = sorterLen > 1e-6;
      const sdx = hasDir ? sLx / sorterLen : 0;
      const sdy = hasDir ? sLy / sorterLen : 0;
      const sdz = hasDir ? sLz / sorterLen : 0;
      const iwX = item.worldPos.x;
      const iwY = item.worldPos.y;
      const iwZ = item.worldPos.z;
      const ewX = endWorld.x;
      const ewY = endWorld.y;
      const ewZ = endWorld.z;

      for (let q = 0; q < queryScratch.length; q += 1) {
        const tSlot = queryScratch[q]!;
        if (tgtIncludes !== undefined && !tgtIncludes(tSlot)) continue;
        const tKind = tgtStore.kind[tSlot] ?? 0;
        const pool = getSlotPoolForKind(tgtStore, tKind);
        const sIdx = tgtStore.sparseIndex[tSlot] ?? -1;
        if (pool === null || sIdx < 0) continue;
        const tItemId = tgtStore.itemId[tSlot] ?? 0;
        const slotCount = BUILDING_SPECS[tItemId as BuildingItemId].slotPoses.length;
        if (slotCount === 0) continue;

        const base12 = sIdx * 12;
        let hasAnyOccupied = false;
        for (let si = 0; si < slotCount; si += 1) {
          const sSlot = pool.slotSorterSlots[base12 + si] ?? -1;
          if (
            (pool.slotDirs[base12 + si] ?? SLOT_DIR.None) !== SLOT_DIR.None &&
            sSlot >= 0 &&
            (tgtIncludes === undefined || tgtIncludes(sSlot))
          ) {
            hasAnyOccupied = true;
            break;
          }
        }
        if (!hasAnyOccupied) continue;

        const packed = useCachedTargetAux
          ? getCachedTargetSlotPosesPacked(tgtStore, aux, tSlot, tItemId)
          : SLOT_POSE_PACKED_SCRATCH;
        if (!useCachedTargetAux) {
          fillSlotPosesWorldPacked(
            tItemId,
            tgtStore.posX[tSlot] ?? 0,
            tgtStore.posY[tSlot] ?? 0,
            tgtStore.posZ[tSlot] ?? 0,
            tgtStore.yaw[tSlot] ?? 0,
            packed,
          );
        }
        const tId = tgtStore.buildingId[tSlot] ?? 0;
        for (let si = 0; si < slotCount; si += 1) {
          const sSlot = pool.slotSorterSlots[base12 + si] ?? -1;
          if (
            (pool.slotDirs[base12 + si] ?? SLOT_DIR.None) === SLOT_DIR.None ||
            sSlot < 0 ||
            (tgtIncludes !== undefined && !tgtIncludes(sSlot))
          ) {
            continue;
          }
          const b = si * 6;
          const px = packed[b]!;
          const py = packed[b + 1]!;
          const pz = packed[b + 2]!;
          const inDx = iwX - px;
          const inDy = iwY - py;
          const inDz = iwZ - pz;
          const matchIn = inDx * inDx + inDy * inDy + inDz * inDz <= SORTER_SLOT_COINCIDE_WORLD_SQ;
          let matchOut = false;
          if (!matchIn) {
            const outDx = ewX - px;
            const outDy = ewY - py;
            const outDz = ewZ - pz;
            matchOut =
              outDx * outDx + outDy * outDy + outDz * outDz <= SORTER_SLOT_COINCIDE_WORLD_SQ;
          }
          if (!matchIn && !matchOut) continue;
          if (hasDir) {
            const aligned = sdx * packed[b + 3]! + sdy * packed[b + 4]! + sdz * packed[b + 5]!;
            if (Math.abs(aligned) < 0.5) continue;
          }
          pushMergeDiag(
            out,
            DiagnosticCode.SLOT_OCCUPIED,
            [buildingRef(item.id)],
            [slotRef(tId, si)],
          );
        }
      }
    } else {
      // Reverse SLOT_OCCUPIED: incoming facility with occupied slot over an existing target sorter.
      const srcSlotPool = getSlotPoolForKind(srcStore, item.kindCode);
      const srcSIdx = srcStore.sparseIndex[item.slot] ?? -1;
      if (srcSlotPool !== null && srcSIdx >= 0) {
        const slotCount = BUILDING_SPECS[item.itemId as BuildingItemId].slotPoses.length;
        if (slotCount > 0) {
          const base12 = srcSIdx * 12;
          const occupiedIndices: number[] = [];
          for (let si = 0; si < slotCount; si += 1) {
            const sSlot = srcSlotPool.slotSorterSlots[base12 + si] ?? -1;
            if (
              (srcSlotPool.slotDirs[base12 + si] ?? SLOT_DIR.None) !== SLOT_DIR.None &&
              sSlot >= 0 &&
              (srcIncludes === undefined || srcIncludes(sSlot))
            ) {
              occupiedIndices.push(si);
            }
          }
          if (occupiedIndices.length > 0) {
            const sorterBox: Aabb3 = {
              minX: aabb.minX - 2,
              minY: aabb.minY - 2,
              minZ: aabb.minZ - 2,
              maxX: aabb.maxX + 2,
              maxY: aabb.maxY + 2,
              maxZ: aabb.maxZ + 2,
            };
            targetBvh.queryAabb(sorterBox, BVH_MASK_SORTER, queryScratch);
            if (queryScratch.length > 0) {
              fillSlotPosesWorldPacked(
                item.itemId,
                item.pos.x,
                item.pos.y,
                item.pos.z,
                item.yaw,
                SLOT_POSE_PACKED_SCRATCH,
              );
              for (let q = 0; q < queryScratch.length; q += 1) {
                const tSlot = queryScratch[q]!;
                if (tgtIncludes !== undefined && !tgtIncludes(tSlot)) continue;
                const tId = tgtStore.buildingId[tSlot] ?? 0;
                const tInWorld = toWorld({
                  x: tgtStore.posX[tSlot] ?? 0,
                  y: tgtStore.posY[tSlot] ?? 0,
                  z: tgtStore.posZ[tSlot] ?? 0,
                });
                const tOutWorld = toWorld({
                  x: tgtStore.endPosX[tSlot] ?? 0,
                  y: tgtStore.endPosY[tSlot] ?? 0,
                  z: tgtStore.endPosZ[tSlot] ?? 0,
                });
                const sLx = tOutWorld.x - tInWorld.x;
                const sLy = tOutWorld.y - tInWorld.y;
                const sLz = tOutWorld.z - tInWorld.z;
                const sLen = Math.hypot(sLx, sLy, sLz);
                const hasDir = sLen > 1e-6;
                const sdx = hasDir ? sLx / sLen : 0;
                const sdy = hasDir ? sLy / sLen : 0;
                const sdz = hasDir ? sLz / sLen : 0;
                for (let oi = 0; oi < occupiedIndices.length; oi += 1) {
                  const si = occupiedIndices[oi]!;
                  const b = si * 6;
                  const px = SLOT_POSE_PACKED_SCRATCH[b]!;
                  const py = SLOT_POSE_PACKED_SCRATCH[b + 1]!;
                  const pz = SLOT_POSE_PACKED_SCRATCH[b + 2]!;
                  const inDx = tInWorld.x - px;
                  const inDy = tInWorld.y - py;
                  const inDz = tInWorld.z - pz;
                  const matchIn =
                    inDx * inDx + inDy * inDy + inDz * inDz <= SORTER_SLOT_COINCIDE_WORLD_SQ;
                  let matchOut = false;
                  if (!matchIn) {
                    const outDx = tOutWorld.x - px;
                    const outDy = tOutWorld.y - py;
                    const outDz = tOutWorld.z - pz;
                    matchOut =
                      outDx * outDx + outDy * outDy + outDz * outDz <=
                      SORTER_SLOT_COINCIDE_WORLD_SQ;
                  }
                  if (!matchIn && !matchOut) continue;
                  if (hasDir) {
                    const aligned =
                      sdx * SLOT_POSE_PACKED_SCRATCH[b + 3]! +
                      sdy * SLOT_POSE_PACKED_SCRATCH[b + 4]! +
                      sdz * SLOT_POSE_PACKED_SCRATCH[b + 5]!;
                    if (Math.abs(aligned) < 0.5) continue;
                  }
                  pushMergeDiag(
                    out,
                    DiagnosticCode.SLOT_OCCUPIED,
                    [slotRef(item.id, si)],
                    [buildingRef(tId)],
                  );
                }
              }
            }
          }
        }
      }
    }
  }

  // 5. Cross spacing rules & ejector blockers (using revision-cached target aux index & grids)
  const resolvedAux = aux!;
  for (let g = 0; g < SPACING_RULE_GROUPS.length; g += 1) {
    const srcEntries = sourceSpacingBuckets[g]!;
    const tgtSlots = resolvedAux.spacingSlotsByGroup[g]!;
    if (srcEntries.length === 0 || tgtSlots.length === 0) continue;
    if (tgtIncludes === undefined) {
      const cached = getCachedTargetSpacingGrid(tgtStore, resolvedAux, g);
      runCrossSpacingWithGrid(
        SPACING_RULE_GROUPS[g]!,
        srcEntries,
        cached.entries,
        cached.grid,
        cached.cellMetres,
        out,
      );
      continue;
    }
    const tgtEntries: SpacingEntry[] = [];
    for (let k = 0; k < tgtSlots.length; k += 1) {
      const ts = tgtSlots[k]!;
      if (!tgtIncludes(ts)) continue;
      tgtEntries.push({
        id: tgtStore.buildingId[ts] ?? 0,
        kindCode: tgtStore.kind[ts] ?? 0,
        worldPos: toWorld({
          x: tgtStore.posX[ts] ?? 0,
          y: tgtStore.posY[ts] ?? 0,
          z: tgtStore.posZ[ts] ?? 0,
        }),
      });
    }
    runCrossSpacingDiagnostics(SPACING_RULE_GROUPS[g]!, srcEntries, tgtEntries, out);
  }

  if (sourceEjectorBlockers.length > 0) {
    const tgtEjectorSlots = resolvedAux.spacingSlotsByGroup[EJECTOR_SPACING_GROUP_INDEX]!;
    if (tgtEjectorSlots.length > 0) {
      const tgtEjectors =
        tgtIncludes === undefined
          ? getCachedTargetSpacingGrid(tgtStore, resolvedAux, EJECTOR_SPACING_GROUP_INDEX).entries
          : (() => {
              const list: SpacingEntry[] = [];
              for (let k = 0; k < tgtEjectorSlots.length; k += 1) {
                const ts = tgtEjectorSlots[k]!;
                if (!tgtIncludes(ts)) continue;
                list.push({
                  id: tgtStore.buildingId[ts] ?? 0,
                  kindCode: KIND_CODE.EMRailEjector,
                  worldPos: toWorld({
                    x: tgtStore.posX[ts] ?? 0,
                    y: tgtStore.posY[ts] ?? 0,
                    z: tgtStore.posZ[ts] ?? 0,
                  }),
                });
              }
              return list;
            })();
      runEjectorBlockedDiagnostics(tgtEjectors, sourceEjectorBlockers, (tEjId, sBlockId) => {
        pushMergeDiag(
          out,
          DiagnosticCode.EJECTOR_BLOCKED,
          [buildingRef(sBlockId)],
          [buildingRef(tEjId)],
        );
      });
    }
  }

  // Symmetric: incoming source EMRailEjectors blocked by existing target tall buildings
  const srcEjectors = sourceSpacingBuckets[EJECTOR_SPACING_GROUP_INDEX]!;
  if (srcEjectors.length > 0) {
    if (tgtIncludes === undefined) {
      const cached = getCachedTargetBlockerGrid(tgtStore, resolvedAux);
      runEjectorBlockedWithGrid(
        srcEjectors,
        cached.blockers,
        cached.grid,
        cached.cellMetres,
        (sEjId, tBlockId) => {
          pushMergeDiag(
            out,
            DiagnosticCode.EJECTOR_BLOCKED,
            [buildingRef(sEjId)],
            [buildingRef(tBlockId)],
          );
        },
      );
    } else {
      const tgtBlockers: EjectorBlockerEntry[] = [];
      const iterSlots = filteredTargetSlots;
      const iterCount = iterSlots !== null ? iterSlots.length : tgtStore.count;
      for (let k = 0; k < iterCount; k += 1) {
        const ts = iterSlots !== null ? iterSlots[k]! : k;
        if (iterSlots === null && tgtIncludes !== undefined && !tgtIncludes(ts)) continue;
        const b = createEjectorBlockerEntry(
          tgtStore.buildingId[ts] ?? 0,
          tgtStore.itemId[ts] ?? 0,
          tgtStore.kind[ts] ?? 0,
          tgtStore.variant[ts] ?? 0,
          {
            x: tgtStore.posX[ts] ?? 0,
            y: tgtStore.posY[ts] ?? 0,
            z: tgtStore.posZ[ts] ?? 0,
          },
          tgtStore.yaw[ts] ?? 0,
        );
        if (b !== null) tgtBlockers.push(b);
      }
      runEjectorBlockedDiagnostics(srcEjectors, tgtBlockers, (sEjId, tBlockId) => {
        pushMergeDiag(
          out,
          DiagnosticCode.EJECTOR_BLOCKED,
          [buildingRef(sEjId)],
          [buildingRef(tBlockId)],
        );
      });
    }
  }

  // 6. Planet-wide count caps across target + source
  if (sourceShieldIds.length > 0) {
    const tgtShieldSlots = resolvedAux.spacingSlotsByGroup[SHIELD_SPACING_GROUP_INDEX]!;
    let tgtShieldCount = 0;
    for (let k = 0; k < tgtShieldSlots.length; k += 1) {
      const ts = tgtShieldSlots[k]!;
      if (tgtIncludes === undefined || tgtIncludes(ts)) tgtShieldCount += 1;
    }
    if (tgtShieldCount + sourceShieldIds.length > MAX_SHIELD_GENERATORS) {
      const excess = sourceShieldIds.slice(Math.max(0, MAX_SHIELD_GENERATORS - tgtShieldCount));
      pushMergeDiag(out, DiagnosticCode.EXCEEDED_MAXIMUM, excess.map(buildingRef), []);
    }
  }
  if (sourceHoloBeaconIds.length > 0) {
    const tgtBeaconCount =
      targetBinding.isFiltered && !useSparseTarget
        ? targetBinding
            .collectSlots()
            .reduce((acc, s) => acc + ((tgtStore.kind[s] ?? 0) === KIND_CODE.HoloBeacon ? 1 : 0), 0)
        : resolvedAux.holoBeaconCount;
    if (tgtBeaconCount + sourceHoloBeaconIds.length > MAX_HOLO_BEACONS) {
      const excess = sourceHoloBeaconIds.slice(Math.max(0, MAX_HOLO_BEACONS - tgtBeaconCount));
      pushMergeDiag(out, DiagnosticCode.EXCEEDED_MAXIMUM, excess.map(buildingRef), []);
    }
  }

  // 7. Localized cross 3D spherical BELT_OVERLAP (only source belts near at least one target belt)
  if (hasSourceBelt && targetBeltSlotsForOverlap.size > 0 && sourceBeltSlotsNearTarget.size > 0) {
    const srcRecords = collectOverlapRecordsForSlots(
      sourceBinding,
      "source",
      [...sourceBeltSlotsNearTarget],
      transform,
    );
    const tgtRecords = collectOverlapRecordsForSlots(targetBinding, "target", [
      ...targetBeltSlotsForOverlap,
    ]);
    const overlapPairs = findBeltOverlapPairs([...srcRecords, ...tgtRecords], true, true);
    for (let i = 0; i < overlapPairs.length; i += 1) {
      const { a, b } = overlapPairs[i]!;
      const srcRefs: DiagnosticRef[] = [];
      const tgtRefs: DiagnosticRef[] = [];
      (a.side === "source" ? srcRefs : tgtRefs).push(buildingRef(a.id));
      (b.side === "source" ? srcRefs : tgtRefs).push(buildingRef(b.id));
      pushMergeDiag(out, DiagnosticCode.BELT_OVERLAP, srcRefs, tgtRefs);
    }
  }

  // 8. Unified 3D spherical SORTER_OVERLAP (native ArrangeOverlapBP; never query OBB BVH because
  //    rolled sorters share identical endpoints while their OBBs sit up to 1.66 m apart).
  let hasSourceSorter = false;
  for (let i = 0; i < srcItems.length; i += 1) {
    if (srcItems[i]!.kindCode === KIND_CODE.Sorter) {
      hasSourceSorter = true;
      break;
    }
  }
  if (hasSourceSorter) {
    if (useCachedTargetAux) {
      const targetSorterIdx = getCachedTargetSorterDedupIndex(tgtStore, resolvedAux);
      if (targetSorterIdx.count > 0) {
        for (let i = 0; i < srcItems.length; i += 1) {
          const item = srcItems[i]!;
          if (item.kindCode !== KIND_CODE.Sorter) continue;
          const [vx, vy, vz] = computeSorterDedupVectorWorld(
            item.pos.x,
            item.pos.y,
            item.pos.z,
            item.endPos.x,
            item.endPos.y,
            item.endPos.z,
          );
          probeTargetSorterDedupIndex(targetSorterIdx, item.itemId, vx, vy, vz, (targetId) => {
            pushMergeDiag(
              out,
              DiagnosticCode.SORTER_OVERLAP,
              [buildingRef(item.id)],
              [buildingRef(targetId)],
            );
          });
        }
      }
      if (isPureEastWestRigidShift) {
        const srcSorterEntries: SorterOverlapEntry[] = [];
        for (let i = 0; i < srcItems.length; i += 1) {
          const item = srcItems[i]!;
          if (item.kindCode !== KIND_CODE.Sorter) continue;
          const [vx, vy, vz] = computeSorterDedupVectorWorld(
            item.pos.x,
            item.pos.y,
            item.pos.z,
            item.endPos.x,
            item.endPos.y,
            item.endPos.z,
          );
          srcSorterEntries.push({ side: "source", id: item.id, itemId: item.itemId, vx, vy, vz });
        }
        if (srcSorterEntries.length >= 2) {
          findMergeSorterOverlaps(srcSorterEntries, (a, b) => {
            pushMergeDiag(
              out,
              DiagnosticCode.SORTER_OVERLAP,
              [buildingRef(a.id), buildingRef(b.id)],
              [],
            );
          });
        }
      }
    } else {
      const sorterEntries: SorterOverlapEntry[] = [];
      for (let i = 0; i < srcItems.length; i += 1) {
        const item = srcItems[i]!;
        if (item.kindCode !== KIND_CODE.Sorter) continue;
        const [vx, vy, vz] = computeSorterDedupVectorWorld(
          item.pos.x,
          item.pos.y,
          item.pos.z,
          item.endPos.x,
          item.endPos.y,
          item.endPos.z,
        );
        sorterEntries.push({ side: "source", id: item.id, itemId: item.itemId, vx, vy, vz });
      }
      const tgtSlots = targetBinding.collectSlots();
      for (let i = 0; i < tgtSlots.length; i += 1) {
        const tSlot = tgtSlots[i]!;
        if ((tgtStore.kind[tSlot] ?? 0) !== KIND_CODE.Sorter) continue;
        const [vx, vy, vz] = computeSorterDedupVectorWorld(
          tgtStore.posX[tSlot] ?? 0,
          tgtStore.posY[tSlot] ?? 0,
          tgtStore.posZ[tSlot] ?? 0,
          tgtStore.endPosX[tSlot] ?? 0,
          tgtStore.endPosY[tSlot] ?? 0,
          tgtStore.endPosZ[tSlot] ?? 0,
        );
        sorterEntries.push({
          side: "target",
          id: tgtStore.buildingId[tSlot] ?? 0,
          itemId: tgtStore.itemId[tSlot] ?? 0,
          vx,
          vy,
          vz,
        });
      }
      findMergeSorterOverlaps(sorterEntries, (a, b) => {
        if (!isPureEastWestRigidShift && a.side === "source" && b.side === "source") return;
        const srcRefs: DiagnosticRef[] = [];
        const tgtRefs: DiagnosticRef[] = [];
        (a.side === "source" ? srcRefs : tgtRefs).push(buildingRef(a.id));
        (b.side === "source" ? srcRefs : tgtRefs).push(buildingRef(b.id));
        pushMergeDiag(out, DiagnosticCode.SORTER_OVERLAP, srcRefs, tgtRefs);
      });
    }
  }

  return Object.freeze(out);
}
