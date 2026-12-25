/**
 * Native DSP `BlueprintBuilding.parameters` (`Int32Array`) and `content` codec for all 60
 * supported building items.
 *
 * Design intent:
 * - Faithfully mirrors DSP's fixed-stride integer parameter layouts (e.g., 128-int monitor /
 *   distributor / turret buffers, 110-int depot / battle-base buffers whose config tail shifts
 *   from offset 10 to 70 when cell filters are enabled, 2048-int logistics station buffers with
 *   storage `[0..191]`, port I/O `[192..239]`, and runtime settings `[320..331]`, and 2048-int
 *   holo-beacon buffers + escaped 4-line `content` payload).
 * - Two-phase import for connection-dependent settings: Splitter priority ports/presets and
 *   Station output-port storage bindings depend on finalized belt-port edge directions, so they
 *   are deferred to `restoreSplitterSettingsFromRecords` and `restoreStationSettingsFromRecords`
 *   after `importConnectionsAndStacks` runs.
 * - Strict validation: rejects unsupported items, out-of-range parameters, invalid recipes for
 *   a facility kind, or non-standard legacy poses (`needsLegacyPose`) with `INVALID_BLUEPRINT`.
 */
import type { BlueprintBuilding } from "@dspws/blueprint";
import { computeSorterReach } from "../analysis/sorter.js";
import { BUILDING_SPECS, type BuildingItemId, ItemId, RECIPES, type RecipeId } from "../catalog.js";
import { FactoryError, FactoryErrorCode } from "../engine/error.js";
import {
  addBuildingDirect,
  BATTLE_BASE_DEFAULT_DRONE_MASK,
  BATTLE_BASE_DRONE_CODE_TO_ID,
  BATTLE_BASE_DRONE_SLOT_COUNT,
  BUILDING_FLAGS,
  defaultTurretFlagsForKind,
  encodeBattleBaseDroneId,
  ensureBeltPoolEntry,
  type FactoryStore,
  HOLO_BEACON_DEFAULT_COLOR,
  HOLO_BEACON_DEFAULT_DETAIL_LEVEL,
  HOLO_BEACON_DEFAULT_HEIGHT_CM,
  HOLO_BEACON_DEFAULT_RADIUS_CM,
  HOLO_BEACON_DEFAULT_VISIBILITY,
  HOLO_BEACON_MAX_COMMENT_COLOR,
  HOLO_BEACON_MAX_COMMENT_LENGTH,
  isValidItemId,
  isValidRecipeForKind,
  isValidSignalIconId,
  isValidToneId,
  KIND_CODE,
  PORT_DIR,
  STATION_PORT_STRIDE,
  STATION_STORAGE_STRIDE,
} from "../engine/factory-store.js";
import {
  eulerYawPitchTiltToQuat,
  quatToEulerYawPitchTilt,
  toMetres,
  type Vector3,
} from "../math/vec3.js";

const MONITOR_PARAMETER_COUNT = 128;
const DISTRIBUTOR_PARAMETER_COUNT = 128;
const TURRET_PARAMETER_COUNT = 128;
const DEPOT_PARAMETER_COUNT = 110;
const BATTLE_BASE_PARAMETER_COUNT = 110;
const HOLO_BEACON_PARAMETER_COUNT = 2048;
const HOLO_BEACON_COMMENT_COLOR_OFFSET = 47;
const TANK_PARAMETER_COUNT = 2;
const SPLITTER_PARAMETER_COUNT = 6;
// Native DSP logistics station parameter array offsets and fixed-point scaling constants.
const STATION_PARAMETER_COUNT = 2048;
const STATION_PORT_PARAM_OFFSET = 192;
const STATION_SETTINGS_PARAM_OFFSET = 320;
const STATION_WORK_ENERGY_SCALE = 1_000_000 / 60;
const STATION_DRONE_COS_SCALE = 100_000_000;
const STATION_VESSEL_LY_PARAM_SCALE = 24_000;
const STATION_VESSEL_UNLIMITED_LY = 10_000;
const STATION_WARP_AU_PARAM_SCALE = 40_000;
const STATION_PROLIF_PARAM_SCALE = 100_000;
const INT32_MIN = -2147483648;
const INT32_MAX = 2147483647;
const MAX_MONITOR_CARGO_BYTES = 72000;
const MIN_MONITOR_PERIOD_TICKS = 60;
const MAX_MONITOR_PERIOD_TICKS = 3600;
const MAX_MONITOR_FALLOFF_TENTHS = 4000;
const DEFAULT_MONITOR_TONE_ID = 20;
const DEFAULT_MONITOR_PITCH = 35;

/** Creates an {@link FactoryError} with code {@link FactoryErrorCode.INVALID_BLUEPRINT}. */
export function invalidBlueprint(message: string): FactoryError {
  return new FactoryError(FactoryErrorCode.INVALID_BLUEPRINT, message);
}

/** Creates an {@link FactoryError} with code {@link FactoryErrorCode.UNSUPPORTED_BUILDING}. */
export function unsupportedBuilding(message: string): FactoryError {
  return new FactoryError(FactoryErrorCode.UNSUPPORTED_BUILDING, message);
}

/** Validates that a numeric coordinate or angle is finite in `float32`. */
export function checkFiniteF32(value: unknown, index: number, field: string): number {
  if (typeof value !== "number") {
    throw invalidBlueprint(`Native building ${index}: ${field} must be a finite number.`);
  }
  const rounded = Math.fround(value);
  if (!Number.isFinite(rounded)) {
    throw invalidBlueprint(`Native building ${index}: non-finite ${field}.`);
  }
  return rounded;
}

function checkRecipeExtraProducts(recipeId: number): boolean {
  if (recipeId === 0) return false;
  const spec = (RECIPES as Record<number, (typeof RECIPES)[RecipeId]>)[recipeId];
  return spec?.productive ?? false;
}

function differs(optionalValue: number | undefined, expected: number): boolean {
  return optionalValue !== undefined && optionalValue !== expected;
}

function isBeltItemId(itemId: number): boolean {
  return itemId > 2000 && itemId < 2010;
}

function isSorterItemId(itemId: number): boolean {
  return itemId > 2010 && itemId < 2020;
}

// Sorters carry their own full 3D start/end poses in blueprint records, so they bypass legacy pose checks.
function needsLegacyPose(record: BlueprintBuilding): boolean {
  if (isSorterItemId(record.itemId)) {
    return false;
  }
  return (
    (record.pitch ?? 0) !== 0 ||
    (record.pitch2 ?? 0) !== 0 ||
    differs(record.localOffsetX2, record.localOffsetX) ||
    differs(record.localOffsetY2, record.localOffsetY) ||
    differs(record.localOffsetZ2, record.localOffsetZ) ||
    differs(record.yaw2, record.yaw) ||
    differs(record.tilt2, record.tilt ?? 0) ||
    (!isBeltItemId(record.itemId) && (record.tilt ?? 0) !== 0)
  );
}

function validateMetreFinite(pos: Vector3, index: number, label: string): Vector3 {
  const metres = toMetres(pos);
  if (!Number.isFinite(metres.x) || !Number.isFinite(metres.y) || !Number.isFinite(metres.z)) {
    throw invalidBlueprint(
      `Native building ${index}: ${label} overflows finite metre float32 range.`,
    );
  }
  return pos;
}

function readPosition(record: BlueprintBuilding): Vector3 {
  return validateMetreFinite(
    {
      x: checkFiniteF32(record.localOffsetX, record.index, "X"),
      y: checkFiniteF32(record.localOffsetY, record.index, "Y"),
      z: checkFiniteF32(record.localOffsetZ, record.index, "Z"),
    },
    record.index,
    "position",
  );
}

function readSecondPosition(record: BlueprintBuilding): Vector3 {
  return validateMetreFinite(
    {
      x: checkFiniteF32(record.localOffsetX2 ?? record.localOffsetX, record.index, "end X"),
      y: checkFiniteF32(record.localOffsetY2 ?? record.localOffsetY, record.index, "end Y"),
      z: checkFiniteF32(record.localOffsetZ2 ?? record.localOffsetZ, record.index, "end Z"),
    },
    record.index,
    "end position",
  );
}

function readValidItemFilter(recordIndex: number, id: number): number {
  if (id === 0) return 0;
  if (!Number.isInteger(id) || !isValidItemId(id)) {
    throw invalidBlueprint(`Native building ${recordIndex}: unsupported filter item ${id}.`);
  }
  return id;
}

function requireSafeBuildingPosAndParams(record: BlueprintBuilding): Int32Array {
  const params = record.parameters;
  if (!(params instanceof Int32Array)) {
    throw invalidBlueprint(`Native building ${record.index}: parameters must be an Int32Array.`);
  }
  return params;
}

function importBeltRecord(
  store: FactoryStore,
  record: BlueprintBuilding,
  position: Vector3,
): number {
  const params = requireSafeBuildingPosAndParams(record);
  const iconId = params.length > 0 ? (params[0] ?? 0) : 0;
  const rawNum = params.length > 1 ? (params[1] ?? 0) : 0;
  const signalNumber = Math.fround(rawNum);
  if (iconId === 0) {
    if (rawNum !== 0) {
      throw invalidBlueprint(
        `Native building ${record.index}: cannot represent belt signal 0 with number ${rawNum}.`,
      );
    }
  } else if (!Number.isInteger(iconId) || !isValidSignalIconId(iconId) || signalNumber !== rawNum) {
    throw invalidBlueprint(
      `Native building ${record.index}: cannot represent belt signal ${iconId} with number ${rawNum}.`,
    );
  }

  const yaw = checkFiniteF32(record.yaw, record.index, "yaw");
  const tilt = checkFiniteF32(record.tilt ?? 0, record.index, "tilt");
  const { slot } = addBuildingDirect(store, {
    itemId: record.itemId,
    position,
    yaw,
    tilt,
  });

  if (iconId !== 0) {
    const bIdx = ensureBeltPoolEntry(store, slot);
    store.beltPool.signalIconId[bIdx] = iconId;
    store.beltPool.signalNumber[bIdx] = signalNumber;
  }
  return slot;
}

function importSorterRecord(
  store: FactoryStore,
  record: BlueprintBuilding,
  position: Vector3,
  endPositionOverride?: Vector3,
): number {
  const params = requireSafeBuildingPosAndParams(record);
  const inYaw = checkFiniteF32(record.yaw, record.index, "yaw");
  const inPitch = checkFiniteF32(record.pitch ?? 0, record.index, "pitch");
  const inTilt = checkFiniteF32(record.tilt ?? 0, record.index, "tilt");
  const outPos = endPositionOverride ?? readSecondPosition(record);
  const outYaw = checkFiniteF32(record.yaw2 ?? record.yaw, record.index, "yaw2");
  const outPitch = checkFiniteF32(record.pitch2 ?? 0, record.index, "pitch2");
  const outTilt = checkFiniteF32(record.tilt2 ?? 0, record.index, "tilt2");

  const inRot = eulerYawPitchTiltToQuat(inYaw, inPitch, inTilt);
  const outRot = eulerYawPitchTiltToQuat(outYaw, outPitch, outTilt);
  const filterId = readValidItemFilter(record.index, record.filterId);

  // Sorter `params.length === 0` defaults to span 1; length 1 holds the explicit span; length >= 2 matches slot count.
  const count = params.length;
  const rawSpan = count === 0 ? 1 : count === 1 ? (params[0] ?? 1) : count;
  const span = Math.max(1, Math.min(4, rawSpan));

  const { slot } = addBuildingDirect(store, {
    itemId: record.itemId,
    input: { position, rotation: inRot },
    output: { position: outPos, rotation: outRot },
  });
  store.filterId[slot] = filterId;
  const sIdx = store.sparseIndex[slot] ?? -1;
  store.sorterPool.nativeSpan[sIdx] = span;
  return slot;
}

