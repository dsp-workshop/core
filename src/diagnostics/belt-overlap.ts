/**
 * Native DSP spherical blueprint belt-deduplication (`BELT_OVERLAP`) detector.
 *
 * Why this exists:
 * - When DSP pastes a blueprint onto the spherical planet, `BuildTool_BlueprintPaste` buckets
 *   same-tier belt nodes into exact `0.200001234567891 m` (`BUCKET_WIDTH`) world-space
 *   `hash_one` / `hash_two` deduplication cells and tests weighted neighbor centroids
 *   (`0.7 * p + 0.15 * (in + out)`, only when both neighbors exist) against a strict `< 0.5 m`
 *   representative radius. If two distinct non-adjacent belts fall into the same bucket, DSP
 *   silently merges/corrupts them.
 * - Because every building in `@dspws/core` lives directly in unified planetary coordinates,
 *   deduplication evaluates exact 3D `toWorld()` positions in a single 3D spatial-hash pass.
 */
import { resolveMainInputSlot } from "../analysis/belt-inputs.js";
import { type FactoryStore, KIND_CODE } from "../engine/factory-store.js";
import { type ResolvedMergeTransform, transformGridPoint } from "../engine/merge.js";
import type { FactoryViewBinding } from "../engine/view.js";
import { GRID_ANGLE, LAYER_METRES, SURFACE_RADIUS, toWorld, type Vector3 } from "../math/vec3.js";

export interface BeltRecord {
  readonly side: "target" | "source";
  readonly id: number;
  readonly itemId: number;
  readonly position: readonly [number, number, number];
  readonly endPosition?: readonly [number, number, number];
  /**
   * Signed integer connection keys: `target` uses `+id`, `source` uses `-id`, `0` means none.
   * Safe because every committed `buildingId` is strictly positive (`>= 1`).
   */
  readonly outputKey: number;
  readonly inputKey: number;
  readonly key: number;
  /** World-metre center of a connected non-belt input/output port host, when present. */
  readonly inPortWorld?: Vector3;
  readonly outPortWorld?: Vector3;
}

export interface BeltOverlapPair {
  readonly a: BeltRecord;
  readonly b: BeltRecord;
}

// DSP BuildTool_BlueprintPaste ArrangeOverlapBP deduplication bucket width and strict centroid radius² (0.5 m²).
const BUCKET_WIDTH = 0.200001234567891;
const REPRESENTATIVE_LIMIT_SQUARED = Math.fround(0.25);

const isBelt = (itemId: number): boolean => itemId >= 2001 && itemId <= 2003;

// Bias 0x8000 (±32768 cells = ±6553 m at 0.2 m) keeps `tier <= 3` strictly below 2^50 < Number.MAX_SAFE_INTEGER.
const AXIS_BIAS = 0x8000;
const AXIS_STRIDE = 0x10000;
type CellKey = number | string;

function fastRound(x: number): number {
  return Math.trunc(x > 0 ? x + 0.5 : x - 0.5);
}

function pack3DBeltCell(tier: number, cx: number, cy: number, cz: number): CellKey {
  if (
    tier >= 0 &&
    tier <= 3 &&
    cx >= -AXIS_BIAS &&
    cx < AXIS_BIAS &&
    cy >= -AXIS_BIAS &&
    cy < AXIS_BIAS &&
    cz >= -AXIS_BIAS &&
    cz < AXIS_BIAS
  ) {
    return (
      ((tier * AXIS_STRIDE + (cx + AXIS_BIAS)) * AXIS_STRIDE + (cy + AXIS_BIAS)) * AXIS_STRIDE +
      (cz + AXIS_BIAS)
    );
  }
  return `${tier}:${cx}:${cy}:${cz}`;
}

