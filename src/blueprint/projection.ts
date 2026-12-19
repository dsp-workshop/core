/**
 * Lossless bidirectional projection between `@dspws/core`'s `FactoryStore` and `@dspws/blueprint`'s
 * native DSP `Blueprint` representation.
 *
 * Pipeline architecture:
 * - Export (`factoryStoreToBlueprint`):
 *   1. Materializes a filtered view if needed, then serializes each dense slot into a
 *      `BlueprintBuilding` record (`exportBuildingToRecord`).
 *   2. Re-applies DSP's native vertical-belt micro-slope taper (`applyVerticalBeltOffsetsOnExport`)
 *      so purely vertical belts paste cleanly in-game.
 *   3. Computes integer-anchored area bounding box (`encodeAxisBounds`, equatorial 200 segments)
 *      and shifts coordinates to non-negative local offsets; when shifted, re-validates all
 *      connections and stacks in `float32` (`validateShiftedGeometry`) so precision loss on huge
 *      coordinates is caught deterministically instead of emitting a corrupt blueprint.
 *   4. Writes native `outputObjIndex`/`inputObjIndex` link fields (`exportConnectionsAndStacks`).
 * - Import (`blueprintToFactoryStore`):
 *   1. Enforces single-area (`areaIndex === 0`) and contiguous record indices (`rec.index === i`).
 *   2. Imports per-building state, restores stacks and cargo edges, normalizes vertical-belt
 *      micro-slopes back to crisp `(x, y)` coordinates, and finally restores Splitter priority
 *      ports and Station port bindings once all connected belt directions are known.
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
  type SignalIconId,
} from "../catalog.js";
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
  toGrid,
  toMetres,
  toWorld,
  transformVec3ByQuat,
  type Vector3,
  vec3Add,
  vec3DistanceSq,
  vec3LengthSq,
  vec3Sub,
  yawQuaternion,
} from "../math/vec3.js";
import { exportConnectionsAndStacks, importConnectionsAndStacks } from "./connections.js";
import {
  exportBuildingToRecord,
  importBuildingFromRecord,
  invalidBlueprint,
  restoreSplitterSettingsFromRecords,
  restoreStationSettingsFromRecords,
} from "./settings.js";
import {
  applyVerticalBeltOffsetsOnExport,
  normalizeVerticalBeltsOnImport,
} from "./vertical-belts.js";

const EQUATORIAL_SEGMENTS = 200;
const INT16_MAX = 32767;
const MAX_DATETIME_TICKS = 3_155_378_975_999_999_999n;
const BELT_CONNECTION_MAX_DIST_SQ = Math.fround(5.3);
const PORT_CONNECTION_MAX_DIST_SQ = Math.fround(16);
const OIL_EXTRACTOR_PORT_CONNECTION_MAX_DIST_SQ = Math.fround(28);
const SORTER_BELT_MAX_DIST_SQ = Math.fround(5);
const SORTER_SLOT_COINCIDENCE_MAX_DIST_SQ = Math.fround(1e-8);
const STACK_POS_TOLERANCE_SQ = Math.fround(1e-8);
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

// Always rebase by floor(min) into [0, 1) — even for all-positive coordinates — so exported
// blueprint bounding boxes stay compact and cleanly anchored at the area origin.
function encodeAxisBounds(
  hasEndpoints: boolean,
  min: number,
  max: number,
  axisLabel: "X" | "Y",
): { readonly size: number; readonly origin: number } {
  if (!hasEndpoints) {
    return { size: 1, origin: 0 };
  }
  const origin = Math.floor(min);
  const size = Math.ceil(max) - origin + 1;
  if (size > INT16_MAX) {
    throw invalidBlueprint(
      `Factory ${axisLabel} span (${size}) exceeds blueprint INT16_MAX limit (${INT16_MAX}).`,
    );
  }
  return { size, origin };
}

function recordPos(rec: BlueprintBuilding): Vector3 {
  return { x: rec.localOffsetX, y: rec.localOffsetY, z: rec.localOffsetZ };
}

function recordSecondPos(rec: BlueprintBuilding): Vector3 {
  return {
    x: rec.localOffsetX2 ?? rec.localOffsetX,
    y: rec.localOffsetY2 ?? rec.localOffsetY,
    z: rec.localOffsetZ2 ?? rec.localOffsetZ,
  };
}

/**
 * Post-shift `float32` integrity guard: shifting coordinates by a large integer origin can alter
 * `float32` rounding enough to push tight slot-coincidence or stack-joint distances past DSP's
 * strict native tolerances. Rejecting here prevents silent blueprint corruption.
 */
