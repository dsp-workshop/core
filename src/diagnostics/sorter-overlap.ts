/**
 * Native DSP spherical blueprint sorter-deduplication (`SORTER_OVERLAP`) detector.
 *
 * Why this exists:
 * - During blueprint paste, DSP's `BuildTool_BlueprintPaste.ArrangeOverlapBP` hashes every sorter
 *   using the asymmetric weighted endpoint vector `V = (71 / 81) * lpos + 1.4234567 * lpos2` into
 *   `0.2 m` 3D world-space buckets, ignoring roll (`tilt`). Two same-tier sorters whose vectors land
 *   in the same bucket are silently collapsed into one even when their rolled build colliders do
 *   not intersect.
 * - Because rolled sorter OBBs can sit `1.66 m` apart while sharing identical endpoints, candidate
 *   lookup MUST hash directly on `V` rather than querying the OBB BVH.
 */
import { type FactoryStore, KIND_CODE } from "../engine/factory-store.js";
import { toWorld } from "../math/vec3.js";

export const SORTER_DEDUP_WEIGHT_IN = 71 / 81;
export const SORTER_DEDUP_WEIGHT_OUT = 1.4234567;
const BUCKET_WIDTH = 0.200001234567891;
const POSITION_MARGIN = 0.005;
export const SORTER_DEDUP_BUCKET_EDGE = BUCKET_WIDTH + POSITION_MARGIN;
export const SORTER_DEDUP_CELL_M = 0.25;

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

/** Computes the native DSP sorter deduplication vector in 3D spherical world metres. */
export function computeSorterDedupVectorWorld(
  posX: number,
  posY: number,
  posZ: number,
  endPosX: number,
  endPosY: number,
  endPosZ: number,
): readonly [number, number, number] {
  const p1 = toWorld({ x: posX, y: posY, z: posZ });
  const p2 = toWorld({ x: endPosX, y: endPosY, z: endPosZ });
  return [
    SORTER_DEDUP_WEIGHT_IN * p1.x + SORTER_DEDUP_WEIGHT_OUT * p2.x,
    SORTER_DEDUP_WEIGHT_IN * p1.y + SORTER_DEDUP_WEIGHT_OUT * p2.y,
    SORTER_DEDUP_WEIGHT_IN * p1.z + SORTER_DEDUP_WEIGHT_OUT * p2.z,
  ];
}

/** Builds a string key for the incremental sorter deduplication spatial hash map. */
export function sorterDedupCellKey(itemId: number, cx: number, cy: number, cz: number): string {
  return `${itemId}:${cx}:${cy}:${cz}`;
}

/**
 * Finds all same-tier sorter pairs within `SORTER_DEDUP_BUCKET_EDGE` along all three axes of the
 * native DSP deduplication vector `V` using a flat 3D spatial hash table (O(k) over `slots`).
 */
export function findSingleFactorySorterOverlaps(
  store: FactoryStore,
  slots: readonly number[],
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
    const [dx, dy, dz] = computeSorterDedupVectorWorld(
      store.posX[slot] ?? 0,
      store.posY[slot] ?? 0,
      store.posZ[slot] ?? 0,
      store.endPosX[slot] ?? 0,
      store.endPosY[slot] ?? 0,
      store.endPosZ[slot] ?? 0,
    );
    const cx = Math.floor(dx / SORTER_DEDUP_CELL_M);
    const cy = Math.floor(dy / SORTER_DEDUP_CELL_M);
    const cz = Math.floor(dz / SORTER_DEDUP_CELL_M);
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
        Math.abs(ax - vx[j]!) <= SORTER_DEDUP_BUCKET_EDGE &&
        Math.abs(ay - vy[j]!) <= SORTER_DEDUP_BUCKET_EDGE &&
        Math.abs(az - vz[j]!) <= SORTER_DEDUP_BUCKET_EDGE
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
          Math.abs(ax - vx[j]!) <= SORTER_DEDUP_BUCKET_EDGE &&
          Math.abs(ay - vy[j]!) <= SORTER_DEDUP_BUCKET_EDGE &&
          Math.abs(az - vz[j]!) <= SORTER_DEDUP_BUCKET_EDGE
        ) {
          onOverlap(idA, ids[j]!);
        }
      }
    }
  }
}

/**
 * Finds all same-tier sorter overlap pairs across `entries`, skipping pure target-target pairs.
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
    const cx = Math.floor(e.vx / SORTER_DEDUP_CELL_M);
    const cy = Math.floor(e.vy / SORTER_DEDUP_CELL_M);
    const cz = Math.floor(e.vz / SORTER_DEDUP_CELL_M);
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
        Math.abs(a.vx - b.vx) <= SORTER_DEDUP_BUCKET_EDGE &&
        Math.abs(a.vy - b.vy) <= SORTER_DEDUP_BUCKET_EDGE &&
        Math.abs(a.vz - b.vz) <= SORTER_DEDUP_BUCKET_EDGE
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
          Math.abs(a.vx - b.vx) <= SORTER_DEDUP_BUCKET_EDGE &&
          Math.abs(a.vy - b.vy) <= SORTER_DEDUP_BUCKET_EDGE &&
          Math.abs(a.vz - b.vz) <= SORTER_DEDUP_BUCKET_EDGE
        ) {
          onOverlap(a, b);
        }
      }
    }
  }
}

/** Pre-built spatial hash of target-side sorters for O(S_source) `diagnoseMerge` probes. */
export interface CachedSorterDedupIndex {
  readonly count: number;
  readonly ids: Int32Array;
  readonly tiers: Int32Array;
  readonly vx: Float64Array;
  readonly vy: Float64Array;
  readonly vz: Float64Array;
  readonly cellX: Int32Array;
  readonly cellY: Int32Array;
  readonly cellZ: Int32Array;
  readonly head: Int32Array;
  readonly next: Int32Array;
  readonly tableMask: number;
}

