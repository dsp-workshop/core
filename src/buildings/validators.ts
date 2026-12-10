import type { EditSession } from "../engine/edit-patch.js";
import { FactoryError, FactoryErrorCode } from "../engine/error.js";
import {
  BUILDING_FLAGS,
  type FactoryStore,
  isValidItemId,
  isValidRecipeForKind,
  isValidSignalIconId,
  isValidToneId,
  KIND_CODE,
  requireSlot,
} from "../engine/factory-store.js";
import {
  BUILDING_SPECS,
  type BuildingItemId,
  ItemId,
  RECIPES,
  type RecipeId,
} from "../generated/catalog.js";
import { validateFiniteAngle } from "../math/vec3.js";

const MONITOR_TICKS_PER_SECOND = 60;
const MONITOR_MAX_PERIOD_SECONDS = 60;
const MONITOR_MAX_CARGO_PER_SECOND = 120;
const MONITOR_TENTHS_PER_UNIT = 10;
const MONITOR_SOUND_LENGTH_PER_SECOND = 10000;
const MONITOR_MAX_FALLOFF_METERS = 400;
const INT32_MAX = 0x7fffffff;

function roundToEven(value: number): number {
  const floor = Math.floor(value);
  const diff = value - floor;
  if (diff < 0.5) return floor === 0 ? 0 : floor;
  if (diff > 0.5) return floor + 1 === 0 ? 0 : floor + 1;
  const even = floor % 2 === 0 ? floor : floor + 1;
  return even === 0 ? 0 : even;
}

function checkRecipeExtraProducts(recipeId: number): boolean {
  if (recipeId === 0) return false;
  const spec = (RECIPES as Record<number, (typeof RECIPES)[RecipeId]>)[recipeId];
  return spec?.productive ?? false;
}

function requireValidUpgradeItemId(
  itemId: number,
  allowedIds: readonly number[],
  label: string,
): number {
  if (typeof itemId !== "number" || !Number.isInteger(itemId)) {
    throw new FactoryError(
      FactoryErrorCode.UNSUPPORTED_BUILDING,
      `Unsupported ${label} itemId: ${String(itemId)}.`,
    );
  }
  if (!allowedIds.includes(itemId)) {
    const spec = (BUILDING_SPECS as Record<number, (typeof BUILDING_SPECS)[BuildingItemId]>)[
      itemId
    ];
    throw new FactoryError(
      spec === undefined
        ? FactoryErrorCode.UNSUPPORTED_BUILDING
        : FactoryErrorCode.INVALID_ARGUMENT,
      `Invalid ${label} itemId: ${itemId}.`,
    );
  }
  return itemId;
}

const BELT_ITEM_IDS = [
  ItemId.ConveyorBeltMkI,
  ItemId.ConveyorBeltMkII,
  ItemId.ConveyorBeltMkIII,
] as const;

const SORTER_ITEM_IDS = [
  ItemId.SorterMkI,
  ItemId.SorterMkII,
  ItemId.SorterMkIII,
  ItemId.PileSorter,
] as const;

const ASSEMBLER_ITEM_IDS = [
  ItemId.AssemblingMachineMkI,
  ItemId.AssemblingMachineMkII,
  ItemId.AssemblingMachineMkIII,
  ItemId.ReComposingAssembler,
] as const;

const SMELTER_ITEM_IDS = [
  ItemId.ArcSmelter,
  ItemId.PlaneSmelter,
  ItemId.NegentropySmelter,
] as const;

const CHEMICAL_ITEM_IDS = [ItemId.ChemicalPlant, ItemId.QuantumChemicalPlant] as const;
const LAB_ITEM_IDS = [ItemId.MatrixLab, ItemId.SelfEvolutionLab] as const;

/** Updates conveyor belt tier `itemId` in place. */
export function setConveyorBeltItemId(session: EditSession, id: number, itemId: number): void {
  session.assertOpen();
  requireSlot(session.store, id);
  const valid = requireValidUpgradeItemId(itemId, BELT_ITEM_IDS, "conveyor belt");
  session.setDenseField(id, "itemId", valid, false);
}

