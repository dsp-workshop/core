/**
 * Native DSP sorter reach (`1..4` grid spans) and transfer-rate calculation.
 *
 * Game-rule fidelity:
 * - Preserves imported `nativeSpan` when available from a blueprint; otherwise derives span
 *   from spherical angular chord length (`|normalize(toWorld(from)) - normalize(toWorld(to))| /
 *   GRID_ANGLE`), subtracting `0.3` grids for slot-to-slot sorters to match `BuildTool_Inserter`.
 * - Computes round-trip rates (`300_000 / (singleTripTicks * span)`) for Mk.I/II/III sorters
 *   and fixed `120 items/s` (`mode: "item"`) for `PileSorter`.
 */
import { ItemId } from "../catalog.js";
import type { Sorter, SorterSpeed } from "../contracts.js";
import { BuildingKind, type FactoryStore, SORTER_TARGET_KIND } from "../engine/factory-store.js";
import { requireLiveHandleInfo } from "../facade/read.js";
import { calcSegmentsAcross } from "../math/planet.js";
import { toWorld, type Vector3 } from "../math/vec3.js";

// DSP expresses inserterSTT in scaled tick units (60 ticks/s * 5000 = 300_000 per round-trip).
const SORTER_ROUND_TRIP_NUMERATOR = 300_000;
const PILE_SORTER_ITEM_RATE = 120;

function sorterSingleTripTicks(itemId: number): number {
  switch (itemId) {
    case ItemId.SorterMkI:
      return 200_000;
    case ItemId.SorterMkII:
      return 100_000;
    case ItemId.SorterMkIII:
      return 50_000;
    default:
      return 200_000;
  }
}

/**
 * Computes a sorter's native integer grid span (`1..4`) matching DSP `BuildTool_Inserter` /
 * `PlanetFactory` (respecting imported `nativeSpan` when present, and subtracting `0.3` grids for
 * slot-to-slot sorters).
 */
export function computeSorterReach(store: FactoryStore, slot: number): number {
  const sIdx = store.sparseIndex[slot] ?? -1;
  if (sIdx >= 0 && (store.sorterPool.nativeSpan[sIdx] ?? 0) > 0) {
    return store.sorterPool.nativeSpan[sIdx] ?? 1;
  }
  // Project onto z: 0 so reach uses spherical surface angular segment distance independent of elevation.
  const from = toWorld({ x: store.posX[slot] ?? 0, y: store.posY[slot] ?? 0, z: 0 });
  const to = toWorld({ x: store.endPosX[slot] ?? 0, y: store.endPosY[slot] ?? 0, z: 0 });
  let refWorld: Vector3 = {
    x: (from.x + to.x) * 0.5,
    y: (from.y + to.y) * 0.5,
    z: (from.z + to.z) * 0.5,
  };
  let isSlotToSlot = false;
  if (sIdx >= 0) {
    const sp = store.sorterPool;
    const inKind = sp.inTargetKind[sIdx] ?? SORTER_TARGET_KIND.None;
    const outKind = sp.outTargetKind[sIdx] ?? SORTER_TARGET_KIND.None;
    const inSlot = sp.inTargetSlot[sIdx] ?? -1;
    const outSlot = sp.outTargetSlot[sIdx] ?? -1;
    const inIsBelt = inKind === SORTER_TARGET_KIND.Belt;
    const outIsBelt = outKind === SORTER_TARGET_KIND.Belt;
    isSlotToSlot = inKind === SORTER_TARGET_KIND.Slot && outKind === SORTER_TARGET_KIND.Slot;
    if (inIsBelt && !outIsBelt && outSlot >= 0) {
      refWorld = toWorld({
        x: store.posX[outSlot] ?? 0,
        y: store.posY[outSlot] ?? 0,
        z: store.posZ[outSlot] ?? 0,
      });
    } else if (!inIsBelt && outIsBelt && inSlot >= 0) {
      refWorld = toWorld({
        x: store.posX[inSlot] ?? 0,
        y: store.posY[inSlot] ?? 0,
        z: store.posZ[inSlot] ?? 0,
      });
    } else if (inSlot >= 0 && outSlot >= 0) {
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
      refWorld = {
        x: (inW.x + outW.x) * 0.5,
        y: (inW.y + outW.y) * 0.5,
        z: (inW.z + outW.z) * 0.5,
      };
    }
  }
  let grids = Math.fround(calcSegmentsAcross(refWorld, from, to));
  if (isSlotToSlot) {
    grids = Math.fround(grids - 0.3);
  }
  return Math.round(Math.max(1, Math.min(4, grids)));
}

/**
 * Resolves the native DSP transfer speed of `sorter` from its tier and current grid span.
 *
 * - Sorter Mk.I / Mk.II / Mk.III: returns `{ mode: "roundTrip", rate }` in round trips per second
 *   (`300000 / (inserterSTT * span)`).
 * - Pile Sorter: returns `{ mode: "item", rate: 120 }` in items per second.
 */
export function resolveSorterSpeed(sorter: Sorter): SorterSpeed {
  const { store, slot } = requireLiveHandleInfo(sorter, [BuildingKind.Sorter], "sorter");
  const itemId = store.itemId[slot] ?? ItemId.SorterMkI;
  if (itemId === ItemId.PileSorter) {
    return Object.freeze({ mode: "item", rate: PILE_SORTER_ITEM_RATE });
  }
  const span = Math.max(1, computeSorterReach(store, slot));
  const stt = sorterSingleTripTicks(itemId) * span;
  return Object.freeze({ mode: "roundTrip", rate: SORTER_ROUND_TRIP_NUMERATOR / stt });
}
