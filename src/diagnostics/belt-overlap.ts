/**
 * Native DSP spherical blueprint belt-deduplication (`BELT_OVERLAP`) detector.
 *
 * Why this exists:
 * - When DSP pastes a blueprint onto a spherical planet, `BuildTool_BlueprintPaste` buckets
 *   same-tier belt nodes into `0.2 m` (`BUCKET_WIDTH`) world-space deduplication cells and
 *   tests weighted neighbor centroids (`0.7 * p + 0.15 * (prev + next)`) against a `0.5 m`
 *   representative radius. If two distinct belts fall into the same bucket at any valid
 *   latitude pose, DSP silently merges/corrupts them.
 * - Analytical latitude-range minimization (`minimumSquared`): Instead of sampling latitudes
 *   numerically, projects each belt as `(cos(lat), sin(lat))` basis vectors and solves the
 *   exact closed-form minimum of the squared Euclidean distance over every latitude band's
 *   `[low, high]` interval.
 * - Spatial hashing performance: Packs `(tier, floor(2*x), floor(2*y))` into a single safe
 *   JavaScript integer (`packBeltBucketKey`) to eliminate string allocations in the hot
 *   3x3 neighborhood probe, falling back to string keys only outside `[-1M, +1M)`.
 */
import { resolveMainInputSlot } from "../analysis/belt-inputs.js";
import { KIND_CODE } from "../engine/factory-store.js";
import { type ResolvedMergeTransform, transformGridPoint } from "../engine/merge.js";
import type { FactoryViewBinding } from "../engine/view.js";
import { DEGREES_PER_ROW, resolveLatitudeTick, LATITUDE_BANDS as ZONE_BANDS } from "./latitude.js";

export interface BeltRecord {
  readonly side: "target" | "source";
  readonly id: number;
  readonly itemId: number;
  readonly position: readonly [number, number, number];
  readonly endPosition?: readonly [number, number, number];
  readonly outputKey?: string;
  readonly inputKey?: string;
  readonly key: string;
}

interface BlueprintArea {
  readonly width: number;
  readonly height: number;
  readonly originX: number;
  readonly originY: number;
}

type Point = readonly [number, number, number];
type Projection = readonly [Point, Point];
interface PastePose {
  readonly turn: number;
  readonly low: number;
  readonly high: number;
  readonly longitudeStep: number;
  /** When set (overflow fallback), pins the candidate belt pair directly at this latitude row. */
  readonly pinnedLatitude?: number;
}

const BUCKET_WIDTH = 0.200001234567891;
const LATITUDE_STEP = (2 * Math.PI) / 1000;
const POSITION_MARGIN = 0.005;
const BUCKET_EDGE = BUCKET_WIDTH + POSITION_MARGIN;
const BUCKET_FACE_SQUARED = 2 * BUCKET_EDGE * BUCKET_EDGE;
const BUCKET_DIAGONAL = 1.7320508075688772 * BUCKET_EDGE;
const REPRESENTATIVE_LIMIT_SQUARED = (0.5 + POSITION_MARGIN) ** 2;

const LATITUDE_BANDS = [
  [80, 1000],
  [130, 800],
  [155, 600],
  [180, 500],
  [195, 400],
  [210, 300],
  [220, 200],
  [230, 160],
  [235, 100],
  [240, 80],
  [245, 40],
] as const;

const isBelt = (itemId: number): boolean => itemId >= 2001 && itemId <= 2003;
const radiusOf = (pos: Point): number => 200.2 + (4 / 3) * pos[2];

function encodeAxis(min: number, max: number): readonly [number, number] {
  const origin = Math.floor(min);
  const size = Math.ceil(max) - origin + 1;
  return size <= 32767 ? [size, origin] : [1, 0];
}

