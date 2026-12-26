/**
 * Vertical conveyor belt micro-slope export restoration.
 *
 * Why this exists:
 * - DSP's belt geometry solver cannot build a strictly zero-horizontal-offset vertical belt
 *   without singular tangents, so in-game vertical belts carry a tiny horizontal taper along
 *   `-yaw` proportional to `atan(1e-5 * |dz|) / GRID_RADIANS` (scaled by `1 / cos(lat)` on
 *   east-west displacement per `PlanetAuxData.Snap`).
 * - On blueprint import, raw DSP coordinates are preserved verbatim (matching
 *   `BlueprintUtils.RefreshBuildPreview`, which never snaps imported vertical belts).
 * - On blueprint export (`applyVerticalBeltOffsetsOnExport`), purely vertical runs (`dx === 0
 *   && dy === 0 && dz !== 0`) have DSP's exact micro-slope taper applied onto the exported
 *   `BlueprintBuilding` records so the blueprint pastes without belt-tangent artifacts in-game.
 */
import type { BlueprintBuilding } from "@dspws/blueprint";
import { type FactoryStore, KIND_CODE } from "../engine/factory-store.js";
import { EQUATORIAL_GRIDS, isPoleY, shortestLongitudeDelta } from "../math/planet.js";

// Float64 angular step matching DSP's vertical-belt micro-slope formula; trig values within 1e-12 snap to exact 0.
const GRID_RADIANS = (2 * Math.PI) / 1000;

function computeVerticalOffset(
  yawDeg: number,
  height: number,
  latRow = 0,
): { readonly x: number; readonly y: number } {
  const radians = (yawDeg * Math.PI) / 180;
  const rawSin = Math.sin(radians);
  const rawCos = Math.cos(radians);
  const sin = Math.abs(rawSin) < 1e-12 ? 0 : rawSin;
  const cos = Math.abs(rawCos) < 1e-12 ? 0 : rawCos;
  const magnitude = Math.atan(1e-5 * Math.abs(height)) / GRID_RADIANS;
  // Scale east-west longitude step by 1 / cos(lat) so spherical arc displacement matches
  // DSP's PlanetAuxData tangent offset at non-equatorial latitudes.
  let x = 0;
  if (!isPoleY(latRow)) {
    const cosLat = Math.cos(latRow * GRID_RADIANS);
    x = cosLat > 1e-5 ? Math.fround((-sin * magnitude) / cosLat) : 0;
  }
  return {
    x,
    y: Math.fround(-cos * magnitude),
  };
}

function isVerticalSegment(store: FactoryStore, sourceSlot: number, targetSlot: number): boolean {
  const dz = Math.fround((store.posZ[targetSlot] ?? 0) - (store.posZ[sourceSlot] ?? 0));
  if (dz === 0) return false;
  const dx = Math.fround(
    shortestLongitudeDelta(store.posX[sourceSlot] ?? 0, store.posX[targetSlot] ?? 0),
  );
  const dy = Math.fround((store.posY[targetSlot] ?? 0) - (store.posY[sourceSlot] ?? 0));
  return dx === 0 && dy === 0;
}

function collectVerticalRuns(store: FactoryStore): readonly number[][] {
  const next = new Map<number, number>();
  const prevCount = new Map<number, number>();
  const prevSign = new Map<number, number>();

  for (let slot = 0; slot < store.count; slot += 1) {
    if ((store.kind[slot] ?? 0) !== KIND_CODE.ConveyorBelt) continue;
    const outSlot = store.beltOutSlot[slot] ?? -1;
    if (outSlot < 0 || !isVerticalSegment(store, slot, outSlot)) continue;
    next.set(slot, outSlot);
    prevCount.set(outSlot, (prevCount.get(outSlot) ?? 0) + 1);
    prevSign.set(outSlot, Math.sign((store.posZ[outSlot] ?? 0) - (store.posZ[slot] ?? 0)));
  }

  if (next.size === 0) {
    return [];
  }

  const runs: number[][] = [];
  for (const source of next.keys()) {
    const incoming = prevCount.get(source) ?? 0;
    const firstNext = next.get(source) ?? -1;
    const sign = Math.sign((store.posZ[firstNext] ?? 0) - (store.posZ[source] ?? 0));
    const isStart = incoming === 0 || incoming > 1 || prevSign.get(source) !== sign;
    if (!isStart) continue;

    const run = [source];
    let current = source;
    while (run.length <= next.size) {
      const target = next.get(current);
      if (target === undefined) break;
      if (Math.sign((store.posZ[target] ?? 0) - (store.posZ[current] ?? 0)) !== sign) {
        break;
      }
      run.push(target);
      current = target;
      if ((prevCount.get(target) ?? 0) !== 1) break;
    }
    if (run.length > 1) {
      runs.push(run);
    }
  }
  return runs;
}

/**
 * Applies DSP's native vertical-belt micro-slope taper to already area-local
 * {@link BlueprintBuilding} records. Both single-area and multi-area exports pass per-area
 * `areaStepXByIndex` (defaulting to equatorial pitch `1` when omitted) so tapers convert cleanly
 * from equatorial grids (`x_eq`) into each band's local longitude pitch.
 */
export function applyVerticalBeltOffsetsOnExport(
  store: FactoryStore,
  records: readonly BlueprintBuilding[],
  areaStepXByIndex?: readonly number[],
): void {
  const runs = collectVerticalRuns(store);
  if (runs.length === 0) return;

  for (const run of runs) {
    const source = run[0] ?? -1;
    const sink = run[run.length - 1] ?? -1;
    const sourceRec = records[source];
    if (source < 0 || sink < 0 || sourceRec === undefined) continue;

    const sinkZ = store.posZ[sink] ?? 0;
    const sourceZ = store.posZ[source] ?? 0;
    const dzTotal = Math.fround(sinkZ - sourceZ);
    if (dzTotal === 0) continue;

    const offset = computeVerticalOffset(sourceRec.yaw, dzTotal, store.posY[source] ?? 0);
    for (let i = 0; i < run.length - 1; i += 1) {
      const belt = run[i] ?? -1;
      const rec = records[belt];
      if (rec === undefined) continue;
      const stepX = areaStepXByIndex?.[rec.areaIndex] ?? 1;
      const fraction = Math.fround(Math.fround(sinkZ - (store.posZ[belt] ?? 0)) / dzTotal);
      // Keep exact-pole `localOffsetX` strictly `0` (matching DSP `BlueprintUtils.GenerateBlueprintData`):
      // longitude offsets at `y = ±250` are degenerate in 3D and would otherwise violate the pole-X invariant.
      if (!isPoleY(store.posY[belt] ?? 0)) {
        const dxLocal = stepX === 1 ? offset.x : Math.fround(offset.x / stepX);
        let nextX = Math.fround(rec.localOffsetX + Math.fround(dxLocal * fraction));
        const areaMax = EQUATORIAL_GRIDS / stepX;
        // `-0.5001` keeps a half-cell west overhang plus float32 epsilon aligned with `projection.ts`.
        if (nextX < -0.5001) {
          nextX = Math.fround(nextX + areaMax);
        } else if (nextX >= areaMax - 0.5001) {
          nextX = Math.fround(nextX - areaMax);
        }
        rec.localOffsetX = nextX;
      }
      rec.localOffsetY = Math.fround(rec.localOffsetY + Math.fround(offset.y * fraction));
    }
  }
}
