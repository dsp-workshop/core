/**
 * Lossless bidirectional projection between `@dspws/core`'s `FactoryStore` (unified planetary
 * coordinates `(x_eq, y_lat, z)`) and `@dspws/blueprint`'s native DSP `Blueprint` representation.
 *
 * Pipeline architecture:
 * - Export (`factoryStoreToBlueprint`):
 *   1. Validates all visible building endpoints lie within buildable planetary latitude rows
 *      (`[-250, +250]`).
 *   2. Computes the minimum circular longitude arc via largest-gap scanning (excluding exact-pole
 *      points whose longitude collapses to a single point) so factories straddling the `0 / 1000`
 *      seam emit compact blueprints (and full 360° rings emit `width = N(y)`).
 *   3. Single-band layouts emit one `BlueprintArea` using that band's native `areaSegments` and
 *      local longitude pitch; multi-band layouts split along native tropic boundaries, choose
 *      `primaryAreaIdx` as the first area (south to north) with strictly largest `areaSegments`,
 *      build bidirectional parent chains, and solve `tropicAnchor` / `anchorLocalOffsetX/Y`.
 *   4. Re-applies DSP's native vertical-belt micro-slope taper scaled by each area's longitude
 *      pitch, validates shifted geometry in 3D spherical metres, and writes native link fields.
 * - Import (`blueprintToFactoryStore`):
 *   1. Single-area blueprints (`areas.length === 1`) use primary `localOffsetY` bounds with
 *      `0.2`-row boundary contraction. Equatorial blueprints (`areaSegments === 200`) keep
 *      `stepX = 1` and prefer `shiftY = 0` inside `[-80, +80]`, shifting or centering only when
 *      needed to keep links valid or reduce facility overlap. Non-equatorial single-area
 *      blueprints evaluate both northern and southern bands to avoid pole collapse, stretched
 *      links, or hemisphere-flipped collisions.
 *   2. Multi-area blueprints (`areas.length > 1`) recover exact absolute latitude rows from the
 *      unique adjacent `areaSegments` tropic sequence, solve the smallest shared-meridian
 *      longitude anchor offset `k`, and project each building strictly via its own
 *      `areas[rec.areaIndex]` origin and step size (allowing native DSP `localOffsetY` overflow
 *      offsets). Legacy `version === 0` `DataRepair()` is already applied by `@dspws/blueprint`
 *      during binary decoding and must not be re-triggered from `blueprint.patch`.
 *   3. Raw vertical belt coordinates are preserved verbatim on import (micro-slope taper is
 *      re-applied on export). Cover-paste duplicate out-of-range non-station port belt stubs
 *      are merged onto valid sibling stubs, followed by polar `18°` alignment, sorter slot
 *      snapping, polar belt/sorter rotation sync, Splitter priorities, and Station port bindings.
 */
import {
  type Blueprint,
  type BlueprintArea,
  type BlueprintBuilding,
  BlueprintLayout,
  dateToTicks,
} from "@dspws/blueprint";
import { getStackJointLocal } from "../buildings/stacking.js";
import {
  BUILDING_SPECS,
  type BuildingItemId,
  GAME_VERSION,
  GRID_METRES,
  LAYER_METRES,
  type SignalIconId,
} from "../catalog.js";
import { hashOneBeltKey, hashTwoBeltKey } from "../diagnostics/belt-overlap.js";
import {
  buildBuildingObbs,
  fillObbsAabb,
  type MutableAabb3,
  obbIntersectsObb,
} from "../diagnostics/narrow-phase.js";
import { cloneFactoryStoreView } from "../engine/clone.js";
import { FactoryError, FactoryErrorCode } from "../engine/error.js";
import {
  createFactoryStore,
  EDGE_KIND,
  type FactoryStore,
  isValidSignalIconId,
  KIND_CODE,
} from "../engine/factory-store.js";
import type { FactoryViewBinding } from "../engine/view.js";
import {
  clampZoneIndexForY,
  computeSphericalSlotWorld,
  EQUATORIAL_GRIDS,
  findBandByAreaSegments,
  findZoneSequenceBySegments,
  isBuildableY,
  isPoleY,
  localOffsetToWorld,
  MAX_BUILDABLE_ROW,
  PLANET_ZONES,
  type PlanetBand,
  shortestLongitudeDelta,
  TROPIC_OFFSET_EQ_EPSILON,
  wrapLongitude,
} from "../math/planet.js";
import { toWorld, toWorldDistanceSq, type Vector3, vec3DistanceSq } from "../math/vec3.js";
import { exportConnectionsAndStacks, importConnectionsAndStacks } from "./connections.js";
import {
  checkFiniteF32,
  exportBuildingToRecord,
  importBuildingFromRecord,
  invalidBlueprint,
  restoreSplitterSettingsFromRecords,
  restoreStationSettingsFromRecords,
} from "./settings.js";
import { applyVerticalBeltOffsetsOnExport } from "./vertical-belts.js";

const EQUATORIAL_SEGMENTS = 200;
const INT16_MAX = 32767;
const MAX_DATETIME_TICKS = 3_155_378_975_999_999_999n;
const BELT_CONNECTION_MAX_DIST_SQ = Math.fround(5.3);
const PORT_CONNECTION_MAX_DIST_SQ = Math.fround(16);
const OIL_EXTRACTOR_PORT_CONNECTION_MAX_DIST_SQ = Math.fround(28);
const SORTER_BELT_MAX_DIST_SQ = Math.fround(5);
const SORTER_SLOT_COINCIDENCE_MAX_WORLD_DIST_SQ = Math.fround(1e-4);
const STACK_POS_TOLERANCE_WORLD_SQ = Math.fround(1e-4);
const VALID_BLUEPRINT_LAYOUTS: ReadonlySet<number> = new Set(Object.values(BlueprintLayout));

/** Optional metadata overrides when projecting a {@link Factory} via {@link factoryToBlueprint}. */
export interface BlueprintExportOptions {
  /** Short blueprint title. */
  readonly shortDesc?: string;
  /** Multi-line blueprint description. */
  readonly desc?: string;
  /** Blueprint author name. */
  readonly author?: string;
  /** Custom version tag. */
  readonly customVersion?: string;
  /** Serialized external metadata fields. */
  readonly externalFields?: string;
  /** Icon layout preset. */
  readonly layout?: BlueprintLayout;
  /** Primary blueprint icon identifier. */
  readonly icon0?: SignalIconId;
  /** Secondary blueprint icon identifier. */
  readonly icon1?: SignalIconId;
  /** Tertiary blueprint icon identifier. */
  readonly icon2?: SignalIconId;
  /** Fourth blueprint icon identifier. */
  readonly icon3?: SignalIconId;
  /** Fifth blueprint icon identifier. */
  readonly icon4?: SignalIconId;
  /** Creation timestamp in .NET `DateTime.Ticks`. */
  readonly timeTicks?: bigint;
}

function recordPlanetPos(
  rec: BlueprintBuilding,
  areaStartXEq: readonly number[],
  areaStartRow: readonly number[],
  areaStepX: readonly number[],
  second = false,
): Vector3 {
  const areaIdx = rec.areaIndex;
  const stepX = areaStepX[areaIdx] ?? 1;
  const startX = areaStartXEq[areaIdx] ?? 0;
  const startRow = areaStartRow[areaIdx] ?? 0;
  const lx = second ? (rec.localOffsetX2 ?? rec.localOffsetX) : rec.localOffsetX;
  const ly = second ? (rec.localOffsetY2 ?? rec.localOffsetY) : rec.localOffsetY;
  const lz = second ? (rec.localOffsetZ2 ?? rec.localOffsetZ) : rec.localOffsetZ;
  return {
    x: wrapLongitude(startX + lx * stepX),
    y: Math.fround(startRow + ly),
    z: lz,
  };
}

/**
 * Post-shift `float32` integrity guard: verifies all explicit edges and stacking links remain
 * within native DSP 3D spherical metre tolerances after rebasing into area-local coordinates.
 */