function importProductionRecord(
  store: FactoryStore,
  record: BlueprintBuilding,
  kindCode: number,
  position: Vector3,
): number {
  const params = requireSafeBuildingPosAndParams(record);
  const recipeId = record.recipeId;
  if (!Number.isInteger(recipeId) || recipeId < 0 || !isValidRecipeForKind(kindCode, recipeId)) {
    throw invalidBlueprint(
      `Native building ${record.index}: recipe ${recipeId} is invalid for item ${record.itemId}.`,
    );
  }
  const yaw = checkFiniteF32(record.yaw, record.index, "yaw");
  const { slot } = addBuildingDirect(store, {
    itemId: record.itemId,
    position,
    yaw,
  });
  store.recipeId[slot] = recipeId;
  const p0 = params.length > 0 ? (params[0] ?? 0) : 0;
  if (recipeId !== 0 && checkRecipeExtraProducts(recipeId) && p0 > 0) {
    store.flags[slot] = (store.flags[slot] ?? 0) | BUILDING_FLAGS.FORCE_ACCELERATION;
  }
  return slot;
}

function importLabRecord(
  store: FactoryStore,
  record: BlueprintBuilding,
  position: Vector3,
): number {
  const params = requireSafeBuildingPosAndParams(record);
  const yaw = checkFiniteF32(record.yaw, record.index, "yaw");
  const { slot } = addBuildingDirect(store, {
    itemId: record.itemId,
    position,
    yaw,
  });

  const mode = params.length > 0 ? (params[0] ?? 0) : 0;
  const p1 = params.length > 1 ? (params[1] ?? 0) : 0;
  if (mode === 2) {
    if (record.recipeId !== 0) {
      throw invalidBlueprint(
        `Native building ${record.index}: research-mode Lab cannot specify recipeId ${record.recipeId}.`,
      );
    }
    store.flags[slot] = (store.flags[slot] ?? 0) | BUILDING_FLAGS.RESEARCH_MODE;
    store.recipeId[slot] = 0;
    return slot;
  }
  if (mode !== 0 && mode !== 1) {
    throw invalidBlueprint(`Native building ${record.index}: invalid lab mode ${mode}.`);
  }
  if (record.recipeId !== 0) {
    if (
      !Number.isInteger(record.recipeId) ||
      !isValidRecipeForKind(KIND_CODE.Lab, record.recipeId)
    ) {
      throw invalidBlueprint(
        `Native building ${record.index}: recipe ${record.recipeId} is invalid for Lab.`,
      );
    }
    if (mode === 1) {
      store.recipeId[slot] = record.recipeId;
      if (p1 === 1 && checkRecipeExtraProducts(record.recipeId)) {
        store.flags[slot] = (store.flags[slot] ?? 0) | BUILDING_FLAGS.FORCE_ACCELERATION;
      }
    }
  }
  return slot;
}

function importMonitorRecord(
  store: FactoryStore,
  record: BlueprintBuilding,
  position: Vector3,
): number {
  const params = requireSafeBuildingPosAndParams(record);
  if (params.length > 0 && params.length < MONITOR_PARAMETER_COUNT) {
    throw invalidBlueprint(
      `Native monitor ${record.index}: expected 0 or >= ${MONITOR_PARAMETER_COUNT} parameters, got ${params.length}.`,
    );
  }
  const yaw = checkFiniteF32(record.yaw, record.index, "yaw");
  const { slot } = addBuildingDirect(store, {
    itemId: record.itemId,
    position,
    yaw,
  });
  if (params.length === 0) {
    return slot;
  }

  const mIdx = store.sparseIndex[slot] ?? -1;
  const mp = store.monitorPool;

  const rawOffset = params[1] ?? 0;
  const targetCargoBytes = params[2] ?? 0;
  const periodTicks = params[3] ?? 0;
  const comparison = params[4] ?? 0;
  const passColor = params[5] ?? 0;
  const failColor = params[6] ?? 0;
  const rawTone = params[7] ?? 0;
  const volume = params[8] ?? 0;
  const rawPitch = params[9] ?? 0;
  const warningTrigger = params[10] ?? 0;
  const repeatSound = params[11] ?? 0;
  const speakerTrigger = params[12] ?? 0;
  const soundLength = params[13] ?? 0;
  const rawFilter = params[14] ?? 0;
  const warningIconId = params[17] ?? 0;
  const innerFalloff = params[18] ?? 0;
  const outerFalloff = params[19] ?? 0;
  const sandboxMode = params[20] ?? 0;
  const digitalSignalChannel = params[21] ?? 0;

  const toneId = rawTone === 0 ? DEFAULT_MONITOR_TONE_ID : rawTone;
  const soundPitch = rawTone === 0 && rawPitch === 0 ? DEFAULT_MONITOR_PITCH : rawPitch;

  if (
    targetCargoBytes < 0 ||
    targetCargoBytes > MAX_MONITOR_CARGO_BYTES ||
    periodTicks < MIN_MONITOR_PERIOD_TICKS ||
    periodTicks > MAX_MONITOR_PERIOD_TICKS ||
    comparison < 0 ||
    comparison > 5 ||
    passColor < 0 ||
    passColor > 255 ||
    failColor < 0 ||
    failColor > 255 ||
    !isValidToneId(toneId) ||
    volume < 0 ||
    volume > 100 ||
    soundPitch < 1 ||
    soundPitch > 109 ||
    warningTrigger < 0 ||
    warningTrigger > 6 ||
    (repeatSound !== 0 && repeatSound !== 1) ||
    speakerTrigger < 0 ||
    speakerTrigger > 6 ||
    soundLength < 0 ||
    (rawFilter !== 0 && !isValidItemId(rawFilter)) ||
    (warningIconId !== 0 && !isValidSignalIconId(warningIconId)) ||
    innerFalloff < 0 ||
    innerFalloff > outerFalloff ||
    outerFalloff > MAX_MONITOR_FALLOFF_TENTHS ||
    sandboxMode < 0 ||
    sandboxMode > 2 ||
    digitalSignalChannel < 0 ||
    digitalSignalChannel > 999
  ) {
    throw invalidBlueprint(`Native monitor ${record.index}: invalid monitor parameters.`);
  }

  mp.offset[mIdx] = Math.max(-5, Math.min(5, rawOffset));
  mp.targetCargoBytes[mIdx] = targetCargoBytes;
  mp.periodTicks[mIdx] = periodTicks;
  mp.comparison[mIdx] = comparison;
  mp.passColor[mIdx] = passColor;
  mp.failColor[mIdx] = failColor;
  mp.toneId[mIdx] = toneId;
  mp.volume[mIdx] = volume;
  mp.soundPitch[mIdx] = soundPitch;
  mp.warningTrigger[mIdx] = warningTrigger;
  mp.repeatSound[mIdx] = repeatSound;
  mp.speakerTrigger[mIdx] = speakerTrigger;
  mp.soundLength[mIdx] = soundLength;
  store.filterId[slot] = rawFilter;
  mp.warningIconId[mIdx] = warningIconId;
  mp.innerFalloff[mIdx] = innerFalloff;
  mp.outerFalloff[mIdx] = outerFalloff;
  mp.sandboxMode[mIdx] = sandboxMode;
  mp.digitalSignalChannel[mIdx] = digitalSignalChannel;
  return slot;
}

function importDepotRecord(
  store: FactoryStore,
  record: BlueprintBuilding,
  kindCode: number,
  position: Vector3,
): number {
  const params = requireSafeBuildingPosAndParams(record);
  const cellCount = kindCode === KIND_CODE.DepotMkI ? 30 : 60;
  if (params.length > 0 && params.length < DEPOT_PARAMETER_COUNT) {
    throw invalidBlueprint(
      `Native storage ${record.index}: expected 0 or >= ${DEPOT_PARAMETER_COUNT} parameters, got ${params.length}.`,
    );
  }
  const yaw = checkFiniteF32(record.yaw, record.index, "yaw");
  const { slot } = addBuildingDirect(store, {
    itemId: record.itemId,
    position,
    yaw,
  });
  if (params.length === 0) {
    return slot;
  }

  const bannedCount = params[0] ?? 0;
  const mode = params[1] ?? 0;
  if (bannedCount < 0 || bannedCount > cellCount) {
    throw invalidBlueprint(
      `Native storage ${record.index}: bannedCount ${bannedCount} out of range [0..${cellCount}].`,
    );
  }
  if (mode !== 0 && mode !== 9) {
    throw invalidBlueprint(`Native storage ${record.index}: invalid storage mode ${mode}.`);
  }

  const dIdx = store.sparseIndex[slot] ?? -1;
  store.depotPool.bannedCount[dIdx] = bannedCount;
  const base60 = dIdx * 60;
  if (mode === 0) {
    store.depotPool.cellFilters.fill(0, base60, base60 + cellCount);
  } else {
    for (let i = 0; i < cellCount; i += 1) {
      const fId = params[10 + i] ?? 0;
      if (fId !== 0 && !isValidItemId(fId)) {
        throw invalidBlueprint(
          `Native storage ${record.index}: unsupported cell filter item ${fId} at cell ${i}.`,
        );
      }
      store.depotPool.cellFilters[base60 + i] = fId;
    }
  }
  return slot;
}

function importStorageTankRecord(
  store: FactoryStore,
  record: BlueprintBuilding,
  position: Vector3,
): number {
  const params = requireSafeBuildingPosAndParams(record);
  if (params.length > 0 && params.length < TANK_PARAMETER_COUNT) {
    throw invalidBlueprint(
      `Native storage tank ${record.index}: expected 0 or >= ${TANK_PARAMETER_COUNT} parameters, got ${params.length}.`,
    );
  }
  const yaw = checkFiniteF32(record.yaw, record.index, "yaw");
  const { slot } = addBuildingDirect(store, {
    itemId: record.itemId,
    position,
    yaw,
  });
  if (params.length >= TANK_PARAMETER_COUNT) {
    const outParam = params[0] ?? 1;
    const inParam = params[1] ?? 1;
    if ((outParam !== 1 && outParam !== -1) || (inParam !== 1 && inParam !== -1)) {
      throw invalidBlueprint(
        `Native storage tank ${record.index}: invalid switch flags [${outParam}, ${inParam}].`,
      );
    }
    let nextFlags = 0;
    if (outParam === 1) nextFlags |= BUILDING_FLAGS.TANK_OUTPUT_ENABLED;
    if (inParam === 1) nextFlags |= BUILDING_FLAGS.TANK_INPUT_ENABLED;
    store.flags[slot] = nextFlags;
  }
  return slot;
}

// Matches C# `Math.Round` / half-away-from-zero for negative values (unlike JS `Math.round`).
function roundToIntAwayFromZero(d: number): number {
  return d > 0 ? Math.trunc(d + 0.5) : Math.trunc(d - 0.5);
}