/** Updates conveyor belt `signal` marker or clears it when `undefined`. */
export function setConveyorBeltSignal(
  session: EditSession,
  id: number,
  signal: { readonly iconId: number; readonly number: number } | undefined,
): void {
  session.assertOpen();
  requireSlot(session.store, id);
  if (signal === undefined) {
    session.setBeltSignal(id, 0, 0);
    return;
  }
  if (signal === null || typeof signal !== "object") {
    throw new FactoryError(
      FactoryErrorCode.INVALID_ARGUMENT,
      "Belt signal must be an object or undefined.",
    );
  }
  const { iconId, number: num } = signal;
  if (
    typeof iconId !== "number" ||
    !Number.isInteger(iconId) ||
    iconId <= 0 ||
    !isValidSignalIconId(iconId)
  ) {
    throw new FactoryError(
      FactoryErrorCode.INVALID_ARGUMENT,
      `Unknown signal iconId: ${String(iconId)}.`,
    );
  }
  const validNum = validateFiniteAngle(num, "signal.number");
  session.setBeltSignal(id, iconId, validNum);
}

/** Updates sorter tier `itemId` in place. */
export function setSorterItemId(session: EditSession, id: number, itemId: number): void {
  session.assertOpen();
  requireSlot(session.store, id);
  const valid = requireValidUpgradeItemId(itemId, SORTER_ITEM_IDS, "sorter");
  session.setDenseField(id, "itemId", valid, false);
}

/** Updates sorter cargo `filterId` (`undefined` clears). */
export function setSorterFilterId(
  session: EditSession,
  id: number,
  filterId: number | undefined,
): void {
  session.assertOpen();
  requireSlot(session.store, id);
  if (filterId === undefined) {
    session.setDenseField(id, "filterId", 0, false);
    return;
  }
  if (typeof filterId !== "number" || !Number.isInteger(filterId) || !isValidItemId(filterId)) {
    throw new FactoryError(
      FactoryErrorCode.INVALID_ARGUMENT,
      `Unknown filterId: ${String(filterId)}.`,
    );
  }
  session.setDenseField(id, "filterId", filterId, false);
}

/** Updates production facility tier `itemId` in place (for upgradeable production kinds). */
export function setProductionItemId(session: EditSession, id: number, itemId: number): void {
  session.assertOpen();
  const slot = requireSlot(session.store, id);
  const kindCode = session.store.kind[slot] ?? 0;
  let valid: number;
  if (kindCode === KIND_CODE.AssemblingMachine) {
    valid = requireValidUpgradeItemId(itemId, ASSEMBLER_ITEM_IDS, "assembling machine");
  } else if (kindCode === KIND_CODE.Smelter) {
    valid = requireValidUpgradeItemId(itemId, SMELTER_ITEM_IDS, "smelter");
  } else if (kindCode === KIND_CODE.ChemicalPlant) {
    valid = requireValidUpgradeItemId(itemId, CHEMICAL_ITEM_IDS, "chemical plant");
  } else if (kindCode === KIND_CODE.Lab) {
    valid = requireValidUpgradeItemId(itemId, LAB_ITEM_IDS, "lab");
  } else {
    throw new FactoryError(
      FactoryErrorCode.INVALID_ARGUMENT,
      "Building does not support item tier changes.",
    );
  }
  session.setDenseField(id, "itemId", valid, false);
}

function walkLabStackIds(store: FactoryStore, slot: number): number[] {
  let cursor = slot;
  while ((store.stackBottomSlot[cursor] ?? -1) >= 0) {
    cursor = store.stackBottomSlot[cursor] ?? -1;
  }
  const ids: number[] = [];
  while (cursor >= 0) {
    ids.push(store.buildingId[cursor] ?? 0);
    cursor = store.stackTopSlot[cursor] ?? -1;
  }
  return ids;
}