function validateShiftedGeometry(
  store: FactoryStore,
  records: readonly BlueprintBuilding[],
  areaStartXEq: readonly number[],
  areaStartRow: readonly number[],
  areaStepX: readonly number[],
): void {
  const primaryPlanet = new Array<Vector3 | undefined>(store.count);
  const primaryWorld = new Array<Vector3 | undefined>(store.count);
  const secondaryWorld = new Map<number, Vector3>();

  const planetPos = (slot: number, rec: BlueprintBuilding): Vector3 => {
    let p = primaryPlanet[slot];
    if (p === undefined) {
      p = recordPlanetPos(rec, areaStartXEq, areaStartRow, areaStepX, false);
      primaryPlanet[slot] = p;
    }
    return p;
  };

  const worldPos = (slot: number, rec: BlueprintBuilding, second = false): Vector3 => {
    if (!second) {
      let w = primaryWorld[slot];
      if (w === undefined) {
        w = toWorld(planetPos(slot, rec));
        primaryWorld[slot] = w;
      }
      return w;
    }
    let w = secondaryWorld.get(slot);
    if (w === undefined) {
      w = toWorld(recordPlanetPos(rec, areaStartXEq, areaStartRow, areaStepX, true));
      secondaryWorld.set(slot, w);
    }
    return w;
  };

  for (let e = 0; e < store.edgeCount; e += 1) {
    const kind = store.edgeKind[e] ?? 0;
    const fromSlot = store.edgeFromSlot[e] ?? -1;
    const toSlot = store.edgeToSlot[e] ?? -1;
    const fromRec = records[fromSlot];
    const toRec = records[toSlot];
    if (fromRec === undefined || toRec === undefined) continue;

    switch (kind) {
      case EDGE_KIND.BeltToBelt: {
        const distSq = vec3DistanceSq(worldPos(fromSlot, fromRec), worldPos(toSlot, toRec));
        if (distSq > BELT_CONNECTION_MAX_DIST_SQ) {
          throw invalidBlueprint(
            `Shifted blueprint connection (${fromRec.index} -> ${toRec.index}) exceeds native belt distance.`,
          );
        }
        break;
      }
      case EDGE_KIND.BeltToPort:
      case EDGE_KIND.PortToBelt: {
        const portSlot = kind === EDGE_KIND.BeltToPort ? toSlot : fromSlot;
        const maxDistSq =
          (store.kind[portSlot] ?? 0) === KIND_CODE.OilExtractor
            ? OIL_EXTRACTOR_PORT_CONNECTION_MAX_DIST_SQ
            : PORT_CONNECTION_MAX_DIST_SQ;
        const distSq = vec3DistanceSq(worldPos(fromSlot, fromRec), worldPos(toSlot, toRec));
        if (distSq > maxDistSq) {
          throw invalidBlueprint(
            `Shifted blueprint connection (${fromRec.index} -> ${toRec.index}) exceeds native port distance.`,
          );
        }
        break;
      }
      case EDGE_KIND.BeltToSorter: {
        const distSq = vec3DistanceSq(worldPos(toSlot, toRec), worldPos(fromSlot, fromRec));
        if (distSq > SORTER_BELT_MAX_DIST_SQ) {
          throw invalidBlueprint(
            `Shifted blueprint sorter link (${fromRec.index} -> ${toRec.index}) exceeds belt attachment distance.`,
          );
        }
        break;
      }
      case EDGE_KIND.SorterToBelt: {
        const distSq = vec3DistanceSq(worldPos(fromSlot, fromRec, true), worldPos(toSlot, toRec));
        if (distSq > SORTER_BELT_MAX_DIST_SQ) {
          throw invalidBlueprint(
            `Shifted blueprint sorter link (${fromRec.index} -> ${toRec.index}) exceeds belt attachment distance.`,
          );
        }
        break;
      }
      case EDGE_KIND.SlotToSorter: {
        const fromIndex = store.edgeFromIndex[e] ?? 0;
        const spec = BUILDING_SPECS[fromRec.itemId as BuildingItemId];
        const slotPose = spec?.slotPoses[fromIndex];
        if (slotPose !== undefined) {
          const slotWorld = computeSphericalSlotWorld(
            planetPos(fromSlot, fromRec),
            fromRec.yaw,
            slotPose.position,
          );
          if (
            vec3DistanceSq(worldPos(toSlot, toRec), slotWorld) >
            SORTER_SLOT_COINCIDENCE_MAX_WORLD_DIST_SQ
          ) {
            throw invalidBlueprint(
              `Shifted blueprint slot-to-sorter link (${fromRec.index}:${fromIndex} -> ${toRec.index}) drifted outside slot coincidence tolerance.`,
            );
          }
        }
        break;
      }
      case EDGE_KIND.SorterToSlot: {
        const toIndex = store.edgeToIndex[e] ?? 0;
        const spec = BUILDING_SPECS[toRec.itemId as BuildingItemId];
        const slotPose = spec?.slotPoses[toIndex];
        if (slotPose !== undefined) {
          const slotWorld = computeSphericalSlotWorld(
            planetPos(toSlot, toRec),
            toRec.yaw,
            slotPose.position,
          );
          if (
            vec3DistanceSq(worldPos(fromSlot, fromRec, true), slotWorld) >
            SORTER_SLOT_COINCIDENCE_MAX_WORLD_DIST_SQ
          ) {
            throw invalidBlueprint(
              `Shifted blueprint sorter-to-slot link (${fromRec.index} -> ${toRec.index}:${toIndex}) drifted outside slot coincidence tolerance.`,
            );
          }
        }
        break;
      }
    }
  }

  for (let slot = 0; slot < store.count; slot += 1) {
    const bottomSlot = store.stackBottomSlot[slot] ?? -1;
    if (bottomSlot < 0) continue;
    const lowerRec = records[bottomSlot];
    const upperRec = records[slot];
    if (lowerRec === undefined || upperRec === undefined) continue;
    const expectedWorld = localOffsetToWorld(
      planetPos(bottomSlot, lowerRec),
      lowerRec.yaw,
      getStackJointLocal(store.kind[slot] ?? 0, store.itemId[bottomSlot] ?? 0),
    );
    if (vec3DistanceSq(worldPos(slot, upperRec), expectedWorld) > STACK_POS_TOLERANCE_WORLD_SQ) {
      throw invalidBlueprint(
        `Shifted building stack (${lowerRec.index} -> ${upperRec.index}) is outside the native stacking joint tolerance.`,
      );
    }
  }
}

function validateExportOptions(options: BlueprintExportOptions | undefined): void {
  if (options === undefined) {
    return;
  }
  if (options === null || typeof options !== "object") {
    throw new FactoryError(
      FactoryErrorCode.INVALID_ARGUMENT,
      "BlueprintExportOptions must be an object when provided.",
    );
  }
  const stringFields = [
    ["shortDesc", options.shortDesc],
    ["desc", options.desc],
    ["author", options.author],
    ["customVersion", options.customVersion],
    ["externalFields", options.externalFields],
  ] as const;
  for (const [name, value] of stringFields) {
    if (value !== undefined && typeof value !== "string") {
      throw new FactoryError(
        FactoryErrorCode.INVALID_ARGUMENT,
        `BlueprintExportOptions.${name} must be a string.`,
      );
    }
  }
  if (options.layout !== undefined) {
    if (
      typeof options.layout !== "number" ||
      !Number.isInteger(options.layout) ||
      !VALID_BLUEPRINT_LAYOUTS.has(options.layout)
    ) {
      throw new FactoryError(
        FactoryErrorCode.INVALID_ARGUMENT,
        `Invalid BlueprintExportOptions.layout: ${String(options.layout)}.`,
      );
    }
  }
  const iconFields = [
    ["icon0", options.icon0],
    ["icon1", options.icon1],
    ["icon2", options.icon2],
    ["icon3", options.icon3],
    ["icon4", options.icon4],
  ] as const;
  for (const [name, value] of iconFields) {
    if (value !== undefined) {
      if (typeof value !== "number" || !Number.isInteger(value) || !isValidSignalIconId(value)) {
        throw new FactoryError(
          FactoryErrorCode.INVALID_ARGUMENT,
          `Invalid BlueprintExportOptions.${name}: ${String(value)}.`,
        );
      }
    }
  }
  if (options.timeTicks !== undefined) {
    if (
      typeof options.timeTicks !== "bigint" ||
      options.timeTicks < 0n ||
      options.timeTicks > MAX_DATETIME_TICKS
    ) {
      throw new FactoryError(
        FactoryErrorCode.INVALID_ARGUMENT,
        `BlueprintExportOptions.timeTicks must be a bigint in [0n, ${MAX_DATETIME_TICKS}n].`,
      );
    }
  }
}

/** Finds the minimum circular longitude arc `[startXEq, startXEq + spanXEq]` covering all `xs` in `[0, 1000)`. */
function findMinCircularArc(
  xs: number[],
  minStepX: number,
): { readonly startXEq: number; readonly spanXEq: number; readonly isFullRing: boolean } {
  const n = xs.length;
  if (n === 0) {
    return { startXEq: 0, spanXEq: 0, isFullRing: false };
  }
  const sorted = Float64Array.from(xs).sort();
  let maxGap = -1;
  let maxGapIdx = 0;
  for (let i = 0; i < n; i += 1) {
    const cur = sorted[i]!;
    const next = i + 1 < n ? sorted[i + 1]! : sorted[0]! + EQUATORIAL_GRIDS;
    const gap = next - cur;
    // Prefer the wrap-around gap (`i === n - 1`) on ties (absorbing float32 jitter up to `1e-3`)
    // so symmetric rings starting at `x = 0` keep `startXEq = 0` instead of rotating by one cell.
    if (gap > maxGap + 1e-3 || (i === n - 1 && gap >= maxGap - 1e-3)) {
      maxGap = gap;
      maxGapIdx = i;
    }
  }
  // Full-ring threshold uses the finest involved band's `stepX` (matching `primaryZone.stepX`) so
  // single-area polar rings detect full 360° loops while a coarser polar band cannot falsely mark
  // a gapped lower-latitude band as a full ring.
  if (maxGap <= minStepX + 1e-3) {
    return { startXEq: 0, spanXEq: EQUATORIAL_GRIDS - minStepX, isFullRing: true };
  }
  const startXEq = sorted[(maxGapIdx + 1) % n]!;
  return { startXEq, spanXEq: EQUATORIAL_GRIDS - maxGap, isFullRing: false };
}