function importStationRecord(
  store: FactoryStore,
  record: BlueprintBuilding,
  kindCode: number,
  position: Vector3,
): number {
  const params = requireSafeBuildingPosAndParams(record);
  if (params.length > 0 && params.length < STATION_PARAMETER_COUNT) {
    throw invalidBlueprint(
      `Native station ${record.index}: expected 0 or >= ${STATION_PARAMETER_COUNT} parameters, got ${params.length}.`,
    );
  }
  const yaw = checkFiniteF32(record.yaw, record.index, "yaw");
  const { slot } = addBuildingDirect(store, {
    itemId: record.itemId,
    position,
    yaw,
  });
  if (params.length === 0) {
    return slot;
  }

  const isInterstellar = kindCode === KIND_CODE.InterstellarLogisticsStation;
  const storageCount = isInterstellar ? 5 : 4;
  const maxCap = isInterstellar ? 20000 : 10000;
  const stIdx = store.sparseIndex[slot] ?? -1;
  const stp = store.stationPool;
  const base5 = stIdx * STATION_STORAGE_STRIDE;

  // Region 1: storage entries [0..191] (stride 6)
  const seenItems = new Set<number>();
  for (let l = 0; l < storageCount; l += 1) {
    const pOff = l * 6;
    const itemId = params[pOff] ?? 0;
    if (itemId === 0) {
      continue;
    }
    if (!Number.isInteger(itemId) || !isValidItemId(itemId)) {
      throw invalidBlueprint(
        `Native station ${record.index}: unsupported storage item ${itemId} at slot ${l}.`,
      );
    }
    if (seenItems.has(itemId)) {
      throw invalidBlueprint(
        `Native station ${record.index}: duplicate storage item ${itemId} at slot ${l}.`,
      );
    }
    seenItems.add(itemId);

    const localLogic = params[pOff + 1] ?? 0;
    const remoteLogic = params[pOff + 2] ?? 0;
    const maxCount = params[pOff + 3] ?? 0;
    const keepMode = params[pOff + 4] ?? 0;
    const rawKeepInc = params[pOff + 5] ?? 0;

    if (
      localLogic < 0 ||
      localLogic > 2 ||
      remoteLogic < 0 ||
      remoteLogic > 2 ||
      maxCount < 0 ||
      maxCount > maxCap ||
      keepMode < 0 ||
      keepMode > 3 ||
      rawKeepInc < 0 ||
      rawKeepInc > 4 * STATION_PROLIF_PARAM_SCALE
    ) {
      throw invalidBlueprint(
        `Native station ${record.index}: invalid storage configuration at slot ${l}.`,
      );
    }

    stp.storeItemId[base5 + l] = itemId;
    stp.localModes[base5 + l] = localLogic;
    stp.remoteModes[base5 + l] = isInterstellar ? remoteLogic : 0;
    stp.storeMaxCount[base5 + l] = maxCount;
    stp.storeSandboxMode[base5 + l] = keepMode;
    stp.storeSandboxProliferator[base5 + l] =
      keepMode === 1 || keepMode === 2 ? Math.fround(rawKeepInc / STATION_PROLIF_PARAM_SCALE) : 0;
  }

  // Region 3: runtime station settings [320..331] (ignored when [320] <= 0; [332..334] ignored)
  const sOff = STATION_SETTINGS_PARAM_OFFSET;
  const workEnergyPerTick = params[sOff] ?? 0;
  if (workEnergyPerTick > 0) {
    const rawMw = workEnergyPerTick / STATION_WORK_ENERGY_SCALE;
    const minMw = isInterstellar ? 30 : 6;
    const maxMw = isInterstellar ? 300 : 60;
    if (rawMw < minMw - 0.01 || rawMw > maxMw + 0.01) {
      throw invalidBlueprint(
        `Native station ${record.index}: workEnergyPerTick ${workEnergyPerTick} out of valid charging power range.`,
      );
    }
    stp.maxChargePower[stIdx] = Math.fround(Math.max(minMw, Math.min(maxMw, rawMw)));

    const rawDroneCos = params[sOff + 1] ?? -STATION_DRONE_COS_SCALE;
    const clampedCos = Math.max(-1, Math.min(1, rawDroneCos / STATION_DRONE_COS_SCALE));
    const deg = Math.round((Math.acos(clampedCos) * 180) / Math.PI);
    stp.droneRange[stIdx] = Math.max(1, Math.min(180, deg));

    const minDroneLoad = params[sOff + 6] ?? 0;
    if (minDroneLoad > 0) {
      if (minDroneLoad > 100) {
        throw invalidBlueprint(
          `Native station ${record.index}: invalid minDroneLoad ${minDroneLoad}.`,
        );
      }
      stp.minDroneLoad[stIdx] = minDroneLoad;
    }

    const pilerCount = params[sOff + 8] ?? 0;
    if (pilerCount < 0 || pilerCount > 4) {
      throw invalidBlueprint(
        `Native station ${record.index}: invalid outputStackSize ${pilerCount}.`,
      );
    }
    stp.outputStackSize[stIdx] = pilerCount;

    const droneAuto = params[sOff + 10] ?? 0;
    if (droneAuto !== 0 && droneAuto !== 1) {
      throw invalidBlueprint(
        `Native station ${record.index}: invalid droneAutoReplenish ${droneAuto}.`,
      );
    }
    stp.droneAutoReplenish[stIdx] = droneAuto;

    if (isInterstellar) {
      const rawShipRange = params[sOff + 2] ?? 0;
      if (rawShipRange > 0) {
        const ly = rawShipRange / STATION_VESSEL_LY_PARAM_SCALE;
        if (ly >= 9999) {
          stp.vesselRange[stIdx] = 0;
        } else if (ly < 1 - 1e-3 || ly > 60 + 1e-3) {
          throw invalidBlueprint(
            `Native station ${record.index}: invalid vesselRange parameter ${rawShipRange}.`,
          );
        } else {
          stp.vesselRange[stIdx] = Math.fround(Math.max(1, Math.min(60, ly)));
        }
      }

      const rawOrbital = params[sOff + 3] ?? 0;
      if (rawOrbital === 1) {
        stp.includeOrbitalCollector[stIdx] = 1;
      } else if (rawOrbital === -1) {
        stp.includeOrbitalCollector[stIdx] = 0;
      } else if (rawOrbital !== 0) {
        throw invalidBlueprint(
          `Native station ${record.index}: invalid includeOrbitalCollector flag ${rawOrbital}.`,
        );
      }

      const rawWarpDist = params[sOff + 4] ?? 0;
      if (rawWarpDist > 0) {
        const au = rawWarpDist / STATION_WARP_AU_PARAM_SCALE;
        if (au < 0.2 - 1e-3 || au > 60 + 1e-3) {
          throw invalidBlueprint(
            `Native station ${record.index}: invalid warpDistance parameter ${rawWarpDist}.`,
          );
        }
        stp.warpDistance[stIdx] = Math.fround(Math.max(0.2, Math.min(60, au)));
      }

      const rawWarperReq = params[sOff + 5] ?? 0;
      if (rawWarperReq === 1) {
        stp.warperRequired[stIdx] = 1;
      } else if (rawWarperReq === -1) {
        stp.warperRequired[stIdx] = 0;
      } else if (rawWarperReq !== 0) {
        throw invalidBlueprint(
          `Native station ${record.index}: invalid warperRequired flag ${rawWarperReq}.`,
        );
      }

      const minVesselLoad = params[sOff + 7] ?? 0;
      if (minVesselLoad > 0) {
        if (minVesselLoad > 100) {
          throw invalidBlueprint(
            `Native station ${record.index}: invalid minVesselLoad ${minVesselLoad}.`,
          );
        }
        stp.minVesselLoad[stIdx] = minVesselLoad;
      }

      const shipAuto = params[sOff + 11] ?? 0;
      if (shipAuto !== 0 && shipAuto !== 1) {
        throw invalidBlueprint(
          `Native station ${record.index}: invalid vesselAutoReplenish ${shipAuto}.`,
        );
      }
      stp.vesselAutoReplenish[stIdx] = shipAuto;
    }
  }

  return slot;
}

function importAdvancedMinerRecord(
  store: FactoryStore,
  record: BlueprintBuilding,
  position: Vector3,
): number {
  const params = requireSafeBuildingPosAndParams(record);
  if (params.length > 0 && params.length < STATION_PARAMETER_COUNT) {
    throw invalidBlueprint(
      `Native advanced mining machine ${record.index}: expected 0 or >= ${STATION_PARAMETER_COUNT} parameters, got ${params.length}.`,
    );
  }
  const yaw = checkFiniteF32(record.yaw, record.index, "yaw");
  const { slot } = addBuildingDirect(store, {
    itemId: record.itemId,
    position,
    yaw,
  });
  if (params.length === 0) {
    return slot;
  }

  const stIdx = store.sparseIndex[slot] ?? -1;
  const stp = store.stationPool;
  const base5 = stIdx * STATION_STORAGE_STRIDE;

  // Region 1: slot 0 storage config [0..5] (only applied when [0] > 0; native overwrites itemId from mined vein)
  if ((params[0] ?? 0) > 0) {
    const localLogic = params[1] ?? 1;
    const maxCount = params[3] ?? 10000;
    const keepMode = params[4] ?? 0;
    const rawKeepInc = params[5] ?? 0;
    if (
      (localLogic !== 0 && localLogic !== 1) ||
      maxCount < 0 ||
      maxCount > 10000 ||
      keepMode < 0 ||
      keepMode > 3 ||
      rawKeepInc < 0 ||
      rawKeepInc > 4 * STATION_PROLIF_PARAM_SCALE
    ) {
      throw invalidBlueprint(
        `Native advanced mining machine ${record.index}: invalid storage configuration.`,
      );
    }
    stp.localModes[base5] = localLogic;
    stp.storeMaxCount[base5] = maxCount;
    stp.storeSandboxMode[base5] = keepMode;
    stp.storeSandboxProliferator[base5] =
      keepMode === 1 || keepMode === 2 ? Math.fround(rawKeepInc / STATION_PROLIF_PARAM_SCALE) : 0;
  }

  // Region 3: runtime miner settings [320, 328, 329] (applied when [320] > 0)
  const sOff = STATION_SETTINGS_PARAM_OFFSET;
  if ((params[sOff] ?? 0) > 0) {
    const pilerCount = params[sOff + 8] ?? 0;
    if (pilerCount < 0 || pilerCount > 4) {
      throw invalidBlueprint(
        `Native advanced mining machine ${record.index}: invalid outputStackSize ${pilerCount}.`,
      );
    }
    stp.outputStackSize[stIdx] = pilerCount;

    const rawSpeed = params[sOff + 9] ?? 0;
    if (rawSpeed > 0) {
      if (rawSpeed < 10000 || rawSpeed > 30000) {
        throw invalidBlueprint(
          `Native advanced mining machine ${record.index}: invalid mining speed parameter ${rawSpeed}.`,
        );
      }
      stp.miningSpeed[stIdx] = Math.round(rawSpeed / 100);
    }
  }

  return slot;
}