function measureArea(records: readonly BeltRecord[]): BlueprintArea {
  if (records.length === 0) return { width: 1, height: 1, originX: 0, originY: 0 };
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < records.length; i += 1) {
    const rec = records[i]!;
    const pts = rec.endPosition ? [rec.position, rec.endPosition] : [rec.position];
    for (let j = 0; j < pts.length; j += 1) {
      const p = pts[j]!;
      minX = Math.min(minX, Math.fround(p[0]));
      maxX = Math.max(maxX, Math.fround(p[0]));
      minY = Math.min(minY, Math.fround(p[1]));
      maxY = Math.max(maxY, Math.fround(p[1]));
    }
  }
  const [width, originX] = encodeAxis(minX, maxX);
  const [height, originY] = encodeAxis(minY, maxY);
  return { width, height, originX, originY };
}

function getPoses(area: BlueprintArea): PastePose[] {
  const poses: PastePose[] = [];
  for (let turn = 0; turn < 4; turn += 1) {
    const swap = (turn & 1) !== 0;
    const reverse = turn >= 2;
    const width = swap ? area.height : area.width;
    const height = swap ? area.width : area.height;
    let firstRow = 0;
    for (const [lastRow, longitudeGrids] of LATITUDE_BANDS) {
      if (width <= longitudeGrids) {
        const addPose = (first: number, last: number): void => {
          const low = (first - 0.501 + (reverse ? height - 1 : 0)) * LATITUDE_STEP;
          const high = (last + 0.501 - (reverse ? 0 : height - 1)) * LATITUDE_STEP;
          if (low <= high) {
            poses.push({ turn, low, high, longitudeStep: (2 * Math.PI) / longitudeGrids });
          }
        };
        addPose(firstRow === 0 ? -lastRow : firstRow, lastRow);
        if (firstRow !== 0) addPose(-lastRow, -firstRow);
      }
      firstRow = lastRow + 1;
    }
  }
  return poses;
}

function longitudeOffset(pos: Point, turn: number): number {
  return turn === 0 ? pos[0] : turn === 1 ? -pos[1] : turn === 2 ? -pos[0] : pos[1];
}

function project(pos: Point, pose: PastePose, origin: number): Projection {
  const px = pos[0];
  const py = pos[1];
  const longitude = (longitudeOffset(pos, pose.turn) - origin) * pose.longitudeStep;
  const latitude =
    (pose.turn === 0 ? py : pose.turn === 1 ? px : pose.turn === 2 ? -py : -px) * LATITUDE_STEP;
  const r = radiusOf(pos);
  const c = r * Math.cos(latitude);
  const s = r * Math.sin(latitude);
  const x = Math.sin(longitude);
  const z = -Math.cos(longitude);
  return [
    [c * x, s, c * z],
    [-s * x, c, -s * z],
  ];
}

function minimumSquared(
  cosineSquared: number,
  sineSquared: number,
  dotVal: number,
  pose: PastePose,
): number {
  const mean = 0.5 * (cosineSquared + sineSquared);
  const c = 0.5 * (cosineSquared - sineSquared);
  const phase = Math.atan2(dotVal, c) + Math.PI;
  const low = 2 * pose.low;
  const high = 2 * pose.high;
  if (Math.ceil((low - phase) / (2 * Math.PI)) <= Math.floor((high - phase) / (2 * Math.PI))) {
    return mean - Math.sqrt(c * c + dotVal * dotVal);
  }
  return (
    mean +
    Math.min(
      c * Math.cos(low) + dotVal * Math.sin(low),
      c * Math.cos(high) + dotVal * Math.sin(high),
    )
  );
}

function dotP(a: Point, b: Point): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}
function addProj(a: Projection, b: Projection): Projection {
  return [
    [a[0][0] + b[0][0], a[0][1] + b[0][1], a[0][2] + b[0][2]],
    [a[1][0] + b[1][0], a[1][1] + b[1][1], a[1][2] + b[1][2]],
  ];
}
function scaleProj(k: number, a: Projection): Projection {
  return [
    [k * a[0][0], k * a[0][1], k * a[0][2]],
    [k * a[1][0], k * a[1][1], k * a[1][2]],
  ];
}
function subProj(a: Projection, b: Projection): Projection {
  return addProj(a, scaleProj(-1, b));
}
function projectionMinimum([c, s]: Projection, pose: PastePose): number {
  return minimumSquared(dotP(c, c), dotP(s, s), dotP(c, s), pose);
}

