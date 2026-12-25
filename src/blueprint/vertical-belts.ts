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
import { EQUATORIAL_GRIDS, isPoleY, shortestLongitudeDelta } from "../math/planet.js";

// Float64 angular step matching DSP's vertical-belt micro-slope formula; trig values within 1e-12 snap to exact 0.
const GRID_RADIANS = (2 * Math.PI) / 1000;
const POSITION_TOLERANCE = Math.fround(0.00002);
// Generous upper bound for candidate segment discovery covering opposite-taper reversals at max
// build height (~50 layers -> ~0.08 grid taper each way); exact 2e-5 fitting rejects non-verticals.
const MAX_VERTICAL_REVERSAL_DELTA = Math.fround(0.16);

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
  const dx = Math.fround(
    shortestLongitudeDelta(store.posX[sourceSlot] ?? 0, store.posX[targetSlot] ?? 0),
  );
  const dy = Math.fround((store.posY[targetSlot] ?? 0) - (store.posY[sourceSlot] ?? 0));
  if (!native) {
    return dx === 0 && dy === 0;
  }
  const xyLen = Math.fround(Math.sqrt(Math.fround(Math.fround(dx * dx) + Math.fround(dy * dy))));
  const limit = Math.max(
    Math.fround(Math.abs(dz) * Math.fround(0.01)),
    MAX_VERTICAL_REVERSAL_DELTA,
  );
  return xyLen <= limit;
}

interface VerticalRunGraph {
  readonly ordered: readonly number[][];
  readonly runBySource: ReadonlyMap<number, number[]>;
}

function collectVerticalRuns(store: FactoryStore, native: boolean): VerticalRunGraph {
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
    return { ordered: [], runBySource: new Map() };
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
  return { ordered, runBySource };
}

function runMatchesAnchor(
  store: FactoryStore,
  run: readonly number[],
  anchorX: number,
  anchorY: number,
  includeSink: boolean,
): boolean {
  const source = run[0] ?? -1;
  const sink = run[run.length - 1] ?? -1;
  if (source < 0 || sink < 0) return false;
  const sinkZ = store.posZ[sink] ?? 0;
  const sourceZ = store.posZ[source] ?? 0;
  const dzTotal = Math.fround(sinkZ - sourceZ);
  if (dzTotal === 0) return false;

  const offset = computeVerticalOffset(store.yaw[source] ?? 0, dzTotal);
  const offLen = Math.fround(
    Math.sqrt(Math.fround(Math.fround(offset.x * offset.x) + Math.fround(offset.y * offset.y))),
  );
  const maxAbsCoord = Math.max(Math.abs(anchorX), Math.abs(anchorY));
  const baseTolerance = Math.min(POSITION_TOLERANCE, Math.fround(offLen * Math.fround(0.02)));
  // Floor tolerance by `maxAbsCoord * 1e-6` so float32 ULP rounding near `x ≈ 1000` does not reject valid vertical runs.
  const tolerance = Math.max(baseTolerance, Math.fround(maxAbsCoord * 1e-6));

  const limit = includeSink ? run.length : run.length - 1;
  for (let i = 0; i < limit; i += 1) {
    const belt = run[i] ?? -1;
    const fraction = Math.fround(Math.fround(sinkZ - (store.posZ[belt] ?? 0)) / dzTotal);
    const expectedX = Math.fround(anchorX + Math.fround(offset.x * fraction));
    const expectedY = Math.fround(anchorY + Math.fround(offset.y * fraction));
    const dx = Math.fround(shortestLongitudeDelta(expectedX, store.posX[belt] ?? 0));
    const dy = Math.fround((store.posY[belt] ?? 0) - expectedY);
    const dist = Math.fround(Math.sqrt(Math.fround(Math.fround(dx * dx) + Math.fround(dy * dy))));
    if (dist > tolerance) {
      return false;
    }
  }
  return true;
}

function snapRunToAnchor(
  store: FactoryStore,
  run: readonly number[],
  anchorX: number,
  anchorY: number,
): boolean {
  let changed = false;
  for (let i = 0; i < run.length; i += 1) {
    const belt = run[i] ?? -1;
    if (belt < 0) continue;
    if (store.posX[belt] !== anchorX || store.posY[belt] !== anchorY) {
      changed = true;
    }
    store.posX[belt] = anchorX;
    store.posY[belt] = anchorY;
    store.endPosX[belt] = anchorX;
    store.endPosY[belt] = anchorY;
  }
  return changed;
}

