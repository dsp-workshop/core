/**
 * Domain validators and setters for mutable building configuration properties.
 *
 * Design intent:
 * - Separates DSP domain validation from `EditSession` storage primitives so every draft setter
 *   in `facade/draft.ts` validates types, enum ranges, catalog membership, and cross-field coupling
 *   before writing to `EditSession`.
 * - Cross-building & cross-field invariants enforced here:
 *   - Stacked `Lab` synchronization: changing `recipeId`, `forceAcceleration`, or `researchMode`
 *     on any layer walks and updates the entire vertical Lab stack atomically.
 *   - Extra-product coupling: `forceAcceleration` is cleared whenever a recipe is removed or
 *     does not support extra products (`!recipe.productive`).
 *   - `TrafficMonitor` rate/period quantization uses banker's rounding (`roundToEven`) to match
 *     C# `Math.Round` / DSP's native fixed-point tick representation (`targetCargoBytes` in
 *     tenths of items per `periodTicks`).
 *   - Logistics stations, depots, turrets, battle bases, and holo beacons clamp or reject
 *     out-of-range settings with `INVALID_ARGUMENT` / `OUT_OF_RANGE` matching DSP's UI limits.
 */
import { BUILDING_SPECS, type BuildingItemId, ItemId, RECIPES, type RecipeId } from "../catalog.js";
import type { EditSession } from "../engine/edit-patch.js";
import { FactoryError, FactoryErrorCode } from "../engine/error.js";
import {
  BATTLE_BASE_DEFAULT_DRONE_MASK,
  BATTLE_BASE_DRONE_SLOT_COUNT,
  BUILDING_FLAGS,
  encodeBattleBaseDroneId,
  type FactoryStore,
  HOLO_BEACON_MAX_COMMENT_COLOR,
  HOLO_BEACON_MAX_COMMENT_LENGTH,
  isTurretKindCode,
  isValidItemId,
  isValidRecipeForKind,
  isValidSignalIconId,
  isValidToneId,
  KIND_CODE,
  PORT_DIR,
  requireSlot,
  STATION_PORT_STRIDE,
  STATION_STORAGE_STRIDE,
} from "../engine/factory-store.js";
import { validateFiniteAngle } from "../math/vec3.js";

const MONITOR_TICKS_PER_SECOND = 60;
const MONITOR_MAX_PERIOD_SECONDS = 60;
const MONITOR_MAX_CARGO_PER_SECOND = 120;
const MONITOR_TENTHS_PER_UNIT = 10;
const MONITOR_SOUND_LENGTH_PER_SECOND = 10000;
const MONITOR_MAX_FALLOFF_METERS = 400;
const INT32_MAX = 0x7fffffff;

/**
 * IEEE-754 round-half-to-even matching .NET's `Math.Round(double)` used by DSP when quantizing
 * monitor cargo rates, period ticks, sound lengths, and falloff distances into integer parameters.
 */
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
    // Unknown itemIds throw UNSUPPORTED_BUILDING; known buildings of the wrong family throw INVALID_ARGUMENT.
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
  // Changing itemId automatically sets dirtyDiagnostic inside EditSession (e.g. belt tier affects BELT_OVERLAP).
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

/** Updates `CanGridStore` `bannedCount` (`0..30` or `0..60`). */
export function setDepotBannedCount(session: EditSession, id: number, count: number): void {
  session.assertOpen();
  requireSlot(session.store, id);
  if (typeof count !== "number" || !Number.isInteger(count)) {
    throw new FactoryError(FactoryErrorCode.INVALID_ARGUMENT, "bannedCount must be an integer.");
  }
  session.setDepotBannedCount(id, count);
}