/** Sets `recipeId` on a `CanProduce` facility (and synchronizes entire `Lab` stack if applicable). */
export function setFacilityRecipeId(
  session: EditSession,
  id: number,
  recipeId: number | undefined,
): void {
  session.assertOpen();
  const store = session.store;
  const slot = requireSlot(store, id);
  const kindCode = store.kind[slot] ?? 0;

  let nextRecipe = 0;
  if (recipeId !== undefined) {
    if (
      typeof recipeId !== "number" ||
      !Number.isInteger(recipeId) ||
      recipeId <= 0 ||
      !isValidRecipeForKind(kindCode, recipeId)
    ) {
      throw new FactoryError(
        FactoryErrorCode.INVALID_ARGUMENT,
        `Invalid recipeId ${String(recipeId)} for building kind ${BUILDING_SPECS[(store.itemId[slot] ?? 0) as BuildingItemId].kind}.`,
      );
    }
    nextRecipe = recipeId;
  }

  const keepForceAcc = nextRecipe !== 0 && checkRecipeExtraProducts(nextRecipe);

  if (kindCode === KIND_CODE.Lab) {
    const stackIds = walkLabStackIds(store, slot);
    for (const layerId of stackIds) {
      const layerSlot = requireSlot(store, layerId);
      let nextFlags = store.flags[layerSlot] ?? 0;
      if (nextRecipe !== 0) {
        nextFlags &= ~BUILDING_FLAGS.RESEARCH_MODE;
      }
      if (!keepForceAcc) {
        nextFlags &= ~BUILDING_FLAGS.FORCE_ACCELERATION;
      }
      session.setDenseField(layerId, "recipeId", nextRecipe, false);
      session.setDenseField(layerId, "flags", nextFlags, false);
    }
    return;
  }

  session.setDenseField(id, "recipeId", nextRecipe, false);
  if (!keepForceAcc) {
    const curFlags = store.flags[slot] ?? 0;
    if ((curFlags & BUILDING_FLAGS.FORCE_ACCELERATION) !== 0) {
      session.setDenseField(id, "flags", curFlags & ~BUILDING_FLAGS.FORCE_ACCELERATION, false);
    }
  }
}

/** Sets `forceAcceleration` on a `CanProduce` facility, clearing to `false` if unsupported. */
export function setFacilityForceAcceleration(
  session: EditSession,
  id: number,
  forceAcceleration: boolean,
): void {
  session.assertOpen();
  const store = session.store;
  const slot = requireSlot(store, id);
  if (typeof forceAcceleration !== "boolean") {
    throw new FactoryError(
      FactoryErrorCode.INVALID_ARGUMENT,
      "forceAcceleration must be a boolean.",
    );
  }
  const kindCode = store.kind[slot] ?? 0;
  const recipeId = store.recipeId[slot] ?? 0;
  const effective = forceAcceleration && recipeId !== 0 && checkRecipeExtraProducts(recipeId);

  if (kindCode === KIND_CODE.Lab) {
    const isResearch = ((store.flags[slot] ?? 0) & BUILDING_FLAGS.RESEARCH_MODE) !== 0;
    const effectiveLab = effective && !isResearch;
    const stackIds = walkLabStackIds(store, slot);
    for (const layerId of stackIds) {
      const layerSlot = requireSlot(store, layerId);
      const curFlags = store.flags[layerSlot] ?? 0;
      const nextFlags = effectiveLab
        ? curFlags | BUILDING_FLAGS.FORCE_ACCELERATION
        : curFlags & ~BUILDING_FLAGS.FORCE_ACCELERATION;
      session.setDenseField(layerId, "flags", nextFlags, false);
    }
    return;
  }

  const curFlags = store.flags[slot] ?? 0;
  const nextFlags = effective
    ? curFlags | BUILDING_FLAGS.FORCE_ACCELERATION
    : curFlags & ~BUILDING_FLAGS.FORCE_ACCELERATION;
  session.setDenseField(id, "flags", nextFlags, false);
}