const ALL_27_OFFSETS: readonly number[] = (() => {
  const arr: number[] = [];
  for (let dx = -1; dx <= 1; dx += 1) {
    for (let dy = -1; dy <= 1; dy += 1) {
      for (let dz = -1; dz <= 1; dz += 1) {
        arr.push(dx, dy, dz);
      }
    }
  }
  return arr;
})();

/** Builds a flat 3D spatial hash index over all sorters in `store`. */
export function buildTargetSorterDedupIndex(store: FactoryStore): CachedSorterDedupIndex {
  let sorterCount = 0;
  for (let slot = 0; slot < store.count; slot += 1) {
    if ((store.kind[slot] ?? 0) === KIND_CODE.Sorter) sorterCount += 1;
  }
  if (sorterCount === 0) {
    return {
      count: 0,
      ids: new Int32Array(0),
      tiers: new Int32Array(0),
      vx: new Float64Array(0),
      vy: new Float64Array(0),
      vz: new Float64Array(0),
      cellX: new Int32Array(0),
      cellY: new Int32Array(0),
      cellZ: new Int32Array(0),
      head: new Int32Array(0),
      next: new Int32Array(0),
      tableMask: 0,
    };
  }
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

  let si = 0;
  for (let slot = 0; slot < store.count; slot += 1) {
    if ((store.kind[slot] ?? 0) !== KIND_CODE.Sorter) continue;
    const itemId = store.itemId[slot] ?? 0;
    const [dx, dy, dz] = computeSorterDedupVectorWorld(
      store.posX[slot] ?? 0,
      store.posY[slot] ?? 0,
      store.posZ[slot] ?? 0,
      store.endPosX[slot] ?? 0,
      store.endPosY[slot] ?? 0,
      store.endPosZ[slot] ?? 0,
    );
    const cx = Math.floor(dx / SORTER_DEDUP_CELL_M);
    const cy = Math.floor(dy / SORTER_DEDUP_CELL_M);
    const cz = Math.floor(dz / SORTER_DEDUP_CELL_M);
    ids[si] = store.buildingId[slot] ?? 0;
    tiers[si] = itemId;
    vx[si] = dx;
    vy[si] = dy;
    vz[si] = dz;
    cellX[si] = cx;
    cellY[si] = cy;
    cellZ[si] = cz;
    const h =
      (Math.imul(cx, 73856093) ^
        Math.imul(cy, 19349663) ^
        Math.imul(cz, 83492791) ^
        Math.imul(itemId, 2654435761)) &
      tableMask;
    next[si] = head[h]!;
    head[h] = si;
    si += 1;
  }

  return { count: sorterCount, ids, tiers, vx, vy, vz, cellX, cellY, cellZ, head, next, tableMask };
}

/** Probes one source sorter against a pre-built {@link CachedSorterDedupIndex}. */
export function probeTargetSorterDedupIndex(
  index: CachedSorterDedupIndex,
  itemId: number,
  svx: number,
  svy: number,
  svz: number,
  onOverlap: (targetId: number) => void,
): void {
  if (index.count === 0) return;
  const cx = Math.floor(svx / SORTER_DEDUP_CELL_M);
  const cy = Math.floor(svy / SORTER_DEDUP_CELL_M);
  const cz = Math.floor(svz / SORTER_DEDUP_CELL_M);
  const { head, next, tableMask, tiers, cellX, cellY, cellZ, vx, vy, vz, ids } = index;
  const hItem = Math.imul(itemId, 2654435761);
  for (let o = 0; o < ALL_27_OFFSETS.length; o += 3) {
    const nx = cx + ALL_27_OFFSETS[o]!;
    const ny = cy + ALL_27_OFFSETS[o + 1]!;
    const nz = cz + ALL_27_OFFSETS[o + 2]!;
    const h =
      (Math.imul(nx, 73856093) ^ Math.imul(ny, 19349663) ^ Math.imul(nz, 83492791) ^ hItem) &
      tableMask;
    for (let j = head[h]!; j !== -1; j = next[j]!) {
      if (tiers[j] !== itemId || cellX[j] !== nx || cellY[j] !== ny || cellZ[j] !== nz) continue;
      if (
        Math.abs(svx - vx[j]!) <= SORTER_DEDUP_BUCKET_EDGE &&
        Math.abs(svy - vy[j]!) <= SORTER_DEDUP_BUCKET_EDGE &&
        Math.abs(svz - vz[j]!) <= SORTER_DEDUP_BUCKET_EDGE
      ) {
        onOverlap(ids[j]!);
      }
    }
  }
}