/** Updates an individual `CanGridStore` cell filter (`filterId = undefined` clears). */
export function setDepotCellFilter(
  session: EditSession,
  id: number,
  index: number,
  filterId: number | undefined,
): void {
  session.assertOpen();
  requireSlot(session.store, id);
  if (typeof index !== "number" || !Number.isInteger(index)) {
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
): { readonly inner: number; readonly outer: number } {
  const inner = store.monitorPool.innerFalloff[mIdx] ?? 240;
  const outer = store.monitorPool.outerFalloff[mIdx] ?? 720;
  return Object.freeze({
    inner: Math.fround(inner / MONITOR_TENTHS_PER_UNIT),
    outer: Math.fround(outer / MONITOR_TENTHS_PER_UNIT),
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
  // Intentionally clamp monitor probe offset to DSP's native [-5, 5] belt-node range instead of throwing.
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
    throw new FactoryError(FactoryErrorCode.INVALID_ARGUMENT, "targetRate must be a number.");
  }
  if (!Number.isFinite(value) || value < 0) {
    throw new FactoryError(
      FactoryErrorCode.OUT_OF_RANGE,
      `targetRate (${value}) must be finite and >= 0.`,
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
    throw new FactoryError(FactoryErrorCode.INVALID_ARGUMENT, "period must be a number.");
  }
  if (!Number.isFinite(seconds) || seconds < 1 || seconds > MONITOR_MAX_PERIOD_SECONDS) {
    throw new FactoryError(
      FactoryErrorCode.OUT_OF_RANGE,
      `period (${seconds}) out of range [1..${MONITOR_MAX_PERIOD_SECONDS}].`,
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
    throw new FactoryError(FactoryErrorCode.INVALID_ARGUMENT, "soundLength must be a number.");
  }
  const nativeLength = roundToEven(seconds * MONITOR_SOUND_LENGTH_PER_SECOND);
  if (!Number.isFinite(seconds) || seconds < 0 || nativeLength > INT32_MAX) {
    throw new FactoryError(FactoryErrorCode.OUT_OF_RANGE, `soundLength (${seconds}) out of range.`);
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
  falloff: { readonly inner: number; readonly outer: number },
): void {
  session.assertOpen();
  requireSlot(session.store, id);
  if (falloff === null || typeof falloff !== "object") {
    throw new FactoryError(
      FactoryErrorCode.INVALID_ARGUMENT,
      "soundFalloff must be a TrafficMonitorSoundFalloff object.",
    );
  }
  const { inner, outer } = falloff;
  if (typeof inner !== "number" || typeof outer !== "number") {
    throw new FactoryError(
      FactoryErrorCode.INVALID_ARGUMENT,
      "soundFalloff inner and outer must be numbers.",
    );
  }
  if (
    !Number.isFinite(inner) ||
    !Number.isFinite(outer) ||
    inner < 0 ||
    inner > outer ||
    outer > MONITOR_MAX_FALLOFF_METERS
  ) {
    throw new FactoryError(
      FactoryErrorCode.OUT_OF_RANGE,
      `soundFalloff (${inner}, ${outer}) must satisfy 0 <= inner <= outer <= ${MONITOR_MAX_FALLOFF_METERS}.`,
    );
  }
  const innerTenths = roundToEven(Math.fround(inner) * MONITOR_TENTHS_PER_UNIT);
  const outerTenths = roundToEven(Math.fround(outer) * MONITOR_TENTHS_PER_UNIT);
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

// ============================================================================
// LogisticsStation validators
// ============================================================================

function requireStationContext(
  session: EditSession,
  id: number,
  requireInterstellar = false,
): { readonly slot: number; readonly stIdx: number; readonly isInterstellar: boolean } {
  session.assertOpen();
  const store = session.store;
  const slot = requireSlot(store, id);
  const kindCode = store.kind[slot] ?? 0;
  const isInterstellar = kindCode === KIND_CODE.InterstellarLogisticsStation;
  if (!isInterstellar && kindCode !== KIND_CODE.PlanetaryLogisticsStation) {
    throw new FactoryError(
      FactoryErrorCode.INVALID_ARGUMENT,
      "Building is not a logistics station.",
    );
  }
  if (requireInterstellar && !isInterstellar) {
    throw new FactoryError(
      FactoryErrorCode.INVALID_ARGUMENT,
      "Operation requires an interstellar logistics station.",
    );
  }
  const stIdx = store.sparseIndex[slot] ?? -1;
  if (stIdx < 0) {
    throw new FactoryError(FactoryErrorCode.INVALID_STATE, "Station state missing.");
  }
  return { slot, stIdx, isInterstellar };
}

function checkFiniteRange(value: number, min: number, max: number, name: string): number {
  if (typeof value !== "number") {
    throw new FactoryError(FactoryErrorCode.INVALID_ARGUMENT, `${name} must be a number.`);
  }
  // Widen bounds to include float32 representations so reading back a stored float32 value and
  // writing it again never triggers a spurious OUT_OF_RANGE error.
  const minBound = Math.min(min, Math.fround(min));
  const maxBound = Math.max(max, Math.fround(max));
  if (!Number.isFinite(value) || value < minBound || value > maxBound) {
    throw new FactoryError(
      FactoryErrorCode.OUT_OF_RANGE,
      `${name} (${value}) out of range [${min}..${max}].`,
    );
  }
  return Math.fround(value);
}

function checkBoolean(value: boolean, name: string): number {
  if (typeof value !== "boolean") {
    throw new FactoryError(FactoryErrorCode.INVALID_ARGUMENT, `${name} must be a boolean.`);
  }
  return value ? 1 : 0;
}

export function setStationMaxChargePower(session: EditSession, id: number, mw: number): void {
  const { isInterstellar } = requireStationContext(session, id);
  const min = isInterstellar ? 30 : 6;
  const max = isInterstellar ? 300 : 60;
  session.setStationScalar(id, "maxChargePower", checkFiniteRange(mw, min, max, "maxChargePower"));
}

export function setStationOutputStackSize(
  session: EditSession,
  id: number,
  count: number | undefined,
): void {
  requireStationContext(session, id);
  if (count === undefined) {
    session.setStationScalar(id, "outputStackSize", 0);
    return;
  }
  session.setStationScalar(id, "outputStackSize", checkIntRange(count, 1, 4, "outputStackSize"));
}

export function setStationDroneRange(session: EditSession, id: number, degrees: number): void {
  requireStationContext(session, id);
  session.setStationScalar(id, "droneRange", checkFiniteRange(degrees, 1, 180, "droneRange"));
}

export function setStationMinDroneLoad(session: EditSession, id: number, pct: number): void {
  requireStationContext(session, id);
  session.setStationScalar(id, "minDroneLoad", checkIntRange(pct, 1, 100, "minDroneLoad"));
}

export function setStationDroneAutoReplenish(
  session: EditSession,
  id: number,
  enabled: boolean,
): void {
  requireStationContext(session, id);
  session.setStationScalar(id, "droneAutoReplenish", checkBoolean(enabled, "droneAutoReplenish"));
}

export function setStationVesselRange(
  session: EditSession,
  id: number,
  lightYears: number | undefined,
): void {
  requireStationContext(session, id, true);
  if (lightYears === undefined) {
    session.setStationScalar(id, "vesselRange", 0);
    return;
  }
  session.setStationScalar(id, "vesselRange", checkFiniteRange(lightYears, 1, 60, "vesselRange"));
}

export function setStationIncludeOrbitalCollector(
  session: EditSession,
  id: number,
  enabled: boolean,
): void {
  requireStationContext(session, id, true);
  session.setStationScalar(
    id,
    "includeOrbitalCollector",
    checkBoolean(enabled, "includeOrbitalCollector"),
  );
}

export function setStationWarpDistance(session: EditSession, id: number, au: number): void {
  requireStationContext(session, id, true);
  session.setStationScalar(id, "warpDistance", checkFiniteRange(au, 0.2, 60, "warpDistance"));
}

export function setStationWarperRequired(
  session: EditSession,
  id: number,
  required: boolean,
): void {
  requireStationContext(session, id, true);
  session.setStationScalar(id, "warperRequired", checkBoolean(required, "warperRequired"));
}

export function setStationMinVesselLoad(session: EditSession, id: number, pct: number): void {
  requireStationContext(session, id, true);
  session.setStationScalar(id, "minVesselLoad", checkIntRange(pct, 1, 100, "minVesselLoad"));
}

export function setStationVesselAutoReplenish(
  session: EditSession,
  id: number,
  enabled: boolean,
): void {
  requireStationContext(session, id, true);
  session.setStationScalar(id, "vesselAutoReplenish", checkBoolean(enabled, "vesselAutoReplenish"));
}

export function setStationStoreItemId(
  session: EditSession,
  id: number,
  storeIndex: number,
  itemId: number | undefined,
): void {
  const { stIdx, isInterstellar } = requireStationContext(session, id);
  const stp = session.store.stationPool;
  const count = stp.storageCount[stIdx] ?? (isInterstellar ? 5 : 4);
  checkIntRange(storeIndex, 0, count - 1, "storage index");

  const base5 = stIdx * STATION_STORAGE_STRIDE;
  const off = base5 + storeIndex;
  const prevItemId = stp.storeItemId[off] ?? 0;

  if (itemId === undefined) {
    session.setStationStore(id, storeIndex, {
      itemId: 0,
      maxCount: 0,
      sandboxMode: 0,
      sandboxProliferator: 0,
      localMode: 0,
      remoteMode: 0,
    });
    const base12 = stIdx * STATION_PORT_STRIDE;
    for (let p = 0; p < STATION_PORT_STRIDE; p += 1) {
      if ((stp.portBindings[base12 + p] ?? -1) === storeIndex) {
        session.setStationPortBinding(id, p, -1);
      }
    }
    return;
  }

  if (typeof itemId !== "number" || !Number.isInteger(itemId) || !isValidItemId(itemId)) {
    throw new FactoryError(FactoryErrorCode.INVALID_ARGUMENT, `Unknown itemId: ${String(itemId)}.`);
  }
  if (prevItemId === itemId) {
    return;
  }
  for (let i = 0; i < count; i += 1) {
    if (i !== storeIndex && (stp.storeItemId[base5 + i] ?? 0) === itemId) {
      throw new FactoryError(
        FactoryErrorCode.INVALID_STATE,
        `Item ${itemId} is already assigned to storage entry ${i} on this station.`,
      );
    }
  }

  if (prevItemId === 0) {
    session.setStationStore(id, storeIndex, {
      itemId,
      maxCount: isInterstellar ? 10000 : 5000,
      sandboxMode: 0,
      sandboxProliferator: 0,
      localMode: 1,
      remoteMode: isInterstellar ? 1 : 0,
    });
    return;
  }

  session.setStationStore(id, storeIndex, {
    itemId,
    maxCount: stp.storeMaxCount[off] ?? (isInterstellar ? 10000 : 5000),
    sandboxMode: stp.storeSandboxMode[off] ?? 0,
    sandboxProliferator: stp.storeSandboxProliferator[off] ?? 0,
    localMode: stp.localModes[off] ?? 1,
    remoteMode: stp.remoteModes[off] ?? (isInterstellar ? 1 : 0),
  });
}

export function setStationStoreMaxCount(
  session: EditSession,
  id: number,
  storeIndex: number,
  maxCount: number,
): void {
  const { stIdx, isInterstellar } = requireStationContext(session, id);
  const stp = session.store.stationPool;
  const count = stp.storageCount[stIdx] ?? (isInterstellar ? 5 : 4);
  checkIntRange(storeIndex, 0, count - 1, "storage index");

  const off = stIdx * STATION_STORAGE_STRIDE + storeIndex;
  const curItemId = stp.storeItemId[off] ?? 0;
  if (curItemId === 0) {
    throw new FactoryError(
      FactoryErrorCode.INVALID_STATE,
      "Cannot set maxCount on an empty station storage entry.",
    );
  }
  const limit = isInterstellar ? 20000 : 10000;
  const validMax = checkIntRange(maxCount, 0, limit, "maxCount");
  session.setStationStore(id, storeIndex, {
    itemId: curItemId,
    maxCount: validMax,
    sandboxMode: stp.storeSandboxMode[off] ?? 0,
    sandboxProliferator: stp.storeSandboxProliferator[off] ?? 0,
    localMode: stp.localModes[off] ?? 0,
    remoteMode: stp.remoteModes[off] ?? 0,
  });
}

export function setStationStoreSandboxMode(
  session: EditSession,
  id: number,
  storeIndex: number,
  mode: number,
): void {
  const { stIdx, isInterstellar } = requireStationContext(session, id);
  const stp = session.store.stationPool;
  const count = stp.storageCount[stIdx] ?? (isInterstellar ? 5 : 4);
  checkIntRange(storeIndex, 0, count - 1, "storage index");

  const off = stIdx * STATION_STORAGE_STRIDE + storeIndex;
  const curItemId = stp.storeItemId[off] ?? 0;
  if (curItemId === 0) {
    throw new FactoryError(
      FactoryErrorCode.INVALID_STATE,
      "Cannot set sandboxMode on an empty station storage entry.",
    );
  }
  const validMode = checkIntRange(mode, 0, 3, "sandboxMode");
  const nextProlif =
    validMode === 1 || validMode === 2 ? (stp.storeSandboxProliferator[off] ?? 0) : 0;
  session.setStationStore(id, storeIndex, {
    itemId: curItemId,
    maxCount: stp.storeMaxCount[off] ?? 0,
    sandboxMode: validMode,
    sandboxProliferator: nextProlif,
    localMode: stp.localModes[off] ?? 0,
    remoteMode: stp.remoteModes[off] ?? 0,
  });
}

export function setStationStoreSandboxProliferator(
  session: EditSession,
  id: number,
  storeIndex: number,
  value: number,
): void {
  const { stIdx, isInterstellar } = requireStationContext(session, id);
  const stp = session.store.stationPool;
  const count = stp.storageCount[stIdx] ?? (isInterstellar ? 5 : 4);
  checkIntRange(storeIndex, 0, count - 1, "storage index");

  const off = stIdx * STATION_STORAGE_STRIDE + storeIndex;
  const curItemId = stp.storeItemId[off] ?? 0;
  if (curItemId === 0) {
    throw new FactoryError(
      FactoryErrorCode.INVALID_STATE,
      "Cannot set sandboxProliferator on an empty station storage entry.",
    );
  }
  const curMode = stp.storeSandboxMode[off] ?? 0;
  if (curMode !== 1 && curMode !== 2) {
    throw new FactoryError(
      FactoryErrorCode.INVALID_STATE,
      "sandboxProliferator requires sandboxMode KeepFull or KeepHalf.",
    );
  }
  const validVal = checkFiniteRange(value, 0, 4, "sandboxProliferator");
  session.setStationStore(id, storeIndex, {
    itemId: curItemId,
    maxCount: stp.storeMaxCount[off] ?? 0,
    sandboxMode: curMode,
    sandboxProliferator: validVal,
    localMode: stp.localModes[off] ?? 0,
    remoteMode: stp.remoteModes[off] ?? 0,
  });
}

export function setStationLocalMode(
  session: EditSession,
  id: number,
  storeIndex: number,
  mode: number,
): void {
  const { stIdx, isInterstellar } = requireStationContext(session, id);
  const stp = session.store.stationPool;
  const count = stp.storageCount[stIdx] ?? (isInterstellar ? 5 : 4);
  checkIntRange(storeIndex, 0, count - 1, "localModes index");

  const off = stIdx * STATION_STORAGE_STRIDE + storeIndex;
  const curItemId = stp.storeItemId[off] ?? 0;
  if (curItemId === 0) {
    throw new FactoryError(
      FactoryErrorCode.INVALID_STATE,
      "Cannot set localModes on an empty station storage entry.",
    );
  }
  const validMode = checkIntRange(mode, 0, 2, "localMode");
  session.setStationStore(id, storeIndex, {
    itemId: curItemId,
    maxCount: stp.storeMaxCount[off] ?? 0,
    sandboxMode: stp.storeSandboxMode[off] ?? 0,
    sandboxProliferator: stp.storeSandboxProliferator[off] ?? 0,
    localMode: validMode,
    remoteMode: stp.remoteModes[off] ?? 0,
  });
}

export function setStationRemoteMode(
  session: EditSession,
  id: number,
  storeIndex: number,
  mode: number,
): void {
  const { stIdx } = requireStationContext(session, id, true);
  const stp = session.store.stationPool;
  const count = stp.storageCount[stIdx] ?? 5;
  checkIntRange(storeIndex, 0, count - 1, "remoteModes index");

  const off = stIdx * STATION_STORAGE_STRIDE + storeIndex;
  const curItemId = stp.storeItemId[off] ?? 0;
  if (curItemId === 0) {
    throw new FactoryError(
      FactoryErrorCode.INVALID_STATE,
      "Cannot set remoteModes on an empty station storage entry.",
    );
  }
  const validMode = checkIntRange(mode, 0, 2, "remoteMode");
  session.setStationStore(id, storeIndex, {
    itemId: curItemId,
    maxCount: stp.storeMaxCount[off] ?? 0,
    sandboxMode: stp.storeSandboxMode[off] ?? 0,
    sandboxProliferator: stp.storeSandboxProliferator[off] ?? 0,
    localMode: stp.localModes[off] ?? 0,
    remoteMode: validMode,
  });
}

export function setStationPortBinding(
  session: EditSession,
  id: number,
  portIndex: number,
  binding: number | undefined,
): void {
  const { stIdx, isInterstellar } = requireStationContext(session, id);
  checkIntRange(portIndex, 0, STATION_PORT_STRIDE - 1, "portBindings index");

  if (binding === undefined) {
    session.setStationPortBinding(id, portIndex, -1);
    return;
  }

  // ILS reserves binding slot 5 for the Space Warper buffer (slots 0..4 are normal storages; PLS uses 0..3).
  const maxBinding = isInterstellar ? 5 : 3;
  const validBinding = checkIntRange(binding, 0, maxBinding, "portBinding");
  const stp = session.store.stationPool;
  const dir = stp.portDirs[stIdx * STATION_PORT_STRIDE + portIndex] ?? PORT_DIR.None;
  if (dir === PORT_DIR.Input) {
    throw new FactoryError(
      FactoryErrorCode.INVALID_STATE,
      "Cannot assign an output port binding to a port with a connected input belt.",
    );
  }
  session.setStationPortBinding(id, portIndex, validBinding);
}

// ============================================================================
// Power & Energy Building Validators
// ============================================================================

export function setRayReceiverMode(session: EditSession, id: number, mode: number): void {
  session.assertOpen();
  const store = session.store;
  const slot = requireSlot(store, id);
  if ((store.kind[slot] ?? 0) !== KIND_CODE.RayReceiver) {
    throw new FactoryError(FactoryErrorCode.INVALID_ARGUMENT, "Building is not a ray receiver.");
  }
  if (mode !== 0 && mode !== 1) {
    throw new FactoryError(
      FactoryErrorCode.INVALID_ARGUMENT,
      `Invalid RayReceiverMode: ${String(mode)}.`,
    );
  }
  const current = store.flags[slot] ?? 0;
  const next =
    mode === 1
      ? current | BUILDING_FLAGS.RAY_RECEIVER_PHOTON
      : current & ~BUILDING_FLAGS.RAY_RECEIVER_PHOTON;
  session.setDenseField(id, "flags", next, false);
}

export function setEnergyExchangerMode(session: EditSession, id: number, mode: number): void {
  session.assertOpen();
  const store = session.store;
  const slot = requireSlot(store, id);
  if ((store.kind[slot] ?? 0) !== KIND_CODE.EnergyExchanger) {
    throw new FactoryError(
      FactoryErrorCode.INVALID_ARGUMENT,
      "Building is not an energy exchanger.",
    );
  }
  if (mode !== -1 && mode !== 0 && mode !== 1) {
    throw new FactoryError(
      FactoryErrorCode.INVALID_ARGUMENT,
      `Invalid EnergyExchangerMode: ${String(mode)}.`,
    );
  }
  const cleared =
    (store.flags[slot] ?? 0) &
    ~(BUILDING_FLAGS.EXCHANGER_CHARGE | BUILDING_FLAGS.EXCHANGER_DISCHARGE);
  const next =
    mode === 1
      ? cleared | BUILDING_FLAGS.EXCHANGER_CHARGE
      : mode === -1
        ? cleared | BUILDING_FLAGS.EXCHANGER_DISCHARGE
        : cleared;
  session.setDenseField(id, "flags", next, false);
}

export function setArtificialStarSandboxBoost(
  session: EditSession,
  id: number,
  boost: boolean,
): void {
  session.assertOpen();
  const store = session.store;
  const slot = requireSlot(store, id);
  if ((store.kind[slot] ?? 0) !== KIND_CODE.ArtificialStar) {
    throw new FactoryError(
      FactoryErrorCode.INVALID_ARGUMENT,
      "Building is not an artificial star.",
    );
  }
  if (typeof boost !== "boolean") {
    throw new FactoryError(
      FactoryErrorCode.INVALID_ARGUMENT,
      "sandboxBoost must be a boolean value.",
    );
  }
  const current = store.flags[slot] ?? 0;
  const next = boost
    ? current | BUILDING_FLAGS.SANDBOX_BOOST
    : current & ~BUILDING_FLAGS.SANDBOX_BOOST;
  session.setDenseField(id, "flags", next, false);
}

// ============================================================================
// Extraction & Dyson Sphere Launching Validators
// ============================================================================

function requireAdvancedMinerContext(
  session: EditSession,
  id: number,
): { readonly stIdx: number; readonly off: number } {
  session.assertOpen();
  const store = session.store;
  const slot = requireSlot(store, id);
  if ((store.kind[slot] ?? 0) !== KIND_CODE.AdvancedMiningMachine) {
    throw new FactoryError(
      FactoryErrorCode.INVALID_ARGUMENT,
      "Building is not an advanced mining machine.",
    );
  }
  const stIdx = store.sparseIndex[slot] ?? -1;
  return { stIdx, off: stIdx * STATION_STORAGE_STRIDE };
}

export function setAdvancedMinerMiningSpeed(
  session: EditSession,
  id: number,
  miningSpeed: number,
): void {
  requireAdvancedMinerContext(session, id);
  const valid = checkIntRange(miningSpeed, 100, 300, "miningSpeed");
  session.setStationScalar(id, "miningSpeed", valid);
}

export function setAdvancedMinerOutputStackSize(
  session: EditSession,
  id: number,
  size: number | undefined,
): void {
  requireAdvancedMinerContext(session, id);
  if (size === undefined) {
    session.setStationScalar(id, "outputStackSize", 0);
    return;
  }
  const valid = checkIntRange(size, 1, 4, "outputStackSize");
  session.setStationScalar(id, "outputStackSize", valid);
}

export function setAdvancedMinerLocalMode(session: EditSession, id: number, mode: number): void {
  const { off } = requireAdvancedMinerContext(session, id);
  if (mode !== 0 && mode !== 1) {
    throw new FactoryError(
      FactoryErrorCode.INVALID_ARGUMENT,
      `AdvancedMiningMachine localMode must be Storage (0) or Supply (1), got ${String(mode)}.`,
    );
  }
  const stp = session.store.stationPool;
  session.setStationStore(id, 0, {
    itemId: 0,
    maxCount: stp.storeMaxCount[off] ?? 10000,
    sandboxMode: stp.storeSandboxMode[off] ?? 0,
    sandboxProliferator: stp.storeSandboxProliferator[off] ?? 0,
    localMode: mode,
    remoteMode: 0,
  });
}

export function setAdvancedMinerStoreMaxCount(
  session: EditSession,
  id: number,
  maxCount: number,
): void {
  const { off } = requireAdvancedMinerContext(session, id);
  const valid = checkIntRange(maxCount, 0, 10000, "storage.maxCount");
  const stp = session.store.stationPool;
  session.setStationStore(id, 0, {
    itemId: 0,
    maxCount: valid,
    sandboxMode: stp.storeSandboxMode[off] ?? 0,
    sandboxProliferator: stp.storeSandboxProliferator[off] ?? 0,
    localMode: stp.localModes[off] ?? 1,
    remoteMode: 0,
  });
}

export function setAdvancedMinerStoreSandboxMode(
  session: EditSession,
  id: number,
  mode: number,
): void {
  const { off } = requireAdvancedMinerContext(session, id);
  const valid = checkIntRange(mode, 0, 3, "storage.sandboxMode");
  const stp = session.store.stationPool;
  const keepProlif = valid === 1 || valid === 2;
  session.setStationStore(id, 0, {
    itemId: 0,
    maxCount: stp.storeMaxCount[off] ?? 10000,
    sandboxMode: valid,
    sandboxProliferator: keepProlif ? (stp.storeSandboxProliferator[off] ?? 0) : 0,
    localMode: stp.localModes[off] ?? 1,
    remoteMode: 0,
  });
}

export function setAdvancedMinerStoreSandboxProliferator(
  session: EditSession,
  id: number,
  value: number,
): void {
  const { off } = requireAdvancedMinerContext(session, id);
  const stp = session.store.stationPool;
  const mode = stp.storeSandboxMode[off] ?? 0;
  if (mode !== 1 && mode !== 2) {
    throw new FactoryError(
      FactoryErrorCode.INVALID_STATE,
      "sandboxProliferator requires sandboxMode to be KeepFull or KeepHalf.",
    );
  }
  const valid = checkFiniteRange(value, 0, 4, "storage.sandboxProliferator");
  session.setStationStore(id, 0, {
    itemId: 0,
    maxCount: stp.storeMaxCount[off] ?? 10000,
    sandboxMode: mode,
    sandboxProliferator: valid,
    localMode: stp.localModes[off] ?? 1,
    remoteMode: 0,
  });
}

export function setEjectorOrbitId(
  session: EditSession,
  id: number,
  orbitId: number | undefined,
): void {
  session.assertOpen();
  const store = session.store;
  const slot = requireSlot(store, id);
  if ((store.kind[slot] ?? 0) !== KIND_CODE.EMRailEjector) {
    throw new FactoryError(
      FactoryErrorCode.INVALID_ARGUMENT,
      "Building is not an EM-Rail Ejector.",
    );
  }
  const encoded = orbitId === undefined ? 0 : checkIntRange(orbitId, 1, 20, "orbitId");
  const cleared = (store.flags[slot] ?? 0) & ~BUILDING_FLAGS.EJECTOR_ORBIT_MASK;
  const next =
    cleared | ((encoded << BUILDING_FLAGS.EJECTOR_ORBIT_SHIFT) & BUILDING_FLAGS.EJECTOR_ORBIT_MASK);
  session.setDenseField(id, "flags", next, false);
}

export function setEjectorAutoOrbit(session: EditSession, id: number, autoOrbit: boolean): void {
  session.assertOpen();
  const store = session.store;
  const slot = requireSlot(store, id);
  if ((store.kind[slot] ?? 0) !== KIND_CODE.EMRailEjector) {
    throw new FactoryError(
      FactoryErrorCode.INVALID_ARGUMENT,
      "Building is not an EM-Rail Ejector.",
    );
  }
  if (typeof autoOrbit !== "boolean") {
    throw new FactoryError(FactoryErrorCode.INVALID_ARGUMENT, "autoOrbit must be a boolean value.");
  }
  const current = store.flags[slot] ?? 0;
  const next = autoOrbit
    ? current | BUILDING_FLAGS.AUTO_ORBIT
    : current & ~BUILDING_FLAGS.AUTO_ORBIT;
  session.setDenseField(id, "flags", next, false);
}

export function setEjectorSandboxBoost(session: EditSession, id: number, boost: boolean): void {
  session.assertOpen();
  const store = session.store;
  const slot = requireSlot(store, id);
  if ((store.kind[slot] ?? 0) !== KIND_CODE.EMRailEjector) {
    throw new FactoryError(
      FactoryErrorCode.INVALID_ARGUMENT,
      "Building is not an EM-Rail Ejector.",
    );
  }
  if (typeof boost !== "boolean") {
    throw new FactoryError(
      FactoryErrorCode.INVALID_ARGUMENT,
      "sandboxBoost must be a boolean value.",
    );
  }
  const current = store.flags[slot] ?? 0;
  const next = boost
    ? current | BUILDING_FLAGS.SANDBOX_BOOST
    : current & ~BUILDING_FLAGS.SANDBOX_BOOST;
  session.setDenseField(id, "flags", next, false);
}

export function setSiloSandboxBoost(session: EditSession, id: number, boost: boolean): void {
  session.assertOpen();
  const store = session.store;
  const slot = requireSlot(store, id);
  if ((store.kind[slot] ?? 0) !== KIND_CODE.VerticalLaunchingSilo) {
    throw new FactoryError(
      FactoryErrorCode.INVALID_ARGUMENT,
      "Building is not a vertical launching silo.",
    );
  }
  if (typeof boost !== "boolean") {
    throw new FactoryError(
      FactoryErrorCode.INVALID_ARGUMENT,
      "sandboxBoost must be a boolean value.",
    );
  }
  const current = store.flags[slot] ?? 0;
  const next = boost
    ? current | BUILDING_FLAGS.SANDBOX_BOOST
    : current & ~BUILDING_FLAGS.SANDBOX_BOOST;
  session.setDenseField(id, "flags", next, false);
}

// ============================================================================
// Logistics Distributor Validators
// ============================================================================

function requireDistributorSlot(session: EditSession, id: number): number {
  session.assertOpen();
  const store = session.store;
  const slot = requireSlot(store, id);
  if ((store.kind[slot] ?? 0) !== KIND_CODE.LogisticsDistributor) {
    throw new FactoryError(
      FactoryErrorCode.INVALID_ARGUMENT,
      "Building is not a logistics distributor.",
    );
  }
  return slot;
}

export function setDistributorFilterId(
  session: EditSession,
  id: number,
  filterId: number | undefined,
): void {
  requireDistributorSlot(session, id);
  if (filterId === undefined) {
    session.setDenseField(id, "filterId", 0, false);
    return;
  }
  if (typeof filterId !== "number" || !Number.isInteger(filterId) || !isValidItemId(filterId)) {
    throw new FactoryError(
      FactoryErrorCode.INVALID_ARGUMENT,
      `Unknown item filterId: ${String(filterId)}.`,
    );
  }
  session.setDenseField(id, "filterId", filterId, false);
}

export function setDistributorPlayerMode(session: EditSession, id: number, mode: number): void {
  const slot = requireDistributorSlot(session, id);
  if (mode !== 0 && mode !== 1 && mode !== 2 && mode !== 3) {
    throw new FactoryError(
      FactoryErrorCode.INVALID_ARGUMENT,
      `Invalid PlayerDeliveryMode: ${String(mode)}.`,
    );
  }
  const current = session.store.flags[slot] ?? BUILDING_FLAGS.DIST_DEFAULT_FLAGS;
  let next = (current & ~BUILDING_FLAGS.DIST_PLAYER_MODE_MASK) | mode;
  // recycleAll is mutually exclusive with non-Recycle player modes and non-zero delivery modes.
  if (mode !== 1) {
    next &= ~BUILDING_FLAGS.DIST_RECYCLE_ALL;
  }
  session.setDenseField(id, "flags", next, false);
}

export function setDistributorDeliveryMode(session: EditSession, id: number, mode: number): void {
  const slot = requireDistributorSlot(session, id);
  if (mode !== 0 && mode !== 1 && mode !== 2) {
    throw new FactoryError(
      FactoryErrorCode.INVALID_ARGUMENT,
      `Invalid DistributorDeliveryMode: ${String(mode)}.`,
    );
  }
  const current = session.store.flags[slot] ?? BUILDING_FLAGS.DIST_DEFAULT_FLAGS;
  let next = (current & ~BUILDING_FLAGS.DIST_MODE_MASK) | (mode << BUILDING_FLAGS.DIST_MODE_SHIFT);
  if (mode !== 0) {
    next &= ~BUILDING_FLAGS.DIST_RECYCLE_ALL;
  }
  session.setDenseField(id, "flags", next, false);
}

export function setDistributorRecycleAll(
  session: EditSession,
  id: number,
  recycleAll: boolean,
): void {
  const slot = requireDistributorSlot(session, id);
  if (typeof recycleAll !== "boolean") {
    throw new FactoryError(
      FactoryErrorCode.INVALID_ARGUMENT,
      "recycleAll must be a boolean value.",
    );
  }
  const current = session.store.flags[slot] ?? BUILDING_FLAGS.DIST_DEFAULT_FLAGS;
  if (recycleAll) {
    const playerMode = current & BUILDING_FLAGS.DIST_PLAYER_MODE_MASK;
    if (playerMode !== 1) {
      throw new FactoryError(
        FactoryErrorCode.INVALID_STATE,
        "recycleAll can only be enabled when playerMode is PlayerDeliveryMode.Recycle.",
      );
    }
    const next = (current & ~BUILDING_FLAGS.DIST_MODE_MASK) | BUILDING_FLAGS.DIST_RECYCLE_ALL;
    session.setDenseField(id, "flags", next, false);
    return;
  }
  session.setDenseField(id, "flags", current & ~BUILDING_FLAGS.DIST_RECYCLE_ALL, false);
}

export function setDistributorBotAutoReplenish(
  session: EditSession,
  id: number,
  enabled: boolean,
): void {
  const slot = requireDistributorSlot(session, id);
  if (typeof enabled !== "boolean") {
    throw new FactoryError(
      FactoryErrorCode.INVALID_ARGUMENT,
      "botAutoReplenish must be a boolean value.",
    );
  }
  const current = session.store.flags[slot] ?? BUILDING_FLAGS.DIST_DEFAULT_FLAGS;
  const next = enabled
    ? current | BUILDING_FLAGS.DIST_BOT_AUTO_REPLENISH
    : current & ~BUILDING_FLAGS.DIST_BOT_AUTO_REPLENISH;
  session.setDenseField(id, "flags", next, false);
}

export function setDistributorMaxChargePower(session: EditSession, id: number, mw: number): void {
  const slot = requireDistributorSlot(session, id);
  const rounded = checkFiniteRange(mw, 0.9, 9, "maxChargePower");
  const watts = Math.max(900_000, Math.min(9_000_000, Math.round(rounded * 1_000_000)));
  const current = session.store.flags[slot] ?? BUILDING_FLAGS.DIST_DEFAULT_FLAGS;
  // 0x3f preserves the lower 6 mode/toggle bits before packing power watts into the upper bits.
  const next = (current & 0x3f) | (watts << BUILDING_FLAGS.DIST_POWER_WATTS_SHIFT);
  session.setDenseField(id, "flags", next, false);
}

// ============================================================================
// Turret validators
// ============================================================================

function requireTurretSlot(session: EditSession, id: number): number {
  session.assertOpen();
  const slot = requireSlot(session.store, id);
  if (!isTurretKindCode(session.store.kind[slot] ?? 0)) {
    throw new FactoryError(FactoryErrorCode.INVALID_ARGUMENT, "Building is not a turret.");
  }
  return slot;
}

export function setTurretGroup(session: EditSession, id: number, group: number | undefined): void {
  const slot = requireTurretSlot(session, id);
  let encoded = 0;
  if (group !== undefined) {
    if (typeof group !== "number" || !Number.isInteger(group)) {
      throw new FactoryError(
        FactoryErrorCode.INVALID_ARGUMENT,
        `Turret group must be an integer, got ${String(group)}.`,
      );
    }
    if (group < 1 || group > 5) {
      throw new FactoryError(
        FactoryErrorCode.OUT_OF_RANGE,
        `Turret group ${String(group)} out of range [1..5].`,
      );
    }
    encoded = group;
  }
  const current = session.store.flags[slot] ?? 0;
  const next =
    (current & ~BUILDING_FLAGS.TURRET_GROUP_MASK) | (encoded << BUILDING_FLAGS.TURRET_GROUP_SHIFT);
  session.setDenseField(id, "flags", next, false);
}

export function setTurretLayerPriority(
  session: EditSession,
  id: number,
  layerIndex: 0 | 1 | 2 | 3,
  priority: number,
): void {
  const slot = requireTurretSlot(session, id);
  const itemId = (session.store.itemId[slot] ?? 0) as BuildingItemId;
  const caps = BUILDING_SPECS[itemId].turretVSCaps;
  const shift = layerIndex * 2;
  const mask = 0x3 << shift;
  if ((caps & mask) === 0) {
    throw new FactoryError(
      FactoryErrorCode.INVALID_ARGUMENT,
      `Turret ${BUILDING_SPECS[itemId].kind} does not support targeting altitude layer ${layerIndex}.`,
    );
  }
  if (priority !== 0 && priority !== 1 && priority !== 2 && priority !== 3) {
    throw new FactoryError(
      FactoryErrorCode.INVALID_ARGUMENT,
      `Invalid TurretTargetPriority: ${String(priority)}.`,
    );
  }
  const current = session.store.flags[slot] ?? 0;
  const next = (current & ~mask) | (priority << shift);
  session.setDenseField(id, "flags", next, false);
}

export function setJammerPhaseShift(session: EditSession, id: number, seconds: number): void {
  session.assertOpen();
  const slot = requireSlot(session.store, id);
  if ((session.store.kind[slot] ?? 0) !== KIND_CODE.JammerTower) {
    throw new FactoryError(FactoryErrorCode.INVALID_ARGUMENT, "Building is not a jammer tower.");
  }
  const checked = checkFiniteRange(seconds, 0, 5, "phaseShift");
  // Quantize to 0.1 s (6-tick) steps matching DSP's jammer phase-shift slider at 60 ticks/s.
  const ticks = Math.max(0, Math.min(300, Math.round(checked * 10) * 6));
  const current = session.store.flags[slot] ?? 0;
  const next =
    (current & ~BUILDING_FLAGS.TURRET_PHASE_MASK) | (ticks << BUILDING_FLAGS.TURRET_PHASE_SHIFT);
  session.setDenseField(id, "flags", next, false);
}

// ============================================================================
// BattlefieldAnalysisBase validators
// ============================================================================

function requireBattleBaseSlot(session: EditSession, id: number): number {
  session.assertOpen();
  const slot = requireSlot(session.store, id);
  if ((session.store.kind[slot] ?? 0) !== KIND_CODE.BattlefieldAnalysisBase) {
    throw new FactoryError(
      FactoryErrorCode.INVALID_ARGUMENT,
      "Building is not a battlefield analysis base.",
    );
  }
  return slot;
}

export function setBattleBaseBoolFlag(
  session: EditSession,
  id: number,
  bit: number,
  enabled: boolean,
  label: string,
): void {
  const slot = requireBattleBaseSlot(session, id);
  if (typeof enabled !== "boolean") {
    throw new FactoryError(FactoryErrorCode.INVALID_ARGUMENT, `${label} must be a boolean value.`);
  }
  const current = session.store.flags[slot] ?? BUILDING_FLAGS.BB_DEFAULT_FLAGS;
  const next = enabled ? current | bit : current & ~bit;
  session.setDenseField(id, "flags", next >>> 0, false);
}

export function setBattleBaseDronePriority(
  session: EditSession,
  id: number,
  priority: number,
): void {
  const slot = requireBattleBaseSlot(session, id);
  if (priority !== 0 && priority !== 1 && priority !== 2) {
    throw new FactoryError(
      FactoryErrorCode.INVALID_ARGUMENT,
      `Invalid ConstructionDronePriority: ${String(priority)}.`,
    );
  }
  const current = session.store.flags[slot] ?? BUILDING_FLAGS.BB_DEFAULT_FLAGS;
  const next =
    (current & ~BUILDING_FLAGS.BB_DRONE_PRIORITY_MASK) |
    (priority << BUILDING_FLAGS.BB_DRONE_PRIORITY_SHIFT);
  session.setDenseField(id, "flags", next >>> 0, false);
}

export function setBattleBaseMaxChargePower(session: EditSession, id: number, mw: number): void {
  const slot = requireBattleBaseSlot(session, id);
  const rounded = checkFiniteRange(mw, 1.2, 12, "maxChargePower");
  const watts = Math.max(1_200_000, Math.min(12_000_000, Math.round(rounded * 1_000_000)));
  const current = session.store.flags[slot] ?? BUILDING_FLAGS.BB_DEFAULT_FLAGS;
  // 0x7f preserves the lower 7 mode/priority bits; >>> 0 keeps packed flags unsigned uint32.
  const next = (current & 0x7f) | (watts << BUILDING_FLAGS.BB_POWER_WATTS_SHIFT);
  session.setDenseField(id, "flags", next >>> 0, false);
}

export function setBattleBaseCombatDroneId(
  session: EditSession,
  id: number,
  index: number,
  itemId: number | undefined,
): void {
  const slot = requireBattleBaseSlot(session, id);
  if (typeof index !== "number" || !Number.isInteger(index)) {
    throw new FactoryError(
      FactoryErrorCode.INVALID_ARGUMENT,
      `Combat drone slot index must be an integer, got ${String(index)}.`,
    );
  }
  if (index < 0 || index >= BATTLE_BASE_DRONE_SLOT_COUNT) {
    throw new FactoryError(
      FactoryErrorCode.OUT_OF_RANGE,
      `Combat drone slot index ${String(index)} out of range [0..${BATTLE_BASE_DRONE_SLOT_COUNT - 1}].`,
    );
  }
  let code = 0;
  if (itemId !== undefined) {
    code =
      typeof itemId === "number" && Number.isInteger(itemId) && itemId !== 0
        ? encodeBattleBaseDroneId(itemId)
        : -1;
    if (code < 0) {
      throw new FactoryError(
        FactoryErrorCode.INVALID_ARGUMENT,
        `Invalid GroundCombatDroneItemId: ${String(itemId)}.`,
      );
    }
  }
  const dIdx = session.store.sparseIndex[slot] ?? -1;
  const current = session.store.depotPool.combatDroneMask[dIdx] ?? BATTLE_BASE_DEFAULT_DRONE_MASK;
  const shift = index * 2;
  const next = ((current & ~(0x3 << shift)) | (code << shift)) >>> 0;
  session.setBattleBaseCombatDroneMask(id, next);
}

function requireHoloBeaconSlot(session: EditSession, id: number): number {
  session.assertOpen();
  const slot = requireSlot(session.store, id);
  if ((session.store.kind[slot] ?? 0) !== KIND_CODE.HoloBeacon) {
    throw new FactoryError(FactoryErrorCode.INVALID_ARGUMENT, "Building is not a holo beacon.");
  }
  return slot;
}

export function setHoloBeaconColor(session: EditSession, id: number, color: number): void {
  requireHoloBeaconSlot(session, id);
  const valid = checkIntRange(color, 0, 255, "color");
  session.setHoloBeaconField(id, "color", valid);
}

export function setHoloBeaconHeight(session: EditSession, id: number, height: number): void {
  requireHoloBeaconSlot(session, id);
  const valid = checkFiniteRange(height, 5, 37.5, "height");
  const heightCm = Math.max(500, Math.min(3750, Math.round(valid * 100)));
  session.setHoloBeaconField(id, "heightCm", heightCm);
}

export function setHoloBeaconRadius(session: EditSession, id: number, radius: number): void {
  requireHoloBeaconSlot(session, id);
  const valid = checkFiniteRange(radius, 0, 5, "radius");
  const radiusCm = Math.max(0, Math.min(500, Math.round(valid * 100)));
  session.setHoloBeaconField(id, "radiusCm", radiusCm);
}

export function setHoloBeaconVisibility(session: EditSession, id: number, value: number): void {
  requireHoloBeaconSlot(session, id);
  if (value !== 0 && value !== 1 && value !== 2 && value !== 3 && value !== 4) {
    throw new FactoryError(
      FactoryErrorCode.INVALID_ARGUMENT,
      `Invalid HoloBeaconVisibility: ${String(value)}.`,
    );
  }
  session.setHoloBeaconField(id, "visibility", value);
}

export function setHoloBeaconDetailLevel(session: EditSession, id: number, value: number): void {
  requireHoloBeaconSlot(session, id);
  if (value !== 0 && value !== 1 && value !== 2 && value !== 3) {
    throw new FactoryError(
      FactoryErrorCode.INVALID_ARGUMENT,
      `Invalid HoloBeaconDetailLevel: ${String(value)}.`,
    );
  }
  session.setHoloBeaconField(id, "detailLevel", value);
}

export function setHoloBeaconIconId(
  session: EditSession,
  id: number,
  iconId: number | undefined,
): void {
  requireHoloBeaconSlot(session, id);
  if (iconId === undefined) {
    session.setHoloBeaconField(id, "iconId", 0);
    return;
  }
  if (typeof iconId !== "number" || !Number.isInteger(iconId) || !isValidSignalIconId(iconId)) {
    throw new FactoryError(
      FactoryErrorCode.INVALID_ARGUMENT,
      `Invalid SignalIconId: ${String(iconId)}.`,
    );
  }
  session.setHoloBeaconField(id, "iconId", iconId);
}

export function setHoloBeaconDigitalSignalChannel(
  session: EditSession,
  id: number,
  channel: number,
): void {
  requireHoloBeaconSlot(session, id);
  const valid = checkIntRange(channel, 0, 999, "digitalSignalChannel");
  session.setHoloBeaconField(id, "digitalSignalChannel", valid);
}

export function setHoloBeaconAttractDarkFogRelay(
  session: EditSession,
  id: number,
  enabled: boolean,
): void {
  requireHoloBeaconSlot(session, id);
  if (typeof enabled !== "boolean") {
    throw new FactoryError(
      FactoryErrorCode.INVALID_ARGUMENT,
      "attractDarkFogRelay must be a boolean value.",
    );
  }
  session.setHoloBeaconField(id, "attractDarkFogRelay", enabled ? 1 : 0);
}

export function setHoloBeaconWord(session: EditSession, id: number, word: string): void {
  requireHoloBeaconSlot(session, id);
  if (typeof word !== "string") {
    throw new FactoryError(FactoryErrorCode.INVALID_ARGUMENT, "word must be a string.");
  }
  session.setHoloBeaconText(id, "word", word);
}

export function setHoloBeaconName(session: EditSession, id: number, name: string): void {
  requireHoloBeaconSlot(session, id);
  if (typeof name !== "string") {
    throw new FactoryError(FactoryErrorCode.INVALID_ARGUMENT, "name must be a string.");
  }
  session.setHoloBeaconText(id, "name", name);
}

export function setHoloBeaconTags(session: EditSession, id: number, tags: readonly string[]): void {
  requireHoloBeaconSlot(session, id);
  if (!Array.isArray(tags)) {
    throw new FactoryError(FactoryErrorCode.INVALID_ARGUMENT, "tags must be an array of strings.");
  }
  const normalized: string[] = new Array(tags.length);
  for (let i = 0; i < tags.length; i += 1) {
    const t = tags[i];
    if (typeof t !== "string" || t.length === 0) {
      throw new FactoryError(
        FactoryErrorCode.INVALID_ARGUMENT,
        `tags[${i}] must be a non-empty string.`,
      );
    }
    // Reject ASCII/full-width semicolons and line breaks because DSP serializes beacon tags delimited by them.
    if (t.includes(";") || t.includes("；") || t.includes("\n") || t.includes("\r")) {
      throw new FactoryError(
        FactoryErrorCode.INVALID_ARGUMENT,
        `tags[${i}] cannot contain semicolons or line breaks.`,
      );
    }
    normalized[i] = t;
  }
  session.setHoloBeaconTags(id, normalized);
}

export function setHoloBeaconComment(session: EditSession, id: number, comment: string): void {
  const slot = requireHoloBeaconSlot(session, id);
  if (typeof comment !== "string") {
    throw new FactoryError(FactoryErrorCode.INVALID_ARGUMENT, "comment must be a string.");
  }
  if (comment.length > HOLO_BEACON_MAX_COMMENT_LENGTH) {
    throw new FactoryError(
      FactoryErrorCode.OUT_OF_RANGE,
      `comment length ${comment.length} exceeds maximum ${HOLO_BEACON_MAX_COMMENT_LENGTH}.`,
    );
  }
  const hIdx = session.store.sparseIndex[slot] ?? -1;
  const prevColors = session.store.holoBeaconPool.commentColors[hIdx];
  let nextColors: Int16Array | undefined;
  if (prevColors !== undefined && comment.length > 0) {
    const keepLen = Math.min(prevColors.length, comment.length);
    let hasColor = false;
    for (let i = 0; i < keepLen; i += 1) {
      if ((prevColors[i] ?? -1) >= 0) {
        hasColor = true;
        break;
      }
    }
    if (hasColor) {
      nextColors = new Int16Array(comment.length).fill(-1);
      for (let i = 0; i < keepLen; i += 1) {
        nextColors[i] = prevColors[i] ?? -1;
      }
    }
  }
  session.setHoloBeaconComment(id, comment, nextColors);
}

export function setHoloBeaconCommentColors(
  session: EditSession,
  id: number,
  colors: readonly (number | undefined)[],
): void {
  const slot = requireHoloBeaconSlot(session, id);
  if (!Array.isArray(colors)) {
    throw new FactoryError(
      FactoryErrorCode.INVALID_ARGUMENT,
      "commentColors must be an array of palette indices or undefined.",
    );
  }
  const hIdx = session.store.sparseIndex[slot] ?? -1;
  const comment = session.store.holoBeaconPool.comment[hIdx] ?? "";
  if (colors.length > comment.length) {
    throw new FactoryError(
      FactoryErrorCode.OUT_OF_RANGE,
      `commentColors length ${colors.length} exceeds comment length ${comment.length}.`,
    );
  }
  let hasColor = false;
  const buf = comment.length > 0 ? new Int16Array(comment.length).fill(-1) : undefined;
  for (let i = 0; i < colors.length; i += 1) {
    const c = colors[i];
    if (c === undefined) {
      continue;
    }
    const valid = checkIntRange(c, 0, HOLO_BEACON_MAX_COMMENT_COLOR, `commentColors[${i}]`);
    if (buf !== undefined) {
      buf[i] = valid;
    }
    hasColor = true;
  }
  session.setHoloBeaconComment(id, comment, hasColor ? buf : undefined);
}