export interface BeltOverlapPair {
  readonly a: BeltRecord;
  readonly b: BeltRecord;
}

/** Collects belt & layout records for an explicit list of `slots` in `binding`. */
export function collectOverlapRecordsForSlots(
  binding: FactoryViewBinding,
  side: "target" | "source",
  slots: readonly number[],
  transform?: ResolvedMergeTransform,
): BeltRecord[] {
  const store = binding.store;
  const includesFn = binding.isFiltered ? (s: number) => binding.includesSlot(s) : undefined;
  const out: BeltRecord[] = [];
  const prefix = side === "target" ? "t:" : "s:";

  for (let i = 0; i < slots.length; i += 1) {
    const slot = slots[i]!;
    const id = store.buildingId[slot] ?? 0;
    const itemId = store.itemId[slot] ?? 0;
    const kindCode = store.kind[slot] ?? 0;

    let x = store.posX[slot] ?? 0;
    let y = store.posY[slot] ?? 0;
    let z = store.posZ[slot] ?? 0;
    if (transform !== undefined && !transform.isIdentity) {
      const p = transformGridPoint(x, y, z, transform);
      x = p.x;
      y = p.y;
      z = p.z;
    }

    let endPosition: readonly [number, number, number] | undefined;
    if (kindCode === KIND_CODE.Sorter) {
      let ex = store.endPosX[slot] ?? 0;
      let ey = store.endPosY[slot] ?? 0;
      let ez = store.endPosZ[slot] ?? 0;
      if (transform !== undefined && !transform.isIdentity) {
        const ep = transformGridPoint(ex, ey, ez, transform);
        ex = ep.x;
        ey = ep.y;
        ez = ep.z;
      }
      endPosition = [ex, ey, ez];
    }

    let outputKey: string | undefined;
    let inputKey: string | undefined;
    if (kindCode === KIND_CODE.ConveyorBelt) {
      const outSlot = store.beltOutSlot[slot] ?? -1;
      const bIdx = store.sparseIndex[slot] ?? -1;
      if (outSlot >= 0 && (includesFn === undefined || includesFn(outSlot))) {
        outputKey = `${prefix}${store.buildingId[outSlot] ?? 0}`;
      } else if (bIdx >= 0) {
        const outPortSlot = store.beltPool.outPortBuildingSlot[bIdx] ?? -1;
        if (outPortSlot >= 0 && (includesFn === undefined || includesFn(outPortSlot))) {
          outputKey = `${prefix}${store.buildingId[outPortSlot] ?? 0}`;
        }
      }
      if (bIdx >= 0) {
        const inPortSlot = store.beltPool.inPortBuildingSlot[bIdx] ?? -1;
        if (inPortSlot >= 0 && (includesFn === undefined || includesFn(inPortSlot))) {
          inputKey = `${prefix}${store.buildingId[inPortSlot] ?? 0}`;
        }
      }
      if (inputKey === undefined) {
        const mainIn = resolveMainInputSlot(store, slot, includesFn);
        if (mainIn >= 0) {
          inputKey = `${prefix}${store.buildingId[mainIn] ?? 0}`;
        }
      }
    }

    out.push({
      side,
      id,
      itemId,
      position: [x, y, z],
      endPosition,
      outputKey,
      inputKey,
      key: `${prefix}${id}`,
    });
  }
  return out;
}

/** Collects belt & layout records from a {@link FactoryViewBinding} with optional placement transform. */
export function collectOverlapRecords(
  binding: FactoryViewBinding,
  side: "target" | "source",
  transform?: ResolvedMergeTransform,
): BeltRecord[] {
  return collectOverlapRecordsForSlots(binding, side, binding.collectSlots(), transform);
}