/** Exact DSP `BuildTool_BlueprintPaste.hash_one` bucket key for a belt node in world metres. */
export function hashOneBeltKey(tier: number, wx: number, wy: number, wz: number): CellKey {
  return pack3DBeltCell(
    tier,
    fastRound((wx + 0.10123456789101112) / BUCKET_WIDTH),
    fastRound((wy + 0.11234567891011121) / BUCKET_WIDTH),
    fastRound((wz + 0.12345678910111212) / BUCKET_WIDTH),
  );
}

/** Exact DSP `BuildTool_BlueprintPaste.hash_two` bucket key for a belt node in world metres. */
export function hashTwoBeltKey(tier: number, wx: number, wy: number, wz: number): CellKey {
  return pack3DBeltCell(
    tier,
    fastRound((wx + 0.013579111315171921) / BUCKET_WIDTH),
    fastRound((wy + 0.01987654321234568) / BUCKET_WIDTH),
    fastRound((wz + 0.012357111317192328) / BUCKET_WIDTH),
  );
}

// Reusable scratch triple for scalar world-position computation in hot overlap loops.
let _wx = 0;
let _wy = 0;
let _wz = 0;

function computeWorldScratch(x: number, y: number, z: number): void {
  const lat = Math.fround(y * GRID_ANGLE);
  const lon = Math.fround(x * GRID_ANGLE);
  const cosine = Math.fround(Math.cos(lat));
  const radius = Math.fround(SURFACE_RADIUS + Math.fround(z * LAYER_METRES));
  _wx = Math.fround(Math.fround(cosine * Math.fround(Math.sin(lon))) * radius);
  _wy = Math.fround(Math.fround(Math.sin(lat)) * radius);
  _wz = Math.fround(Math.fround(-cosine * Math.fround(Math.cos(lon))) * radius);
}

function insertBucket(map: Map<CellKey, number | number[]>, key: CellKey, idx: number): void {
  const existing = map.get(key);
  if (existing === undefined) map.set(key, idx);
  else if (typeof existing === "number") map.set(key, [existing, idx]);
  else existing.push(idx);
}

function posToWorldInline(x: number, y: number, z: number): Vector3 {
  computeWorldScratch(x, y, z);
  return { x: _wx, y: _wy, z: _wz };
}

