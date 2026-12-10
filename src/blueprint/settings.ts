import type { BlueprintBuilding } from "@dspws/blueprint";
import { FactoryError, FactoryErrorCode } from "../engine/error.js";
import {
  addBuildingDirect,
  BUILDING_FLAGS,
  ensureBeltPoolEntry,
  type FactoryStore,
  isValidItemId,
  isValidRecipeForKind,
  isValidSignalIconId,
  isValidToneId,
  KIND_CODE,
  PORT_DIR,
  SORTER_TARGET_KIND,
} from "../engine/factory-store.js";
import {
  BUILDING_SPECS,
  type BuildingItemId,
  ItemId,
  RECIPES,
  type RecipeId,
} from "../generated/catalog.js";
import {
  eulerYawPitchTiltToQuat,
  GRID_ANGLE,
  quatToEulerYawPitchTilt,
  toMetres,
  toWorld,
  type Vector3,
  vec3Length,
  vec3Normalize,
  vec3Sub,
} from "../math/vec3.js";

const MONITOR_PARAMETER_COUNT = 128;
const DEPOT_PARAMETER_COUNT = 110;
const TANK_PARAMETER_COUNT = 2;
const SPLITTER_PARAMETER_COUNT = 6;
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
): number {
  const params = requireSafeBuildingPosAndParams(record);
  const inYaw = checkFiniteF32(record.yaw, record.index, "yaw");
  const inPitch = checkFiniteF32(record.pitch ?? 0, record.index, "pitch");
  const inTilt = checkFiniteF32(record.tilt ?? 0, record.index, "tilt");
  const outPos = readSecondPosition(record);
  const outYaw = checkFiniteF32(record.yaw2 ?? record.yaw, record.index, "yaw2");
  const outPitch = checkFiniteF32(record.pitch2 ?? 0, record.index, "pitch2");
  const outTilt = checkFiniteF32(record.tilt2 ?? 0, record.index, "tilt2");

  const inRot = eulerYawPitchTiltToQuat(inYaw, inPitch, inTilt);
  const outRot = eulerYawPitchTiltToQuat(outYaw, outPitch, outTilt);
  const filterId = readValidItemFilter(record.index, record.filterId);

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

/** Validates and imports a single {@link BlueprintBuilding} record into `store`. */
export function importBuildingFromRecord(store: FactoryStore, record: BlueprintBuilding): number {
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
    const position = readPosition(record);
    const yaw = checkFiniteF32(record.yaw, record.index, "yaw");
    const { slot } = addBuildingDirect(store, {
      itemId: ItemId.Splitter,
      layout: rawModelIndex - 38,
      position,
      yaw,
    });
    return slot;
  }

  const spec = (BUILDING_SPECS as Record<number, (typeof BUILDING_SPECS)[BuildingItemId]>)[
    rawItemId
  ];
  if (spec === undefined || rawModelIndex !== spec.modelIndex) {
    throw unsupportedBuilding(
      `Native building ${record.index}: unsupported item ${rawItemId} or model ${rawModelIndex}.`,
    );
  }
  if (record.content !== undefined && record.content !== "") {
    throw invalidBlueprint(
      `Native building ${record.index}: unsupported non-empty content field on item ${rawItemId}.`,
    );
  }
  if (needsLegacyPose(record)) {
    throw invalidBlueprint(
      `Native building ${record.index}: item ${rawItemId} has a pose that Factory cannot represent.`,
    );
  }

  const position = readPosition(record);
  switch (rawItemId) {
    case ItemId.ConveyorBeltMkI:
    case ItemId.ConveyorBeltMkII:
    case ItemId.ConveyorBeltMkIII:
      return importBeltRecord(store, record, position);

    case ItemId.SorterMkI:
    case ItemId.SorterMkII:
    case ItemId.SorterMkIII:
    case ItemId.PileSorter:
      return importSorterRecord(store, record, position);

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

    case ItemId.TeslaTower:
    case ItemId.WirelessPowerTower:
    case ItemId.SatelliteSubstation:
    case ItemId.SprayCoater: {
      requireSafeBuildingPosAndParams(record);
      const yaw = checkFiniteF32(record.yaw, record.index, "yaw");
      return addBuildingDirect(store, { itemId: rawItemId, position, yaw }).slot;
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
    const activeFilter = recordFilter === 0 ? (sp.priorityFilterPresetId[sIdx] ?? 0) : recordFilter;

    for (let p = 0; p < 4; p += 1) {
      const flag = params[p] ?? 0;
      if (flag !== 0 && flag !== 1) {
        throw invalidBlueprint(
          `Native splitter ${record.index}: invalid priority parameter ${flag} at port ${p}.`,
        );
      }
      if (flag === 1) {
        applyNativePriorityPort(store, record.index, slot, sIdx, p, activeFilter, true);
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

function tryEncodeBeltSignalNumber(num: number, index: number): number {
  const nativeRounded = Math.fround(num + Math.fround(0.5));
  if (Number.isFinite(nativeRounded) && nativeRounded >= INT32_MIN && nativeRounded <= INT32_MAX) {
    const encoded = Math.trunc(nativeRounded);
    return encoded === 0 ? 0 : encoded;
  }
  throw invalidBlueprint(
    `Factory building ${index}: belt signal number ${num} is outside the native integer range.`,
  );
}

function computeSorterReach(store: FactoryStore, slot: number): number {
  const sIdx = store.sparseIndex[slot] ?? -1;
  if (sIdx >= 0 && (store.sorterPool.nativeSpan[sIdx] ?? 0) > 0) {
    return store.sorterPool.nativeSpan[sIdx] ?? 1;
  }
  const from = vec3Normalize(toWorld({ x: store.posX[slot] ?? 0, y: store.posY[slot] ?? 0, z: 0 }));
  const to = vec3Normalize(
    toWorld({ x: store.endPosX[slot] ?? 0, y: store.endPosY[slot] ?? 0, z: 0 }),
  );
  let grids = Math.fround(vec3Length(vec3Sub(from, to)) / GRID_ANGLE);
  if (
    sIdx >= 0 &&
    store.sorterPool.inTargetKind[sIdx] === SORTER_TARGET_KIND.Slot &&
    store.sorterPool.outTargetKind[sIdx] === SORTER_TARGET_KIND.Slot
  ) {
    grids = Math.fround(grids - 0.3);
  }
  return Math.round(Math.max(1, Math.min(4, grids)));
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
  return record;
}
