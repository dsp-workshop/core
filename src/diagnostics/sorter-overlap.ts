/**
 * Native DSP blueprint sorter-deduplication (`SORTER_OVERLAP`) detector.
 *
 * Why this exists:
 * - During blueprint paste, DSP's `BuildTool_BlueprintPaste.ArrangeOverlapBP` hashes every sorter
 *   using the asymmetric weighted endpoint vector `V = (71 / 81) * lpos + 1.4234567 * lpos2` into
 *   `0.2 m` world-space buckets, ignoring roll (`tilt`). Two same-tier sorters whose vectors land
 *   in the same bucket are silently collapsed into one even when their rolled build colliders do
 *   not intersect.
 * - Because rolled sorter OBBs can sit `1.66 m` apart while sharing identical endpoints, candidate
 *   lookup MUST hash directly on `V` rather than querying the OBB BVH.
 */
import type { FactoryStore } from "../engine/factory-store.js";
import { KIND_CODE } from "../engine/factory-store.js";
import { toMetres } from "../math/vec3.js";
import type { LatitudeEvaluationContext } from "./latitude.js";

const WEIGHT_IN = 71 / 81;
const WEIGHT_OUT = 1.4234567;
const BUCKET_WIDTH = 0.200001234567891;
const POSITION_MARGIN = 0.005;
const BUCKET_EDGE = BUCKET_WIDTH + POSITION_MARGIN;
const HASH_CELL_M = 0.25;

// 13 strictly-forward neighbor offsets (plus same cell = 14 half-space cells total).
const FORWARD_OFFSETS: readonly number[] = [
  0, 0, 1, 0, 1, -1, 0, 1, 0, 0, 1, 1, 1, -1, -1, 1, -1, 0, 1, -1, 1, 1, 0, -1, 1, 0, 0, 1, 0, 1, 1,
  1, -1, 1, 1, 0, 1, 1, 1,
];

export interface SorterOverlapEntry {
  readonly side: "target" | "source";
  readonly id: number;
  readonly itemId: number;
  readonly vx: number;
  readonly vy: number;
  readonly vz: number;
}

/** Computes the native DSP sorter deduplication vector in scaled local metres. */
export function computeSorterDedupVector(
  posX: number,
  posY: number,
  posZ: number,
  endPosX: number,
  endPosY: number,
  endPosZ: number,
  scaleX: number,
): readonly [number, number, number] {
  const p1 = toMetres({ x: posX, y: posY, z: posZ });
  const p2 = toMetres({ x: endPosX, y: endPosY, z: endPosZ });
  const p1x = scaleX === 1 ? p1.x : p1.x * scaleX;
  const p2x = scaleX === 1 ? p2.x : p2.x * scaleX;
  return [
    WEIGHT_IN * p1x + WEIGHT_OUT * p2x,
    WEIGHT_IN * p1.y + WEIGHT_OUT * p2.y,
    WEIGHT_IN * p1.z + WEIGHT_OUT * p2.z,
  ];
}

function getSorterScaleX(posY: number, endPosY: number, latCtx: LatitudeEvaluationContext): number {
  if (!latCtx.active) return 1;
  return latCtx.scaleXAtY((posY + endPosY) * 0.5);
}

/**
 * Finds all same-tier sorter pairs within `BUCKET_EDGE` along all three axes of the native DSP
 * deduplication vector `V` using a flat 3D spatial hash table.
 */