/** Collects conveyor belt records for explicit `slots` from a {@link FactoryViewBinding}. */
export function collectOverlapRecordsForSlots(
  binding: FactoryViewBinding,
  side: "target" | "source",
  slots: readonly number[],
  transform?: ResolvedMergeTransform,
): BeltRecord[] {
  const store = binding.store;
  const sideSign = side === "target" ? 1 : -1;
  const includesFn = binding.isFiltered ? (s: number) => binding.includesSlot(s) : undefined;
  const out: BeltRecord[] = [];

  for (let i = 0; i < slots.length; i += 1) {
    const slot = slots[i]!;
    const kindCode = store.kind[slot] ?? 0;
    if (kindCode !== KIND_CODE.ConveyorBelt) continue;
    const id = store.buildingId[slot] ?? 0;
    const itemId = store.itemId[slot] ?? 0;

    let x = store.posX[slot] ?? 0;
    let y = store.posY[slot] ?? 0;
    let z = store.posZ[slot] ?? 0;

    if (transform !== undefined && !transform.isIdentity) {
      const p = transformGridPoint(x, y, z, transform);
      x = p.x;
      y = p.y;
      z = p.z;
    }

    let outputKey = 0;
    let inputKey = 0;
    let inPortWorld: Vector3 | undefined;
    let outPortWorld: Vector3 | undefined;
    const outSlot = store.beltOutSlot[slot] ?? -1;
    if (outSlot >= 0 && (includesFn === undefined || includesFn(outSlot))) {
      outputKey = sideSign * (store.buildingId[outSlot] ?? 0);
    }
    const bIdx = store.sparseIndex[slot] ?? -1;
    if (bIdx >= 0) {
      if (outputKey === 0) {
        const outPortSlot = store.beltPool.outPortBuildingSlot[bIdx] ?? -1;
        if (outPortSlot >= 0 && (includesFn === undefined || includesFn(outPortSlot))) {
          let ox = store.posX[outPortSlot] ?? 0;
          let oy = store.posY[outPortSlot] ?? 0;
          let oz = store.posZ[outPortSlot] ?? 0;
          if (transform !== undefined && !transform.isIdentity) {
            const p = transformGridPoint(ox, oy, oz, transform);
            ox = p.x;
            oy = p.y;
            oz = p.z;
          }
          outPortWorld = posToWorldInline(ox, oy, oz);
        }
      }
      const inPortSlot = store.beltPool.inPortBuildingSlot[bIdx] ?? -1;
      if (inPortSlot >= 0 && (includesFn === undefined || includesFn(inPortSlot))) {
        inputKey = sideSign * (store.buildingId[inPortSlot] ?? 0);
        let ix = store.posX[inPortSlot] ?? 0;
        let iy = store.posY[inPortSlot] ?? 0;
        let iz = store.posZ[inPortSlot] ?? 0;
        if (transform !== undefined && !transform.isIdentity) {
          const p = transformGridPoint(ix, iy, iz, transform);
          ix = p.x;
          iy = p.y;
          iz = p.z;
        }
        inPortWorld = posToWorldInline(ix, iy, iz);
      }
    }
    if (inputKey === 0) {
      const mainIn = resolveMainInputSlot(store, slot, includesFn);
      if (mainIn >= 0) {
        inputKey = sideSign * (store.buildingId[mainIn] ?? 0);
      }
    }

    const rec: BeltRecord = {
      side,
      id,
      itemId,
      position: [x, y, z],
      outputKey,
      inputKey,
      key: sideSign * id,
      ...(inPortWorld !== undefined ? { inPortWorld } : {}),
      ...(outPortWorld !== undefined ? { outPortWorld } : {}),
    };
    out.push(rec);
  }
  return out;
}

/** Collects conveyor belt records from a {@link FactoryViewBinding} with optional placement transform. */
export function collectOverlapRecords(
  binding: FactoryViewBinding,
  side: "target" | "source",
  transform?: ResolvedMergeTransform,
): BeltRecord[] {
  return collectOverlapRecordsForSlots(binding, side, binding.collectSlots(), transform);
}

/**
 * Zero-record TypedArray fast path for single-factory 3D spherical belt-overlap detection.
 * Avoids allocating per-belt `BeltRecord` objects, coordinate tuples, and `byKey` maps.
 */