// Unwraps `x` forward relative to `originXEq` in local band grid units so `-0.5001` west overhang
// stays accurate at high latitudes (`stepX > 1`).
function unwrapForwardLocal(x: number, originXEq: number, stepX: number, lonGrids: number): number {
  let lx = ((x - originXEq) / stepX) % lonGrids;
  if (lx < -0.5001) lx += lonGrids;
  if (lx >= lonGrids - 0.5001) lx -= lonGrids;
  return lx;
}

// Search the small local offset window [0..15] for an aligned meridian pair across adjacent tropic bands.
function findTropicAnchor(
  parentStartXEq: number,
  parentStepX: number,
  childStartXEq: number,
  childStepX: number,
): { readonly tropicAnchor: number; readonly anchorLocalOffsetX: number } {
  for (let pOff = 0; pOff < 16; pOff += 1) {
    const px = parentStartXEq + pOff * parentStepX;
    for (let cOff = 0; cOff < 16; cOff += 1) {
      const cx = childStartXEq + cOff * childStepX;
      if (Math.abs(shortestLongitudeDelta(px, cx)) < TROPIC_OFFSET_EQ_EPSILON) {
        return { tropicAnchor: pOff, anchorLocalOffsetX: cOff };
      }
    }
  }
  return { tropicAnchor: 0, anchorLocalOffsetX: 0 };
}

function buildEmptyBlueprint(options?: BlueprintExportOptions): Blueprint {
  const area: BlueprintArea = {
    index: 0,
    parentIndex: -1,
    tropicAnchor: 0,
    areaSegments: EQUATORIAL_SEGMENTS,
    anchorLocalOffsetX: 0,
    anchorLocalOffsetY: 0,
    width: 1,
    height: 1,
  };
  const blueprint: Blueprint = {
    layout: options?.layout ?? BlueprintLayout.OneIcon,
    icon0: options?.icon0 ?? 0,
    icon1: options?.icon1 ?? 0,
    icon2: options?.icon2 ?? 0,
    icon3: options?.icon3 ?? 0,
    icon4: options?.icon4 ?? 0,
    timeTicks: options?.timeTicks ?? dateToTicks(new Date()),
    gameVersion: GAME_VERSION,
    shortDesc: options?.shortDesc ?? "",
    desc: options?.desc ?? "",
    cursorOffsetX: 0,
    cursorOffsetY: 0,
    cursorTargetArea: 0,
    dragBoxSizeX: 1,
    dragBoxSizeY: 1,
    primaryAreaIdx: 0,
    areas: [area],
    buildings: [],
    patch: 1,
  };
  if (options?.author !== undefined) blueprint.author = options.author;
  if (options?.customVersion !== undefined) blueprint.customVersion = options.customVersion;
  if (options?.externalFields !== undefined) blueprint.externalFields = options.externalFields;
  return blueprint;
}

/**
 * Writes area-local offsets for a single exported building record.
 *
 * Mirrors native DSP `BlueprintUtils.GenerateBlueprintData`: exact-pole endpoints (`poleBits`)
 * collapse onto `(0, ±R, 0)` and always serialize `localOffsetX = 0` so width and round-trips
 * stay exact across both single-area and multi-area exports.
 */
function writeRecordLocalOffsets(
  rec: BlueprintBuilding,
  areaIndex: number,
  poleBits: number,
  startXEq: number,
  startRow: number,
  stepX: number,
  lonGrids: number,
): void {
  rec.areaIndex = areaIndex;
  if ((poleBits & 1) !== 0) {
    rec.localOffsetX = 0;
  } else {
    rec.localOffsetX = Math.fround(unwrapForwardLocal(rec.localOffsetX, startXEq, stepX, lonGrids));
  }
  rec.localOffsetY = Math.fround(rec.localOffsetY - startRow);

  if (rec.localOffsetX2 !== undefined) {
    if ((poleBits & 2) !== 0) {
      rec.localOffsetX2 = 0;
    } else {
      rec.localOffsetX2 = Math.fround(
        unwrapForwardLocal(rec.localOffsetX2, startXEq, stepX, lonGrids),
      );
    }
  }
  if (rec.localOffsetY2 !== undefined) {
    rec.localOffsetY2 = Math.fround(rec.localOffsetY2 - startRow);
  }
}

/**
 * Projects a {@link FactoryStore} in unified planetary coordinates into a native DSP {@link Blueprint}.
 */