/**
 * Fits and normalizes DSP's vertical-belt micro-slope offsets back onto crisp `(x, y)` coordinates
 * during blueprint import.
 */
export function normalizeVerticalBeltsOnImport(store: FactoryStore): void {
  const { ordered: runs, runBySource } = collectVerticalRuns(store, true);
  if (runs.length === 0) return;

  const normalized = new Set<readonly number[]>();

  // Pass 1: Normalize open chains and direction-reversing chains anchored on an unshifted sink.
  for (const run of runs) {
    const sink = run[run.length - 1] ?? -1;
    if (sink < 0) continue;
    const anchorX = store.posX[sink] ?? 0;
    const anchorY = store.posY[sink] ?? 0;
    if (runMatchesAnchor(store, run, anchorX, anchorY, true)) {
      snapRunToAnchor(store, run, anchorX, anchorY);
      normalized.add(run);
    }
  }

  // Pass 2: Recover pure vertical cycles (where every run's sink is another run's shifted source)
  // by solving the common anchor from the cycle's first source and verifying every run in the cycle.
  const checkedCycleRuns = new Set<readonly number[]>();
  for (const startRun of runs) {
    if (normalized.has(startRun) || checkedCycleRuns.has(startRun)) continue;
    const chain: number[][] = [];
    const indexByRun = new Map<number[], number>();
    let cur: number[] | undefined = startRun;
    while (cur !== undefined && !normalized.has(cur) && !indexByRun.has(cur)) {
      indexByRun.set(cur, chain.length);
      chain.push(cur);
      const sink = cur[cur.length - 1] ?? -1;
      cur = runBySource.get(sink);
    }
    if (cur === undefined || normalized.has(cur)) continue;
    const cycleStart = indexByRun.get(cur);
    if (cycleStart === undefined) continue;

    const cycleRuns = chain.slice(cycleStart);
    for (const r of cycleRuns) {
      checkedCycleRuns.add(r);
    }
    const lead = cycleRuns[0]!;
    const leadSource = lead[0] ?? -1;
    const leadSink = lead[lead.length - 1] ?? -1;
    const leadDz = Math.fround((store.posZ[leadSink] ?? 0) - (store.posZ[leadSource] ?? 0));
    if (leadDz === 0) continue;
    const leadOffset = computeVerticalOffset(store.yaw[leadSource] ?? 0, leadDz);
    const candAnchorX = Math.fround((store.posX[leadSource] ?? 0) - leadOffset.x);
    const candAnchorY = Math.fround((store.posY[leadSource] ?? 0) - leadOffset.y);

    let allMatch = true;
    // Pass 2 (`includeSink = false`): cycle sinks may themselves be tilted, so test against the candidate anchor.
    for (const r of cycleRuns) {
      if (!runMatchesAnchor(store, r, candAnchorX, candAnchorY, false)) {
        allMatch = false;
        break;
      }
    }
    if (!allMatch) continue;

    for (const r of cycleRuns) {
      snapRunToAnchor(store, r, candAnchorX, candAnchorY);
      normalized.add(r);
    }
  }

  // Pass 3: Re-check any remaining upstream runs whose sink was just normalized by a cycle.
  for (const run of runs) {
    if (normalized.has(run)) continue;
    const sink = run[run.length - 1] ?? -1;
    if (sink < 0) continue;
    const anchorX = store.posX[sink] ?? 0;
    const anchorY = store.posY[sink] ?? 0;
    if (runMatchesAnchor(store, run, anchorX, anchorY, true)) {
      snapRunToAnchor(store, run, anchorX, anchorY);
      normalized.add(run);
    }
  }
}

/**
 * Re-applies DSP's native vertical-belt micro-slope taper to already area-local
 * {@link BlueprintBuilding} records. Both single-area and multi-area exports pass per-area
 * `areaStepXByIndex` (defaulting to equatorial pitch `1` when omitted) so tapers convert cleanly
 * from equatorial grids (`x_eq`) into each band's local longitude pitch.
 */
export function applyVerticalBeltOffsetsOnExport(
  store: FactoryStore,
  records: readonly BlueprintBuilding[],
  areaStepXByIndex?: readonly number[],
): void {
  const { ordered: runs } = collectVerticalRuns(store, false);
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
        }
        rec.localOffsetX = nextX;
      }
      rec.localOffsetY = Math.fround(rec.localOffsetY + Math.fround(offset.y * fraction));
    }
  }
}
