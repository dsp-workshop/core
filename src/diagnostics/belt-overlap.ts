/**
 * Native DSP spherical blueprint belt-deduplication (`BELT_OVERLAP`) detector.
 *
 * Why this exists:
 * - When DSP pastes a blueprint onto the spherical planet, `BuildTool_BlueprintPaste` buckets
 *   same-tier belt nodes into `0.2 m` (`BUCKET_WIDTH`) 3D world-space deduplication cells and
 *   tests weighted neighbor centroids (`0.7 * p + 0.15 * (prev + next)`) against a `0.5 m`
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
}

export interface BeltOverlapPair {
  readonly a: BeltRecord;
  readonly b: BeltRecord;
}

// DSP BuildTool_BlueprintPaste deduplication bucket width and centroid tolerance margin (metres).
const BUCKET_WIDTH = 0.200001234567891;
const POSITION_MARGIN = 0.005;
const BUCKET_EDGE = BUCKET_WIDTH + POSITION_MARGIN;
const BUCKET_EDGE_SQ = BUCKET_EDGE * BUCKET_EDGE;
const REPRESENTATIVE_LIMIT_SQUARED = (0.5 + POSITION_MARGIN) ** 2;
const HASH_CELL_M = 0.6;

const isBelt = (itemId: number): boolean => itemId >= 2001 && itemId <= 2003;

const AXIS_BIAS = 0x10000;
const AXIS_STRIDE = 0x20000;
type CellKey = number | string;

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
    const outSlot = store.beltOutSlot[slot] ?? -1;
    if (outSlot >= 0 && (includesFn === undefined || includesFn(outSlot))) {
      outputKey = sideSign * (store.buildingId[outSlot] ?? 0);
    }
    const bIdx = store.sparseIndex[slot] ?? -1;
    if (bIdx >= 0) {
      // Port-fed belts intentionally set a non-zero inputKey to suppress resolveMainInputSlot
      // fallback, so the weighted centroid uses prev = self (matching DSP's main-belt rule).
      const inPortSlot = store.beltPool.inPortBuildingSlot[bIdx] ?? -1;
      if (inPortSlot >= 0 && (includesFn === undefined || includesFn(inPortSlot))) {
        inputKey = sideSign * (store.buildingId[inPortSlot] ?? 0);
      }
    }
    if (inputKey === 0) {
      const mainIn = resolveMainInputSlot(store, slot, includesFn);
      if (mainIn >= 0) {
        inputKey = sideSign * (store.buildingId[mainIn] ?? 0);
      }
    }

    out.push({
      side,
      id,
      itemId,
      position: [x, y, z],
      outputKey,
      inputKey,
      key: sideSign * id,
    });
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
  const wx = new Float32Array(beltCount);
  const wy = new Float32Array(beltCount);
  const wz = new Float32Array(beltCount);
  const outIdx = new Int32Array(beltCount).fill(-1);
  const inIdx = new Int32Array(beltCount).fill(-1);
  const repX = new Float64Array(beltCount);
  const repY = new Float64Array(beltCount);
  const repZ = new Float64Array(beltCount);

  // Flat power-of-2 Int32Array intrusive hash table (zero Map/array bucket allocations).
  let tableSize = 16;
  while (tableSize < beltCount * 2) tableSize <<= 1;
  const tableMask = tableSize - 1;
  const head = new Int32Array(tableSize).fill(-1);
  const next = new Int32Array(beltCount);
  const cellX = new Int32Array(beltCount);
  const cellY = new Int32Array(beltCount);
  const cellZ = new Int32Array(beltCount);
  const beltTier = new Uint8Array(beltCount);
  const hashCell = (t: number, x: number, y: number, z: number): number =>
    (Math.imul(x, 73856093) ^
      Math.imul(y, 19349663) ^
      Math.imul(z, 83492791) ^
      Math.imul(t, 2654435761)) &
    tableMask;

  let bi = 0;
  for (let i = 0; i < totalSlots; i += 1) {
    const slot = slots[i]!;
    if ((store.kind[slot] ?? 0) !== KIND_CODE.ConveyorBelt) continue;
    beltSlot[bi] = slot;

    const lat = Math.fround((store.posY[slot] ?? 0) * GRID_ANGLE);
    const lon = Math.fround((store.posX[slot] ?? 0) * GRID_ANGLE);
    const cosine = Math.fround(Math.cos(lat));
    const radius = Math.fround(
      SURFACE_RADIUS + Math.fround((store.posZ[slot] ?? 0) * LAYER_METRES),
    );
    const px = Math.fround(Math.fround(cosine * Math.fround(Math.sin(lon))) * radius);
    const py = Math.fround(Math.fround(Math.sin(lat)) * radius);
    const pz = Math.fround(Math.fround(-cosine * Math.fround(Math.cos(lon))) * radius);
    wx[bi] = px;
    wy[bi] = py;
    wz[bi] = pz;

    const outSlot = store.beltOutSlot[slot] ?? -1;
    if (outSlot >= 0 && (includesFn === undefined || includesFn(outSlot))) {
      outIdx[bi] =
        slotToBeltDense !== null
          ? (slotToBeltDense[outSlot] ?? -1)
          : (slotToBeltMap!.get(outSlot) ?? -1);
    }
    const bIdx = store.sparseIndex[slot] ?? -1;
    // Port-fed belts set hasExplicitIn = true to suppress resolveMainInputSlot fallback (prev = self).
    let hasExplicitIn = false;
    if (bIdx >= 0) {
      const inPortSlot = store.beltPool.inPortBuildingSlot[bIdx] ?? -1;
      if (inPortSlot >= 0 && (includesFn === undefined || includesFn(inPortSlot))) {
        hasExplicitIn = true;
      }
    }
    if (!hasExplicitIn) {
      const mainIn = resolveMainInputSlot(store, slot, includesFn);
      if (mainIn >= 0) {
        inIdx[bi] =
          slotToBeltDense !== null
            ? (slotToBeltDense[mainIn] ?? -1)
            : (slotToBeltMap!.get(mainIn) ?? -1);
      }
    }

    const tier = (store.itemId[slot] ?? 2001) - 2001;
    const cx = Math.floor(px / HASH_CELL_M);
    const cy = Math.floor(py / HASH_CELL_M);
    const cz = Math.floor(pz / HASH_CELL_M);
    beltTier[bi] = tier;
    cellX[bi] = cx;
    cellY[bi] = cy;
    cellZ[bi] = cz;
    const h = hashCell(tier, cx, cy, cz);
    next[bi] = head[h]!;
    head[h] = bi;
    bi += 1;
  }

  for (let i = 0; i < beltCount; i += 1) {
    const px = wx[i]!;
    const py = wy[i]!;
    const pz = wz[i]!;
    const ii = inIdx[i]!;
    const oi = outIdx[i]!;
    const prevX = ii >= 0 ? wx[ii]! : px;
    const prevY = ii >= 0 ? wy[ii]! : py;
    const prevZ = ii >= 0 ? wz[ii]! : pz;
    const nextX = oi >= 0 ? wx[oi]! : px;
    const nextY = oi >= 0 ? wy[oi]! : py;
    const nextZ = oi >= 0 ? wz[oi]! : pz;
    repX[i] = 0.7 * px + 0.15 * (prevX + nextX);
    repY[i] = 0.7 * py + 0.15 * (prevY + nextY);
    repZ[i] = 0.7 * pz + 0.15 * (prevZ + nextZ);
  }

  // 13 strictly-forward neighbor offsets (plus same cell = 14 half-space cells total).
  const FORWARD_OFFSETS: readonly number[] = [
    0, 0, 1, 0, 1, -1, 0, 1, 0, 0, 1, 1, 1, -1, -1, 1, -1, 0, 1, -1, 1, 1, 0, -1, 1, 0, 0, 1, 0, 1,
    1, 1, -1, 1, 1, 0, 1, 1, 1,
  ];
  const maxDistSq = 3 * BUCKET_EDGE_SQ;

  for (let i = 0; i < beltCount; i += 1) {
    const sA = beltSlot[i]!;
    const idA = store.buildingId[sA] ?? 0;
    const tier = beltTier[i]!;
    const ax = wx[i]!;
    const ay = wy[i]!;
    const az = wz[i]!;
    const cx = cellX[i]!;
    const cy = cellY[i]!;
    const cz = cellZ[i]!;
    const aOut = outIdx[i]!;
    const aIn = inIdx[i]!;
    const rAx = repX[i]!;
    const rAy = repY[i]!;
    const rAz = repZ[i]!;

    // 1. Same cell (enforce j > i so each intra-cell pair is tested once).
    for (let j = head[hashCell(tier, cx, cy, cz)]!; j !== -1; j = next[j]!) {
      if (j <= i) continue;
      if (beltTier[j] !== tier || cellX[j] !== cx || cellY[j] !== cy || cellZ[j] !== cz) continue;
      // Check outIdx[j] === i as well as aIn/aOut so T-junction side branches are exempt
      // even though aIn stores only the primary incoming belt.
      if (j === aOut || j === aIn || outIdx[j] === i || inIdx[j] === i) continue;
      const dxp = ax - wx[j]!;
      const dyp = ay - wy[j]!;
      const dzp = az - wz[j]!;
      if (
        dxp > BUCKET_EDGE ||
        dxp < -BUCKET_EDGE ||
        dyp > BUCKET_EDGE ||
        dyp < -BUCKET_EDGE ||
        dzp > BUCKET_EDGE ||
        dzp < -BUCKET_EDGE
      ) {
        continue;
      }
      if (dxp * dxp + dyp * dyp + dzp * dzp > maxDistSq) continue;
      const rx = rAx - repX[j]!;
      const ry = rAy - repY[j]!;
      const rz = rAz - repZ[j]!;
      if (rx * rx + ry * ry + rz * rz <= REPRESENTATIVE_LIMIT_SQUARED) {
        onOverlap(idA, store.buildingId[beltSlot[j]!] ?? 0);
      }
    }

    // 2. 13 strictly-forward cells (no j > i check so every cross-cell pair is tested once).
    for (let o = 0; o < FORWARD_OFFSETS.length; o += 3) {
      const nx = cx + FORWARD_OFFSETS[o]!;
      const ny = cy + FORWARD_OFFSETS[o + 1]!;
      const nz = cz + FORWARD_OFFSETS[o + 2]!;
      for (let j = head[hashCell(tier, nx, ny, nz)]!; j !== -1; j = next[j]!) {
        if (beltTier[j] !== tier || cellX[j] !== nx || cellY[j] !== ny || cellZ[j] !== nz) continue;
        if (j === aOut || j === aIn || outIdx[j] === i || inIdx[j] === i) continue;
        const dxp = ax - wx[j]!;
        const dyp = ay - wy[j]!;
        const dzp = az - wz[j]!;
        if (
          dxp > BUCKET_EDGE ||
          dxp < -BUCKET_EDGE ||
          dyp > BUCKET_EDGE ||
          dyp < -BUCKET_EDGE ||
          dzp > BUCKET_EDGE ||
          dzp < -BUCKET_EDGE
        ) {
          continue;
        }
        if (dxp * dxp + dyp * dyp + dzp * dzp > maxDistSq) continue;
        const rx = rAx - repX[j]!;
        const ry = rAy - repY[j]!;
        const rz = rAz - repZ[j]!;
        if (rx * rx + ry * ry + rz * rz <= REPRESENTATIVE_LIMIT_SQUARED) {
          onOverlap(idA, store.buildingId[beltSlot[j]!] ?? 0);
        }
      }
    }
  }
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

  const slotToLocal = new Map<number, number>();
  for (let i = 0; i < beltCount; i += 1) {
    slotToLocal.set(beltSlots[i]!, i);
  }

  const wx = new Float32Array(beltCount);
  const wy = new Float32Array(beltCount);
  const wz = new Float32Array(beltCount);
  const outSlotArr = new Int32Array(beltCount).fill(-1);
  const inSlotArr = new Int32Array(beltCount).fill(-1);
  const repX = new Float64Array(beltCount);
  const repY = new Float64Array(beltCount);
  const repZ = new Float64Array(beltCount);
  const buckets = new Map<CellKey, number[]>();

  const posXCol = store.posX;
  const posYCol = store.posY;
  const posZCol = store.posZ;
  const kindCol = store.kind;
  const isBeltSlot = (s: number): boolean => s >= 0 && (kindCol[s] ?? 0) === KIND_CODE.ConveyorBelt;

  for (let i = 0; i < beltCount; i += 1) {
    const slot = beltSlots[i]!;
    const lat = Math.fround((posYCol[slot] ?? 0) * GRID_ANGLE);
    const lon = Math.fround((posXCol[slot] ?? 0) * GRID_ANGLE);
    const cosine = Math.fround(Math.cos(lat));
    const radius = Math.fround(SURFACE_RADIUS + Math.fround((posZCol[slot] ?? 0) * LAYER_METRES));
    const px = Math.fround(Math.fround(cosine * Math.fround(Math.sin(lon))) * radius);
    const py = Math.fround(Math.fround(Math.sin(lat)) * radius);
    const pz = Math.fround(Math.fround(-cosine * Math.fround(Math.cos(lon))) * radius);
    wx[i] = px;
    wy[i] = py;
    wz[i] = pz;

    const outSlot = store.beltOutSlot[slot] ?? -1;
    outSlotArr[i] = outSlot;
    const bIdx = store.sparseIndex[slot] ?? -1;
    // Port-fed belts set hasExplicitIn = true to suppress resolveMainInputSlot fallback (prev = self).
    let hasExplicitIn = false;
    if (bIdx >= 0) {
      const inPortSlot = store.beltPool.inPortBuildingSlot[bIdx] ?? -1;
      if (inPortSlot >= 0) {
        hasExplicitIn = true;
      }
    }
    if (!hasExplicitIn) {
      const mainIn = resolveMainInputSlot(store, slot, undefined);
      if (mainIn >= 0) {
        inSlotArr[i] = mainIn;
      }
    }

    const tier = (store.itemId[slot] ?? 2001) - 2001;
    const key = pack3DBeltCell(
      tier,
      Math.floor(px / HASH_CELL_M),
      Math.floor(py / HASH_CELL_M),
      Math.floor(pz / HASH_CELL_M),
    );
    const list = buckets.get(key);
    if (list !== undefined) {
      list.push(i);
    } else {
      buckets.set(key, [i]);
    }
  }

  for (let i = 0; i < beltCount; i += 1) {
    const px = wx[i]!;
    const py = wy[i]!;
    const pz = wz[i]!;
    let prevX = px;
    let prevY = py;
    let prevZ = pz;
    const inS = inSlotArr[i]!;
    if (inS >= 0 && isBeltSlot(inS)) {
      const li = slotToLocal.get(inS);
      if (li !== undefined) {
        prevX = wx[li]!;
        prevY = wy[li]!;
        prevZ = wz[li]!;
      } else {
        const lat = Math.fround((posYCol[inS] ?? 0) * GRID_ANGLE);
        const lon = Math.fround((posXCol[inS] ?? 0) * GRID_ANGLE);
        const cosine = Math.fround(Math.cos(lat));
        const radius = Math.fround(
          SURFACE_RADIUS + Math.fround((posZCol[inS] ?? 0) * LAYER_METRES),
        );
        prevX = Math.fround(Math.fround(cosine * Math.fround(Math.sin(lon))) * radius);
        prevY = Math.fround(Math.fround(Math.sin(lat)) * radius);
        prevZ = Math.fround(Math.fround(-cosine * Math.fround(Math.cos(lon))) * radius);
      }
    }
    let nextX = px;
    let nextY = py;
    let nextZ = pz;
    const outS = outSlotArr[i]!;
    if (outS >= 0 && isBeltSlot(outS)) {
      const lo = slotToLocal.get(outS);
      if (lo !== undefined) {
        nextX = wx[lo]!;
        nextY = wy[lo]!;
        nextZ = wz[lo]!;
      } else {
        const lat = Math.fround((posYCol[outS] ?? 0) * GRID_ANGLE);
        const lon = Math.fround((posXCol[outS] ?? 0) * GRID_ANGLE);
        const cosine = Math.fround(Math.cos(lat));
        const radius = Math.fround(
          SURFACE_RADIUS + Math.fround((posZCol[outS] ?? 0) * LAYER_METRES),
        );
        nextX = Math.fround(Math.fround(cosine * Math.fround(Math.sin(lon))) * radius);
        nextY = Math.fround(Math.fround(Math.sin(lat)) * radius);
        nextZ = Math.fround(Math.fround(-cosine * Math.fround(Math.cos(lon))) * radius);
      }
    }
    repX[i] = 0.7 * px + 0.15 * (prevX + nextX);
    repY[i] = 0.7 * py + 0.15 * (prevY + nextY);
    repZ[i] = 0.7 * pz + 0.15 * (prevZ + nextZ);
  }

  for (let i = 0; i < beltCount; i += 1) {
    const sA = beltSlots[i]!;
    const idA = store.buildingId[sA] ?? 0;
    const tier = (store.itemId[sA] ?? 2001) - 2001;
    const ax = wx[i]!;
    const ay = wy[i]!;
    const az = wz[i]!;
    const cx = Math.floor(ax / HASH_CELL_M);
    const cy = Math.floor(ay / HASH_CELL_M);
    const cz = Math.floor(az / HASH_CELL_M);
    const aOutSlot = outSlotArr[i]!;
    const aInSlot = inSlotArr[i]!;

    for (let dx = -1; dx <= 1; dx += 1) {
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dz = -1; dz <= 1; dz += 1) {
          const list = buckets.get(pack3DBeltCell(tier, cx + dx, cy + dy, cz + dz));
          if (list === undefined) continue;
          for (let m = 0; m < list.length; m += 1) {
            const j = list[m]!;
            if (j <= i) continue;
            const sB = beltSlots[j]!;
            // Check outSlotArr[j] === sA to exempt T-junction side branches (aIn holds only the main input).
            if (sB === aOutSlot || sB === aInSlot || outSlotArr[j] === sA || inSlotArr[j] === sA) {
              continue;
            }
            const px = ax - wx[j]!;
            const py = ay - wy[j]!;
            const pz = az - wz[j]!;
            if (
              Math.abs(px) > BUCKET_EDGE ||
              Math.abs(py) > BUCKET_EDGE ||
              Math.abs(pz) > BUCKET_EDGE
            ) {
              continue;
            }
            if (px * px + py * py + pz * pz > 3 * BUCKET_EDGE_SQ) continue;
            const rx = repX[i]! - repX[j]!;
            const ry = repY[i]! - repY[j]!;
            const rz = repZ[i]! - repZ[j]!;
            if (rx * rx + ry * ry + rz * rz <= REPRESENTATIVE_LIMIT_SQUARED) {
              onOverlap(idA, store.buildingId[sB] ?? 0);
            }
          }
        }
      }
    }
  }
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
  const buckets = new Map<CellKey, number[]>();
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
      const key = pack3DBeltCell(
        tier,
        Math.floor(wp.x / HASH_CELL_M),
        Math.floor(wp.y / HASH_CELL_M),
        Math.floor(wp.z / HASH_CELL_M),
      );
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

  for (let i = 0; i < n; i += 1) {
    const r = records[i]!;
    const inIdx = r.inputKey !== 0 ? (byKey.get(r.inputKey) ?? -1) : -1;
    incoming[i] = inIdx;
  }

  // Precompute weighted representative centroids (0.7 * self + 0.15 * (prev + next)).
  const repX = new Float64Array(n);
  const repY = new Float64Array(n);
  const repZ = new Float64Array(n);
  for (let i = 0; i < n; i += 1) {
    const r = records[i]!;
    if (!isBelt(r.itemId)) continue;
    const p = worldPos[i]!;
    const inIdx = incoming[i]!;
    const outIdx = r.outputKey !== 0 ? (byKey.get(r.outputKey) ?? -1) : -1;
    const prev = inIdx >= 0 && isBelt(records[inIdx]!.itemId) ? worldPos[inIdx]! : p;
    const next = outIdx >= 0 && isBelt(records[outIdx]!.itemId) ? worldPos[outIdx]! : p;
    repX[i] = 0.7 * p.x + 0.15 * (prev.x + next.x);
    repY[i] = 0.7 * p.y + 0.15 * (prev.y + next.y);
    repZ[i] = 0.7 * p.z + 0.15 * (prev.z + next.z);
  }

  const pairs: BeltOverlapPair[] = [];
  const seen = new Set<number>();

  for (let i = 0; i < n; i += 1) {
    const a = records[i]!;
    if (!isBelt(a.itemId)) continue;
    const wa = worldPos[i]!;
    const tier = a.itemId - 2001;
    const cx = Math.floor(wa.x / HASH_CELL_M);
    const cy = Math.floor(wa.y / HASH_CELL_M);
    const cz = Math.floor(wa.z / HASH_CELL_M);
    const aOutIdx = a.outputKey !== 0 ? (byKey.get(a.outputKey) ?? -1) : -1;
    const aInIdx = incoming[i]!;

    for (let dx = -1; dx <= 1; dx += 1) {
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dz = -1; dz <= 1; dz += 1) {
          const list = buckets.get(pack3DBeltCell(tier, cx + dx, cy + dy, cz + dz));
          if (list === undefined) continue;
          for (let m = 0; m < list.length; m += 1) {
            const j = list[m]!;
            if (j <= i) continue;
            const b = records[j]!;
            if (skipTargetTarget && a.side === "target" && b.side === "target") continue;
            if (skipSourceSource && a.side === "source" && b.side === "source") continue;
            if (j === aOutIdx || j === aInIdx) continue;
            // Check b.outputKey === a.key to exempt T-junction side branches (incoming holds only the main input).
            if (b.outputKey === a.key || incoming[j] === i) continue;

            const wb = worldPos[j]!;
            const px = wa.x - wb.x;
            const py = wa.y - wb.y;
            const pz = wa.z - wb.z;
            // Same 0.2 m deduplication bucket check (conservative outer envelope matching DSP).
            if (
              Math.abs(px) > BUCKET_EDGE ||
              Math.abs(py) > BUCKET_EDGE ||
              Math.abs(pz) > BUCKET_EDGE
            ) {
              continue;
            }
            if (px * px + py * py + pz * pz > 3 * BUCKET_EDGE_SQ) continue;

            const rx = repX[i]! - repX[j]!;
            const ry = repY[i]! - repY[j]!;
            const rz = repZ[i]! - repZ[j]!;
            if (rx * rx + ry * ry + rz * rz <= REPRESENTATIVE_LIMIT_SQUARED) {
              const pairKey = i * n + j;
              if (!seen.has(pairKey)) {
                seen.add(pairKey);
                pairs.push({ a, b });
              }
            }
          }
        }
      }
    }
  }

  return pairs;
}