/** Sets `researchMode` across an entire `Lab` stack (`true` clears `recipeId` and `forceAcceleration`). */
export function setLabResearchMode(session: EditSession, id: number, researchMode: boolean): void {
  session.assertOpen();
  const store = session.store;
  const slot = requireSlot(store, id);
  if (typeof researchMode !== "boolean") {
    throw new FactoryError(FactoryErrorCode.INVALID_ARGUMENT, "researchMode must be a boolean.");
  }
  if ((store.kind[slot] ?? 0) !== KIND_CODE.Lab) {
    throw new FactoryError(FactoryErrorCode.INVALID_ARGUMENT, "Building is not a lab.");
  }
  const stackIds = walkLabStackIds(store, slot);
  for (const layerId of stackIds) {
    const layerSlot = requireSlot(store, layerId);
    const curFlags = store.flags[layerSlot] ?? 0;
    if (researchMode) {
      session.setDenseField(layerId, "recipeId", 0, false);
      session.setDenseField(
        layerId,
        "flags",
        (curFlags & ~BUILDING_FLAGS.FORCE_ACCELERATION) | BUILDING_FLAGS.RESEARCH_MODE,
        false,
      );
    } else {
      session.setDenseField(layerId, "flags", curFlags & ~BUILDING_FLAGS.RESEARCH_MODE, false);
    }
  }
}

/** Updates `StorageTank` `inputEnabled` flag. */
export function setTankInputEnabled(session: EditSession, id: number, enabled: boolean): void {
  session.assertOpen();
  const slot = requireSlot(session.store, id);
  if (typeof enabled !== "boolean") {
    throw new FactoryError(FactoryErrorCode.INVALID_ARGUMENT, "inputEnabled must be a boolean.");
  }
  const cur = session.store.flags[slot] ?? 0;
  const next = enabled
    ? cur | BUILDING_FLAGS.TANK_INPUT_ENABLED
    : cur & ~BUILDING_FLAGS.TANK_INPUT_ENABLED;
  session.setDenseField(id, "flags", next, false);
}

/** Updates `StorageTank` `outputEnabled` flag. */
export function setTankOutputEnabled(session: EditSession, id: number, enabled: boolean): void {
  session.assertOpen();
  const slot = requireSlot(session.store, id);
  if (typeof enabled !== "boolean") {
    throw new FactoryError(FactoryErrorCode.INVALID_ARGUMENT, "outputEnabled must be a boolean.");
  }
  const cur = session.store.flags[slot] ?? 0;
  const next = enabled
    ? cur | BUILDING_FLAGS.TANK_OUTPUT_ENABLED
    : cur & ~BUILDING_FLAGS.TANK_OUTPUT_ENABLED;
  session.setDenseField(id, "flags", next, false);
}

/** Updates `CanStore` `bannedCount` (`0..30` or `0..60`). */
export function setDepotBannedCount(session: EditSession, id: number, count: number): void {
  session.assertOpen();
  requireSlot(session.store, id);
  if (typeof count !== "number") {
    throw new FactoryError(FactoryErrorCode.INVALID_ARGUMENT, "bannedCount must be an integer.");
  }
  session.setDepotBannedCount(id, count);
}

/** Updates an individual `CanStore` cell filter (`filterId = undefined` clears). */
export function setDepotCellFilter(
  session: EditSession,
  id: number,
  index: number,
  filterId: number | undefined,
): void {
  session.assertOpen();
  requireSlot(session.store, id);
  if (typeof index !== "number") {
    throw new FactoryError(FactoryErrorCode.INVALID_ARGUMENT, "Cell index must be an integer.");
  }
  if (filterId !== undefined) {
    if (typeof filterId !== "number" || !Number.isInteger(filterId) || !isValidItemId(filterId)) {
      throw new FactoryError(
        FactoryErrorCode.INVALID_ARGUMENT,
        `Unknown item filterId: ${String(filterId)}.`,
      );
    }
  }
  session.setDepotCellFilter(id, index, filterId ?? 0);
}

// ============================================================================
// TrafficMonitor readers & validators
// ============================================================================

export function readMonitorTargetItemsPerMinute(store: FactoryStore, mIdx: number): number {
  const bytes = store.monitorPool.targetCargoBytes[mIdx] ?? 0;
  const periodTicks = store.monitorPool.periodTicks[mIdx] ?? 360;
  const targetCargoCount = Math.fround(bytes / MONITOR_TENTHS_PER_UNIT);
  return Math.fround(Math.fround(targetCargoCount * (MONITOR_TICKS_PER_SECOND * 60)) / periodTicks);
}