function getPosesForMaxLatitude(area: BlueprintArea, maxLatitude: number): PastePose[] {
  const tick = resolveLatitudeTick(maxLatitude);
  // Upright orientation only (turn = 0); blueprints are not rotated by R during latitude checks.
  const turn = 0;
  const width = area.width;
  const height = area.height;

  if (tick.capacityRows === null) {
    // 0° uncompressed equator check
    return [{ turn, low: 0, high: 0, longitudeStep: (2 * Math.PI) / 1000 }];
  }

  const poses: PastePose[] = [];
  const eqMaxRow = tick.isEquatorial ? Math.round(tick.maxLatitudeDeg / DEGREES_PER_ROW) : 80;

  const addUprightPose = (first: number, last: number, longitudeGrids: number): boolean => {
    if (width > longitudeGrids) return false;
    const low = (first - 0.501) * LATITUDE_STEP;
    const high = (last + 0.501 - (height - 1)) * LATITUDE_STEP;
    if (low <= high) {
      poses.push({ turn, low, high, longitudeStep: (2 * Math.PI) / longitudeGrids });
      return true;
    }
    return false;
  };

  // Band 0 (Equatorial, connected N/S)
  addUprightPose(-eqMaxRow, eqMaxRow, 1000);

  // Non-equatorial bands 1..tick.bandIndex (upright in N and S hemispheres)
  let fittedTargetBand = tick.bandIndex === 0 && poses.length > 0;
  for (let b = 1; b <= tick.bandIndex; b += 1) {
    const band = ZONE_BANDS[b]!;
    const okN = addUprightPose(band.firstRow, band.lastRow, band.longitudeGrids);
    const okS = addUprightPose(-band.lastRow, -band.firstRow, band.longitudeGrids);
    if (b === tick.bandIndex && (okN || okS)) {
      fittedTargetBand = true;
    }
  }

  // If the blueprint exceeds the target band's N-S capacity (or E-W width), add a fallback pose
  // pinned at the tightest compression band inside [0°, maxLatitudeDeg] so overflowed belts are
  // still evaluated at the range's minimum compression ratio.
  if (!fittedTargetBand) {
    let worstRow = eqMaxRow;
    let worstGrids = 1000;
    let worstScale = Math.cos(eqMaxRow * LATITUDE_STEP);
    for (let b = 1; b <= tick.bandIndex; b += 1) {
      const band = ZONE_BANDS[b]!;
      if (band.minScaleX < worstScale) {
        worstScale = band.minScaleX;
        worstRow = band.lastRow;
        worstGrids = band.longitudeGrids;
      }
    }
    const worstLat = worstRow * LATITUDE_STEP;
    poses.push({
      turn,
      low: worstLat,
      high: worstLat,
      longitudeStep: (2 * Math.PI) / worstGrids,
      pinnedLatitude: worstLat,
    });
  }

  return poses;
}

/**
 * Evaluates native DSP blueprint deduplication bucket overlap across `records`.
 * If `skipTargetTarget` is `true`, skips pure target-target pairs.
 * When `maxLatitude` is provided, restricts evaluation to upright (`turn = 0`) bands up to
 * `maxLatitude` (falling back to the tightest compression in range when overflowing).
 */
const BELT_BUCKET_BIAS = 0x100000;
const BELT_BUCKET_STRIDE = 0x200000;
const BELT_BUCKET_MIN = -BELT_BUCKET_BIAS;
const BELT_BUCKET_MAX = BELT_BUCKET_BIAS - 1;

type BeltBucketKey = number | string;

/**
 * Packs `(beltTier, cx, cy)` into a single 53-bit-safe integer key (`tier * 2^42 + cx' * 2^21 + cy'`)
 * for zero-allocation `Map` lookups during belt-overlap candidate bucketing, falling back to a
 * string key only for extreme out-of-range coordinates.
 */