export function factoryStoreToBlueprint(
  viewOrStore: FactoryViewBinding | FactoryStore,
  options?: BlueprintExportOptions,
): Blueprint {
  validateExportOptions(options);
  const store =
    "isFiltered" in viewOrStore
      ? viewOrStore.isFiltered
        ? cloneFactoryStoreView(viewOrStore)
        : viewOrStore.store
      : viewOrStore;

  const count = store.count;
  if (count === 0) {
    return buildEmptyBlueprint(options);
  }

  const records = new Array<BlueprintBuilding>(count);
  // Precompute exact-pole flags once per record (bit 0 = primary endpoint, bit 1 = secondary endpoint)
  // so subsequent arc-width and local-offset passes avoid redundant trig/fround `isPoleY` checks.
  const poleMask = new Uint8Array(count);
  const xs: number[] = [];
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  let minZoneIdx = PLANET_ZONES.length - 1;
  let maxZoneIdx = 0;

  for (let i = 0; i < count; i += 1) {
    const rec = exportBuildingToRecord(store, i, i);
    records[i] = rec;

    const x1 = rec.localOffsetX;
    const y1 = rec.localOffsetY;
    const hasEnd2 = rec.localOffsetX2 !== undefined;
    const x2 = hasEnd2 ? rec.localOffsetX2! : x1;
    const y2 = rec.localOffsetY2 ?? y1;

    if (!isBuildableY(y1) || !isBuildableY(y2)) {
      throw invalidBlueprint(
        `Factory building ${i} lies outside buildable planetary latitude rows ([-250, +250]).`,
      );
    }

    const pole1 = isPoleY(y1);
    const pole2 = hasEnd2 && isPoleY(y2);
    poleMask[i] = (pole1 ? 1 : 0) | (pole2 ? 2 : 0);

    // Exact-pole points collapse to `(0, ±R, 0)` regardless of `x`, so omit them from longitude arc scanning.
    if (!pole1) {
      xs.push(wrapLongitude(x1));
    }
    if (hasEnd2 && !pole2) {
      xs.push(wrapLongitude(x2));
    }

    minY = Math.min(minY, y1, y2);
    maxY = Math.max(maxY, y1, y2);
    const z1 = clampZoneIndexForY(y1);
    const z2 = clampZoneIndexForY(y2);
    minZoneIdx = Math.min(minZoneIdx, z1, z2);
    maxZoneIdx = Math.max(maxZoneIdx, z1, z2);
  }

  const areaCount = maxZoneIdx - minZoneIdx + 1;
  let finestZoneStepX = PLANET_ZONES[minZoneIdx]!.stepX;
  for (let j = 1; j < areaCount; j += 1) {
    finestZoneStepX = Math.min(finestZoneStepX, PLANET_ZONES[minZoneIdx + j]!.stepX);
  }
  const arc = findMinCircularArc(xs, finestZoneStepX);
  const areas: BlueprintArea[] = [];
  const areaStartXEq = new Array<number>(areaCount);
  const areaStartRow = new Array<number>(areaCount);
  const areaStepX = new Array<number>(areaCount);
  let primaryAreaIdx = 0;

  if (areaCount === 1) {
    const zone = PLANET_ZONES[minZoneIdx]!;
    const stepX = zone.stepX;
    const lonGrids = zone.longitudeGrids;
    areaStepX[0] = stepX;

    const originLx = arc.isFullRing ? 0 : Math.floor(arc.startXEq / stepX + 0.2);
    const startXEq = arc.isFullRing ? 0 : wrapLongitude(originLx * stepX);
    // Absorb `1e-3` float32 boundary jitter before integer row floor/ceil, and clamp to buildable
    // pole bounds so tiny polar float32 overshoot (e.g. `±250.0002`) never expands height past the band.
    const originY = Math.max(-MAX_BUILDABLE_ROW, Math.floor(minY + 1e-3));
    const endY = Math.min(MAX_BUILDABLE_ROW, Math.ceil(maxY - 1e-3));
    let maxLxUnwrapped = Number.NEGATIVE_INFINITY;
    for (let i = 0; i < count; i += 1) {
      const r = records[i]!;
      const bits = poleMask[i]!;
      if ((bits & 1) === 0) {
        const a = unwrapForwardLocal(r.localOffsetX, startXEq, stepX, lonGrids);
        if (a > maxLxUnwrapped) maxLxUnwrapped = a;
      }
      if (r.localOffsetX2 !== undefined && (bits & 2) === 0) {
        const b = unwrapForwardLocal(r.localOffsetX2, startXEq, stepX, lonGrids);
        if (b > maxLxUnwrapped) maxLxUnwrapped = b;
      }
    }
    const width = arc.isFullRing
      ? lonGrids
      : Number.isFinite(maxLxUnwrapped)
        ? Math.min(lonGrids, Math.max(1, Math.ceil(maxLxUnwrapped - 1e-4) + 1))
        : 1;
    const height = Math.max(1, endY - originY + 1);
    if (width > INT16_MAX || height > INT16_MAX) {
      throw invalidBlueprint(
        `Factory span (${width}x${height}) exceeds blueprint INT16_MAX limit (${INT16_MAX}).`,
      );
    }

    areaStartXEq[0] = startXEq;
    areaStartRow[0] = originY;

    for (let i = 0; i < count; i += 1) {
      writeRecordLocalOffsets(records[i]!, 0, poleMask[i]!, startXEq, originY, stepX, lonGrids);
    }

    // Pass `[stepX]` so non-equatorial single-area vertical belt tapers scale into that band's local pitch.
    applyVerticalBeltOffsetsOnExport(store, records, areaStepX);
    validateShiftedGeometry(store, records, areaStartXEq, areaStartRow, areaStepX);
    exportConnectionsAndStacks(store, records);

    areas.push({
      index: 0,
      parentIndex: -1,
      tropicAnchor: 0,
      areaSegments: zone.areaSegments,
      anchorLocalOffsetX: 0,
      anchorLocalOffsetY: 0,
      width,
      height,
    });
  } else {
    // Multi-band split from south (minZoneIdx) to north (maxZoneIdx)
    const heights = new Array<number>(areaCount);
    const widths = new Array<number>(areaCount);
    let maxSeg = -1;

    for (let j = 0; j < areaCount; j += 1) {
      const zone = PLANET_ZONES[minZoneIdx + j]!;
      const stepX = zone.stepX;
      const lonGrids = zone.longitudeGrids;
      areaStepX[j] = stepX;

      // Absorb `1e-3` float32 jitter on outermost area boundaries while clamping inside the zone's
      // native row span so slight float32 overhang at a tropic or pole never widens the band.
      const startRow = j === 0 ? Math.max(zone.minRow, Math.floor(minY + 1e-3)) : zone.minRow;
      const endRow =
        j === areaCount - 1 ? Math.min(zone.maxRow, Math.ceil(maxY - 1e-3)) : zone.maxRow;
      areaStartRow[j] = startRow;
      heights[j] = Math.max(1, endRow - startRow + 1);

      if (arc.isFullRing) {
        areaStartXEq[j] = 0;
        widths[j] = lonGrids;
      } else {
        const startGrid = Math.floor(arc.startXEq / stepX + 0.2);
        const startXEq = wrapLongitude(startGrid * stepX);
        const endGrid = Math.ceil((arc.startXEq + arc.spanXEq) / stepX - 1e-4);
        areaStartXEq[j] = startXEq;
        widths[j] = Math.min(lonGrids, Math.max(1, endGrid - startGrid + 1));
      }

      if (zone.areaSegments > maxSeg) {
        maxSeg = zone.areaSegments;
        primaryAreaIdx = j;
      }
    }

    for (let j = 0; j < areaCount; j += 1) {
      const zone = PLANET_ZONES[minZoneIdx + j]!;
      if (j === primaryAreaIdx) {
        areas.push({
          index: j,
          parentIndex: -1,
          tropicAnchor: 0,
          areaSegments: zone.areaSegments,
          anchorLocalOffsetX: 0,
          anchorLocalOffsetY: 0,
          width: widths[j]!,
          height: heights[j]!,
        });
      } else {
        const parentIndex = j > primaryAreaIdx ? j - 1 : j + 1;
        const parentZone = PLANET_ZONES[minZoneIdx + parentIndex]!;
        const anchorLocalOffsetY = j > primaryAreaIdx ? heights[parentIndex]! : -heights[j]!;
        const { tropicAnchor, anchorLocalOffsetX } = findTropicAnchor(
          areaStartXEq[parentIndex]!,
          parentZone.stepX,
          areaStartXEq[j]!,
          zone.stepX,
        );
        areas.push({
          index: j,
          parentIndex,
          tropicAnchor,
          areaSegments: zone.areaSegments,
          anchorLocalOffsetX,
          anchorLocalOffsetY,
          width: widths[j]!,
          height: heights[j]!,
        });
      }
    }

    for (let i = 0; i < count; i += 1) {
      const rec = records[i]!;
      const zoneIdx = clampZoneIndexForY(rec.localOffsetY);
      // Clamp cross-tropic sorter endpoints to their owning latitude band's area index.
      const areaIndex = Math.max(0, Math.min(areaCount - 1, zoneIdx - minZoneIdx));
      const zone = PLANET_ZONES[minZoneIdx + areaIndex]!;
      writeRecordLocalOffsets(
        rec,
        areaIndex,
        poleMask[i]!,
        areaStartXEq[areaIndex]!,
        areaStartRow[areaIndex]!,
        zone.stepX,
        zone.longitudeGrids,
      );
    }

    // Multi-area exports pass per-band `areaStepX` so vertical belt taper offsets scale into each area's local pitch.
    applyVerticalBeltOffsetsOnExport(store, records, areaStepX);
    validateShiftedGeometry(store, records, areaStartXEq, areaStartRow, areaStepX);
    exportConnectionsAndStacks(store, records);
  }

  let dragBoxSizeY = 0;
  for (let j = 0; j < areas.length; j += 1) {
    dragBoxSizeY += areas[j]!.height;
  }
  const dragBoxSizeX = areas[primaryAreaIdx]!.width;

  const rawMidY =
    areas.length === 1
      ? 0
      : (areaStartRow[0]! + areaStartRow[areas.length - 1]! + areas[areas.length - 1]!.height - 1) *
          0.5 -
        areaStartRow[primaryAreaIdx]!;
  // Match C# BlueprintUtils.GenerateBlueprintData cursorOffset_y relative to primaryAreaIdx.
  const rawCursorY =
    areas.length === 1
      ? Math.trunc(dragBoxSizeY / 2)
      : rawMidY > 0
        ? Math.trunc(rawMidY + 0.5)
        : Math.trunc(rawMidY - 0.5);
  const cursorOffsetY = rawCursorY === 0 ? 0 : rawCursorY;

  const blueprint: Blueprint = {
    layout: options?.layout ?? BlueprintLayout.OneIcon,
    icon0: options?.icon0 ?? 0,
    icon1: options?.icon1 ?? 0,
    icon2: options?.icon2 ?? 0,
    icon3: options?.icon3 ?? 0,
    icon4: options?.icon4 ?? 0,
    timeTicks: options?.timeTicks ?? dateToTicks(new Date()),
    gameVersion: GAME_VERSION,
    shortDesc: options?.shortDesc ?? "",
    desc: options?.desc ?? "",
    cursorOffsetX: Math.trunc(dragBoxSizeX / 2),
    cursorOffsetY,
    cursorTargetArea: primaryAreaIdx,
    dragBoxSizeX,
    dragBoxSizeY,
    primaryAreaIdx,
    areas,
    buildings: records,
    patch: 1,
  };

  if (options?.author !== undefined) blueprint.author = options.author;
  if (options?.customVersion !== undefined) blueprint.customVersion = options.customVersion;
  if (options?.externalFields !== undefined) blueprint.externalFields = options.externalFields;

  return blueprint;
}

/**
 * Solves the exact equatorial-angle origins `(areaStartXEq, areaStartRow, areaStepX)` for a
 * validated multi-area blueprint so every area starts on an integer local longitude grid.
 */