export function readMonitorPeriodSeconds(store: FactoryStore, mIdx: number): number {
  const periodTicks = store.monitorPool.periodTicks[mIdx] ?? 360;
  return Math.fround(Math.round((periodTicks / MONITOR_TICKS_PER_SECOND) * 100) / 100);
}

export function readMonitorSoundLengthSeconds(store: FactoryStore, mIdx: number): number {
  const soundLength = store.monitorPool.soundLength[mIdx] ?? 40000;
  return Math.fround(soundLength / MONITOR_SOUND_LENGTH_PER_SECOND);
}

export function readMonitorSoundFalloff(
  store: FactoryStore,
  mIdx: number,
): { readonly innerMeters: number; readonly outerMeters: number } {
  const inner = store.monitorPool.innerFalloff[mIdx] ?? 240;
  const outer = store.monitorPool.outerFalloff[mIdx] ?? 720;
  return Object.freeze({
    innerMeters: Math.fround(inner / MONITOR_TENTHS_PER_UNIT),
    outerMeters: Math.fround(outer / MONITOR_TENTHS_PER_UNIT),
  });
}

function checkIntRange(value: number, min: number, max: number, name: string): number {
  if (typeof value !== "number" || !Number.isInteger(value)) {
    throw new FactoryError(FactoryErrorCode.INVALID_ARGUMENT, `${name} must be an integer.`);
  }
  if (value < min || value > max) {
    throw new FactoryError(
      FactoryErrorCode.OUT_OF_RANGE,
      `${name} (${value}) out of range [${min}..${max}].`,
    );
  }
  return value;
}

export function setMonitorOffset(session: EditSession, id: number, offset: number): void {
  session.assertOpen();
  requireSlot(session.store, id);
  if (typeof offset !== "number" || !Number.isInteger(offset)) {
    throw new FactoryError(FactoryErrorCode.INVALID_ARGUMENT, "offset must be an integer.");
  }
  const clamped = Math.max(-5, Math.min(5, offset));
  session.setMonitorField(id, "offset", clamped);
}

export function setMonitorFilterId(
  session: EditSession,
  id: number,
  filterId: number | undefined,
): void {
  session.assertOpen();
  requireSlot(session.store, id);
  if (filterId === undefined) {
    session.setDenseField(id, "filterId", 0, false);
    return;
  }
  if (typeof filterId !== "number" || !Number.isInteger(filterId) || !isValidItemId(filterId)) {
    throw new FactoryError(
      FactoryErrorCode.INVALID_ARGUMENT,
      `Unknown filterId: ${String(filterId)}.`,
    );
  }
  session.setDenseField(id, "filterId", filterId, false);
}

function encodeMonitorTargetItemsPerMinute(
  targetItemsPerMinute: number,
  periodTicks: number,
): number {
  const maxItemsPerMin = MONITOR_MAX_CARGO_PER_SECOND * 60;
  const targetCargoCount = Math.fround(
    (Math.min(Math.fround(targetItemsPerMinute), maxItemsPerMin) * periodTicks) /
      (MONITOR_TICKS_PER_SECOND * 60),
  );
  const limit = Math.fround(
    (periodTicks / MONITOR_TICKS_PER_SECOND) * MONITOR_MAX_CARGO_PER_SECOND,
  );
  return roundToEven(Math.min(targetCargoCount, limit) * MONITOR_TENTHS_PER_UNIT);
}

export function setMonitorTargetItemsPerMinute(
  session: EditSession,
  id: number,
  value: number,
): void {
  session.assertOpen();
  const slot = requireSlot(session.store, id);
  if (typeof value !== "number") {
    throw new FactoryError(
      FactoryErrorCode.INVALID_ARGUMENT,
      "targetItemsPerMinute must be a number.",
    );
  }
  if (!Number.isFinite(value) || value < 0) {
    throw new FactoryError(
      FactoryErrorCode.OUT_OF_RANGE,
      `targetItemsPerMinute (${value}) must be finite and >= 0.`,
    );
  }
  const mIdx = session.store.sparseIndex[slot] ?? -1;
  const periodTicks = mIdx >= 0 ? (session.store.monitorPool.periodTicks[mIdx] ?? 360) : 360;
  const bytes = encodeMonitorTargetItemsPerMinute(value, periodTicks);
  session.setMonitorField(id, "targetCargoBytes", bytes);
}