function importDistributorRecord(
  store: FactoryStore,
  record: BlueprintBuilding,
  position: Vector3,
): number {
  const params = requireSafeBuildingPosAndParams(record);
  if (params.length > 0 && params.length < DISTRIBUTOR_PARAMETER_COUNT) {
    throw invalidBlueprint(
      `Native logistics distributor ${record.index}: expected 0 or >= ${DISTRIBUTOR_PARAMETER_COUNT} parameters, got ${params.length}.`,
    );
  }
  const yaw = checkFiniteF32(record.yaw, record.index, "yaw");

  let filterId = 0;
  let recycleAll = false;
  if (record.filterId > 0) {
    if (!Number.isInteger(record.filterId) || !isValidItemId(record.filterId)) {
      throw invalidBlueprint(
        `Native logistics distributor ${record.index}: unsupported filterId ${record.filterId}.`,
      );
    }
    filterId = record.filterId;
  } else if (record.filterId < 0) {
    recycleAll = true;
    if (record.filterId !== -1) {
      const candidate = -record.filterId;
      if (!Number.isInteger(candidate) || !isValidItemId(candidate)) {
        throw invalidBlueprint(
          `Native logistics distributor ${record.index}: unsupported negative filterId ${record.filterId}.`,
        );
      }
      filterId = candidate;
    }
  }

  let playerMode = 2; // PlayerDeliveryMode.Both
  let distributorMode = 0; // DistributorDeliveryMode.Disabled
  let watts = 1_800_000; // 1.8 MW default
  let botAutoReplenish = false;

  if (params.length >= DISTRIBUTOR_PARAMETER_COUNT) {
    const rawPlayer = params[0] ?? 2;
    const rawDist = params[1] ?? 0;
    const rawWorkEnergy = params[2] ?? 0;
    const rawAuto = params[3] ?? 0;
    if (
      !Number.isInteger(rawPlayer) ||
      rawPlayer < 0 ||
      rawPlayer > 3 ||
      !Number.isInteger(rawDist) ||
      rawDist < 0 ||
      rawDist > 2 ||
      (rawAuto !== 0 && rawAuto !== 1)
    ) {
      throw invalidBlueprint(
        `Native logistics distributor ${record.index}: invalid parameters [${rawPlayer}, ${rawDist}, ${rawWorkEnergy}, ${rawAuto}].`,
      );
    }
    playerMode = rawPlayer;
    distributorMode = rawDist;
    botAutoReplenish = rawAuto === 1;

    if (rawWorkEnergy > 0) {
      const rawMw = rawWorkEnergy / STATION_WORK_ENERGY_SCALE;
      if (rawMw < 0.9 - 0.01 || rawMw > 9 + 0.01) {
        throw invalidBlueprint(
          `Native logistics distributor ${record.index}: workEnergyPerTick ${rawWorkEnergy} out of valid charging power range.`,
        );
      }
      const clampedMw = Math.fround(Math.max(0.9, Math.min(9, rawMw)));
      watts = Math.max(900_000, Math.min(9_000_000, Math.round(clampedMw * 1_000_000)));
    }
  }

  if (recycleAll && playerMode !== 1) {
    recycleAll = false;
  }
  if (recycleAll) {
    distributorMode = 0;
  }

  const { slot } = addBuildingDirect(store, {
    itemId: record.itemId,
    position,
    yaw,
  });
  let flags =
    playerMode |
    (distributorMode << BUILDING_FLAGS.DIST_MODE_SHIFT) |
    (watts << BUILDING_FLAGS.DIST_POWER_WATTS_SHIFT);
  if (recycleAll) flags |= BUILDING_FLAGS.DIST_RECYCLE_ALL;
  if (botAutoReplenish) flags |= BUILDING_FLAGS.DIST_BOT_AUTO_REPLENISH;
  store.flags[slot] = flags;
  store.filterId[slot] = filterId;
  return slot;
}

function importTurretRecord(
  store: FactoryStore,
  record: BlueprintBuilding,
  kindCode: number,
  position: Vector3,
): number {
  const params = requireSafeBuildingPosAndParams(record);
  const yaw = checkFiniteF32(record.yaw, record.index, "yaw");
  const spec = BUILDING_SPECS[record.itemId as BuildingItemId];
  let flags = defaultTurretFlagsForKind(kindCode);

  if (params.length >= TURRET_PARAMETER_COUNT) {
    const group = params[1] ?? 0;
    const rawVs = params[2] ?? 0;
    const rawPhase = params[3] ?? 0;
    if (group < 0 || group > 5) {
      throw invalidBlueprint(`Native turret ${record.index}: group ${group} out of range [0..5].`);
    }
    const vs = rawVs & spec.turretVSCaps;
    let phaseTicks = 0;
    if (kindCode === KIND_CODE.JammerTower) {
      if (rawPhase < 0 || rawPhase > 300) {
        throw invalidBlueprint(
          `Native jammer tower ${record.index}: phasePos ${rawPhase} out of range [0..300].`,
        );
      }
      phaseTicks = rawPhase;
    }
    flags =
      vs |
      (group << BUILDING_FLAGS.TURRET_GROUP_SHIFT) |
      (phaseTicks << BUILDING_FLAGS.TURRET_PHASE_SHIFT);
  } else if (params.length > 0) {
    throw invalidBlueprint(
      `Native turret ${record.index}: expected 0 or >=128 parameters, got ${params.length}.`,
    );
  }

  const { slot } = addBuildingDirect(store, { itemId: record.itemId, position, yaw });
  store.flags[slot] = flags >>> 0;
  return slot;
}

function importBattleBaseRecord(
  store: FactoryStore,
  record: BlueprintBuilding,
  position: Vector3,
): number {
  const params = requireSafeBuildingPosAndParams(record);
  if (params.length > 0 && params.length < BATTLE_BASE_PARAMETER_COUNT) {
    throw invalidBlueprint(
      `Native battlefield analysis base ${record.index}: expected 0 or >= ${BATTLE_BASE_PARAMETER_COUNT} parameters, got ${params.length}.`,
    );
  }
  const yaw = checkFiniteF32(record.yaw, record.index, "yaw");
  const { slot } = addBuildingDirect(store, { itemId: record.itemId, position, yaw });
  if (params.length === 0) {
    return slot;
  }

  const bannedCount = params[0] ?? 10;
  if (bannedCount < 0 || bannedCount > 60) {
    throw invalidBlueprint(
      `Native battlefield analysis base ${record.index}: bannedCount ${bannedCount} out of range [0..60].`,
    );
  }
  const filterMode = params[1] ?? 0;
  if (filterMode !== 0 && filterMode !== 9) {
    throw invalidBlueprint(
      `Native battlefield analysis base ${record.index}: invalid storage mode ${filterMode}.`,
    );
  }
  const dIdx = store.sparseIndex[slot] ?? -1;
  store.depotPool.bannedCount[dIdx] = bannedCount;
  const base60 = dIdx * 60;
  store.depotPool.cellFilters.fill(0, base60, base60 + 60);

  let cfgBase = 10;
  if (filterMode !== 0) {
    cfgBase = 70;
    for (let i = 0; i < 60; i += 1) {
      const fId = params[10 + i] ?? 0;
      if (fId === 0) continue;
      if (!isValidItemId(fId)) {
        throw invalidBlueprint(
          `Native battlefield analysis base ${record.index}: unknown cell filter itemId ${fId}.`,
        );
      }
      store.depotPool.cellFilters[base60 + i] = fId;
    }
  }

  if (params.length > cfgBase && (params[cfgBase] ?? 0) > 0) {
    const rawEnergy = params[cfgBase] ?? 40000;
    const watts = Math.max(1_200_000, Math.min(12_000_000, Math.round(rawEnergy * 60)));
    const autoPick = (params[cfgBase + 1] ?? 0) === 1;
    const combatAutoReplenish = (params[cfgBase + 2] ?? 0) === 1;
    const combatEnabled = (params[cfgBase + 3] ?? 0) === 1;
    const autoReconstruct = (params[cfgBase + 4] ?? 0) === 1;
    const constructEnabled = (params[cfgBase + 5] ?? 0) === 1;
    const dronePriority = params[cfgBase + 6] ?? 0;
    if (dronePriority < 0 || dronePriority > 2) {
      throw invalidBlueprint(
        `Native battlefield analysis base ${record.index}: invalid dronePriority ${dronePriority}.`,
      );
    }
    let flags =
      (dronePriority << BUILDING_FLAGS.BB_DRONE_PRIORITY_SHIFT) |
      (watts << BUILDING_FLAGS.BB_POWER_WATTS_SHIFT);
    if (autoPick) flags |= BUILDING_FLAGS.BB_AUTO_PICK;
    if (autoReconstruct) flags |= BUILDING_FLAGS.BB_AUTO_RECONSTRUCT;
    if (constructEnabled) flags |= BUILDING_FLAGS.BB_CONSTRUCT_DRONE_ENABLED;
    if (combatEnabled) flags |= BUILDING_FLAGS.BB_COMBAT_DRONE_ENABLED;
    if (combatAutoReplenish) flags |= BUILDING_FLAGS.BB_COMBAT_DRONE_AUTO_REPLENISH;
    store.flags[slot] = flags >>> 0;

    let droneMask = 0;
    for (let k = 0; k < BATTLE_BASE_DRONE_SLOT_COUNT; k += 1) {
      const fId = params[cfgBase + 7 + k] ?? 0;
      const code = encodeBattleBaseDroneId(fId);
      if (code < 0) {
        throw invalidBlueprint(
          `Native battlefield analysis base ${record.index}: invalid combat drone itemId ${fId}.`,
        );
      }
      droneMask |= code << (k * 2);
    }
    store.depotPool.combatDroneMask[dIdx] = droneMask >>> 0;
  }

  return slot;
}

function escapeMarkerContent(s: string): string {
  let out = "";
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i]!;
    if (ch === "\\") {
      out += "\\\\";
    } else if (ch === "\n") {
      out += "\\n";
    } else {
      out += ch;
    }
  }
  return out;
}

function unescapeMarkerContent(s: string): string {
  let out = "";
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i]!;
    if (ch === "\\" && i + 1 < s.length) {
      i += 1;
      const next = s[i]!;
      if (next === "\\") {
        out += "\\";
      } else if (next === "n") {
        out += "\n";
      } else {
        out += `\\${next}`;
      }
    } else {
      out += ch;
    }
  }
  return out;
}

function splitMarkerContent4(content: string): readonly [string, string, string, string] {
  const parts: string[] = [];
  let start = 0;
  for (let i = 0; i < 3; i += 1) {
    const idx = content.indexOf("\n", start);
    if (idx < 0) {
      parts.push(content.slice(start));
      start = content.length;
      break;
    }
    parts.push(content.slice(start, idx));
    start = idx + 1;
  }
  if (parts.length === 3) {
    parts.push(content.slice(start));
  }
  while (parts.length < 4) {
    parts.push("");
  }
  return [
    unescapeMarkerContent(parts[0]!),
    unescapeMarkerContent(parts[1]!),
    unescapeMarkerContent(parts[2]!),
    unescapeMarkerContent(parts[3]!),
  ];
}