function resolveMultiAreaOrigins(
  areas: readonly BlueprintArea[],
  primaryAreaIdx: number,
  startZoneIdx: number,
): {
  readonly areaStartXEq: number[];
  readonly areaStartRow: number[];
  readonly areaStepX: number[];
} {
  const n = areas.length;
  const areaStepX = new Array<number>(n);
  const areaStartRow = new Array<number>(n);

  for (let j = 0; j < n; j += 1) {
    const a = areas[j]!;
    areaStepX[j] = EQUATORIAL_GRIDS / (a.areaSegments * 5);
  }

  // Validate parent chain topology: root at primaryAreaIdx, linear chains north & south.
  for (let j = 0; j < n; j += 1) {
    const a = areas[j]!;
    if (a.index !== j) {
      throw invalidBlueprint(`Blueprint area ${j} has non-contiguous index ${a.index}.`);
    }
    if (a.height < 1) {
      throw invalidBlueprint(`Blueprint area ${j} has invalid height ${a.height}.`);
    }
    const expectedParent = j === primaryAreaIdx ? -1 : j < primaryAreaIdx ? j + 1 : j - 1;
    if (a.parentIndex !== expectedParent) {
      throw invalidBlueprint(
        `Blueprint area ${j} has invalid parentIndex ${a.parentIndex} (expected ${expectedParent}).`,
      );
    }
  }

  // Anchor rows against the tropic boundary between zone 0 and zone 1 (area 0's northern tropic edge).
  areaStartRow[0] = PLANET_ZONES[startZoneIdx]!.maxRow - areas[0]!.height + 1;
  for (let j = 1; j < n; j += 1) {
    areaStartRow[j] = areaStartRow[j - 1]! + areas[j - 1]!.height;
  }
  for (let j = 0; j < n; j += 1) {
    if (j === primaryAreaIdx) continue;
    const a = areas[j]!;
    const expected = areaStartRow[a.parentIndex]! + a.anchorLocalOffsetY;
    if (areaStartRow[j] !== expected) {
      throw invalidBlueprint(
        `Blueprint area ${j} anchorLocalOffsetY (${a.anchorLocalOffsetY}) disagrees with area heights.`,
      );
    }
  }

  // Propagate relative longitude offsets outward from primaryAreaIdx along both parent chains.
  const relXEq = new Array<number>(n).fill(0);
  for (let j = primaryAreaIdx + 1; j < n; j += 1) {
    const a = areas[j]!;
    const p = a.parentIndex;
    relXEq[j] = relXEq[p]! + a.tropicAnchor * areaStepX[p]! - a.anchorLocalOffsetX * areaStepX[j]!;
  }
  for (let j = primaryAreaIdx - 1; j >= 0; j -= 1) {
    const a = areas[j]!;
    const p = a.parentIndex;
    relXEq[j] = relXEq[p]! + a.tropicAnchor * areaStepX[p]! - a.anchorLocalOffsetX * areaStepX[j]!;
  }

  // Find smallest integer k in [0, N_primary) so every area starts on an integer local meridian.
  const primaryGrids = areas[primaryAreaIdx]!.areaSegments * 5;
  const primaryStep = areaStepX[primaryAreaIdx]!;
  let chosenK = -1;
  for (let k = 0; k < primaryGrids; k += 1) {
    const shift = k * primaryStep;
    let allInt = true;
    for (let j = 0; j < n; j += 1) {
      const g = (relXEq[j]! + shift) / areaStepX[j]!;
      if (Math.abs(g - Math.round(g)) > 1e-3) {
        allInt = false;
        break;
      }
    }
    if (allInt) {
      chosenK = k;
      break;
    }
  }
  if (chosenK < 0) {
    throw invalidBlueprint(
      "Multi-area blueprint tropic anchor offsets do not admit a shared integer meridian.",
    );
  }

  const shift = chosenK * primaryStep;
  const areaStartXEq = new Array<number>(n);
  for (let j = 0; j < n; j += 1) {
    areaStartXEq[j] = wrapLongitude(relXEq[j]! + shift);
  }

  return { areaStartXEq, areaStartRow, areaStepX };
}

/**
 * Validates the single `BlueprintArea` header (`areas[0]`) uniformly for both empty and non-empty
 * single-area blueprints, returning its matching {@link PlanetBand}.
 */
function validateSingleAreaHeader(a0: BlueprintArea | undefined): PlanetBand {
  if (a0 === undefined || a0 === null || typeof a0 !== "object" || a0.index !== 0) {
    throw invalidBlueprint("Blueprint projection requires a single area with index 0.");
  }
  if (a0.parentIndex !== -1) {
    throw invalidBlueprint("Single-area blueprint must have parentIndex -1.");
  }
  const band = findBandByAreaSegments(a0.areaSegments);
  if (band === undefined) {
    throw invalidBlueprint(
      `Single-area blueprint has unknown areaSegments ${String(a0.areaSegments)}.`,
    );
  }
  if (Number.isFinite(a0.height) && a0.height > band.capacityRows) {
    throw invalidBlueprint(
      `Single-area blueprint height (${a0.height}) exceeds areaSegments=${a0.areaSegments} band capacity (${band.capacityRows}).`,
    );
  }
  return band;
}

function clampRow(y: number): number {
  return Math.max(-MAX_BUILDABLE_ROW, Math.min(MAX_BUILDABLE_ROW, Math.fround(y)));
}

function isNonStationPortKind(kindCode: number): boolean {
  return (
    kindCode === KIND_CODE.RayReceiver ||
    kindCode === KIND_CODE.Fractionator ||
    kindCode === KIND_CODE.EnergyExchanger ||
    kindCode === KIND_CODE.StorageTank ||
    kindCode === KIND_CODE.Splitter ||
    kindCode === KIND_CODE.AutomaticPiler ||
    kindCode === KIND_CODE.MiningMachine ||
    kindCode === KIND_CODE.WaterPump ||
    kindCode === KIND_CODE.OilExtractor
  );
}

/**
 * Checks whether every explicit raw blueprint link fits inside native DSP spherical distance caps
 * when placed at `startRow`.
 */
function allRawLinksFitAtStartRow(
  records: readonly BlueprintBuilding[],
  startRow: number,
  stepX: number,
  wrapX: boolean,
): boolean {
  const n = records.length;
  const pairFits = (
    aRec: BlueprintBuilding,
    aSecond: boolean,
    bRec: BlueprintBuilding,
    bSecond: boolean,
    maxDistSq: number,
  ): boolean => {
    const axRaw = aSecond ? (aRec.localOffsetX2 ?? aRec.localOffsetX) : aRec.localOffsetX;
    const ayRaw = aSecond ? (aRec.localOffsetY2 ?? aRec.localOffsetY) : aRec.localOffsetY;
    const azRaw = aSecond ? (aRec.localOffsetZ2 ?? aRec.localOffsetZ) : aRec.localOffsetZ;
    const bxRaw = bSecond ? (bRec.localOffsetX2 ?? bRec.localOffsetX) : bRec.localOffsetX;
    const byRaw = bSecond ? (bRec.localOffsetY2 ?? bRec.localOffsetY) : bRec.localOffsetY;
    const bzRaw = bSecond ? (bRec.localOffsetZ2 ?? bRec.localOffsetZ) : bRec.localOffsetZ;
    if (
      !Number.isFinite(axRaw) ||
      !Number.isFinite(ayRaw) ||
      !Number.isFinite(azRaw) ||
      !Number.isFinite(bxRaw) ||
      !Number.isFinite(byRaw) ||
      !Number.isFinite(bzRaw)
    ) {
      return true;
    }
    const ax = wrapX ? wrapLongitude(Math.fround(axRaw) * stepX) : Math.fround(axRaw);
    const bx = wrapX ? wrapLongitude(Math.fround(bxRaw) * stepX) : Math.fround(bxRaw);
    const ay = clampRow(startRow + Math.fround(ayRaw));
    const by = clampRow(startRow + Math.fround(byRaw));
    const az = Math.fround(azRaw);
    const bz = Math.fround(bzRaw);
    return toWorldDistanceSq(ax, ay, az, bx, by, bz) <= maxDistSq;
  };

  const linkFits = (
    fromRec: BlueprintBuilding,
    fromSpec: (typeof BUILDING_SPECS)[BuildingItemId],
    toRec: BlueprintBuilding,
    toSpec: (typeof BUILDING_SPECS)[BuildingItemId],
  ): boolean => {
    const fromKind = fromSpec.kind;
    const toKind = toSpec.kind;
    if (fromKind === "ConveyorBelt" && toKind === "ConveyorBelt") {
      return pairFits(fromRec, false, toRec, false, BELT_CONNECTION_MAX_DIST_SQ);
    }
    if (fromKind === "ConveyorBelt" && toSpec.portPoses.length > 0) {
      return pairFits(
        fromRec,
        false,
        toRec,
        false,
        toKind === "OilExtractor"
          ? OIL_EXTRACTOR_PORT_CONNECTION_MAX_DIST_SQ
          : PORT_CONNECTION_MAX_DIST_SQ,
      );
    }
    if (fromSpec.portPoses.length > 0 && toKind === "ConveyorBelt") {
      return pairFits(
        fromRec,
        false,
        toRec,
        false,
        fromKind === "OilExtractor"
          ? OIL_EXTRACTOR_PORT_CONNECTION_MAX_DIST_SQ
          : PORT_CONNECTION_MAX_DIST_SQ,
      );
    }
    if (fromKind === "Sorter" && toKind === "ConveyorBelt") {
      return pairFits(fromRec, true, toRec, false, SORTER_BELT_MAX_DIST_SQ);
    }
    if (fromKind === "ConveyorBelt" && toKind === "Sorter") {
      return pairFits(fromRec, false, toRec, false, SORTER_BELT_MAX_DIST_SQ);
    }
    return true;
  };

  for (let i = 0; i < n; i += 1) {
    const rec = records[i];
    if (rec === undefined || rec === null || typeof rec !== "object") continue;
    const spec = BUILDING_SPECS[rec.itemId as BuildingItemId];
    if (spec === undefined) continue;

    const outIdx = rec.outputObjIndex;
    if (Number.isInteger(outIdx) && outIdx >= 0 && outIdx < n && outIdx !== i) {
      const other = records[outIdx];
      const otherSpec =
        other !== undefined && other !== null && typeof other === "object"
          ? BUILDING_SPECS[other.itemId as BuildingItemId]
          : undefined;
      if (
        other !== undefined &&
        otherSpec !== undefined &&
        !linkFits(rec, spec, other, otherSpec)
      ) {
        return false;
      }
    }

    const inIdx = rec.inputObjIndex;
    if (Number.isInteger(inIdx) && inIdx >= 0 && inIdx < n && inIdx !== i) {
      const other = records[inIdx];
      const otherSpec =
        other !== undefined && other !== null && typeof other === "object"
          ? BUILDING_SPECS[other.itemId as BuildingItemId]
          : undefined;
      if (
        other !== undefined &&
        otherSpec !== undefined &&
        other.outputObjIndex !== i &&
        !linkFits(other, otherSpec, rec, spec)
      ) {
        return false;
      }
    }
  }
  return true;
}

