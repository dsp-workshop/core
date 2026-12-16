/**
 * Lossless vertical conveyor belt micro-slope normalization and export restoration.
 *
 * Why this exists:
 * - DSP's belt geometry solver cannot build a strictly zero-horizontal-offset vertical belt
 *   without singular tangents, so in-game vertical belts carry a tiny horizontal taper along
 *   `-yaw` proportional to `atan(1e-5 * |dz|) / GRID_RADIANS`.
 * - On blueprint import (`normalizeVerticalBeltsOnImport`), maximal monotonic vertical runs
 *   are detected (ordered downstream-before-upstream so direction-reversing runs anchor cleanly
 *   on already-normalized sinks) and, if every node fits DSP's expected taper within float32
 *   tolerance, snapped to crisp `(anchorX, anchorY)` coordinates inside `FactoryStore`.
 * - On blueprint export (`applyVerticalBeltOffsetsOnExport`), purely vertical runs (`dx === 0
 *   && dy === 0 && dz !== 0`) have DSP's exact micro-slope taper re-applied onto the exported
 *   `BlueprintBuilding` records so the blueprint pastes without belt-tangent artifacts in-game.
 */
import type { BlueprintBuilding } from "@dspws/blueprint";
import { type FactoryStore, KIND_CODE } from "../engine/factory-store.js";

const GRID_RADIANS = (2 * Math.PI) / 1000;
const POSITION_TOLERANCE = Math.fround(0.00002);

function computeVerticalOffset(
  yawDeg: number,
  height: number,
): { readonly x: number; readonly y: number } {
  const radians = (yawDeg * Math.PI) / 180;
  const rawSin = Math.sin(radians);
  const rawCos = Math.cos(radians);
  const sin = Math.abs(rawSin) < 1e-12 ? 0 : rawSin;
  const cos = Math.abs(rawCos) < 1e-12 ? 0 : rawCos;
  const magnitude = Math.atan(1e-5 * Math.abs(height)) / GRID_RADIANS;
  return {
    x: Math.fround(-sin * magnitude),
    y: Math.fround(-cos * magnitude),
  };
}

function isVerticalSegment(
  store: FactoryStore,
  sourceSlot: number,
  targetSlot: number,
  native: boolean,
): boolean {
  const dz = Math.fround((store.posZ[targetSlot] ?? 0) - (store.posZ[sourceSlot] ?? 0));
  if (dz === 0) return false;
  const dx = Math.fround((store.posX[targetSlot] ?? 0) - (store.posX[sourceSlot] ?? 0));
  const dy = Math.fround((store.posY[targetSlot] ?? 0) - (store.posY[sourceSlot] ?? 0));
  if (!native) {
    return dx === 0 && dy === 0;
  }
  const xyLen = Math.fround(Math.sqrt(Math.fround(Math.fround(dx * dx) + Math.fround(dy * dy))));
  return xyLen <= Math.fround(Math.abs(dz) * Math.fround(0.01));
}

function collectVerticalRuns(store: FactoryStore, native: boolean): number[][] {
  const next = new Map<number, number>();
  const prevCount = new Map<number, number>();
  const prevSign = new Map<number, number>();

  for (let slot = 0; slot < store.count; slot += 1) {
    if ((store.kind[slot] ?? 0) !== KIND_CODE.ConveyorBelt) continue;
    const outSlot = store.beltOutSlot[slot] ?? -1;
    if (outSlot < 0 || !isVerticalSegment(store, slot, outSlot, native)) continue;
    next.set(slot, outSlot);
    prevCount.set(outSlot, (prevCount.get(outSlot) ?? 0) + 1);
    prevSign.set(outSlot, Math.sign((store.posZ[outSlot] ?? 0) - (store.posZ[slot] ?? 0)));
  }

  if (next.size === 0) {
    return [];
  }

  const runs: number[][] = [];
  const runBySource = new Map<number, number[]>();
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
      runBySource.set(source, run);
    }
  }

  // Order downstream runs before upstream runs so connected direction-reversing runs
  // anchor on already-normalized sink positions during import.
  const ordered: number[][] = [];
  const visited = new Set<number[]>();
  const visit = (run: number[]): void => {
    if (visited.has(run)) return;
    visited.add(run);
    const sink = run[run.length - 1] ?? -1;
    const downstream = runBySource.get(sink);
    if (downstream !== undefined) {
      visit(downstream);
    }
    ordered.push(run);
  };
  for (const run of runs) {
    visit(run);
  }
  return ordered;
}