function importHoloBeaconRecord(
  store: FactoryStore,
  record: BlueprintBuilding,
  position: Vector3,
): number {
  const params = requireSafeBuildingPosAndParams(record);
  if (
    record.recipeId !== 0 ||
    record.filterId !== 0 ||
    record.inputObjIndex !== -1 ||
    record.outputObjIndex !== -1
  ) {
    throw invalidBlueprint(
      `Native holo beacon ${record.index}: cannot have recipe, filter, or explicit links.`,
    );
  }
  const yaw = checkFiniteF32(record.yaw, record.index, "yaw");
  const { slot } = addBuildingDirect(store, { itemId: ItemId.HoloBeacon, position, yaw });
  const hIdx = store.sparseIndex[slot] ?? -1;
  if (hIdx < 0) {
    return slot;
  }
  const hp = store.holoBeaconPool;

  if (params.length > 0 && params.length < HOLO_BEACON_PARAMETER_COUNT) {
    throw invalidBlueprint(
      `Native holo beacon ${record.index}: expected 0 or >=${HOLO_BEACON_PARAMETER_COUNT} parameters, got ${params.length}.`,
    );
  }
  if (params.length >= HOLO_BEACON_PARAMETER_COUNT) {
    const color = params[0] ?? HOLO_BEACON_DEFAULT_COLOR;
    if (color < 0 || color > 255) {
      throw invalidBlueprint(`Native holo beacon ${record.index}: invalid color ${color}.`);
    }
    const rawHeightCm = params[1] ?? HOLO_BEACON_DEFAULT_HEIGHT_CM;
    const rawRadiusCm = params[2] ?? HOLO_BEACON_DEFAULT_RADIUS_CM;
    const visibility = params[3] ?? HOLO_BEACON_DEFAULT_VISIBILITY;
    if (visibility < 0 || visibility > 4) {
      throw invalidBlueprint(
        `Native holo beacon ${record.index}: invalid visibility ${visibility}.`,
      );
    }
    const detailLevel = params[4] ?? HOLO_BEACON_DEFAULT_DETAIL_LEVEL;
    if (detailLevel < 0 || detailLevel > 3) {
      throw invalidBlueprint(
        `Native holo beacon ${record.index}: invalid detailLevel ${detailLevel}.`,
      );
    }
    const iconId = params[5] ?? 0;
    if (iconId !== 0 && !isValidSignalIconId(iconId)) {
      throw invalidBlueprint(`Native holo beacon ${record.index}: invalid iconId ${iconId}.`);
    }
    const channel = params[6] ?? 0;
    if (channel < 0 || channel > 999) {
      throw invalidBlueprint(
        `Native holo beacon ${record.index}: invalid digitalSignalChannel ${channel}.`,
      );
    }
    const dfFlags = params[7] ?? 0;

    hp.color[hIdx] = color;
    hp.heightCm[hIdx] = Math.max(500, Math.min(3750, rawHeightCm));
    hp.radiusCm[hIdx] = Math.max(0, Math.min(500, rawRadiusCm));
    hp.visibility[hIdx] = visibility;
    hp.detailLevel[hIdx] = detailLevel;
    hp.iconId[hIdx] = iconId;
    hp.digitalSignalChannel[hIdx] = channel;
    hp.attractDarkFogRelay[hIdx] = (dfFlags & 1) !== 0 ? 1 : 0;
  }

  const content = record.content;
  if (content !== undefined && content.length > 0) {
    const [word, rawTags, name, comment] = splitMarkerContent4(content);
    if (comment.length > HOLO_BEACON_MAX_COMMENT_LENGTH) {
      throw invalidBlueprint(
        `Native holo beacon ${record.index}: comment length ${comment.length} exceeds ${HOLO_BEACON_MAX_COMMENT_LENGTH}.`,
      );
    }
    const tags = rawTags
      .split(/[;；]/)
      .map((t) => t.replace(/[\r\n]/g, ""))
      .filter((t) => t.length > 0);
    hp.word[hIdx] = word;
    hp.tags[hIdx] = Object.freeze(tags);
    hp.name[hIdx] = name;
    hp.comment[hIdx] = comment;

    if (params.length >= HOLO_BEACON_PARAMETER_COUNT && comment.length > 0) {
      const colorCount = params[HOLO_BEACON_COMMENT_COLOR_OFFSET] ?? 0;
      if (
        colorCount < 0 ||
        colorCount > HOLO_BEACON_PARAMETER_COUNT - (HOLO_BEACON_COMMENT_COLOR_OFFSET + 1)
      ) {
        throw invalidBlueprint(
          `Native holo beacon ${record.index}: invalid comment color count ${colorCount}.`,
        );
      }
      if (colorCount > 0) {
        const copyLen = Math.min(colorCount, comment.length);
        const buf = new Int16Array(comment.length).fill(-1);
        let hasColor = false;
        for (let i = 0; i < copyLen; i += 1) {
          const c = params[HOLO_BEACON_COMMENT_COLOR_OFFSET + 1 + i] ?? -1;
          if (c < -1 || c > HOLO_BEACON_MAX_COMMENT_COLOR) {
            throw invalidBlueprint(
              `Native holo beacon ${record.index}: invalid comment color index ${c} at ${i}.`,
            );
          }
          buf[i] = c;
          if (c >= 0) {
            hasColor = true;
          }
        }
        hp.commentColors[hIdx] = hasColor ? buf : undefined;
      }
    }
  }

  return slot;
}

export function importBuildingFromRecord(
  store: FactoryStore,
  record: BlueprintBuilding,
  positionOverride?: Vector3,
  endPositionOverride?: Vector3,
): number {
  const rawItemId = record.itemId;
  const rawModelIndex = record.modelIndex;

  if (rawItemId === ItemId.Splitter) {
    if (rawModelIndex < 38 || rawModelIndex > 40) {
      throw unsupportedBuilding(
        `Native building ${record.index}: unsupported splitter model ${rawModelIndex}.`,
      );
    }
    if (record.content !== undefined && record.content !== "") {
      throw invalidBlueprint(
        `Native building ${record.index}: unsupported non-empty content field on splitter.`,
      );
    }
    if (needsLegacyPose(record)) {
      throw invalidBlueprint(
        `Native building ${record.index}: item ${rawItemId} has a pose that Factory cannot represent.`,
      );
    }
    requireSafeBuildingPosAndParams(record);
    const position = positionOverride ?? readPosition(record);
    const yaw = checkFiniteF32(record.yaw, record.index, "yaw");
    const { slot } = addBuildingDirect(store, {
      itemId: ItemId.Splitter,
      layout: rawModelIndex - 38,
      position,
      yaw,
    });
    return slot;
  }

  const normalizedItemId = rawItemId === ItemId.AccumulatorFull ? ItemId.Accumulator : rawItemId;
  const spec = (BUILDING_SPECS as Record<number, (typeof BUILDING_SPECS)[BuildingItemId]>)[
    normalizedItemId
  ];
  if (spec === undefined || rawModelIndex !== spec.modelIndex) {
    throw unsupportedBuilding(
      `Native building ${record.index}: unsupported item ${rawItemId} or model ${rawModelIndex}.`,
    );
  }
  if (rawItemId !== ItemId.HoloBeacon && record.content !== undefined && record.content !== "") {
    throw invalidBlueprint(
      `Native building ${record.index}: unsupported non-empty content field on item ${rawItemId}.`,
    );
  }
  if (needsLegacyPose(record)) {
    throw invalidBlueprint(
      `Native building ${record.index}: item ${rawItemId} has a pose that Factory cannot represent.`,
    );
  }

  const position = positionOverride ?? readPosition(record);
  switch (rawItemId) {
    case ItemId.ConveyorBeltMkI:
    case ItemId.ConveyorBeltMkII:
    case ItemId.ConveyorBeltMkIII:
      return importBeltRecord(store, record, position);

    case ItemId.SorterMkI:
    case ItemId.SorterMkII:
    case ItemId.SorterMkIII:
    case ItemId.PileSorter:
      return importSorterRecord(store, record, position, endPositionOverride);

    case ItemId.AssemblingMachineMkI:
    case ItemId.AssemblingMachineMkII:
    case ItemId.AssemblingMachineMkIII:
    case ItemId.ReComposingAssembler:
      return importProductionRecord(store, record, KIND_CODE.AssemblingMachine, position);

    case ItemId.ArcSmelter:
    case ItemId.PlaneSmelter:
    case ItemId.NegentropySmelter:
      return importProductionRecord(store, record, KIND_CODE.Smelter, position);

    case ItemId.ChemicalPlant:
    case ItemId.QuantumChemicalPlant:
      return importProductionRecord(store, record, KIND_CODE.ChemicalPlant, position);

    case ItemId.OilRefinery:
      return importProductionRecord(store, record, KIND_CODE.OilRefinery, position);

    case ItemId.MiniatureParticleCollider:
      return importProductionRecord(store, record, KIND_CODE.MiniatureParticleCollider, position);

    case ItemId.MatrixLab:
    case ItemId.SelfEvolutionLab:
      return importLabRecord(store, record, position);

    case ItemId.TrafficMonitor:
      return importMonitorRecord(store, record, position);

    case ItemId.Fractionator: {
      const params = requireSafeBuildingPosAndParams(record);
      if (
        record.recipeId !== 0 ||
        record.filterId !== 0 ||
        params.length > 0 ||
        record.inputObjIndex !== -1 ||
        record.outputObjIndex !== -1
      ) {
        throw invalidBlueprint(
          `Native fractionator ${record.index}: settings and belt references must be empty; links belong to belt records.`,
        );
      }
      const yaw = checkFiniteF32(record.yaw, record.index, "yaw");
      return addBuildingDirect(store, { itemId: rawItemId, position, yaw }).slot;
    }

    case ItemId.DepotMkI:
      return importDepotRecord(store, record, KIND_CODE.DepotMkI, position);

    case ItemId.DepotMkII:
      return importDepotRecord(store, record, KIND_CODE.DepotMkII, position);

    case ItemId.StorageTank:
      return importStorageTankRecord(store, record, position);

    case ItemId.PlanetaryLogisticsStation:
      return importStationRecord(store, record, KIND_CODE.PlanetaryLogisticsStation, position);

    case ItemId.InterstellarLogisticsStation:
      return importStationRecord(store, record, KIND_CODE.InterstellarLogisticsStation, position);

    case ItemId.AdvancedMiningMachine:
      return importAdvancedMinerRecord(store, record, position);

    case ItemId.LogisticsDistributor:
      return importDistributorRecord(store, record, position);

    case ItemId.GaussTurret:
      return importTurretRecord(store, record, KIND_CODE.GaussTurret, position);

    case ItemId.LaserTurret:
      return importTurretRecord(store, record, KIND_CODE.LaserTurret, position);

    case ItemId.ImplosionCannon:
      return importTurretRecord(store, record, KIND_CODE.ImplosionCannon, position);

    case ItemId.PlasmaTurret:
      return importTurretRecord(store, record, KIND_CODE.PlasmaTurret, position);

    case ItemId.MissileTurret:
      return importTurretRecord(store, record, KIND_CODE.MissileTurret, position);

    case ItemId.JammerTower:
      return importTurretRecord(store, record, KIND_CODE.JammerTower, position);

    case ItemId.SRPlasmaTurret:
      return importTurretRecord(store, record, KIND_CODE.SRPlasmaTurret, position);

    case ItemId.BattlefieldAnalysisBase:
      return importBattleBaseRecord(store, record, position);

    case ItemId.HoloBeacon:
      return importHoloBeaconRecord(store, record, position);

    case ItemId.SignalTower:
    case ItemId.PlanetaryShieldGenerator:
    case ItemId.AutomaticPiler:
    case ItemId.MiningMachine:
    case ItemId.WaterPump:
    case ItemId.OilExtractor:
    case ItemId.TeslaTower:
    case ItemId.WirelessPowerTower:
    case ItemId.SatelliteSubstation:
    case ItemId.WindTurbine:
    case ItemId.ThermalPowerPlant:
    case ItemId.SolarPanel:
    case ItemId.Accumulator:
    case ItemId.MiniFusionPowerPlant:
    case ItemId.GeothermalPowerStation:
    case ItemId.SprayCoater: {
      requireSafeBuildingPosAndParams(record);
      const yaw = checkFiniteF32(record.yaw, record.index, "yaw");
      return addBuildingDirect(store, { itemId: rawItemId, position, yaw }).slot;
    }

    case ItemId.AccumulatorFull: {
      // DSP immediately converts placed full accumulators (2207) to standard Accumulator (2206).
      requireSafeBuildingPosAndParams(record);
      const yaw = checkFiniteF32(record.yaw, record.index, "yaw");
      return addBuildingDirect(store, { itemId: ItemId.Accumulator, position, yaw }).slot;
    }

    case ItemId.RayReceiver: {
      const params = requireSafeBuildingPosAndParams(record);
      const p0 = params.length > 0 ? (params[0] ?? 0) : 0;
      if (p0 !== 0 && p0 !== ItemId.CriticalPhoton) {
        throw invalidBlueprint(
          `Native ray receiver ${record.index}: invalid product mode parameter ${p0}.`,
        );
      }
      const yaw = checkFiniteF32(record.yaw, record.index, "yaw");
      const { slot } = addBuildingDirect(store, { itemId: rawItemId, position, yaw });
      if (p0 === ItemId.CriticalPhoton) {
        store.flags[slot] = (store.flags[slot] ?? 0) | BUILDING_FLAGS.RAY_RECEIVER_PHOTON;
      }
      return slot;
    }

    case ItemId.EnergyExchanger: {
      const params = requireSafeBuildingPosAndParams(record);
      const p0 = params.length > 0 ? (params[0] ?? 0) : 0;
      if (!Number.isInteger(p0) || p0 < -1 || p0 > 1) {
        throw invalidBlueprint(
          `Native energy exchanger ${record.index}: invalid mode parameter ${p0}.`,
        );
      }
      const yaw = checkFiniteF32(record.yaw, record.index, "yaw");
      const { slot } = addBuildingDirect(store, { itemId: rawItemId, position, yaw });
      if (p0 === 1) {
        store.flags[slot] = (store.flags[slot] ?? 0) | BUILDING_FLAGS.EXCHANGER_CHARGE;
      } else if (p0 === -1) {
        store.flags[slot] = (store.flags[slot] ?? 0) | BUILDING_FLAGS.EXCHANGER_DISCHARGE;
      }
      return slot;
    }

    case ItemId.ArtificialStar:
    case ItemId.VerticalLaunchingSilo: {
      const params = requireSafeBuildingPosAndParams(record);
      if (params.length > 1) {
        throw invalidBlueprint(
          `Native building ${record.index}: expected at most 1 parameter, got ${params.length}.`,
        );
      }
      const p0 = params.length > 0 ? (params[0] ?? 0) : 0;
      if (p0 !== 0 && p0 !== 1) {
        throw invalidBlueprint(
          `Native building ${record.index}: invalid sandbox boost parameter ${p0}.`,
        );
      }
      const yaw = checkFiniteF32(record.yaw, record.index, "yaw");
      const { slot } = addBuildingDirect(store, { itemId: rawItemId, position, yaw });
      if (p0 === 1) {
        store.flags[slot] = (store.flags[slot] ?? 0) | BUILDING_FLAGS.SANDBOX_BOOST;
      }
      return slot;
    }

    case ItemId.EMRailEjector: {
      const params = requireSafeBuildingPosAndParams(record);
      if (params.length > 3) {
        throw invalidBlueprint(
          `Native EM-Rail Ejector ${record.index}: expected at most 3 parameters, got ${params.length}.`,
        );
      }
      const orbitId = params.length > 0 ? (params[0] ?? 0) : 0;
      const boost = params.length > 1 ? (params[1] ?? 0) : 0;
      const autoOrbit = params.length > 2 ? (params[2] ?? 0) : 0;
      if (
        !Number.isInteger(orbitId) ||
        orbitId < 0 ||
        orbitId > 20 ||
        (boost !== 0 && boost !== 1) ||
        (autoOrbit !== 0 && autoOrbit !== 1)
      ) {
        throw invalidBlueprint(
          `Native EM-Rail Ejector ${record.index}: invalid parameters [${orbitId}, ${boost}, ${autoOrbit}].`,
        );
      }
      const yaw = checkFiniteF32(record.yaw, record.index, "yaw");
      const { slot } = addBuildingDirect(store, { itemId: rawItemId, position, yaw });
      let flags = orbitId << BUILDING_FLAGS.EJECTOR_ORBIT_SHIFT;
      if (boost === 1) flags |= BUILDING_FLAGS.SANDBOX_BOOST;
      if (autoOrbit === 1) flags |= BUILDING_FLAGS.AUTO_ORBIT;
      store.flags[slot] = flags;
      return slot;
    }

    default:
      throw unsupportedBuilding(`Native building ${record.index}: unsupported item ${rawItemId}.`);
  }
}