/** Detects whether placing a polar single-area blueprint at `startRow` collapses distinct buildings onto a pole. */
function hasPoleCollapseAtStartRow(
  records: readonly BlueprintBuilding[],
  startRow: number,
): boolean {
  const seenPole: BlueprintBuilding[] = [];
  for (let i = 0; i < records.length; i += 1) {
    const rec = records[i];
    if (rec === undefined || rec === null || typeof rec !== "object") continue;
    if (!Number.isFinite(rec.localOffsetY) || !Number.isFinite(rec.localOffsetX)) continue;
    if (!isPoleY(clampRow(startRow + Math.fround(rec.localOffsetY)))) continue;
    const z = Number.isFinite(rec.localOffsetZ) ? rec.localOffsetZ : 0;
    for (let k = 0; k < seenPole.length; k += 1) {
      const prev = seenPole[k]!;
      const prevZ = Number.isFinite(prev.localOffsetZ) ? prev.localOffsetZ : 0;
      if (Math.abs(rec.localOffsetX - prev.localOffsetX) > 0.01 && Math.abs(z - prevZ) < 0.5) {
        return true;
      }
    }
    if (seenPole.length < 16) seenPole.push(rec);
  }
  return false;
}

/** Counts non-belt, non-sorter OBB overlaps when placing a single-area blueprint at `startRow`. */
function countFacilityObbCollisionsAtStartRow(
  records: readonly BlueprintBuilding[],
  startRow: number,
  stepX: number,
  wrapX: boolean,
): number {
  const n = records.length;
  const items: { idx: number; obbs: ReturnType<typeof buildBuildingObbs>; aabb: MutableAabb3 }[] =
    [];
  const stackPairs = new Set<number>();
  const cellM = 12;
  const axisBias = 0x100;
  const axisStride = 0x200;
  const grid = new Map<number, number | number[]>();

  for (let i = 0; i < n; i += 1) {
    const rec = records[i];
    if (rec === undefined || rec === null || typeof rec !== "object") continue;
    if (
      (rec.inputFromSlot === 15 && rec.inputToSlot === 14 && rec.inputObjIndex >= 0) ||
      (rec.inputFromSlot === 13 && rec.inputToSlot === 0 && rec.inputObjIndex >= 0)
    ) {
      const lo = Math.min(i, rec.inputObjIndex);
      const hi = Math.max(i, rec.inputObjIndex);
      stackPairs.add(lo * n + hi);
    }
    const spec = BUILDING_SPECS[rec.itemId as BuildingItemId];
    if (spec === undefined || spec.kind === "ConveyorBelt" || spec.kind === "Sorter") continue;
    if (
      !Number.isFinite(rec.localOffsetX) ||
      !Number.isFinite(rec.localOffsetY) ||
      !Number.isFinite(rec.localOffsetZ)
    ) {
      continue;
    }
    const x = wrapX
      ? wrapLongitude(Math.fround(rec.localOffsetX) * stepX)
      : Math.fround(rec.localOffsetX);
    const y = clampRow(startRow + Math.fround(rec.localOffsetY));
    const z = Math.fround(rec.localOffsetZ);
    const kindCode = KIND_CODE[spec.kind as keyof typeof KIND_CODE];
    if (kindCode === undefined) continue;
    const variant =
      spec.kind === "Splitter" && rec.modelIndex >= 38 && rec.modelIndex <= 40
        ? rec.modelIndex - 38
        : 0;
    const pos: Vector3 = { x, y, z };
    const obbs = buildBuildingObbs(
      rec.itemId,
      kindCode,
      variant,
      pos,
      pos,
      Number.isFinite(rec.yaw) ? rec.yaw : 0,
      false,
      false,
    );
    if (obbs.length === 0) continue;
    const aabb: MutableAabb3 = { minX: 0, minY: 0, minZ: 0, maxX: 0, maxY: 0, maxZ: 0 };
    fillObbsAabb(obbs, aabb);
    const itemIdx = items.length;
    items.push({ idx: i, obbs, aabb });

    const x0 = Math.floor(aabb.minX / cellM);
    const x1 = Math.floor(aabb.maxX / cellM);
    const y0 = Math.floor(aabb.minY / cellM);
    const y1 = Math.floor(aabb.maxY / cellM);
    const z0 = Math.floor(aabb.minZ / cellM);
    const z1 = Math.floor(aabb.maxZ / cellM);
    for (let cx = x0; cx <= x1; cx += 1) {
      for (let cy = y0; cy <= y1; cy += 1) {
        for (let cz = z0; cz <= z1; cz += 1) {
          const key =
            ((cx + axisBias) * axisStride + (cy + axisBias)) * axisStride + (cz + axisBias);
          const bucket = grid.get(key);
          if (bucket === undefined) grid.set(key, itemIdx);
          else if (typeof bucket === "number") grid.set(key, [bucket, itemIdx]);
          else bucket.push(itemIdx);
        }
      }
    }
  }

  let collisions = 0;
  const seen = new Set<number>();
  for (const bucket of grid.values()) {
    if (typeof bucket === "number") continue;
    for (let a = 0; a < bucket.length; a += 1) {
      const ia = items[bucket[a]!]!;
      const aa = ia.aabb;
      for (let b = a + 1; b < bucket.length; b += 1) {
        const ib = items[bucket[b]!]!;
        const ab = ib.aabb;
        if (
          aa.maxX < ab.minX ||
          aa.minX > ab.maxX ||
          aa.maxY < ab.minY ||
          aa.minY > ab.maxY ||
          aa.maxZ < ab.minZ ||
          aa.minZ > ab.maxZ
        ) {
          continue;
        }
        const lo = Math.min(ia.idx, ib.idx);
        const hi = Math.max(ia.idx, ib.idx);
        const pKey = lo * n + hi;
        if (seen.has(pKey) || stackPairs.has(pKey)) continue;
        seen.add(pKey);
        let hit = false;
        for (let oi = 0; oi < ia.obbs.length && !hit; oi += 1) {
          for (let oj = 0; oj < ib.obbs.length; oj += 1) {
            if (obbIntersectsObb(ia.obbs[oi]!, ib.obbs[oj]!)) {
              hit = true;
              break;
            }
          }
        }
        if (hit) collisions += 1;
      }
    }
  }
  return collisions;
}

/**
 * Selects the canonical `areaStartRow` for a single-area blueprint in a non-equatorial band,
 * evaluating both the northern hemisphere (widest-first) and southern hemisphere (equatorward-first)
 * to avoid pole collapse, stretched links, or hemisphere-flipped collisions.
 */