function validateShiftedGeometry(store: FactoryStore, records: readonly BlueprintBuilding[]): void {
  for (let e = 0; e < store.edgeCount; e += 1) {
    const kind = store.edgeKind[e] ?? 0;
    const fromSlot = store.edgeFromSlot[e] ?? -1;
    const toSlot = store.edgeToSlot[e] ?? -1;
    const fromRec = records[fromSlot];
    const toRec = records[toSlot];
    if (fromRec === undefined || toRec === undefined) continue;

    switch (kind) {
      case EDGE_KIND.BeltToBelt: {
        const distSq = vec3DistanceSq(toWorld(recordPos(fromRec)), toWorld(recordPos(toRec)));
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
        const distSq = vec3DistanceSq(toWorld(recordPos(fromRec)), toWorld(recordPos(toRec)));
        if (distSq > maxDistSq) {
          throw invalidBlueprint(
            `Shifted blueprint connection (${fromRec.index} -> ${toRec.index}) exceeds native port distance.`,
          );
        }
        break;
      }
      case EDGE_KIND.BeltToSorter: {
        const distSq = vec3DistanceSq(toWorld(recordPos(toRec)), toWorld(recordPos(fromRec)));
        if (distSq > SORTER_BELT_MAX_DIST_SQ) {
          throw invalidBlueprint(
            `Shifted blueprint sorter link (${fromRec.index} -> ${toRec.index}) exceeds belt attachment distance.`,
          );
        }
        break;
      }
      case EDGE_KIND.SorterToBelt: {
        const distSq = vec3DistanceSq(toWorld(recordSecondPos(fromRec)), toWorld(recordPos(toRec)));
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
          const slotPos = vec3Add(
            recordPos(fromRec),
            toGrid(transformVec3ByQuat(slotPose.position, yawQuaternion(fromRec.yaw))),
          );
          if (vec3DistanceSq(recordPos(toRec), slotPos) > SORTER_SLOT_COINCIDENCE_MAX_DIST_SQ) {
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
          const slotPos = vec3Add(
            recordPos(toRec),
            toGrid(transformVec3ByQuat(slotPose.position, yawQuaternion(toRec.yaw))),
          );
          if (
            vec3DistanceSq(recordSecondPos(fromRec), slotPos) > SORTER_SLOT_COINCIDENCE_MAX_DIST_SQ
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
    const joint = toGrid(
      transformVec3ByQuat(
        getStackJointLocal(store.kind[slot] ?? 0, store.itemId[bottomSlot] ?? 0),
        yawQuaternion(lowerRec.yaw),
      ),
    );
    const delta = vec3Sub(vec3Sub(recordPos(upperRec), recordPos(lowerRec)), joint);
    if (vec3LengthSq(toMetres(delta)) > STACK_POS_TOLERANCE_SQ) {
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

/**
 * Projects a {@link FactoryStore} into a native DSP {@link Blueprint} structure.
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
  const records = new Array<BlueprintBuilding>(count);
  for (let i = 0; i < count; i += 1) {
    records[i] = exportBuildingToRecord(store, i, i);
  }

  const measureRecordBounds = (): {
    readonly hasEndpoints: boolean;
    readonly minX: number;
    readonly maxX: number;
    readonly minY: number;
    readonly maxY: number;
  } => {
    let hasEndpoints = false;
    let minX = 0;
    let maxX = 0;
    let minY = 0;
    let maxY = 0;
    for (let i = 0; i < count; i += 1) {
      const rec = records[i];
      if (rec === undefined) continue;
      const x1 = rec.localOffsetX;
      const y1 = rec.localOffsetY;
      const x2 = rec.localOffsetX2 ?? x1;
      const y2 = rec.localOffsetY2 ?? y1;
      if (!hasEndpoints) {
        minX = maxX = x1;
        minY = maxY = y1;
        hasEndpoints = true;
      }
      minX = Math.min(minX, x1, x2);
      maxX = Math.max(maxX, x1, x2);
      minY = Math.min(minY, y1, y2);
      maxY = Math.max(maxY, y1, y2);
    }
    return { hasEndpoints, minX, maxX, minY, maxY };
  };

  const shiftRecordsBy = (dx: number, dy: number): void => {
    if (dx === 0 && dy === 0) return;
    for (let i = 0; i < count; i += 1) {
      const rec = records[i];
      if (rec === undefined) continue;
      rec.localOffsetX = Math.fround(rec.localOffsetX - dx);
      rec.localOffsetY = Math.fround(rec.localOffsetY - dy);
      if (rec.localOffsetX2 !== undefined) {
        rec.localOffsetX2 = Math.fround(rec.localOffsetX2 - dx);
      }
      if (rec.localOffsetY2 !== undefined) {
        rec.localOffsetY2 = Math.fround(rec.localOffsetY2 - dy);
      }
    }
  };

  // Rebase onto small local coordinates BEFORE applying vertical-belt micro-slope offsets
  // (~0.0016 grid/layer) so float32 ULP at large coordinates (>= 4096) never destroys the taper.
  const initialBounds = measureRecordBounds();
  let xBounds = encodeAxisBounds(
    initialBounds.hasEndpoints,
    initialBounds.minX,
    initialBounds.maxX,
    "X",
  );
  let yBounds = encodeAxisBounds(
    initialBounds.hasEndpoints,
    initialBounds.minY,
    initialBounds.maxY,
    "Y",
  );
  const shiftedInitially = xBounds.origin !== 0 || yBounds.origin !== 0;
  shiftRecordsBy(xBounds.origin, yBounds.origin);

  applyVerticalBeltOffsetsOnExport(store, records);

  // Re-measure after micro-slope taper so slight negative offsets near the origin rebase cleanly
  // into [0, size - 1] with full float32 precision.
  const finalBounds = measureRecordBounds();
  xBounds = encodeAxisBounds(finalBounds.hasEndpoints, finalBounds.minX, finalBounds.maxX, "X");
  yBounds = encodeAxisBounds(finalBounds.hasEndpoints, finalBounds.minY, finalBounds.maxY, "Y");
  const shiftedExtra = xBounds.origin !== 0 || yBounds.origin !== 0;
  shiftRecordsBy(xBounds.origin, yBounds.origin);

  if (shiftedInitially || shiftedExtra) {
    validateShiftedGeometry(store, records);
  }

  exportConnectionsAndStacks(store, records);

  const area: BlueprintArea = {
    index: 0,
    parentIndex: -1,
    tropicAnchor: 0,
    areaSegments: EQUATORIAL_SEGMENTS,
    anchorLocalOffsetX: 0,
    anchorLocalOffsetY: 0,
    width: xBounds.size,
    height: yBounds.size,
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
    cursorOffsetX: Math.trunc(xBounds.size / 2),
    cursorOffsetY: Math.trunc(yBounds.size / 2),
    cursorTargetArea: 0,
    dragBoxSizeX: xBounds.size,
    dragBoxSizeY: yBounds.size,
    primaryAreaIdx: 0,
    areas: [area],
    buildings: records,
    patch: 1,
  };

  if (options?.author !== undefined) {
    blueprint.author = options.author;
  }
  if (options?.customVersion !== undefined) {
    blueprint.customVersion = options.customVersion;
  }
  if (options?.externalFields !== undefined) {
    blueprint.externalFields = options.externalFields;
  }

  return blueprint;
}

/**
 * Projects a decoded native DSP {@link Blueprint} into a new {@link FactoryStore}.
 */
export function blueprintToFactoryStore(blueprint: Blueprint): FactoryStore {
  if (blueprint === null || typeof blueprint !== "object") {
    throw invalidBlueprint("Native blueprint must be an object.");
  }
  const { areas, buildings: records } = blueprint;
  if (!Array.isArray(areas) || !Array.isArray(records)) {
    throw invalidBlueprint("Native factory projection requires building and area arrays.");
  }
  if (areas.length > 1) {
    throw invalidBlueprint(
      `Multi-area blueprints (${areas.length} areas) are not supported; expected a single area.`,
    );
  }
  if (records.length === 0) {
    if (
      areas.length === 1 &&
      (areas[0] === undefined ||
        areas[0] === null ||
        typeof areas[0] !== "object" ||
        areas[0].index !== 0)
    ) {
      throw invalidBlueprint("Blueprint area 0 must be an object with index 0.");
    }
    return createFactoryStore();
  }
  if (
    areas.length !== 1 ||
    areas[0] === undefined ||
    areas[0] === null ||
    typeof areas[0] !== "object" ||
    areas[0].index !== 0
  ) {
    throw invalidBlueprint("Blueprint projection requires a single area with index 0.");
  }

  const store = createFactoryStore(Math.max(64, records.length));
  const slotByIndex = new Int32Array(records.length);

  for (let i = 0; i < records.length; i += 1) {
    const rec = records[i];
    if (rec === undefined || rec === null || typeof rec !== "object") {
      throw invalidBlueprint(`Native building ${i} has no record.`);
    }
    if (!Number.isInteger(rec.index) || rec.index !== i) {
      throw invalidBlueprint(`Native building ${i}: invalid or non-contiguous index ${rec.index}.`);
    }
    if (rec.areaIndex !== 0) {
      throw invalidBlueprint(
        `Native building ${i}: occupies unsupported area ${rec.areaIndex} (expected area 0).`,
      );
    }
    slotByIndex[i] = importBuildingFromRecord(store, rec);
  }

  importConnectionsAndStacks(store, records, slotByIndex);
  normalizeVerticalBeltsOnImport(store);
  restoreSplitterSettingsFromRecords(store, records, slotByIndex);
  restoreStationSettingsFromRecords(store, records, slotByIndex);

  store.stateVersion = 1;
  store.revision = 0;
  store.geometryRevision = 0;
  store.topologyRevision = 0;
  return store;
}