export function findSingleFactorySorterOverlaps(
  store: FactoryStore,
  slots: readonly number[],
  latCtx: LatitudeEvaluationContext,
  onOverlap: (idA: number, idB: number) => void,
): void {
  const totalSlots = slots.length;
  if (totalSlots < 2) return;

  let sorterCount = 0;
  for (let i = 0; i < totalSlots; i += 1) {
    if ((store.kind[slots[i]!] ?? 0) === KIND_CODE.Sorter) {
      sorterCount += 1;
    }
  }
  if (sorterCount < 2) return;

  const ids = new Int32Array(sorterCount);
  const tiers = new Int32Array(sorterCount);
  const vx = new Float64Array(sorterCount);
  const vy = new Float64Array(sorterCount);
  const vz = new Float64Array(sorterCount);
  const cellX = new Int32Array(sorterCount);
  const cellY = new Int32Array(sorterCount);
  const cellZ = new Int32Array(sorterCount);

  let tableSize = 16;
  while (tableSize < sorterCount * 2) tableSize <<= 1;
  const tableMask = tableSize - 1;
  const head = new Int32Array(tableSize).fill(-1);
  const next = new Int32Array(sorterCount);

  const hashCell = (t: number, x: number, y: number, z: number): number =>
    (Math.imul(x, 73856093) ^
      Math.imul(y, 19349663) ^
      Math.imul(z, 83492791) ^
      Math.imul(t, 2654435761)) &
    tableMask;

  let si = 0;
  for (let i = 0; i < totalSlots; i += 1) {
    const slot = slots[i]!;
    if ((store.kind[slot] ?? 0) !== KIND_CODE.Sorter) continue;
    const itemId = store.itemId[slot] ?? 0;
    const py = store.posY[slot] ?? 0;
    const epy = store.endPosY[slot] ?? 0;
    const scaleX = getSorterScaleX(py, epy, latCtx);
    const [dx, dy, dz] = computeSorterDedupVector(
      store.posX[slot] ?? 0,
      py,
      store.posZ[slot] ?? 0,
      store.endPosX[slot] ?? 0,
      epy,
      store.endPosZ[slot] ?? 0,
      scaleX,
    );
    const cx = Math.floor(dx / HASH_CELL_M);
    const cy = Math.floor(dy / HASH_CELL_M);
    const cz = Math.floor(dz / HASH_CELL_M);
    ids[si] = store.buildingId[slot] ?? 0;
    tiers[si] = itemId;
    vx[si] = dx;
    vy[si] = dy;
    vz[si] = dz;
    cellX[si] = cx;
    cellY[si] = cy;
    cellZ[si] = cz;
    const h = hashCell(itemId, cx, cy, cz);
    next[si] = head[h]!;
    head[h] = si;
    si += 1;
  }

  for (let i = 0; i < sorterCount; i += 1) {
    const idA = ids[i]!;
    const tier = tiers[i]!;
    const ax = vx[i]!;
    const ay = vy[i]!;
    const az = vz[i]!;
    const cx = cellX[i]!;
    const cy = cellY[i]!;
    const cz = cellZ[i]!;

    for (let j = head[hashCell(tier, cx, cy, cz)]!; j !== -1; j = next[j]!) {
      if (j <= i) continue;
      if (tiers[j] !== tier || cellX[j] !== cx || cellY[j] !== cy || cellZ[j] !== cz) continue;
      if (
        Math.abs(ax - vx[j]!) <= BUCKET_EDGE &&
        Math.abs(ay - vy[j]!) <= BUCKET_EDGE &&
        Math.abs(az - vz[j]!) <= BUCKET_EDGE
      ) {
        onOverlap(idA, ids[j]!);
      }
    }

    for (let o = 0; o < FORWARD_OFFSETS.length; o += 3) {
      const nx = cx + FORWARD_OFFSETS[o]!;
      const ny = cy + FORWARD_OFFSETS[o + 1]!;
      const nz = cz + FORWARD_OFFSETS[o + 2]!;
      for (let j = head[hashCell(tier, nx, ny, nz)]!; j !== -1; j = next[j]!) {
        if (tiers[j] !== tier || cellX[j] !== nx || cellY[j] !== ny || cellZ[j] !== nz) continue;
        if (
          Math.abs(ax - vx[j]!) <= BUCKET_EDGE &&
          Math.abs(ay - vy[j]!) <= BUCKET_EDGE &&
          Math.abs(az - vz[j]!) <= BUCKET_EDGE
        ) {
          onOverlap(idA, ids[j]!);
        }
      }
    }
  }
}

/**
 * Finds all same-tier sorter overlap pairs across `entries`, optionally skipping pure target-target pairs.
 */
export function findMergeSorterOverlaps(
  entries: readonly SorterOverlapEntry[],
  onOverlap: (a: SorterOverlapEntry, b: SorterOverlapEntry) => void,
): void {
  const n = entries.length;
  if (n < 2) return;

  let tableSize = 16;
  while (tableSize < n * 2) tableSize <<= 1;
  const tableMask = tableSize - 1;
  const head = new Int32Array(tableSize).fill(-1);
  const next = new Int32Array(n);
  const cellX = new Int32Array(n);
  const cellY = new Int32Array(n);
  const cellZ = new Int32Array(n);

  const hashCell = (t: number, x: number, y: number, z: number): number =>
    (Math.imul(x, 73856093) ^
      Math.imul(y, 19349663) ^
      Math.imul(z, 83492791) ^
      Math.imul(t, 2654435761)) &
    tableMask;

  for (let i = 0; i < n; i += 1) {
    const e = entries[i]!;
    const cx = Math.floor(e.vx / HASH_CELL_M);
    const cy = Math.floor(e.vy / HASH_CELL_M);
    const cz = Math.floor(e.vz / HASH_CELL_M);
    cellX[i] = cx;
    cellY[i] = cy;
    cellZ[i] = cz;
    const h = hashCell(e.itemId, cx, cy, cz);
    next[i] = head[h]!;
    head[h] = i;
  }

  for (let i = 0; i < n; i += 1) {
    const a = entries[i]!;
    const cx = cellX[i]!;
    const cy = cellY[i]!;
    const cz = cellZ[i]!;

    for (let j = head[hashCell(a.itemId, cx, cy, cz)]!; j !== -1; j = next[j]!) {
      if (j <= i) continue;
      if (cellX[j] !== cx || cellY[j] !== cy || cellZ[j] !== cz) continue;
      const b = entries[j]!;
      if (a.side === "target" && b.side === "target") continue;
      if (a.itemId !== b.itemId) continue;
      if (
        Math.abs(a.vx - b.vx) <= BUCKET_EDGE &&
        Math.abs(a.vy - b.vy) <= BUCKET_EDGE &&
        Math.abs(a.vz - b.vz) <= BUCKET_EDGE
      ) {
        onOverlap(a, b);
      }
    }

    for (let o = 0; o < FORWARD_OFFSETS.length; o += 3) {
      const nx = cx + FORWARD_OFFSETS[o]!;
      const ny = cy + FORWARD_OFFSETS[o + 1]!;
      const nz = cz + FORWARD_OFFSETS[o + 2]!;
      for (let j = head[hashCell(a.itemId, nx, ny, nz)]!; j !== -1; j = next[j]!) {
        if (cellX[j] !== nx || cellY[j] !== ny || cellZ[j] !== nz) continue;
        const b = entries[j]!;
        if (a.side === "target" && b.side === "target") continue;
        if (a.itemId !== b.itemId) continue;
        if (
          Math.abs(a.vx - b.vx) <= BUCKET_EDGE &&
          Math.abs(a.vy - b.vy) <= BUCKET_EDGE &&
          Math.abs(a.vz - b.vz) <= BUCKET_EDGE
        ) {
          onOverlap(a, b);
        }
      }
    }
  }
}