function selectNonEquatorialSingleAreaStartRow(
  records: readonly BlueprintBuilding[],
  band: PlanetBand,
  minRow: number,
  maxRow: number,
): number {
  const defaultNorth = band.firstRow - minRow;
  const maxNorth = band.lastRow - maxRow;
  let northStart: number | null = null;
  for (let r = defaultNorth; r <= maxNorth; r += 1) {
    if (
      !hasPoleCollapseAtStartRow(records, r) &&
      allRawLinksFitAtStartRow(records, r, band.stepX, true)
    ) {
      northStart = r;
      break;
    }
  }

  const defaultSouth = -band.firstRow - maxRow;
  const minSouth = -band.lastRow - minRow;
  let southStart: number | null = null;
  for (let r = defaultSouth; r >= minSouth; r -= 1) {
    if (
      !hasPoleCollapseAtStartRow(records, r) &&
      allRawLinksFitAtStartRow(records, r, band.stepX, true)
    ) {
      southStart = r;
      break;
    }
  }

  if (northStart === null && southStart !== null) {
    return southStart;
  }
  if (northStart !== null && southStart !== null) {
    const northCollisions = countFacilityObbCollisionsAtStartRow(
      records,
      northStart,
      band.stepX,
      true,
    );
    if (northCollisions > 0) {
      const southCollisions = countFacilityObbCollisionsAtStartRow(
        records,
        southStart,
        band.stepX,
        true,
      );
      if (southCollisions < northCollisions) {
        return southStart;
      }
    }
    return northStart;
  }
  return defaultNorth;
}

/**
 * Selects `shiftY` for an equatorial single-area blueprint, preserving `0` inside `[-80, +80]`
 * unless centering or shifting resolves stretched links or facility overlaps.
 */
function selectEquatorialSingleAreaShiftY(
  records: readonly BlueprintBuilding[],
  minRow: number,
  maxRow: number,
): number {
  const minShift = -80 - minRow;
  const maxShift = 80 - maxRow;
  const rawCentered = -Math.floor((minRow + maxRow) / 2);
  const centeredShift =
    minShift <= maxShift ? Math.max(minShift, Math.min(maxShift, rawCentered)) : rawCentered;
  const defaultShift = minRow >= -80 && maxRow <= 80 ? 0 : centeredShift;

  if (!allRawLinksFitAtStartRow(records, defaultShift, 1, false)) {
    if (minShift <= maxShift) {
      const maxDelta = Math.max(
        Math.abs(maxShift - defaultShift),
        Math.abs(defaultShift - minShift),
      );
      for (let d = 1; d <= maxDelta; d += 1) {
        const up = defaultShift + d;
        if (up <= maxShift && allRawLinksFitAtStartRow(records, up, 1, false)) {
          return up;
        }
        const down = defaultShift - d;
        if (down >= minShift && allRawLinksFitAtStartRow(records, down, 1, false)) {
          return down;
        }
      }
    }
    return defaultShift;
  }

  if (defaultShift === 0 && centeredShift !== 0 && maxRow - minRow >= 10) {
    const c0 = countFacilityObbCollisionsAtStartRow(records, 0, 1, false);
    if (
      c0 > 0 &&
      allRawLinksFitAtStartRow(records, centeredShift, 1, false) &&
      countFacilityObbCollisionsAtStartRow(records, centeredShift, 1, false) < c0
    ) {
      return centeredShift;
    }
  }
  return defaultShift;
}

/**
 * Mirrors DSP's `ArrangeOverlapBP` for cover-paste duplicate belt stubs whose `outputToSlot` /
 * `inputFromSlot` landed on an out-of-range inert port (`>= portCount && < 16`) on a non-station
 * building. Merges coincident duplicates into the valid-slot sibling belt on the same building.
 */
function dedupeCoverPastePortStubs(
  records: readonly BlueprintBuilding[],
  areaStartXEq: readonly number[],
  areaStartRow: readonly number[],
  areaStepX: readonly number[],
  wrapX: boolean,
): Int32Array | null {
  const n = records.length;
  const badEntries: { idx: number; targetIdx: number }[] = [];
  const badSet = new Uint8Array(n);
  const affectedTargets = new Set<number>();

  for (let i = 0; i < n; i += 1) {
    const rec = records[i];
    if (rec === undefined || rec === null || typeof rec !== "object") continue;
    const spec = BUILDING_SPECS[rec.itemId as BuildingItemId];
    if (spec === undefined || spec.kind !== "ConveyorBelt") continue;

    if (rec.outputObjIndex >= 0 && rec.outputObjIndex < n && rec.outputFromSlot === 0) {
      const target = records[rec.outputObjIndex];
      const tSpec =
        target !== undefined ? BUILDING_SPECS[target.itemId as BuildingItemId] : undefined;
      if (tSpec !== undefined && tSpec.portPoses.length > 0) {
        const tKindCode = KIND_CODE[tSpec.kind as keyof typeof KIND_CODE];
        if (
          tKindCode !== undefined &&
          isNonStationPortKind(tKindCode) &&
          rec.outputToSlot >= tSpec.portPoses.length &&
          rec.outputToSlot < 16
        ) {
          badEntries.push({ idx: i, targetIdx: rec.outputObjIndex });
          badSet[i] = 1;
          affectedTargets.add(rec.outputObjIndex);
        }
      }
    }

    if (rec.inputObjIndex >= 0 && rec.inputObjIndex < n && rec.inputToSlot === 1) {
      const target = records[rec.inputObjIndex];
      const tSpec =
        target !== undefined ? BUILDING_SPECS[target.itemId as BuildingItemId] : undefined;
      if (tSpec !== undefined && tSpec.portPoses.length > 0) {
        const tKindCode = KIND_CODE[tSpec.kind as keyof typeof KIND_CODE];
        if (
          tKindCode !== undefined &&
          isNonStationPortKind(tKindCode) &&
          rec.inputFromSlot >= tSpec.portPoses.length &&
          rec.inputFromSlot < 16
        ) {
          badEntries.push({ idx: i, targetIdx: rec.inputObjIndex });
          badSet[i] = 1;
          affectedTargets.add(rec.inputObjIndex);
        }
      }
    }
  }

  if (badEntries.length === 0) return null;

  const worldOf = (rec: BlueprintBuilding): Vector3 => {
    const startX = areaStartXEq[rec.areaIndex] ?? 0;
    const startRow = areaStartRow[rec.areaIndex] ?? 0;
    const stepX = areaStepX[rec.areaIndex] ?? 1;
    const x = wrapX
      ? wrapLongitude(startX + Math.fround(rec.localOffsetX) * stepX)
      : Math.fround(rec.localOffsetX);
    const y = clampRow(startRow + Math.fround(rec.localOffsetY));
    const z = Math.fround(rec.localOffsetZ);
    return toWorld({ x, y, z });
  };

  // Index valid-slot belt stubs by target building index (excluding any belt in badSet so
  // dual-ended stubs can never redirect mutually or form dangling chains).
  const goodByTarget = new Map<
    number,
    { idx: number; itemId: number; w: Vector3; h1: number | string; h2: number | string }[]
  >();
  for (let i = 0; i < n; i += 1) {
    if (badSet[i] === 1) continue;
    const rec = records[i];
    if (rec === undefined || rec === null || typeof rec !== "object") continue;
    const spec = BUILDING_SPECS[rec.itemId as BuildingItemId];
    if (spec === undefined || spec.kind !== "ConveyorBelt") continue;

    if (affectedTargets.has(rec.outputObjIndex) && rec.outputFromSlot === 0) {
      const tSpec = BUILDING_SPECS[records[rec.outputObjIndex]!.itemId as BuildingItemId];
      if (
        tSpec !== undefined &&
        rec.outputToSlot >= 0 &&
        rec.outputToSlot < tSpec.portPoses.length
      ) {
        const w = worldOf(rec);
        const tier = rec.itemId - 2001;
        const entry = {
          idx: i,
          itemId: rec.itemId,
          w,
          h1: hashOneBeltKey(tier, w.x, w.y, w.z),
          h2: hashTwoBeltKey(tier, w.x, w.y, w.z),
        };
        const list = goodByTarget.get(rec.outputObjIndex);
        if (list !== undefined) list.push(entry);
        else goodByTarget.set(rec.outputObjIndex, [entry]);
      }
    }
    if (affectedTargets.has(rec.inputObjIndex) && rec.inputToSlot === 1) {
      const tSpec = BUILDING_SPECS[records[rec.inputObjIndex]!.itemId as BuildingItemId];
      if (
        tSpec !== undefined &&
        rec.inputFromSlot >= 0 &&
        rec.inputFromSlot < tSpec.portPoses.length
      ) {
        const w = worldOf(rec);
        const tier = rec.itemId - 2001;
        const entry = {
          idx: i,
          itemId: rec.itemId,
          w,
          h1: hashOneBeltKey(tier, w.x, w.y, w.z),
          h2: hashTwoBeltKey(tier, w.x, w.y, w.z),
        };
        const list = goodByTarget.get(rec.inputObjIndex);
        if (list !== undefined) list.push(entry);
        else goodByTarget.set(rec.inputObjIndex, [entry]);
      }
    }
  }

  let redirect: Int32Array | null = null;
  for (let k = 0; k < badEntries.length; k += 1) {
    const bad = badEntries[k]!;
    const candidates = goodByTarget.get(bad.targetIdx);
    if (candidates === undefined) continue;
    const badRec = records[bad.idx]!;
    const w = worldOf(badRec);
    const tier = badRec.itemId - 2001;
    const h1 = hashOneBeltKey(tier, w.x, w.y, w.z);
    const h2 = hashTwoBeltKey(tier, w.x, w.y, w.z);
    for (let c = 0; c < candidates.length; c += 1) {
      const cand = candidates[c]!;
      if (cand.idx === bad.idx || cand.itemId !== badRec.itemId) continue;
      if ((cand.h1 === h1 || cand.h2 === h2) && vec3DistanceSq(w, cand.w) < 0.04) {
        if (redirect === null) {
          redirect = new Int32Array(n);
          for (let r = 0; r < n; r += 1) redirect[r] = r;
        }
        redirect[bad.idx] = cand.idx;
        break;
      }
    }
  }
  return redirect;
}