/**
 * Fits and normalizes DSP's vertical-belt micro-slope offsets back onto crisp `(x, y)` coordinates
 * during blueprint import.
 */
export function normalizeVerticalBeltsOnImport(store: FactoryStore): void {
  const runs = collectVerticalRuns(store, true);
  if (runs.length === 0) return;

  for (const run of runs) {
    const source = run[0] ?? -1;
    const sink = run[run.length - 1] ?? -1;
    if (source < 0 || sink < 0) continue;

    const sinkZ = store.posZ[sink] ?? 0;
    const sourceZ = store.posZ[source] ?? 0;
    const dzTotal = Math.fround(sinkZ - sourceZ);
    if (dzTotal === 0) continue;

    const offset = computeVerticalOffset(store.yaw[source] ?? 0, dzTotal);
    const anchorX = store.posX[sink] ?? 0;
    const anchorY = store.posY[sink] ?? 0;
    const offLen = Math.fround(
      Math.sqrt(Math.fround(Math.fround(offset.x * offset.x) + Math.fround(offset.y * offset.y))),
    );
    const maxAbsCoord = Math.max(Math.abs(anchorX), Math.abs(anchorY));
    const baseTolerance = Math.min(POSITION_TOLERANCE, Math.fround(offLen * Math.fround(0.02)));
    const tolerance = Math.max(baseTolerance, Math.fround(maxAbsCoord * 1e-6));

    let matches = true;
    for (let i = 0; i < run.length; i += 1) {
      const belt = run[i] ?? -1;
      const fraction = Math.fround(Math.fround(sinkZ - (store.posZ[belt] ?? 0)) / dzTotal);
      const expectedX = Math.fround(anchorX + Math.fround(offset.x * fraction));
      const expectedY = Math.fround(anchorY + Math.fround(offset.y * fraction));
      const dx = Math.fround((store.posX[belt] ?? 0) - expectedX);
      const dy = Math.fround((store.posY[belt] ?? 0) - expectedY);
      const dist = Math.fround(Math.sqrt(Math.fround(Math.fround(dx * dx) + Math.fround(dy * dy))));
      if (dist > tolerance) {
        matches = false;
        break;
      }
    }

    if (!matches) continue;

    for (let i = 0; i < run.length; i += 1) {
      const belt = run[i] ?? -1;
      store.posX[belt] = anchorX;
      store.posY[belt] = anchorY;
      store.endPosX[belt] = anchorX;
      store.endPosY[belt] = anchorY;
    }
  }
}

/**
 * Re-applies DSP's native vertical-belt micro-slope taper to exported {@link BlueprintBuilding} records.
 */
export function applyVerticalBeltOffsetsOnExport(
  store: FactoryStore,
  records: readonly BlueprintBuilding[],
): void {
  const runs = collectVerticalRuns(store, false);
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

    const offset = computeVerticalOffset(sourceRec.yaw, dzTotal);
    for (let i = 0; i < run.length - 1; i += 1) {
      const belt = run[i] ?? -1;
      const rec = records[belt];
      if (rec === undefined) continue;
      const fraction = Math.fround(Math.fround(sinkZ - (store.posZ[belt] ?? 0)) / dzTotal);
      rec.localOffsetX = Math.fround((store.posX[belt] ?? 0) + Math.fround(offset.x * fraction));
      rec.localOffsetY = Math.fround((store.posY[belt] ?? 0) + Math.fround(offset.y * fraction));
    }
  }
}