function packBeltBucketKey(itemId: number, cx: number, cy: number): BeltBucketKey {
  const tier = itemId - 2001;
  if (
    tier >= 0 &&
    tier <= 3 &&
    cx >= BELT_BUCKET_MIN &&
    cx <= BELT_BUCKET_MAX &&
    cy >= BELT_BUCKET_MIN &&
    cy <= BELT_BUCKET_MAX
  ) {
    return (
      (tier * BELT_BUCKET_STRIDE + (cx + BELT_BUCKET_BIAS)) * BELT_BUCKET_STRIDE +
      (cy + BELT_BUCKET_BIAS)
    );
  }
  return `${itemId}:${cx}:${cy}`;
}

export function findBeltOverlapPairs(
  records: readonly BeltRecord[],
  skipTargetTarget: boolean,
  maxLatitude?: number,
): BeltOverlapPair[] {
  if (records.length < 2) return [];

  const area = measureArea(records);
  const shiftedPositions: Point[] = new Array(records.length);
  const byKey = new Map<string, number>();
  const buckets = new Map<BeltBucketKey, number[]>();
  const incoming = new Int32Array(records.length).fill(-1);
  let beltCount = 0;

  let indexed = true;
  for (let i = 0; i < records.length; i += 1) {
    const r = records[i]!;
    const sp: Point = [
      Math.fround(Math.fround(r.position[0]) - area.originX),
      Math.fround(Math.fround(r.position[1]) - area.originY),
      Math.fround(r.position[2]),
    ];
    shiftedPositions[i] = sp;
    byKey.set(r.key, i);

    const rad = radiusOf(sp);
    if (
      sp[0] < 0 ||
      sp[0] > area.width - 1 ||
      sp[1] < 0 ||
      sp[1] > area.height - 1 ||
      rad < 190 ||
      rad > 265
    ) {
      indexed = false;
    }

    if (isBelt(r.itemId)) {
      beltCount += 1;
      const key = packBeltBucketKey(r.itemId, Math.floor(2 * sp[0]), Math.floor(2 * sp[1]));
      let list = buckets.get(key);
      if (list === undefined) {
        list = [i];
        buckets.set(key, list);
      } else {
        list.push(i);
      }
    }
  }

  if (beltCount < 2) return [];

  for (let i = 0; i < records.length; i += 1) {
    const r = records[i]!;
    incoming[i] = r.inputKey !== undefined ? (byKey.get(r.inputKey) ?? -1) : -1;
  }
  for (let i = 0; i < records.length; i += 1) {
    const r = records[i]!;
    if (!isBelt(r.itemId) || r.outputKey === undefined) continue;
    const outIdx = byKey.get(r.outputKey) ?? -1;
    if (outIdx >= 0 && isBelt(records[outIdx]!.itemId)) {
      incoming[outIdx] = i;
    }
  }

  let poses: PastePose[] | undefined;
  const mayMerge = (earlier: number, later: number): boolean => {
    poses ??=
      maxLatitude !== undefined ? getPosesForMaxLatitude(area, maxLatitude) : getPoses(area);
    if (poses.length === 0) return false;
    const first = records[earlier]!;
    const second = records[later]!;
    const fp = shiftedPositions[earlier]!;
    const sp = shiftedPositions[later]!;
    const beforeFirst = incoming[earlier]!;
    const beforeSecond = incoming[later]!;
    const afterFirst = first.outputKey !== undefined ? (byKey.get(first.outputKey) ?? -1) : -1;
    const afterSecond = second.outputKey !== undefined ? (byKey.get(second.outputKey) ?? -1) : -1;
    const firstInterior = beforeFirst >= 0 && afterFirst >= 0;
    const secondInterior = beforeSecond >= 0 && afterSecond >= 0;

    for (let pi = 0; pi < poses.length; pi += 1) {
      const pose = poses[pi]!;
      const origin = longitudeOffset(fp, pose.turn);
      const pinShiftY = pose.pinnedLatitude !== undefined ? fp[1] : 0;
      const projectPinned = (pt: Point): Projection =>
        pinShiftY === 0
          ? project(pt, pose, origin)
          : project([pt[0], pt[1] - pinShiftY, pt[2]], pose, origin);
      const a = projectPinned(fp);
      const b = projectPinned(sp);
      const [c, s] = subProj(b, a);
      if (
        minimumSquared(c[1] ** 2, s[1] ** 2, c[1] * s[1], pose) > BUCKET_EDGE ** 2 ||
        minimumSquared(
          c[0] ** 2 + c[2] ** 2,
          s[0] ** 2 + s[2] ** 2,
          c[0] * s[0] + c[2] * s[2],
          pose,
        ) > BUCKET_FACE_SQUARED
      ) {
        continue;
      }
      if (!firstInterior && !secondInterior) return true;
      const neighbours = (inputIdx: number, outputIdx: number): Projection =>
        addProj(
          projectPinned(shiftedPositions[inputIdx]!),
          projectPinned(shiftedPositions[outputIdx]!),
        );
      const aWeighted = firstInterior
        ? addProj(scaleProj(0.7, a), scaleProj(0.15, neighbours(beforeFirst, afterFirst)))
        : a;
      const bNeighbours: Projection = secondInterior
        ? neighbours(beforeSecond, afterSecond)
        : [
            [0, 0, 0],
            [0, 0, 0],
          ];
      const bWeighted = secondInterior
        ? addProj(scaleProj(0.7, b), scaleProj(0.15, bNeighbours))
        : b;
      if (projectionMinimum(subProj(bWeighted, aWeighted), pose) <= REPRESENTATIVE_LIMIT_SQUARED) {
        return true;
      }
      if (
        secondInterior &&
        projectionMinimum(
          subProj(addProj(scaleProj(0.7, bWeighted), scaleProj(0.15, bNeighbours)), aWeighted),
          pose,
        ) <= REPRESENTATIVE_LIMIT_SQUARED
      ) {
        return true;
      }
    }
    return false;
  };

  const results: BeltOverlapPair[] = [];
  if (!indexed) {
    for (let later = 0; later < records.length; later += 1) {
      const cur = records[later]!;
      if (!isBelt(cur.itemId)) continue;
      for (let earlier = 0; earlier < later; earlier += 1) {
        const prior = records[earlier]!;
        if (!isBelt(prior.itemId) || prior.itemId !== cur.itemId) continue;
        if (skipTargetTarget && prior.side === "target" && cur.side === "target") continue;
        if (mayMerge(earlier, later)) {
          results.push({ a: prior, b: cur });
        }
      }
    }
    return results;
  }

  const seenPairs = new Set<number>();
  const n = records.length;
  for (let currentIndex = 0; currentIndex < n; currentIndex += 1) {
    const current = records[currentIndex]!;
    if (!isBelt(current.itemId)) continue;
    const sp = shiftedPositions[currentIndex]!;
    const cx = Math.floor(2 * sp[0]);
    const cy = Math.floor(2 * sp[1]);
    for (let dx = -1; dx <= 1; dx += 1) {
      for (let dy = -1; dy <= 1; dy += 1) {
        const list = buckets.get(packBeltBucketKey(current.itemId, cx + dx, cy + dy));
        if (list === undefined) continue;
        for (let k = 0; k < list.length; k += 1) {
          const otherIndex = list[k]!;
          if (otherIndex <= currentIndex) continue;
          const other = records[otherIndex]!;
          if (skipTargetTarget && current.side === "target" && other.side === "target") continue;
          const op = shiftedPositions[otherIndex]!;
          if (
            Math.abs(sp[0] - op[0]) < 0.5 &&
            Math.abs(sp[1] - op[1]) < 0.5 &&
            Math.abs(radiusOf(sp) - radiusOf(op)) <= BUCKET_DIAGONAL
          ) {
            const pairId = currentIndex * n + otherIndex;
            if (!seenPairs.has(pairId)) {
              seenPairs.add(pairId);
              if (mayMerge(currentIndex, otherIndex)) {
                results.push({ a: current, b: other });
              }
            }
          }
        }
      }
    }
  }
  return results;
}