/**
 * Projects a decoded native DSP {@link Blueprint} into a new {@link FactoryStore} in unified
 * planetary coordinates `(x_eq, y_lat, z)`.
 */
export function blueprintToFactoryStore(blueprint: Blueprint): FactoryStore {
  if (blueprint === null || typeof blueprint !== "object") {
    throw invalidBlueprint("Native blueprint must be an object.");
  }
  const { areas, buildings: records } = blueprint;
  if (!Array.isArray(areas) || !Array.isArray(records)) {
    throw invalidBlueprint("Native factory projection requires building and area arrays.");
  }
  if (records.length === 0) {
    if (areas.length > 1) {
      throw invalidBlueprint(`Empty multi-area blueprint (${areas.length} areas) is invalid.`);
    }
    if (areas.length === 1) {
      validateSingleAreaHeader(areas[0]);
    }
    return createFactoryStore();
  }
  if (areas.length === 0) {
    throw invalidBlueprint("Blueprint projection requires at least one area.");
  }

  // Note: DSP's `BlueprintData.DataRepair()` triggers on binary payload `Version < 1`, NOT
  // `blueprint.patch` (modern v2 payloads can validly carry `patch = 0` with `anchorLocalOffsetX = 17`).
  // Legacy v0 repair is already performed by `@dspws/blueprint` during binary decoding.

  let areaStartXEq: number[];
  let areaStartRow: number[];
  let areaStepX: number[];

  if (areas.length === 1) {
    const a0 = areas[0]!;
    const band = validateSingleAreaHeader(a0);
    let minY = Number.POSITIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;
    for (let i = 0; i < records.length; i += 1) {
      const rec = records[i];
      if (rec === undefined || rec === null || typeof rec !== "object") continue;
      // Match DSP BlueprintUtils.GetBoundingRange: only primary localOffsetY contributes to bounds.
      if (typeof rec.localOffsetY === "number" && Number.isFinite(rec.localOffsetY)) {
        minY = Math.min(minY, rec.localOffsetY);
        maxY = Math.max(maxY, rec.localOffsetY);
      }
    }
    // Match DSP GetBoundingRange 0.2-row contraction tolerance (allowing up to < 0.8 fractional overhang).
    let minRow = Number.isFinite(minY) ? Math.ceil(minY - 0.2) : 0;
    let maxRow = Number.isFinite(maxY) ? Math.floor(maxY + 0.2) : 0;
    if (maxRow < minRow) {
      const mid =
        Number.isFinite(minY) && Number.isFinite(maxY) ? Math.round((minY + maxY) * 0.5) : 0;
      minRow = mid;
      maxRow = mid;
    }
    if (a0.areaSegments === EQUATORIAL_SEGMENTS) {
      const shiftY = selectEquatorialSingleAreaShiftY(records, minRow, maxRow);
      // Equatorial single-area blueprints keep `stepX = 1` and raw local X (skipping `wrapLongitude`).
      areaStartXEq = [0];
      areaStartRow = [shiftY];
      areaStepX = [1];
    } else {
      if (maxRow - minRow + 1 > band.capacityRows) {
        throw invalidBlueprint(
          `Single-area blueprint height (${maxRow - minRow + 1}) exceeds areaSegments=${a0.areaSegments} band capacity (${band.capacityRows}).`,
        );
      }
      areaStartXEq = [0];
      areaStartRow = [selectNonEquatorialSingleAreaStartRow(records, band, minRow, maxRow)];
      areaStepX = [band.stepX];
    }
  } else {
    const primaryAreaIdx = blueprint.primaryAreaIdx;
    if (!Number.isInteger(primaryAreaIdx) || primaryAreaIdx < 0 || primaryAreaIdx >= areas.length) {
      throw invalidBlueprint(
        `Multi-area blueprint has invalid primaryAreaIdx ${String(primaryAreaIdx)}.`,
      );
    }
    const segments = new Array<number>(areas.length);
    for (let j = 0; j < areas.length; j += 1) {
      const a = areas[j];
      if (a === undefined || a === null || typeof a !== "object") {
        throw invalidBlueprint(`Blueprint area ${j} must be an object.`);
      }
      segments[j] = a.areaSegments;
    }
    const startZoneIdx = findZoneSequenceBySegments(segments);
    if (startZoneIdx < 0) {
      throw invalidBlueprint(
        `Multi-area blueprint segment sequence [${segments.join(", ")}] does not match any planetary tropic sequence.`,
      );
    }
    const solved = resolveMultiAreaOrigins(areas, primaryAreaIdx, startZoneIdx);
    areaStartXEq = solved.areaStartXEq;
    areaStartRow = solved.areaStartRow;
    areaStepX = solved.areaStepX;
  }

  const store = createFactoryStore(Math.max(64, records.length));
  const slotByIndex = new Int32Array(records.length).fill(-1);
  const wrapX =
    areas.length > 1 || (areas[0]?.areaSegments ?? EQUATORIAL_SEGMENTS) !== EQUATORIAL_SEGMENTS;
  const recordRedirect = dedupeCoverPastePortStubs(
    records,
    areaStartXEq,
    areaStartRow,
    areaStepX,
    wrapX,
  );

  for (let i = 0; i < records.length; i += 1) {
    const rec = records[i];
    if (rec === undefined || rec === null || typeof rec !== "object") {
      throw invalidBlueprint(`Native building ${i} has no record.`);
    }
    if (!Number.isInteger(rec.index) || rec.index !== i) {
      throw invalidBlueprint(`Native building ${i}: invalid or non-contiguous index ${rec.index}.`);
    }
    if (!Number.isInteger(rec.areaIndex) || rec.areaIndex < 0 || rec.areaIndex >= areas.length) {
      throw invalidBlueprint(
        `Native building ${i}: occupies invalid area ${rec.areaIndex} (areaCount=${areas.length}).`,
      );
    }
    if (recordRedirect !== null && recordRedirect[i] !== i) {
      continue;
    }

    const startX = areaStartXEq[rec.areaIndex]!;
    const startRow = areaStartRow[rec.areaIndex]!;
    const stepX = areaStepX[rec.areaIndex]!;

    const rawX = checkFiniteF32(rec.localOffsetX, rec.index, "X");
    const rawY = checkFiniteF32(rec.localOffsetY, rec.index, "Y");
    const rawZ = checkFiniteF32(rec.localOffsetZ, rec.index, "Z");
    if (
      !Number.isFinite(Math.fround(rawX * GRID_METRES)) ||
      !Number.isFinite(Math.fround(rawY * GRID_METRES)) ||
      !Number.isFinite(Math.fround(rawZ * LAYER_METRES))
    ) {
      throw invalidBlueprint(
        `Native building ${rec.index}: position overflows finite metre float32 range.`,
      );
    }
    const pos: Vector3 = {
      x: wrapX ? wrapLongitude(startX + rawX * stepX) : Math.fround(rawX),
      y: clampRow(startRow + rawY),
      z: rawZ,
    };

    const hasSecond =
      rec.localOffsetX2 !== undefined ||
      rec.localOffsetY2 !== undefined ||
      rec.localOffsetZ2 !== undefined;
    const endPos: Vector3 | undefined = hasSecond
      ? {
          x: wrapX
            ? wrapLongitude(
                startX + checkFiniteF32(rec.localOffsetX2 ?? rawX, rec.index, "end X") * stepX,
              )
            : Math.fround(checkFiniteF32(rec.localOffsetX2 ?? rawX, rec.index, "end X")),
          y: clampRow(startRow + checkFiniteF32(rec.localOffsetY2 ?? rawY, rec.index, "end Y")),
          z: checkFiniteF32(rec.localOffsetZ2 ?? rawZ, rec.index, "end Z"),
        }
      : undefined;

    slotByIndex[i] = importBuildingFromRecord(store, rec, pos, endPos);
  }

  importConnectionsAndStacks(store, records, slotByIndex, areas, wrapX, recordRedirect);
  restoreSplitterSettingsFromRecords(store, records, slotByIndex);
  restoreStationSettingsFromRecords(store, records, slotByIndex);

  // Initialize `stateVersion = 1` to match `createFactoryStore` baseline while keeping public revisions at `0`.
  store.stateVersion = 1;
  store.revision = 0;
  store.geometryRevision = 0;
  store.topologyRevision = 0;
  return store;
}