function applyNativePriorityPort(
  store: FactoryStore,
  recordIndex: number,
  splitterSlot: number,
  sIdx: number,
  portIndex: number,
  filterId: number,
  consumePreset: boolean,
): void {
  const sp = store.splitterPool;
  const bit = 1 << portIndex;
  const dir = sp.portDirs[sIdx * 4 + portIndex] ?? PORT_DIR.None;
  if (dir === PORT_DIR.None) {
    sp.priorityPresets[sIdx] = (sp.priorityPresets[sIdx] ?? 0) | bit;
    if ((sp.priorityFilterPresetId[sIdx] ?? 0) === 0 && filterId !== 0) {
      sp.priorityFilterPresetId[sIdx] = filterId;
    }
    return;
  }

  if (dir === PORT_DIR.Output) {
    const existingOut = sp.priorityOutputPort[sIdx] ?? -1;
    if (existingOut >= 0 && existingOut !== portIndex) {
      throw invalidBlueprint(
        `Native splitter ${recordIndex}: multiple connected output ports marked as priority.`,
      );
    }
    sp.priorityOutputPort[sIdx] = portIndex;
    store.filterId[splitterSlot] = filterId;
  } else {
    const existingIn = sp.priorityInputPort[sIdx] ?? -1;
    if (existingIn >= 0 && existingIn !== portIndex) {
      throw invalidBlueprint(
        `Native splitter ${recordIndex}: multiple connected input ports marked as priority.`,
      );
    }
    sp.priorityInputPort[sIdx] = portIndex;
  }

  if (consumePreset) {
    const wasInPreset = ((sp.priorityPresets[sIdx] ?? 0) & bit) !== 0;
    const remaining = (sp.priorityPresets[sIdx] ?? 0) & ~bit;
    sp.priorityPresets[sIdx] = remaining;
    if (remaining === 0 || (wasInPreset && dir === PORT_DIR.Output)) {
      sp.priorityFilterPresetId[sIdx] = 0;
    }
  }
}

/**
 * Restores Splitter port priorities and preset masks after all belt-to-port links have been connected.
 */
export function restoreSplitterSettingsFromRecords(
  store: FactoryStore,
  records: readonly BlueprintBuilding[],
  slotByIndex: Int32Array,
): void {
  for (let i = 0; i < records.length; i += 1) {
    const record = records[i];
    if (record === undefined || record.itemId !== ItemId.Splitter) {
      continue;
    }
    const slot = slotByIndex[i] ?? -1;
    const sIdx = slot >= 0 ? (store.sparseIndex[slot] ?? -1) : -1;
    if (sIdx < 0) continue;
    const sp = store.splitterPool;

    const params = record.parameters;
    if (params.length > 0 && params.length < 4) {
      throw invalidBlueprint(
        `Native splitter ${record.index}: expected 0 or >= 4 parameters, got ${params.length}.`,
      );
    }
    if (params.length < 4) {
      if (record.filterId !== 0) {
        readValidItemFilter(record.index, record.filterId);
      }
      continue;
    }

    if (params.length >= 5) {
      const rawPresets = params[4] ?? 0;
      if (!Number.isInteger(rawPresets) || rawPresets < 0 || rawPresets > 0b1111) {
        throw invalidBlueprint(
          `Native splitter ${record.index}: invalid priority preset mask ${rawPresets}.`,
        );
      }
      sp.priorityPresets[sIdx] = rawPresets;
      if (params.length >= SPLITTER_PARAMETER_COUNT) {
        sp.priorityFilterPresetId[sIdx] = readValidItemFilter(record.index, params[5] ?? 0);
      }
    }

    const recordFilter = readValidItemFilter(record.index, record.filterId);

    for (let p = 0; p < 4; p += 1) {
      const flag = params[p] ?? 0;
      if (flag !== 0 && flag !== 1) {
        throw invalidBlueprint(
          `Native splitter ${record.index}: invalid priority parameter ${flag} at port ${p}.`,
        );
      }
      if (flag === 1) {
        // Only inherit `priorityFilterPresetId` (`params[5]`) when this port itself is in the
        // preset mask (`params[4]`); an unrelated unconnected preset filter must never leak onto
        // an unfiltered connected priority output.
        const isPresetPort = ((sp.priorityPresets[sIdx] ?? 0) & (1 << p)) !== 0;
        const portFilter =
          recordFilter !== 0
            ? recordFilter
            : isPresetPort
              ? (sp.priorityFilterPresetId[sIdx] ?? 0)
              : 0;
        applyNativePriorityPort(store, record.index, slot, sIdx, p, portFilter, true);
      }
    }

    if ((sp.priorityPresets[sIdx] ?? 0) === 0) {
      sp.priorityFilterPresetId[sIdx] = 0;
    }
    for (let p = 0; p < 4; p += 1) {
      if (((sp.priorityPresets[sIdx] ?? 0) & (1 << p)) !== 0) {
        applyNativePriorityPort(
          store,
          record.index,
          slot,
          sIdx,
          p,
          sp.priorityFilterPresetId[sIdx] ?? 0,
          true,
        );
      }
    }
  }
}

/**
 * Restores logistics station output port bindings (`parameters[192..239]`) after belt connections
 * have been established.
 */
export function restoreStationSettingsFromRecords(
  store: FactoryStore,
  records: readonly BlueprintBuilding[],
  slotByIndex: Int32Array,
): void {
  for (let i = 0; i < records.length; i += 1) {
    const record = records[i];
    if (
      record === undefined ||
      (record.itemId !== ItemId.PlanetaryLogisticsStation &&
        record.itemId !== ItemId.InterstellarLogisticsStation)
    ) {
      continue;
    }
    const params = record.parameters;
    if (params.length < STATION_PARAMETER_COUNT) {
      continue;
    }
    const slot = slotByIndex[i] ?? -1;
    const stIdx = slot >= 0 ? (store.sparseIndex[slot] ?? -1) : -1;
    if (stIdx < 0) continue;

    const isInterstellar = record.itemId === ItemId.InterstellarLogisticsStation;
    // `storageIdx` `6` addresses the ILS dedicated Space Warper slot (`1..5` are normal item slots).
    const maxStorageIdx = isInterstellar ? 6 : 4;
    const stp = store.stationPool;
    const base12 = stIdx * STATION_PORT_STRIDE;

    for (let m = 0; m < STATION_PORT_STRIDE; m += 1) {
      const pOff = STATION_PORT_PARAM_OFFSET + m * 4;
      const rawDir = params[pOff] ?? 0;
      const rawStorageIdx = params[pOff + 1] ?? 0;
      if (rawDir < 0 || rawDir > 2) {
        throw invalidBlueprint(
          `Native station ${record.index}: invalid port direction ${rawDir} at port ${m}.`,
        );
      }
      if (rawStorageIdx < 0 || rawStorageIdx > maxStorageIdx) {
        throw invalidBlueprint(
          `Native station ${record.index}: invalid port storageIdx ${rawStorageIdx} at port ${m}.`,
        );
      }
      if (rawStorageIdx > 0 && (stp.portDirs[base12 + m] ?? PORT_DIR.None) !== PORT_DIR.Input) {
        stp.portBindings[base12 + m] = rawStorageIdx - 1;
      }
    }
  }
}

function tryEncodeBeltSignalNumber(num: number, index: number): number {
  if (Number.isFinite(num)) {
    const encoded = roundToIntAwayFromZero(num);
    if (encoded >= INT32_MIN && encoded <= INT32_MAX) {
      return encoded === 0 ? 0 : encoded;
    }
  }
  throw invalidBlueprint(
    `Factory building ${index}: belt signal number ${num} is outside the native integer range.`,
  );
}