export function setMonitorPeriodSeconds(session: EditSession, id: number, seconds: number): void {
  session.assertOpen();
  const slot = requireSlot(session.store, id);
  if (typeof seconds !== "number") {
    throw new FactoryError(FactoryErrorCode.INVALID_ARGUMENT, "periodSeconds must be a number.");
  }
  if (!Number.isFinite(seconds) || seconds < 1 || seconds > MONITOR_MAX_PERIOD_SECONDS) {
    throw new FactoryError(
      FactoryErrorCode.OUT_OF_RANGE,
      `periodSeconds (${seconds}) out of range [1..${MONITOR_MAX_PERIOD_SECONDS}].`,
    );
  }
  const mIdx = session.store.sparseIndex[slot] ?? -1;
  const currentRate = mIdx >= 0 ? readMonitorTargetItemsPerMinute(session.store, mIdx) : 0;
  const nextTicks = roundToEven(Math.fround(seconds) * MONITOR_TICKS_PER_SECOND);
  const nextBytes = encodeMonitorTargetItemsPerMinute(currentRate, nextTicks);
  session.setMonitorField(id, "periodTicks", nextTicks);
  session.setMonitorField(id, "targetCargoBytes", nextBytes);
}

export function setMonitorComparison(session: EditSession, id: number, comparison: number): void {
  session.assertOpen();
  requireSlot(session.store, id);
  session.setMonitorField(id, "comparison", checkIntRange(comparison, 0, 5, "comparison"));
}

export function setMonitorWarningTrigger(session: EditSession, id: number, trigger: number): void {
  session.assertOpen();
  requireSlot(session.store, id);
  session.setMonitorField(id, "warningTrigger", checkIntRange(trigger, 0, 6, "warningTrigger"));
}

export function setMonitorSpeakerTrigger(session: EditSession, id: number, trigger: number): void {
  session.assertOpen();
  requireSlot(session.store, id);
  session.setMonitorField(id, "speakerTrigger", checkIntRange(trigger, 0, 6, "speakerTrigger"));
}

export function setMonitorPassColor(session: EditSession, id: number, color: number): void {
  session.assertOpen();
  requireSlot(session.store, id);
  session.setMonitorField(id, "passColor", checkIntRange(color, 0, 255, "passColor"));
}

export function setMonitorFailColor(session: EditSession, id: number, color: number): void {
  session.assertOpen();
  requireSlot(session.store, id);
  session.setMonitorField(id, "failColor", checkIntRange(color, 0, 255, "failColor"));
}

export function setMonitorToneId(session: EditSession, id: number, toneId: number): void {
  session.assertOpen();
  requireSlot(session.store, id);
  if (typeof toneId !== "number" || !Number.isInteger(toneId) || !isValidToneId(toneId)) {
    throw new FactoryError(FactoryErrorCode.INVALID_ARGUMENT, `Unknown toneId: ${String(toneId)}.`);
  }
  session.setMonitorField(id, "toneId", toneId);
}

export function setMonitorVolume(session: EditSession, id: number, volume: number): void {
  session.assertOpen();
  requireSlot(session.store, id);
  session.setMonitorField(id, "volume", checkIntRange(volume, 0, 100, "volume"));
}

export function setMonitorSoundPitch(session: EditSession, id: number, soundPitch: number): void {
  session.assertOpen();
  requireSlot(session.store, id);
  session.setMonitorField(id, "soundPitch", checkIntRange(soundPitch, 1, 109, "soundPitch"));
}