export function findSingleFactoryBeltOverlaps(
  store: FactoryStore,
  slots: readonly number[],
  includesFn: ((slot: number) => boolean) | undefined,
  onOverlap: (idA: number, idB: number) => void,
): void {
  const totalSlots = slots.length;
  if (totalSlots < 2) return;

  // For sparse subsets (< 1/8 of store), a Map avoids allocating Int32Array(store.count).
  const useSparseMap = totalSlots * 8 < store.count;
  let slotToBeltDense: Int32Array | null = null;
  let slotToBeltMap: Map<number, number> | null = null;
  let beltCount = 0;

  if (useSparseMap) {
    for (let i = 0; i < totalSlots; i += 1) {
      if ((store.kind[slots[i]!] ?? 0) === KIND_CODE.ConveyorBelt) {
        beltCount += 1;
      }
    }
    if (beltCount < 2) return;
    slotToBeltMap = new Map<number, number>();
    let biInit = 0;
    for (let i = 0; i < totalSlots; i += 1) {
      const slot = slots[i]!;
      if ((store.kind[slot] ?? 0) === KIND_CODE.ConveyorBelt) {
        slotToBeltMap.set(slot, biInit++);
      }
    }
  } else {
    slotToBeltDense = new Int32Array(store.count).fill(-1);
    for (let i = 0; i < totalSlots; i += 1) {
      const slot = slots[i]!;
      if ((store.kind[slot] ?? 0) === KIND_CODE.ConveyorBelt) {
        slotToBeltDense[slot] = beltCount++;
      }
    }
    if (beltCount < 2) return;
  }

  const beltSlot = new Int32Array(beltCount);
  const outIdx = new Int32Array(beltCount).fill(-1);
  const inIdx = new Int32Array(beltCount).fill(-1);
  const repX = new Float64Array(beltCount);
  const repY = new Float64Array(beltCount);
  const repZ = new Float64Array(beltCount);
  const buckets1 = new Map<CellKey, number | number[]>();
  const buckets2 = new Map<CellKey, number | number[]>();

  let bi = 0;
  for (let i = 0; i < totalSlots; i += 1) {
    const slot = slots[i]!;
    if ((store.kind[slot] ?? 0) !== KIND_CODE.ConveyorBelt) continue;
    beltSlot[bi] = slot;

    computeWorldScratch(store.posX[slot] ?? 0, store.posY[slot] ?? 0, store.posZ[slot] ?? 0);
    const px = _wx;
    const py = _wy;
    const pz = _wz;

    let hasIn = false;
    let hasOut = false;
    let inWx = 0;
    let inWy = 0;
    let inWz = 0;
    let outWx = 0;
    let outWy = 0;
    let outWz = 0;

    const outSlot = store.beltOutSlot[slot] ?? -1;
    if (outSlot >= 0 && (includesFn === undefined || includesFn(outSlot))) {
      outIdx[bi] =
        slotToBeltDense !== null
          ? (slotToBeltDense[outSlot] ?? -1)
          : (slotToBeltMap!.get(outSlot) ?? -1);
      computeWorldScratch(
        store.posX[outSlot] ?? 0,
        store.posY[outSlot] ?? 0,
        store.posZ[outSlot] ?? 0,
      );
      hasOut = true;
      outWx = _wx;
      outWy = _wy;
      outWz = _wz;
    }
    const bIdx = store.sparseIndex[slot] ?? -1;
    if (bIdx >= 0) {
      if (!hasOut) {
        const outPortSlot = store.beltPool.outPortBuildingSlot[bIdx] ?? -1;
        if (outPortSlot >= 0 && (includesFn === undefined || includesFn(outPortSlot))) {
          computeWorldScratch(
            store.posX[outPortSlot] ?? 0,
            store.posY[outPortSlot] ?? 0,
            store.posZ[outPortSlot] ?? 0,
          );
          hasOut = true;
          outWx = _wx;
          outWy = _wy;
          outWz = _wz;
        }
      }
      const inPortSlot = store.beltPool.inPortBuildingSlot[bIdx] ?? -1;
      if (inPortSlot >= 0 && (includesFn === undefined || includesFn(inPortSlot))) {
        computeWorldScratch(
          store.posX[inPortSlot] ?? 0,
          store.posY[inPortSlot] ?? 0,
          store.posZ[inPortSlot] ?? 0,
        );
        hasIn = true;
        inWx = _wx;
        inWy = _wy;
        inWz = _wz;
      }
    }
    if (!hasIn) {
      const mainIn = resolveMainInputSlot(store, slot, includesFn);
      if (mainIn >= 0) {
        inIdx[bi] =
          slotToBeltDense !== null
            ? (slotToBeltDense[mainIn] ?? -1)
            : (slotToBeltMap!.get(mainIn) ?? -1);
        computeWorldScratch(
          store.posX[mainIn] ?? 0,
          store.posY[mainIn] ?? 0,
          store.posZ[mainIn] ?? 0,
        );
        hasIn = true;
        inWx = _wx;
        inWy = _wy;
        inWz = _wz;
      }
    }

    // DSP ArrangeOverlapBP only averages neighbors when BOTH input and output are present.
    if (hasIn && hasOut) {
      repX[bi] = 0.7 * px + 0.15 * (inWx + outWx);
      repY[bi] = 0.7 * py + 0.15 * (inWy + outWy);
      repZ[bi] = 0.7 * pz + 0.15 * (inWz + outWz);
    } else {
      repX[bi] = px;
      repY[bi] = py;
      repZ[bi] = pz;
    }

    const tier = (store.itemId[slot] ?? 2001) - 2001;
    insertBucket(buckets1, hashOneBeltKey(tier, px, py, pz), bi);
    insertBucket(buckets2, hashTwoBeltKey(tier, px, py, pz), bi);
    bi += 1;
  }

  const emitted = new Set<number>();
  const scanBuckets = (map: Map<CellKey, number | number[]>): void => {
    for (const list of map.values()) {
      if (typeof list === "number") continue;
      for (let a = 0; a < list.length; a += 1) {
        const i = list[a]!;
        const sA = beltSlot[i]!;
        const idA = store.buildingId[sA] ?? 0;
        const aOut = outIdx[i]!;
        const aIn = inIdx[i]!;
        const rAx = repX[i]!;
        const rAy = repY[i]!;
        const rAz = repZ[i]!;
        for (let b = a + 1; b < list.length; b += 1) {
          const j = list[b]!;
          if (j === aOut || j === aIn || outIdx[j] === i || inIdx[j] === i) continue;
          const rx = rAx - repX[j]!;
          const ry = rAy - repY[j]!;
          const rz = rAz - repZ[j]!;
          if (rx * rx + ry * ry + rz * rz < REPRESENTATIVE_LIMIT_SQUARED) {
            const lo = Math.min(i, j);
            const hi = Math.max(i, j);
            const pairKey = lo * beltCount + hi;
            if (!emitted.has(pairKey)) {
              emitted.add(pairKey);
              onOverlap(idA, store.buildingId[beltSlot[j]!] ?? 0);
            }
          }
        }
      }
    }
  };
  scanBuckets(buckets1);
  scanBuckets(buckets2);
}