/** Projects a single factory building at `slot` into a native {@link BlueprintBuilding} record. */
export function exportBuildingToRecord(
  store: FactoryStore,
  slot: number,
  index: number,
): BlueprintBuilding {
  const kindCode = store.kind[slot] ?? 0;
  const itemId = store.itemId[slot] ?? 0;
  const posX = Math.fround(store.posX[slot] ?? 0);
  const posY = Math.fround(store.posY[slot] ?? 0);
  const posZ = Math.fround(store.posZ[slot] ?? 0);
  const yaw = Math.fround(store.yaw[slot] ?? 0);
  const sIdx = store.sparseIndex[slot] ?? -1;

  if (kindCode === KIND_CODE.Sorter) {
    const sp = store.sorterPool;
    const inEuler = quatToEulerYawPitchTilt({
      x: sp.inRotX[sIdx] ?? 0,
      y: sp.inRotY[sIdx] ?? 0,
      z: sp.inRotZ[sIdx] ?? 0,
      w: sp.inRotW[sIdx] ?? 1,
    });
    const outEuler = quatToEulerYawPitchTilt({
      x: sp.outRotX[sIdx] ?? 0,
      y: sp.outRotY[sIdx] ?? 0,
      z: sp.outRotZ[sIdx] ?? 0,
      w: sp.outRotW[sIdx] ?? 1,
    });
    return {
      index,
      areaIndex: 0,
      localOffsetX: posX,
      localOffsetY: posY,
      localOffsetZ: posZ,
      localOffsetX2: Math.fround(store.endPosX[slot] ?? 0),
      localOffsetY2: Math.fround(store.endPosY[slot] ?? 0),
      localOffsetZ2: Math.fround(store.endPosZ[slot] ?? 0),
      yaw: inEuler.yaw,
      pitch: inEuler.pitch,
      tilt: inEuler.tilt,
      yaw2: outEuler.yaw,
      pitch2: outEuler.pitch,
      tilt2: outEuler.tilt,
      itemId,
      modelIndex: BUILDING_SPECS[itemId as BuildingItemId].modelIndex,
      outputObjIndex: -1,
      inputObjIndex: -1,
      outputToSlot: 0,
      inputFromSlot: 0,
      outputFromSlot: 0,
      inputToSlot: 1,
      outputOffset: 0,
      inputOffset: 0,
      recipeId: 0,
      filterId: store.filterId[slot] ?? 0,
      parameters: Int32Array.of(computeSorterReach(store, slot)),
    };
  }

  let modelIndex =
    kindCode === KIND_CODE.Splitter
      ? 38 + (store.variant[slot] ?? 0)
      : BUILDING_SPECS[itemId as BuildingItemId].modelIndex;
  let recipeId = 0;
  let filterId = 0;
  let inputToSlot = 0;
  let parameters = new Int32Array(0);
  let content: string | undefined;
  let tilt: number | undefined;

  switch (kindCode) {
    case KIND_CODE.ConveyorBelt: {
      tilt = Math.fround(store.tilt[slot] ?? 0);
      inputToSlot = 1;
      if (sIdx >= 0) {
        const iconId = store.beltPool.signalIconId[sIdx] ?? 0;
        if (iconId !== 0) {
          const encodedNum = tryEncodeBeltSignalNumber(
            store.beltPool.signalNumber[sIdx] ?? 0,
            index,
          );
          parameters = Int32Array.of(iconId, encodedNum);
        }
      }
      break;
    }

    case KIND_CODE.Splitter: {
      const spp = store.splitterPool;
      const p = new Int32Array(SPLITTER_PARAMETER_COUNT);
      if (sIdx >= 0) {
        const pIn = spp.priorityInputPort[sIdx] ?? -1;
        const pOut = spp.priorityOutputPort[sIdx] ?? -1;
        if (pIn >= 0) p[pIn] = 1;
        if (pOut >= 0) p[pOut] = 1;
        p[4] = spp.priorityPresets[sIdx] ?? 0;
        p[5] = spp.priorityFilterPresetId[sIdx] ?? 0;
      }
      parameters = p;
      filterId = store.filterId[slot] ?? 0;
      break;
    }

    case KIND_CODE.AssemblingMachine:
    case KIND_CODE.Smelter:
    case KIND_CODE.ChemicalPlant:
    case KIND_CODE.OilRefinery:
    case KIND_CODE.MiniatureParticleCollider: {
      recipeId = store.recipeId[slot] ?? 0;
      const forceAcc = ((store.flags[slot] ?? 0) & BUILDING_FLAGS.FORCE_ACCELERATION) !== 0;
      parameters = Int32Array.of(forceAcc ? 1 : 0);
      break;
    }

    case KIND_CODE.Lab: {
      const flags = store.flags[slot] ?? 0;
      if ((flags & BUILDING_FLAGS.RESEARCH_MODE) !== 0) {
        parameters = Int32Array.of(2, 0);
      } else if ((store.recipeId[slot] ?? 0) !== 0) {
        recipeId = store.recipeId[slot] ?? 0;
        const forceAcc = (flags & BUILDING_FLAGS.FORCE_ACCELERATION) !== 0;
        parameters = Int32Array.of(1, forceAcc ? 1 : 0);
      } else {
        parameters = Int32Array.of(0, 0);
      }
      break;
    }

    case KIND_CODE.TrafficMonitor: {
      const mp = store.monitorPool;
      const p = new Int32Array(MONITOR_PARAMETER_COUNT);
      if (sIdx >= 0) {
        p[1] = mp.offset[sIdx] ?? 0;
        p[2] = mp.targetCargoBytes[sIdx] ?? 0;
        p[3] = mp.periodTicks[sIdx] ?? 360;
        p[4] = mp.comparison[sIdx] ?? 5;
        p[5] = mp.passColor[sIdx] ?? 113;
        p[6] = mp.failColor[sIdx] ?? 13;
        p[7] = mp.toneId[sIdx] ?? 20;
        p[8] = mp.volume[sIdx] ?? 80;
        p[9] = mp.soundPitch[sIdx] ?? 35;
        p[10] = mp.warningTrigger[sIdx] ?? 0;
        p[11] = mp.repeatSound[sIdx] ?? 1;
        p[12] = mp.speakerTrigger[sIdx] ?? 0;
        p[13] = mp.soundLength[sIdx] ?? 40000;
        p[14] = store.filterId[slot] ?? 0;
        p[17] = mp.warningIconId[sIdx] ?? 402;
        p[18] = mp.innerFalloff[sIdx] ?? 240;
        p[19] = mp.outerFalloff[sIdx] ?? 720;
        p[20] = mp.sandboxMode[sIdx] ?? 0;
        p[21] = mp.digitalSignalChannel[sIdx] ?? 0;
      }
      parameters = p;
      break;
    }

    case KIND_CODE.DepotMkI:
    case KIND_CODE.DepotMkII: {
      const dp = store.depotPool;
      const p = new Int32Array(DEPOT_PARAMETER_COUNT);
      if (sIdx >= 0) {
        const cells = dp.cellCount[sIdx] ?? 0;
        p[0] = dp.bannedCount[sIdx] ?? 0;
        let anyFilter = false;
        const base60 = sIdx * 60;
        for (let c = 0; c < cells; c += 1) {
          const f = dp.cellFilters[base60 + c] ?? 0;
          if (f !== 0) {
            p[10 + c] = f;
            anyFilter = true;
          }
        }
        p[1] = anyFilter ? 9 : 0;
      }
      parameters = p;
      break;
    }

    case KIND_CODE.StorageTank: {
      const flags = store.flags[slot] ?? 0;
      const outOn = (flags & BUILDING_FLAGS.TANK_OUTPUT_ENABLED) !== 0;
      const inOn = (flags & BUILDING_FLAGS.TANK_INPUT_ENABLED) !== 0;
      parameters = Int32Array.of(outOn ? 1 : -1, inOn ? 1 : -1);
      break;
    }

    case KIND_CODE.RayReceiver: {
      const flags = store.flags[slot] ?? 0;
      const photon = (flags & BUILDING_FLAGS.RAY_RECEIVER_PHOTON) !== 0;
      parameters = Int32Array.of(photon ? ItemId.CriticalPhoton : 0);
      break;
    }

    case KIND_CODE.EnergyExchanger: {
      const flags = store.flags[slot] ?? 0;
      const mode =
        (flags & BUILDING_FLAGS.EXCHANGER_CHARGE) !== 0
          ? 1
          : (flags & BUILDING_FLAGS.EXCHANGER_DISCHARGE) !== 0
            ? -1
            : 0;
      parameters = Int32Array.of(mode);
      break;
    }

    case KIND_CODE.ArtificialStar:
    case KIND_CODE.VerticalLaunchingSilo: {
      const flags = store.flags[slot] ?? 0;
      const boost = (flags & BUILDING_FLAGS.SANDBOX_BOOST) !== 0;
      parameters = Int32Array.of(boost ? 1 : 0);
      break;
    }

    case KIND_CODE.EMRailEjector: {
      const flags = store.flags[slot] ?? 0;
      const orbitId = (flags >>> BUILDING_FLAGS.EJECTOR_ORBIT_SHIFT) & 0x1f;
      const boost = (flags & BUILDING_FLAGS.SANDBOX_BOOST) !== 0;
      const autoOrbit = (flags & BUILDING_FLAGS.AUTO_ORBIT) !== 0;
      parameters = Int32Array.of(orbitId, boost ? 1 : 0, autoOrbit ? 1 : 0);
      break;
    }

    case KIND_CODE.LogisticsDistributor: {
      const flags = store.flags[slot] ?? BUILDING_FLAGS.DIST_DEFAULT_FLAGS;
      const playerMode = flags & BUILDING_FLAGS.DIST_PLAYER_MODE_MASK;
      const distMode = (flags & BUILDING_FLAGS.DIST_MODE_MASK) >>> BUILDING_FLAGS.DIST_MODE_SHIFT;
      const recycleAll = (flags & BUILDING_FLAGS.DIST_RECYCLE_ALL) !== 0;
      const autoReplenish = (flags & BUILDING_FLAGS.DIST_BOT_AUTO_REPLENISH) !== 0;
      const watts = flags >>> BUILDING_FLAGS.DIST_POWER_WATTS_SHIFT;
      const rawFilter = store.filterId[slot] ?? 0;
      filterId = recycleAll ? (rawFilter > 0 ? -rawFilter : -1) : rawFilter;
      const p = new Int32Array(DISTRIBUTOR_PARAMETER_COUNT);
      p[0] = playerMode;
      p[1] = distMode;
      p[2] = Math.round(watts / 60);
      p[3] = autoReplenish ? 1 : 0;
      parameters = p;
      break;
    }

    case KIND_CODE.GaussTurret:
    case KIND_CODE.LaserTurret:
    case KIND_CODE.ImplosionCannon:
    case KIND_CODE.PlasmaTurret:
    case KIND_CODE.MissileTurret:
    case KIND_CODE.JammerTower:
    case KIND_CODE.SRPlasmaTurret: {
      const flags = store.flags[slot] ?? 0;
      const vs = flags & BUILDING_FLAGS.TURRET_VS_MASK;
      const group =
        (flags & BUILDING_FLAGS.TURRET_GROUP_MASK) >>> BUILDING_FLAGS.TURRET_GROUP_SHIFT;
      const phaseTicks =
        kindCode === KIND_CODE.JammerTower
          ? (flags & BUILDING_FLAGS.TURRET_PHASE_MASK) >>> BUILDING_FLAGS.TURRET_PHASE_SHIFT
          : 0;
      const p = new Int32Array(TURRET_PARAMETER_COUNT);
      p[1] = group;
      p[2] = vs;
      p[3] = phaseTicks;
      parameters = p;
      break;
    }

    case KIND_CODE.BattlefieldAnalysisBase: {
      const dp = store.depotPool;
      const p = new Int32Array(BATTLE_BASE_PARAMETER_COUNT);
      let cfgBase = 10;
      if (sIdx >= 0) {
        p[0] = dp.bannedCount[sIdx] ?? 10;
        let anyFilter = false;
        const base60 = sIdx * 60;
        for (let c = 0; c < 60; c += 1) {
          const f = dp.cellFilters[base60 + c] ?? 0;
          if (f !== 0) {
            p[10 + c] = f;
            anyFilter = true;
          }
        }
        p[1] = anyFilter ? 9 : 0;
        cfgBase = anyFilter ? 70 : 10;
      }
      const flags = store.flags[slot] ?? BUILDING_FLAGS.BB_DEFAULT_FLAGS;
      const watts = flags >>> BUILDING_FLAGS.BB_POWER_WATTS_SHIFT;
      const priority =
        (flags & BUILDING_FLAGS.BB_DRONE_PRIORITY_MASK) >>> BUILDING_FLAGS.BB_DRONE_PRIORITY_SHIFT;
      p[cfgBase] = Math.round(watts / 60);
      p[cfgBase + 1] = (flags & BUILDING_FLAGS.BB_AUTO_PICK) !== 0 ? 1 : 0;
      p[cfgBase + 2] = (flags & BUILDING_FLAGS.BB_COMBAT_DRONE_AUTO_REPLENISH) !== 0 ? 1 : 0;
      p[cfgBase + 3] = (flags & BUILDING_FLAGS.BB_COMBAT_DRONE_ENABLED) !== 0 ? 1 : 0;
      p[cfgBase + 4] = (flags & BUILDING_FLAGS.BB_AUTO_RECONSTRUCT) !== 0 ? 1 : 0;
      p[cfgBase + 5] = (flags & BUILDING_FLAGS.BB_CONSTRUCT_DRONE_ENABLED) !== 0 ? 1 : 0;
      p[cfgBase + 6] = priority;
      const mask =
        sIdx >= 0
          ? (dp.combatDroneMask[sIdx] ?? BATTLE_BASE_DEFAULT_DRONE_MASK)
          : BATTLE_BASE_DEFAULT_DRONE_MASK;
      for (let k = 0; k < BATTLE_BASE_DRONE_SLOT_COUNT; k += 1) {
        p[cfgBase + 7 + k] = BATTLE_BASE_DRONE_CODE_TO_ID[(mask >>> (k * 2)) & 0x3] ?? 0;
      }
      parameters = p;
      break;
    }

    case KIND_CODE.HoloBeacon: {
      const hp = store.holoBeaconPool;
      const p = new Int32Array(HOLO_BEACON_PARAMETER_COUNT);
      const color =
        sIdx >= 0 ? (hp.color[sIdx] ?? HOLO_BEACON_DEFAULT_COLOR) : HOLO_BEACON_DEFAULT_COLOR;
      const heightCm =
        sIdx >= 0
          ? (hp.heightCm[sIdx] ?? HOLO_BEACON_DEFAULT_HEIGHT_CM)
          : HOLO_BEACON_DEFAULT_HEIGHT_CM;
      const radiusCm =
        sIdx >= 0
          ? (hp.radiusCm[sIdx] ?? HOLO_BEACON_DEFAULT_RADIUS_CM)
          : HOLO_BEACON_DEFAULT_RADIUS_CM;
      const visibility =
        sIdx >= 0
          ? (hp.visibility[sIdx] ?? HOLO_BEACON_DEFAULT_VISIBILITY)
          : HOLO_BEACON_DEFAULT_VISIBILITY;
      const detailLevel =
        sIdx >= 0
          ? (hp.detailLevel[sIdx] ?? HOLO_BEACON_DEFAULT_DETAIL_LEVEL)
          : HOLO_BEACON_DEFAULT_DETAIL_LEVEL;
      const iconId = sIdx >= 0 ? (hp.iconId[sIdx] ?? 0) : 0;
      const channel = sIdx >= 0 ? (hp.digitalSignalChannel[sIdx] ?? 0) : 0;
      const attract = sIdx >= 0 ? (hp.attractDarkFogRelay[sIdx] ?? 0) : 0;
      const word = sIdx >= 0 ? (hp.word[sIdx] ?? "") : "";
      const tags = sIdx >= 0 ? (hp.tags[sIdx] ?? []) : [];
      const name = sIdx >= 0 ? (hp.name[sIdx] ?? "") : "";
      const comment = sIdx >= 0 ? (hp.comment[sIdx] ?? "") : "";
      const commentColors = sIdx >= 0 ? hp.commentColors[sIdx] : undefined;

      p[0] = color;
      p[1] = heightCm;
      p[2] = radiusCm;
      p[3] = visibility;
      p[4] = detailLevel;
      p[5] = iconId;
      p[6] = channel;
      p[7] = attract;
      if (comment.length > 0) {
        p[HOLO_BEACON_COMMENT_COLOR_OFFSET] = comment.length;
        for (let i = 0; i < comment.length; i += 1) {
          p[HOLO_BEACON_COMMENT_COLOR_OFFSET + 1 + i] =
            commentColors !== undefined ? (commentColors[i] ?? -1) : -1;
        }
      }
      parameters = p;
      content = `${escapeMarkerContent(word)}\n${escapeMarkerContent(tags.join(";"))}\n${escapeMarkerContent(name)}\n${escapeMarkerContent(comment)}`;
      break;
    }

    case KIND_CODE.AdvancedMiningMachine: {
      const stp = store.stationPool;
      const p = new Int32Array(STATION_PARAMETER_COUNT);
      if (sIdx >= 0) {
        const base5 = sIdx * STATION_STORAGE_STRIDE;
        // Write a positive sentinel itemId so native DSP applies storage settings onto any mined vein.
        p[0] = ItemId.IronOre;
        p[1] = stp.localModes[base5] ?? 1;
        p[2] = 0;
        p[3] = stp.storeMaxCount[base5] ?? 10000;
        p[4] = stp.storeSandboxMode[base5] ?? 0;
        p[5] = Math.round((stp.storeSandboxProliferator[base5] ?? 0) * STATION_PROLIF_PARAM_SCALE);

        const base12 = sIdx * STATION_PORT_STRIDE;
        for (let m = 0; m < 9; m += 1) {
          const pOff = STATION_PORT_PARAM_OFFSET + m * 4;
          const dir = stp.portDirs[base12 + m] ?? PORT_DIR.None;
          if (dir === PORT_DIR.Output) {
            p[pOff] = 1; // Native IODir.Output
            p[pOff + 1] = 1; // Storage slot 0 (1-indexed)
          } else if (dir === PORT_DIR.Input) {
            p[pOff] = 2; // Native IODir.Input
            p[pOff + 1] = 0;
          }
        }

        const sOff = STATION_SETTINGS_PARAM_OFFSET;
        p[sOff] = BUILDING_SPECS[ItemId.AdvancedMiningMachine].workEnergyPerTick;
        p[sOff + 8] = stp.outputStackSize[sIdx] ?? 0;
        p[sOff + 9] = (stp.miningSpeed[sIdx] ?? 100) * 100;
      }
      parameters = p;
      break;
    }

    case KIND_CODE.GeothermalPowerStation: {
      parameters = Int32Array.of(0);
      break;
    }

    case KIND_CODE.PlanetaryLogisticsStation:
    case KIND_CODE.InterstellarLogisticsStation: {
      const isInterstellar = kindCode === KIND_CODE.InterstellarLogisticsStation;
      const stp = store.stationPool;
      const p = new Int32Array(STATION_PARAMETER_COUNT);
      if (sIdx >= 0) {
        const storageCount = stp.storageCount[sIdx] ?? (isInterstellar ? 5 : 4);
        const base5 = sIdx * STATION_STORAGE_STRIDE;
        for (let l = 0; l < storageCount; l += 1) {
          const pOff = l * 6;
          p[pOff] = stp.storeItemId[base5 + l] ?? 0;
          p[pOff + 1] = stp.localModes[base5 + l] ?? 0;
          p[pOff + 2] = isInterstellar ? (stp.remoteModes[base5 + l] ?? 0) : 0;
          p[pOff + 3] = stp.storeMaxCount[base5 + l] ?? 0;
          p[pOff + 4] = stp.storeSandboxMode[base5 + l] ?? 0;
          p[pOff + 5] = Math.round(
            (stp.storeSandboxProliferator[base5 + l] ?? 0) * STATION_PROLIF_PARAM_SCALE,
          );
        }

        const base12 = sIdx * STATION_PORT_STRIDE;
        for (let m = 0; m < STATION_PORT_STRIDE; m += 1) {
          const pOff = STATION_PORT_PARAM_OFFSET + m * 4;
          const dir = stp.portDirs[base12 + m] ?? PORT_DIR.None;
          if (dir === PORT_DIR.Input) {
            p[pOff] = 2; // Native IODir.Input
            p[pOff + 1] = 0;
          } else {
            p[pOff] = dir === PORT_DIR.Output ? 1 : 0; // Native IODir.Output / None
            const binding = stp.portBindings[base12 + m] ?? -1;
            p[pOff + 1] = binding >= 0 ? binding + 1 : 0;
          }
        }

        const sOff = STATION_SETTINGS_PARAM_OFFSET;
        const mw = stp.maxChargePower[sIdx] ?? (isInterstellar ? 60 : 12);
        p[sOff] = Math.round(mw * STATION_WORK_ENERGY_SCALE);
        const droneDeg = stp.droneRange[sIdx] ?? 180;
        p[sOff + 1] = roundToIntAwayFromZero(
          Math.cos((droneDeg * Math.PI) / 180) * STATION_DRONE_COS_SCALE,
        );
        const vesselLy = stp.vesselRange[sIdx] ?? 0;
        p[sOff + 2] = Math.round(
          (vesselLy === 0 ? STATION_VESSEL_UNLIMITED_LY : vesselLy) * STATION_VESSEL_LY_PARAM_SCALE,
        );
        p[sOff + 3] = (stp.includeOrbitalCollector[sIdx] ?? 0) !== 0 ? 1 : -1;
        const warpAu = stp.warpDistance[sIdx] ?? 12;
        p[sOff + 4] = Math.round(warpAu * STATION_WARP_AU_PARAM_SCALE);
        p[sOff + 5] = (stp.warperRequired[sIdx] ?? 1) !== 0 ? 1 : -1;
        p[sOff + 6] = stp.minDroneLoad[sIdx] ?? 10;
        p[sOff + 7] = stp.minVesselLoad[sIdx] ?? 100;
        p[sOff + 8] = stp.outputStackSize[sIdx] ?? 0;
        p[sOff + 9] = 0;
        p[sOff + 10] = stp.droneAutoReplenish[sIdx] ?? 0;
        p[sOff + 11] = isInterstellar ? (stp.vesselAutoReplenish[sIdx] ?? 0) : 0;
      }
      parameters = p;
      break;
    }

    default:
      modelIndex = BUILDING_SPECS[itemId as BuildingItemId].modelIndex;
      break;
  }

  const record: BlueprintBuilding = {
    index,
    areaIndex: 0,
    localOffsetX: posX,
    localOffsetY: posY,
    localOffsetZ: posZ,
    yaw,
    itemId,
    modelIndex,
    outputObjIndex: -1,
    inputObjIndex: -1,
    outputToSlot: 0,
    inputFromSlot: 0,
    outputFromSlot: 0,
    inputToSlot,
    outputOffset: 0,
    inputOffset: 0,
    recipeId,
    filterId,
    parameters,
  };
  if (tilt !== undefined) {
    record.tilt = tilt;
  }
  if (content !== undefined) {
    record.content = content;
  }
  return record;
}