export function setMonitorRepeatSound(
  session: EditSession,
  id: number,
  repeatSound: boolean,
): void {
  session.assertOpen();
  requireSlot(session.store, id);
  if (typeof repeatSound !== "boolean") {
    throw new FactoryError(FactoryErrorCode.INVALID_ARGUMENT, "repeatSound must be a boolean.");
  }
  session.setMonitorField(id, "repeatSound", repeatSound ? 1 : 0);
}

export function setMonitorSoundLengthSeconds(
  session: EditSession,
  id: number,
  seconds: number,
): void {
  session.assertOpen();
  requireSlot(session.store, id);
  if (typeof seconds !== "number") {
    throw new FactoryError(
      FactoryErrorCode.INVALID_ARGUMENT,
      "soundLengthSeconds must be a number.",
    );
  }
  const nativeLength = roundToEven(seconds * MONITOR_SOUND_LENGTH_PER_SECOND);
  if (!Number.isFinite(seconds) || seconds < 0 || nativeLength > INT32_MAX) {
    throw new FactoryError(
      FactoryErrorCode.OUT_OF_RANGE,
      `soundLengthSeconds (${seconds}) out of range.`,
    );
  }
  session.setMonitorField(id, "soundLength", nativeLength <= 1 ? 0 : nativeLength);
}

export function setMonitorWarningIconId(
  session: EditSession,
  id: number,
  iconId: number | undefined,
): void {
  session.assertOpen();
  requireSlot(session.store, id);
  if (iconId === undefined) {
    session.setMonitorField(id, "warningIconId", 0);
    return;
  }
  if (
    typeof iconId !== "number" ||
    !Number.isInteger(iconId) ||
    iconId <= 0 ||
    !isValidSignalIconId(iconId)
  ) {
    throw new FactoryError(
      FactoryErrorCode.INVALID_ARGUMENT,
      `Unknown warningIconId: ${String(iconId)}.`,
    );
  }
  session.setMonitorField(id, "warningIconId", iconId);
}

export function setMonitorSoundFalloff(
  session: EditSession,
  id: number,
  falloff: { readonly innerMeters: number; readonly outerMeters: number },
): void {
  session.assertOpen();
  requireSlot(session.store, id);
  if (falloff === null || typeof falloff !== "object") {
    throw new FactoryError(
      FactoryErrorCode.INVALID_ARGUMENT,
      "soundFalloff must be a TrafficMonitorSoundFalloff object.",
    );
  }
  const { innerMeters, outerMeters } = falloff;
  if (typeof innerMeters !== "number" || typeof outerMeters !== "number") {
    throw new FactoryError(
      FactoryErrorCode.INVALID_ARGUMENT,
      "soundFalloff innerMeters and outerMeters must be numbers.",
    );
  }
  if (
    !Number.isFinite(innerMeters) ||
    !Number.isFinite(outerMeters) ||
    innerMeters < 0 ||
    innerMeters > outerMeters ||
    outerMeters > MONITOR_MAX_FALLOFF_METERS
  ) {
    throw new FactoryError(
      FactoryErrorCode.OUT_OF_RANGE,
      `soundFalloff (${innerMeters}, ${outerMeters}) must satisfy 0 <= innerMeters <= outerMeters <= ${MONITOR_MAX_FALLOFF_METERS}.`,
    );
  }
  const innerTenths = roundToEven(Math.fround(innerMeters) * MONITOR_TENTHS_PER_UNIT);
  const outerTenths = roundToEven(Math.fround(outerMeters) * MONITOR_TENTHS_PER_UNIT);
  session.setMonitorField(id, "innerFalloff", innerTenths);
  session.setMonitorField(id, "outerFalloff", outerTenths);
}

export function setMonitorSandboxMode(session: EditSession, id: number, mode: number): void {
  session.assertOpen();
  requireSlot(session.store, id);
  session.setMonitorField(id, "sandboxMode", checkIntRange(mode, 0, 2, "sandboxMode"));
}

export function setMonitorDigitalSignalChannel(
  session: EditSession,
  id: number,
  channel: number,
): void {
  session.assertOpen();
  requireSlot(session.store, id);
  session.setMonitorField(
    id,
    "digitalSignalChannel",
    checkIntRange(channel, 0, 999, "digitalSignalChannel"),
  );
}