/**
 * Local zero-full-store-allocation 3D spherical belt-overlap detector for incremental diagnostics.
 * Precondition: `store` is unfiltered; reads full-store neighbor positions directly so weighted
 * centroids match full-factory cold diagnostics exactly.
 */
export function findLocalBeltOverlaps(
  store: FactoryStore,
  beltSlots: readonly number[],
  onOverlap: (idA: number, idB: number) => void,
): void {
  const beltCount = beltSlots.length;
  if (beltCount < 2) return;

  const outSlotArr = new Int32Array(beltCount).fill(-1);
  const inSlotArr = new Int32Array(beltCount).fill(-1);
  const repX = new Float64Array(beltCount);
  const repY = new Float64Array(beltCount);
  const repZ = new Float64Array(beltCount);
  const buckets1 = new Map<CellKey, number | number[]>();
  const buckets2 = new Map<CellKey, number | number[]>();

  const posXCol = store.posX;
  const posYCol = store.posY;
  const posZCol = store.posZ;

  for (let i = 0; i < beltCount; i += 1) {
    const slot = beltSlots[i]!;
    computeWorldScratch(posXCol[slot] ?? 0, posYCol[slot] ?? 0, posZCol[slot] ?? 0);
    const px = _wx;
    const py = _wy;
    const pz = _wz;

    let hasIn = false;
    let hasOut = false;
    let inWx = 0;
    let inWy = 0;
    let inWz = 0;
    let outWx = 0;
    let outWy = 0;
    let outWz = 0;

    const outSlot = store.beltOutSlot[slot] ?? -1;
    outSlotArr[i] = outSlot;
    if (outSlot >= 0) {
      computeWorldScratch(posXCol[outSlot] ?? 0, posYCol[outSlot] ?? 0, posZCol[outSlot] ?? 0);
      hasOut = true;
      outWx = _wx;
      outWy = _wy;
      outWz = _wz;
    }
    const bIdx = store.sparseIndex[slot] ?? -1;
    if (bIdx >= 0) {
      if (!hasOut) {
        const outPortSlot = store.beltPool.outPortBuildingSlot[bIdx] ?? -1;
        if (outPortSlot >= 0) {
          computeWorldScratch(
            posXCol[outPortSlot] ?? 0,
            posYCol[outPortSlot] ?? 0,
            posZCol[outPortSlot] ?? 0,
          );
          hasOut = true;
          outWx = _wx;
          outWy = _wy;
          outWz = _wz;
        }
      }
      const inPortSlot = store.beltPool.inPortBuildingSlot[bIdx] ?? -1;
      if (inPortSlot >= 0) {
        computeWorldScratch(
          posXCol[inPortSlot] ?? 0,
          posYCol[inPortSlot] ?? 0,
          posZCol[inPortSlot] ?? 0,
        );
        hasIn = true;
        inWx = _wx;
        inWy = _wy;
        inWz = _wz;
      }
    }
    if (!hasIn) {
      const mainIn = resolveMainInputSlot(store, slot, undefined);
      if (mainIn >= 0) {
        inSlotArr[i] = mainIn;
        computeWorldScratch(posXCol[mainIn] ?? 0, posYCol[mainIn] ?? 0, posZCol[mainIn] ?? 0);
        hasIn = true;
        inWx = _wx;
        inWy = _wy;
        inWz = _wz;
      }
    }

    if (hasIn && hasOut) {
      repX[i] = 0.7 * px + 0.15 * (inWx + outWx);
      repY[i] = 0.7 * py + 0.15 * (inWy + outWy);
      repZ[i] = 0.7 * pz + 0.15 * (inWz + outWz);
    } else {
      repX[i] = px;
      repY[i] = py;
      repZ[i] = pz;
    }

    const tier = (store.itemId[slot] ?? 2001) - 2001;
    insertBucket(buckets1, hashOneBeltKey(tier, px, py, pz), i);
    insertBucket(buckets2, hashTwoBeltKey(tier, px, py, pz), i);
  }

  const emitted = new Set<number>();
  const scanBuckets = (map: Map<CellKey, number | number[]>): void => {
    for (const list of map.values()) {
      if (typeof list === "number") continue;
      for (let a = 0; a < list.length; a += 1) {
        const i = list[a]!;
        const sA = beltSlots[i]!;
        const idA = store.buildingId[sA] ?? 0;
        const aOutSlot = outSlotArr[i]!;
        const aInSlot = inSlotArr[i]!;
        for (let b = a + 1; b < list.length; b += 1) {
          const j = list[b]!;
          const sB = beltSlots[j]!;
          if (sB === aOutSlot || sB === aInSlot || outSlotArr[j] === sA || inSlotArr[j] === sA) {
            continue;
          }
          const rx = repX[i]! - repX[j]!;
          const ry = repY[i]! - repY[j]!;
          const rz = repZ[i]! - repZ[j]!;
          if (rx * rx + ry * ry + rz * rz < REPRESENTATIVE_LIMIT_SQUARED) {
            const lo = Math.min(i, j);
            const hi = Math.max(i, j);
            const pairKey = lo * beltCount + hi;
            if (!emitted.has(pairKey)) {
              emitted.add(pairKey);
              onOverlap(idA, store.buildingId[sB] ?? 0);
            }
          }
        }
      }
    }
  };
  scanBuckets(buckets1);
  scanBuckets(buckets2);
}

/**
 * Evaluates native DSP 3D spherical belt deduplication bucket overlap across `records`.
 * If `skipTargetTarget` is `true`, skips pure target-target pairs.
 * If `skipSourceSource` is `true`, skips pure source-source pairs.
 */
export function findBeltOverlapPairs(
  records: readonly BeltRecord[],
  skipTargetTarget: boolean,
  skipSourceSource = false,
): BeltOverlapPair[] {
  if (records.length < 2) return [];

  const n = records.length;
  const worldPos = new Array<Vector3>(n);
  const byKey = new Map<number, number>();
  const buckets1 = new Map<CellKey, number | number[]>();
  const buckets2 = new Map<CellKey, number | number[]>();
  const incoming = new Int32Array(n).fill(-1);
  let beltCount = 0;

  for (let i = 0; i < n; i += 1) {
    const r = records[i]!;
    const wp = toWorld({ x: r.position[0], y: r.position[1], z: r.position[2] });
    worldPos[i] = wp;
    byKey.set(r.key, i);

    if (isBelt(r.itemId)) {
      beltCount += 1;
      const tier = r.itemId - 2001;
      insertBucket(buckets1, hashOneBeltKey(tier, wp.x, wp.y, wp.z), i);
      insertBucket(buckets2, hashTwoBeltKey(tier, wp.x, wp.y, wp.z), i);
    }
  }

  if (beltCount < 2) return [];

  for (let i = 0; i < n; i += 1) {
    const r = records[i]!;
    const inIdx = r.inputKey !== 0 ? (byKey.get(r.inputKey) ?? -1) : -1;
    incoming[i] = inIdx;
  }

  // DSP ArrangeOverlapBP averages 0.7 * self + 0.15 * (in + out) only when BOTH neighbors exist.
  const repX = new Float64Array(n);
  const repY = new Float64Array(n);
  const repZ = new Float64Array(n);
  for (let i = 0; i < n; i += 1) {
    const r = records[i]!;
    if (!isBelt(r.itemId)) continue;
    const p = worldPos[i]!;
    const inIdx = incoming[i]!;
    const outIdx = r.outputKey !== 0 ? (byKey.get(r.outputKey) ?? -1) : -1;
    const prev = inIdx >= 0 && isBelt(records[inIdx]!.itemId) ? worldPos[inIdx]! : r.inPortWorld;
    const next =
      outIdx >= 0 && isBelt(records[outIdx]!.itemId) ? worldPos[outIdx]! : r.outPortWorld;
    if (prev !== undefined && next !== undefined) {
      repX[i] = 0.7 * p.x + 0.15 * (prev.x + next.x);
      repY[i] = 0.7 * p.y + 0.15 * (prev.y + next.y);
      repZ[i] = 0.7 * p.z + 0.15 * (prev.z + next.z);
    } else {
      repX[i] = p.x;
      repY[i] = p.y;
      repZ[i] = p.z;
    }
  }

  const pairs: BeltOverlapPair[] = [];
  const seen = new Set<number>();

  const scanBuckets = (map: Map<CellKey, number | number[]>): void => {
    for (const list of map.values()) {
      if (typeof list === "number") continue;
      for (let x = 0; x < list.length; x += 1) {
        const i = list[x]!;
        const a = records[i]!;
        const aOutIdx = a.outputKey !== 0 ? (byKey.get(a.outputKey) ?? -1) : -1;
        const aInIdx = incoming[i]!;
        for (let y = x + 1; y < list.length; y += 1) {
          const j = list[y]!;
          const b = records[j]!;
          if (skipTargetTarget && a.side === "target" && b.side === "target") continue;
          if (skipSourceSource && a.side === "source" && b.side === "source") continue;
          if (j === aOutIdx || j === aInIdx || b.outputKey === a.key || incoming[j] === i) continue;

          const rx = repX[i]! - repX[j]!;
          const ry = repY[i]! - repY[j]!;
          const rz = repZ[i]! - repZ[j]!;
          if (rx * rx + ry * ry + rz * rz < REPRESENTATIVE_LIMIT_SQUARED) {
            const lo = Math.min(i, j);
            const hi = Math.max(i, j);
            const pairKey = lo * n + hi;
            if (!seen.has(pairKey)) {
              seen.add(pairKey);
              pairs.push({ a: records[lo]!, b: records[hi]! });
            }
          }
        }
      }
    }
  };
  scanBuckets(buckets1);
  scanBuckets(buckets2);

  return pairs;
}
