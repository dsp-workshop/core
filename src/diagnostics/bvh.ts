/**
 * Incremental flat TypedArray SoA Dynamic AABB Tree (`FactoryBvh`) for broad-phase collision
 * queries in `diagnoseFactory` and `diagnoseMerge`.
 *
 * Architecture & performance design:
 * - Zero-object node storage: All node bounds (`minX..maxZ`), links (`parentOrNext`, `left`,
 *   `right`), AVL `height`, category `nodeMask` (`FACILITY | BELT | SORTER`), and leaf
 *   `nodeBuildingId` live in parallel typed arrays with an intrusive free list (`freeList`).
 * - Lazy incremental sync (`subscribeCommit` + `sync()`): Small edits mark only added/updated
 *   IDs dirty and remove deleted leaves incrementally with SAH insertion + AVL rotations, while
 *   bulk edits (`> max(256, 25% of count)`) flip `needsFullRebuild` for a single O(N log N)
 *   top-down median-partition build using in-place 3-way Dutch National Flag quickselect
 *   (`partitionLeavesAroundMid`) so equal-coordinate grid stripes never degrade to O(N^2).
 * - Category bitmask pruning (`nodeMask`): Internal nodes store the bitwise OR of descendant
 *   masks so belt-vs-facility, sorter-vs-sorter, and belt-overlap queries skip whole subtrees
 *   in one integer check.
 * - OBB cache (`obbCache`) & `WeakMap` lifecycle (`BVH_MAP`): Each `FactoryStore` owns at most
 *   one lazily allocated BVH that is garbage-collected with the store.
 */
import { type FactoryStore, KIND_CODE, slotOf, subscribeCommit } from "../engine/factory-store.js";
import { toWorld } from "../math/vec3.js";
import {
  type Aabb3,
  BELT_COLLIDER_OFFSET_Y,
  BELT_COLLIDER_RADIUS,
  buildBuildingObbsForSlot,
  type ObbBox,
  obbToAabb,
  unionAabb,
} from "./narrow-phase.js";

export const BVH_MASK_FACILITY = 1;
export const BVH_MASK_BELT = 2;
export const BVH_MASK_SORTER = 4;

const FAT_MARGIN = 0.05;
const NULL_NODE = -1;

// Scale fat margin with coordinate magnitude so float32 rounding at extreme coordinates (>= 2^23 m)
// still expands leaf AABBs strictly outward instead of shrinking inward.
function fatMarginFor(coord: number): number {
  return Math.max(FAT_MARGIN, Math.abs(coord) * 1e-6);
}

/** Incremental flat TypedArray SoA Dynamic AABB Tree synchronized via `subscribeCommit`. */
export class FactoryBvh {
  readonly store: FactoryStore;

  private root = NULL_NODE;
  private freeList = NULL_NODE;
  private nodeCount = 0;
  private nodeCap = 0;

  private minX: Float32Array = new Float32Array(0);
  private minY: Float32Array = new Float32Array(0);
  private minZ: Float32Array = new Float32Array(0);
  private maxX: Float32Array = new Float32Array(0);
  private maxY: Float32Array = new Float32Array(0);
  private maxZ: Float32Array = new Float32Array(0);
  private parentOrNext: Int32Array = new Int32Array(0);
  private left: Int32Array = new Int32Array(0);
  private right: Int32Array = new Int32Array(0);
  private height: Int32Array = new Int32Array(0);
  private nodeMask: Uint8Array = new Uint8Array(0);
  // Leaves store immutable buildingId (not dense slot) so the tree stays immune to
  // FactoryStore swap-remove slot churn and maps back to live slots during queryAabb.
  private nodeBuildingId: Int32Array = new Int32Array(0);

  private readonly idToLeaf = new Map<number, number>();
  private readonly obbCache = new Map<number, readonly ObbBox[]>();
  private readonly dirtyUpdates = new Set<number>();
  private readonly dirtyRemovals = new Set<number>();
  private readonly dirtyObbs = new Set<number>();
  private needsFullRebuild = true;
  private readonly stack = new Int32Array(512);

  constructor(store: FactoryStore) {
    this.store = store;
    this.reserveNodes(Math.max(128, store.count * 2));
    // Subscribe only to committed patches; callers must ensure store.activeEdit === null before sync().
    subscribeCommit(store, (_patch, _origin, delta) => {
      if (this.needsFullRebuild) {
        for (let i = 0; i < delta.removedIds.length; i += 1) {
          this.dirtyObbs.add(delta.removedIds[i]!);
        }
        for (let i = 0; i < delta.updatedIds.length; i += 1) {
          this.dirtyObbs.add(delta.updatedIds[i]!);
        }
        return;
      }
      const totalChanges =
        delta.addedIds.length + delta.removedIds.length + delta.updatedIds.length;
      if (totalChanges > Math.max(256, Math.min(8192, Math.floor(store.count * 0.1)))) {
        this.needsFullRebuild = true;
        for (let i = 0; i < delta.removedIds.length; i += 1) {
          this.dirtyObbs.add(delta.removedIds[i]!);
        }
        for (let i = 0; i < delta.updatedIds.length; i += 1) {
          this.dirtyObbs.add(delta.updatedIds[i]!);
        }
        return;
      }
      for (let i = 0; i < delta.removedIds.length; i += 1) {
        const id = delta.removedIds[i]!;
        this.dirtyUpdates.delete(id);
        this.dirtyRemovals.add(id);
      }
      for (let i = 0; i < delta.addedIds.length; i += 1) {
        const id = delta.addedIds[i]!;
        this.dirtyRemovals.delete(id);
        this.dirtyUpdates.add(id);
      }
      for (let i = 0; i < delta.updatedIds.length; i += 1) {
        const id = delta.updatedIds[i]!;
        this.dirtyRemovals.delete(id);
        this.dirtyUpdates.add(id);
      }
    });
  }

  /**
   * Ensures the tree matches the current committed state of `store`.
   * Precondition: `store.activeEdit === null` (mid-edit uncommitted mutations are not reflected).
   */
  sync(): void {
    if (this.needsFullRebuild) {
      this.rebuildAll();
      return;
    }
    if (this.dirtyRemovals.size > 0) {
      for (const id of this.dirtyRemovals) {
        this.obbCache.delete(id);
        this.removeBuildingById(id);
      }
      this.dirtyRemovals.clear();
    }
    if (this.dirtyUpdates.size > 0) {
      for (const id of this.dirtyUpdates) {
        const slot = slotOf(this.store, id);
        const existingLeaf = this.idToLeaf.get(id);
        if (slot >= 0 && existingLeaf !== undefined) {
          // Always invalidate obbCache so in-fat-box moves/rotations refresh narrow-phase OBBs.
          this.obbCache.delete(id);
          // Conveyor belts use a lightweight sphere bound and bypass computeBuildingBounds (OBB builder).
          if ((this.store.kind[slot] ?? 0) !== KIND_CODE.ConveyorBelt) {
            const computed = this.computeBuildingBounds(id, slot);
            if (computed !== null) {
              const a = computed.aabb;
              // Non-geometric updates and tiny moves/rotations whose tight bounds remain inside the
              // existing fat leaf skip remove + SAH re-insertion while keeping obbCache fresh.
              if (
                computed.mask === this.nodeMask[existingLeaf] &&
                a.minX >= this.minX[existingLeaf]! &&
                a.minY >= this.minY[existingLeaf]! &&
                a.minZ >= this.minZ[existingLeaf]! &&
                a.maxX <= this.maxX[existingLeaf]! &&
                a.maxY <= this.maxY[existingLeaf]! &&
                a.maxZ <= this.maxZ[existingLeaf]!
              ) {
                continue;
              }
            }
          }
        }
        this.removeBuildingById(id);
        if (slot >= 0) {
          this.insertBuildingAtSlot(id, slot);
        }
      }
      this.dirtyUpdates.clear();
    }
  }

  /** Returns cached OBB list for `id` (or computes & caches on demand). */
  getObbs(id: number, slot: number): readonly ObbBox[] {
    let obbs = this.obbCache.get(id);
    if (obbs === undefined) {
      obbs = buildBuildingObbsForSlot(this.store, slot);
      this.obbCache.set(id, obbs);
    }
    return obbs;
  }

  /** Queries all candidate `slot` indices whose world AABB overlaps `bounds` matching `mask`. */
  queryAabb(bounds: Aabb3, mask: number, outSlots: number[]): void {
    outSlots.length = 0;
    if (this.root === NULL_NODE) {
      return;
    }
    const qMinX = bounds.minX;
    const qMinY = bounds.minY;
    const qMinZ = bounds.minZ;
    const qMaxX = bounds.maxX;
    const qMaxY = bounds.maxY;
    const qMaxZ = bounds.maxZ;

    let stackTop = 0;
    this.stack[stackTop++] = this.root;
    const idToSlot = this.store.idToSlot;
    const denseLen = idToSlot.length;
    while (stackTop > 0) {
      const node = this.stack[--stackTop]!;
      if (
        (this.nodeMask[node]! & mask) === 0 ||
        this.maxX[node]! < qMinX ||
        this.minX[node]! > qMaxX ||
        this.maxY[node]! < qMinY ||
        this.minY[node]! > qMaxY ||
        this.maxZ[node]! < qMinZ ||
        this.minZ[node]! > qMaxZ
      ) {
        continue;
      }
      const l = this.left[node]!;
      if (l === NULL_NODE) {
        // Translate the leaf's immutable buildingId to its current dense slot; skip if removed.
        const bId = this.nodeBuildingId[node]!;
        const s = bId >= 1 && bId < denseLen ? idToSlot[bId]! : slotOf(this.store, bId);
        if (s >= 0) {
          outSlots.push(s);
        }
      } else {
        const r = this.right[node]!;
        if (stackTop + 2 >= this.stack.length) {
          // Fallback recursion if deeper than 512 (balanced tree height <= 40 for 1M nodes)
          this.queryAabbRecursive(r, qMinX, qMinY, qMinZ, qMaxX, qMaxY, qMaxZ, mask, outSlots);
          this.queryAabbRecursive(l, qMinX, qMinY, qMinZ, qMaxX, qMaxY, qMaxZ, mask, outSlots);
          continue;
        }
        this.stack[stackTop++] = r;
        this.stack[stackTop++] = l;
      }
    }
  }

  private queryAabbRecursive(
    node: number,
    qMinX: number,
    qMinY: number,
    qMinZ: number,
    qMaxX: number,
    qMaxY: number,
    qMaxZ: number,
    mask: number,
    outSlots: number[],
  ): void {
    if (
      (this.nodeMask[node]! & mask) === 0 ||
      this.maxX[node]! < qMinX ||
      this.minX[node]! > qMaxX ||
      this.maxY[node]! < qMinY ||
      this.minY[node]! > qMaxY ||
      this.maxZ[node]! < qMinZ ||
      this.minZ[node]! > qMaxZ
    ) {
      return;
    }
    const l = this.left[node]!;
    if (l === NULL_NODE) {
      const s = slotOf(this.store, this.nodeBuildingId[node]!);
      if (s >= 0) outSlots.push(s);
    } else {
      this.queryAabbRecursive(l, qMinX, qMinY, qMinZ, qMaxX, qMaxY, qMaxZ, mask, outSlots);
      this.queryAabbRecursive(
        this.right[node]!,
        qMinX,
        qMinY,
        qMinZ,
        qMaxX,
        qMaxY,
        qMaxZ,
        mask,
        outSlots,
      );
    }
  }

  private reserveNodes(cap: number): void {
    if (cap <= this.nodeCap) return;
    const prevCap = this.nodeCap;
    const nextCap = Math.max(cap, prevCap === 0 ? 128 : prevCap * 2);

    const growF32 = (old: Float32Array): Float32Array => {
      const next = new Float32Array(nextCap);
      next.set(old);
      return next;
    };
    const growI32 = (old: Int32Array): Int32Array => {
      const next = new Int32Array(nextCap);
      next.set(old);
      return next;
    };
    const nextMask = new Uint8Array(nextCap);
    nextMask.set(this.nodeMask);

    this.minX = growF32(this.minX);
    this.minY = growF32(this.minY);
    this.minZ = growF32(this.minZ);
    this.maxX = growF32(this.maxX);
    this.maxY = growF32(this.maxY);
    this.maxZ = growF32(this.maxZ);
    this.parentOrNext = growI32(this.parentOrNext);
    this.left = growI32(this.left);
    this.right = growI32(this.right);
    this.height = growI32(this.height);
    this.nodeBuildingId = growI32(this.nodeBuildingId);
    this.nodeMask = nextMask;

    for (let i = prevCap; i < nextCap - 1; i += 1) {
      this.parentOrNext[i] = i + 1;
      this.height[i] = -1;
    }
    this.parentOrNext[nextCap - 1] = this.freeList;
    this.height[nextCap - 1] = -1;
    this.freeList = prevCap;
    this.nodeCap = nextCap;
  }

  private allocNode(): number {
    if (this.freeList === NULL_NODE) {
      this.reserveNodes(this.nodeCap * 2);
    }
    const id = this.freeList;
    this.freeList = this.parentOrNext[id]!;
    this.parentOrNext[id] = NULL_NODE;
    this.left[id] = NULL_NODE;
    this.right[id] = NULL_NODE;
    this.height[id] = 0;
    this.nodeMask[id] = 0;
    this.nodeBuildingId[id] = 0;
    this.nodeCount += 1;
    return id;
  }

  private freeNode(node: number): void {
    this.parentOrNext[node] = this.freeList;
    this.height[node] = -1;
    this.freeList = node;
    this.nodeCount -= 1;
  }

  private writeBeltLeafBounds(leaf: number, id: number, slot: number): void {
    const bw = toWorld({
      x: this.store.posX[slot] ?? 0,
      y: this.store.posY[slot] ?? 0,
      z: this.store.posZ[slot] ?? 0,
    });
    // Why: Belt-vs-facility collision is gated by the raw Pass 1 sphere; the inward-pulled
    // Pass 2 capsule only rescues hits that already intersect this sphere.
    const mag = Math.hypot(bw.x, bw.y, bw.z);
    const invMag = mag > 0 ? 1 / mag : 0;
    const sx = bw.x + bw.x * invMag * BELT_COLLIDER_OFFSET_Y;
    const sy = bw.y + bw.y * invMag * BELT_COLLIDER_OFFSET_Y;
    const sz = bw.z + bw.z * invMag * BELT_COLLIDER_OFFSET_Y;
    const r = BELT_COLLIDER_RADIUS;
    const loX = sx - r;
    const loY = sy - r;
    const loZ = sz - r;
    const hiX = sx + r;
    const hiY = sy + r;
    const hiZ = sz + r;
    this.minX[leaf] = loX - fatMarginFor(loX);
    this.minY[leaf] = loY - fatMarginFor(loY);
    this.minZ[leaf] = loZ - fatMarginFor(loZ);
    this.maxX[leaf] = hiX + fatMarginFor(hiX);
    this.maxY[leaf] = hiY + fatMarginFor(hiY);
    this.maxZ[leaf] = hiZ + fatMarginFor(hiZ);
    this.nodeMask[leaf] = BVH_MASK_BELT;
    this.nodeBuildingId[leaf] = id;
  }

  private computeBuildingBounds(
    id: number,
    slot: number,
  ): { readonly aabb: Aabb3; readonly mask: number } | null {
    const kindCode = this.store.kind[slot] ?? 0;
    const obbs = buildBuildingObbsForSlot(this.store, slot);
    this.obbCache.set(id, obbs);
    if (obbs.length === 0) {
      return null;
    }
    let bounds = obbToAabb(obbs[0]!);
    for (let i = 1; i < obbs.length; i += 1) {
      bounds = unionAabb(bounds, obbToAabb(obbs[i]!));
    }
    // obbCache stores unfiltered full-store OBBs; filtered views can exclude a sorter's host
    // building, lengthening that endpoint into a free end (0.35 m center shift + 0.35 m half-extent
    // = 0.70 m reach). Pad sorter leaf AABBs by 0.72 m when either endpoint is slot-attached
    // (2 === SORTER_TARGET_KIND.Slot) so broad-phase queries stay conservative when callers rebuild
    // filtered sorter OBBs with includesFn.
    if (kindCode === KIND_CODE.Sorter) {
      const sIdx = this.store.sparseIndex[slot] ?? -1;
      if (
        sIdx >= 0 &&
        (this.store.sorterPool.inTargetKind[sIdx] === 2 ||
          this.store.sorterPool.outTargetKind[sIdx] === 2)
      ) {
        const pad = 0.72;
        bounds = {
          minX: bounds.minX - pad,
          minY: bounds.minY - pad,
          minZ: bounds.minZ - pad,
          maxX: bounds.maxX + pad,
          maxY: bounds.maxY + pad,
          maxZ: bounds.maxZ + pad,
        };
      }
    }
    return {
      mask: kindCode === KIND_CODE.Sorter ? BVH_MASK_SORTER : BVH_MASK_FACILITY,
      aabb: bounds,
    };
  }

  private rebuildAll(): void {
    this.idToLeaf.clear();
    if (this.dirtyObbs.size > 0) {
      if (this.dirtyObbs.size > this.obbCache.size) {
        this.obbCache.clear();
      } else {
        for (const id of this.dirtyObbs) {
          this.obbCache.delete(id);
        }
      }
      this.dirtyObbs.clear();
    }
    this.dirtyUpdates.clear();
    this.dirtyRemovals.clear();
    this.root = NULL_NODE;
    this.nodeCount = 0;

    const count = this.store.count;
    this.reserveNodes(Math.max(128, count * 2 + 16));
    for (let i = 0; i < this.nodeCap - 1; i += 1) {
      this.parentOrNext[i] = i + 1;
      this.height[i] = -1;
    }
    this.parentOrNext[this.nodeCap - 1] = NULL_NODE;
    this.height[this.nodeCap - 1] = -1;
    this.freeList = 0;

    const leaves = new Int32Array(count);
    let leafCount = 0;
    for (let slot = 0; slot < count; slot += 1) {
      const id = this.store.buildingId[slot] ?? 0;
      if ((this.store.kind[slot] ?? 0) === KIND_CODE.ConveyorBelt) {
        const leaf = this.allocNode();
        this.writeBeltLeafBounds(leaf, id, slot);
        this.idToLeaf.set(id, leaf);
        leaves[leafCount++] = leaf;
        continue;
      }
      const computed = this.computeBuildingBounds(id, slot);
      if (computed === null) continue;
      const leaf = this.allocNode();
      this.minX[leaf] = computed.aabb.minX - fatMarginFor(computed.aabb.minX);
      this.minY[leaf] = computed.aabb.minY - fatMarginFor(computed.aabb.minY);
      this.minZ[leaf] = computed.aabb.minZ - fatMarginFor(computed.aabb.minZ);
      this.maxX[leaf] = computed.aabb.maxX + fatMarginFor(computed.aabb.maxX);
      this.maxY[leaf] = computed.aabb.maxY + fatMarginFor(computed.aabb.maxY);
      this.maxZ[leaf] = computed.aabb.maxZ + fatMarginFor(computed.aabb.maxZ);
      this.nodeMask[leaf] = computed.mask;
      this.nodeBuildingId[leaf] = id;
      this.idToLeaf.set(id, leaf);
      leaves[leafCount++] = leaf;
    }

    if (leafCount > 0) {
      this.root = this.buildTopDown(leaves, 0, leafCount);
    }
    this.needsFullRebuild = false;
  }

  private buildTopDown(leaves: Int32Array, start: number, end: number): number {
    const n = end - start;
    if (n === 1) {
      const leaf = leaves[start]!;
      this.parentOrNext[leaf] = NULL_NODE;
      return leaf;
    }
    if (n === 2) {
      const leftNode = leaves[start]!;
      const rightNode = leaves[start + 1]!;
      const parent = this.allocNode();
      this.left[parent] = leftNode;
      this.right[parent] = rightNode;
      this.parentOrNext[leftNode] = parent;
      this.parentOrNext[rightNode] = parent;
      this.parentOrNext[parent] = NULL_NODE;
      this.height[parent] = 1;
      this.nodeMask[parent] = this.nodeMask[leftNode]! | this.nodeMask[rightNode]!;
      this.minX[parent] = Math.min(this.minX[leftNode]!, this.minX[rightNode]!);
      this.minY[parent] = Math.min(this.minY[leftNode]!, this.minY[rightNode]!);
      this.minZ[parent] = Math.min(this.minZ[leftNode]!, this.minZ[rightNode]!);
      this.maxX[parent] = Math.max(this.maxX[leftNode]!, this.maxX[rightNode]!);
      this.maxY[parent] = Math.max(this.maxY[leftNode]!, this.maxY[rightNode]!);
      this.maxZ[parent] = Math.max(this.maxZ[leftNode]!, this.maxZ[rightNode]!);
      return parent;
    }

    let bMinX = Number.POSITIVE_INFINITY;
    let bMinY = Number.POSITIVE_INFINITY;
    let bMinZ = Number.POSITIVE_INFINITY;
    let bMaxX = Number.NEGATIVE_INFINITY;
    let bMaxY = Number.NEGATIVE_INFINITY;
    let bMaxZ = Number.NEGATIVE_INFINITY;
    for (let i = start; i < end; i += 1) {
      const l = leaves[i]!;
      if (this.minX[l]! < bMinX) bMinX = this.minX[l]!;
      if (this.minY[l]! < bMinY) bMinY = this.minY[l]!;
      if (this.minZ[l]! < bMinZ) bMinZ = this.minZ[l]!;
      if (this.maxX[l]! > bMaxX) bMaxX = this.maxX[l]!;
      if (this.maxY[l]! > bMaxY) bMaxY = this.maxY[l]!;
      if (this.maxZ[l]! > bMaxZ) bMaxZ = this.maxZ[l]!;
    }

    const dx = bMaxX - bMinX;
    const dy = bMaxY - bMinY;
    const dz = bMaxZ - bMinZ;
    const axis = dx >= dy && dx >= dz ? 0 : dz >= dy ? 2 : 1;
    const minArr = axis === 0 ? this.minX : axis === 1 ? this.minY : this.minZ;
    const maxArr = axis === 0 ? this.maxX : axis === 1 ? this.maxY : this.maxZ;
    const mid = start + (n >> 1);
    // In-place quickselect partitions leaves around the median centroid in O(n) average time
    // with zero temporary array slices, reducing full BVH construction from O(N log^2 N) to O(N log N).
    this.partitionLeavesAroundMid(leaves, start, end - 1, mid, minArr, maxArr);

    const leftNode = this.buildTopDown(leaves, start, mid);
    const rightNode = this.buildTopDown(leaves, mid, end);
    const parent = this.allocNode();
    this.left[parent] = leftNode;
    this.right[parent] = rightNode;
    this.parentOrNext[leftNode] = parent;
    this.parentOrNext[rightNode] = parent;
    this.parentOrNext[parent] = NULL_NODE;
    this.height[parent] = 1 + Math.max(this.height[leftNode]!, this.height[rightNode]!);
    this.nodeMask[parent] = this.nodeMask[leftNode]! | this.nodeMask[rightNode]!;
    this.minX[parent] = Math.min(this.minX[leftNode]!, this.minX[rightNode]!);
    this.minY[parent] = Math.min(this.minY[leftNode]!, this.minY[rightNode]!);
    this.minZ[parent] = Math.min(this.minZ[leftNode]!, this.minZ[rightNode]!);
    this.maxX[parent] = Math.max(this.maxX[leftNode]!, this.maxX[rightNode]!);
    this.maxY[parent] = Math.max(this.maxY[leftNode]!, this.maxY[rightNode]!);
    this.maxZ[parent] = Math.max(this.maxZ[leftNode]!, this.maxZ[rightNode]!);
    return parent;
  }

  private partitionLeavesAroundMid(
    leaves: Int32Array,
    leftInit: number,
    rightInit: number,
    k: number,
    minArr: Float32Array,
    maxArr: Float32Array,
  ): void {
    let left = leftInit;
    let right = rightInit;
    while (left < right) {
      const midIdx = (left + right) >> 1;
      const a = leaves[left]!;
      const b = leaves[midIdx]!;
      const c = leaves[right]!;
      const ka = minArr[a]! + maxArr[a]!;
      const kb = minArr[b]! + maxArr[b]!;
      const kc = minArr[c]! + maxArr[c]!;
      // Median-of-three pivot guards against degenerate grid-sorted inputs.
      let pivotIdx = midIdx;
      if ((ka <= kb && kb <= kc) || (kc <= kb && kb <= ka)) {
        pivotIdx = midIdx;
      } else if ((kb <= ka && ka <= kc) || (kc <= ka && ka <= kb)) {
        pivotIdx = left;
      } else {
        pivotIdx = right;
      }
      const pivotLeaf = leaves[pivotIdx]!;
      const pivotKey = minArr[pivotLeaf]! + maxArr[pivotLeaf]!;
      // Three-way Dutch National Flag partition handles equal-coordinate stripes in O(n).
      let lt = left;
      let i = left;
      let gt = right;
      while (i <= gt) {
        const cur = leaves[i]!;
        const key = minArr[cur]! + maxArr[cur]!;
        if (key < pivotKey) {
          leaves[i] = leaves[lt]!;
          leaves[lt] = cur;
          lt += 1;
          i += 1;
        } else if (key > pivotKey) {
          leaves[i] = leaves[gt]!;
          leaves[gt] = cur;
          gt -= 1;
        } else {
          i += 1;
        }
      }
      if (k < lt) {
        right = lt - 1;
      } else if (k > gt) {
        left = gt + 1;
      } else {
        return;
      }
    }
  }

  private insertBuildingAtSlot(id: number, slot: number): void {
    if ((this.store.kind[slot] ?? 0) === KIND_CODE.ConveyorBelt) {
      const leaf = this.allocNode();
      this.writeBeltLeafBounds(leaf, id, slot);
      this.idToLeaf.set(id, leaf);
      this.insertLeaf(leaf);
      return;
    }
    const computed = this.computeBuildingBounds(id, slot);
    if (computed === null) return;
    const leaf = this.allocNode();
    this.minX[leaf] = computed.aabb.minX - fatMarginFor(computed.aabb.minX);
    this.minY[leaf] = computed.aabb.minY - fatMarginFor(computed.aabb.minY);
    this.minZ[leaf] = computed.aabb.minZ - fatMarginFor(computed.aabb.minZ);
    this.maxX[leaf] = computed.aabb.maxX + fatMarginFor(computed.aabb.maxX);
    this.maxY[leaf] = computed.aabb.maxY + fatMarginFor(computed.aabb.maxY);
    this.maxZ[leaf] = computed.aabb.maxZ + fatMarginFor(computed.aabb.maxZ);
    this.nodeMask[leaf] = computed.mask;
    this.nodeBuildingId[leaf] = id;
    this.idToLeaf.set(id, leaf);
    this.insertLeaf(leaf);
  }

  // Box2D-style incremental SAH insertion cost: surface-area growth of subtree `c` plus
  // inherited expansion cost of ancestors above `c`.
  private computeChildInsertCost(
    c: number,
    lMinX: number,
    lMinY: number,
    lMinZ: number,
    lMaxX: number,
    lMaxY: number,
    lMaxZ: number,
    inheritanceCost: number,
  ): number {
    const cArea = boxArea(
      Math.min(this.minX[c]!, lMinX),
      Math.min(this.minY[c]!, lMinY),
      Math.min(this.minZ[c]!, lMinZ),
      Math.max(this.maxX[c]!, lMaxX),
      Math.max(this.maxY[c]!, lMaxY),
      Math.max(this.maxZ[c]!, lMaxZ),
    );
    if (this.left[c]! === NULL_NODE) {
      return cArea + inheritanceCost;
    }
    const oldArea = boxArea(
      this.minX[c]!,
      this.minY[c]!,
      this.minZ[c]!,
      this.maxX[c]!,
      this.maxY[c]!,
      this.maxZ[c]!,
    );
    return cArea - oldArea + inheritanceCost;
  }

  private removeBuildingById(id: number): void {
    this.obbCache.delete(id);
    const leaf = this.idToLeaf.get(id);
    if (leaf === undefined) return;
    this.idToLeaf.delete(id);
    this.removeLeaf(leaf);
    this.freeNode(leaf);
  }

  private insertLeaf(leaf: number): void {
    if (this.root === NULL_NODE) {
      this.root = leaf;
      this.parentOrNext[leaf] = NULL_NODE;
      return;
    }

    const lMinX = this.minX[leaf]!;
    const lMinY = this.minY[leaf]!;
    const lMinZ = this.minZ[leaf]!;
    const lMaxX = this.maxX[leaf]!;
    const lMaxY = this.maxY[leaf]!;
    const lMaxZ = this.maxZ[leaf]!;

    let index = this.root;
    while (this.left[index]! !== NULL_NODE) {
      const child1 = this.left[index]!;
      const child2 = this.right[index]!;
      const uMinX = Math.min(this.minX[index]!, lMinX);
      const uMinY = Math.min(this.minY[index]!, lMinY);
      const uMinZ = Math.min(this.minZ[index]!, lMinZ);
      const uMaxX = Math.max(this.maxX[index]!, lMaxX);
      const uMaxY = Math.max(this.maxY[index]!, lMaxY);
      const uMaxZ = Math.max(this.maxZ[index]!, lMaxZ);

      const area = boxArea(
        this.minX[index]!,
        this.minY[index]!,
        this.minZ[index]!,
        this.maxX[index]!,
        this.maxY[index]!,
        this.maxZ[index]!,
      );
      const combinedArea = boxArea(uMinX, uMinY, uMinZ, uMaxX, uMaxY, uMaxZ);
      const cost = 2 * combinedArea;
      const inheritanceCost = 2 * (combinedArea - area);

      const cost1 = this.computeChildInsertCost(
        child1,
        lMinX,
        lMinY,
        lMinZ,
        lMaxX,
        lMaxY,
        lMaxZ,
        inheritanceCost,
      );
      const cost2 = this.computeChildInsertCost(
        child2,
        lMinX,
        lMinY,
        lMinZ,
        lMaxX,
        lMaxY,
        lMaxZ,
        inheritanceCost,
      );
      if (cost < cost1 && cost < cost2) {
        break;
      }
      index = cost1 < cost2 ? child1 : child2;
    }

    const sibling = index;
    const oldParent = this.parentOrNext[sibling]!;
    const newParent = this.allocNode();
    this.parentOrNext[newParent] = oldParent;
    this.minX[newParent] = Math.min(lMinX, this.minX[sibling]!);
    this.minY[newParent] = Math.min(lMinY, this.minY[sibling]!);
    this.minZ[newParent] = Math.min(lMinZ, this.minZ[sibling]!);
    this.maxX[newParent] = Math.max(lMaxX, this.maxX[sibling]!);
    this.maxY[newParent] = Math.max(lMaxY, this.maxY[sibling]!);
    this.maxZ[newParent] = Math.max(lMaxZ, this.maxZ[sibling]!);
    this.nodeMask[newParent] = this.nodeMask[leaf]! | this.nodeMask[sibling]!;
    this.height[newParent] = this.height[sibling]! + 1;

    if (oldParent !== NULL_NODE) {
      if (this.left[oldParent] === sibling) {
        this.left[oldParent] = newParent;
      } else {
        this.right[oldParent] = newParent;
      }
    } else {
      this.root = newParent;
    }
    this.left[newParent] = sibling;
    this.right[newParent] = leaf;
    this.parentOrNext[sibling] = newParent;
    this.parentOrNext[leaf] = newParent;

    this.refitAncestors(newParent);
  }

  private removeLeaf(leaf: number): void {
    if (leaf === this.root) {
      this.root = NULL_NODE;
      return;
    }
    const parent = this.parentOrNext[leaf]!;
    const grandParent = this.parentOrNext[parent]!;
    const sibling = this.left[parent] === leaf ? this.right[parent]! : this.left[parent]!;

    if (grandParent !== NULL_NODE) {
      if (this.left[grandParent] === parent) {
        this.left[grandParent] = sibling;
      } else {
        this.right[grandParent] = sibling;
      }
      this.parentOrNext[sibling] = grandParent;
      this.freeNode(parent);
      this.refitAncestors(grandParent);
    } else {
      this.root = sibling;
      this.parentOrNext[sibling] = NULL_NODE;
      this.freeNode(parent);
    }
  }

  private refitAncestors(startNode: number): void {
    let index = startNode;
    while (index !== NULL_NODE) {
      index = this.balance(index);
      const child1 = this.left[index]!;
      const child2 = this.right[index]!;
      this.height[index] = 1 + Math.max(this.height[child1]!, this.height[child2]!);
      this.nodeMask[index] = this.nodeMask[child1]! | this.nodeMask[child2]!;
      this.minX[index] = Math.min(this.minX[child1]!, this.minX[child2]!);
      this.minY[index] = Math.min(this.minY[child1]!, this.minY[child2]!);
      this.minZ[index] = Math.min(this.minZ[child1]!, this.minZ[child2]!);
      this.maxX[index] = Math.max(this.maxX[child1]!, this.maxX[child2]!);
      this.maxY[index] = Math.max(this.maxY[child1]!, this.maxY[child2]!);
      this.maxZ[index] = Math.max(this.maxZ[child1]!, this.maxZ[child2]!);
      index = this.parentOrNext[index]!;
    }
  }

  private balance(iA: number): number {
    if (this.left[iA]! === NULL_NODE || this.height[iA]! < 2) {
      return iA;
    }
    const iB = this.left[iA]!;
    const iC = this.right[iA]!;
    const bal = this.height[iC]! - this.height[iB]!;

    if (bal > 1) {
      const iF = this.left[iC]!;
      const iG = this.right[iC]!;
      this.right[iA] = iC;
      this.parentOrNext[iC] = this.parentOrNext[iA]!;
      this.parentOrNext[iA] = iC;
      if (this.parentOrNext[iC] !== NULL_NODE) {
        if (this.left[this.parentOrNext[iC]!] === iA) {
          this.left[this.parentOrNext[iC]!] = iC;
        } else {
          this.right[this.parentOrNext[iC]!] = iC;
        }
      } else {
        this.root = iC;
      }

      if (this.height[iF]! > this.height[iG]!) {
        this.left[iC] = iF;
        this.right[iC] = iA;
        this.right[iA] = iG;
        this.parentOrNext[iG] = iA;
        this.syncInternalNode(iA, iB, iG);
        this.syncInternalNode(iC, iA, iF);
      } else {
        this.left[iC] = iG;
        this.right[iC] = iA;
        this.right[iA] = iF;
        this.parentOrNext[iF] = iA;
        this.syncInternalNode(iA, iB, iF);
        this.syncInternalNode(iC, iA, iG);
      }
      return iC;
    }

    if (bal < -1) {
      const iD = this.left[iB]!;
      const iE = this.right[iB]!;
      this.left[iA] = iB;
      this.parentOrNext[iB] = this.parentOrNext[iA]!;
      this.parentOrNext[iA] = iB;
      if (this.parentOrNext[iB] !== NULL_NODE) {
        if (this.left[this.parentOrNext[iB]!] === iA) {
          this.left[this.parentOrNext[iB]!] = iB;
        } else {
          this.right[this.parentOrNext[iB]!] = iB;
        }
      } else {
        this.root = iB;
      }

      if (this.height[iD]! > this.height[iE]!) {
        this.left[iB] = iD;
        this.right[iB] = iA;
        this.left[iA] = iE;
        this.parentOrNext[iE] = iA;
        this.syncInternalNode(iA, iE, iC);
        this.syncInternalNode(iB, iD, iA);
      } else {
        this.left[iB] = iE;
        this.right[iB] = iA;
        this.left[iA] = iD;
        this.parentOrNext[iD] = iA;
        this.syncInternalNode(iA, iD, iC);
        this.syncInternalNode(iB, iA, iE);
      }
      return iB;
    }

    return iA;
  }

  private syncInternalNode(parent: number, c1: number, c2: number): void {
    this.minX[parent] = Math.min(this.minX[c1]!, this.minX[c2]!);
    this.minY[parent] = Math.min(this.minY[c1]!, this.minY[c2]!);
    this.minZ[parent] = Math.min(this.minZ[c1]!, this.minZ[c2]!);
    this.maxX[parent] = Math.max(this.maxX[c1]!, this.maxX[c2]!);
    this.maxY[parent] = Math.max(this.maxY[c1]!, this.maxY[c2]!);
    this.maxZ[parent] = Math.max(this.maxZ[c1]!, this.maxZ[c2]!);
    this.height[parent] = 1 + Math.max(this.height[c1]!, this.height[c2]!);
    this.nodeMask[parent] = this.nodeMask[c1]! | this.nodeMask[c2]!;
  }
}

function boxArea(
  minX: number,
  minY: number,
  minZ: number,
  maxX: number,
  maxY: number,
  maxZ: number,
): number {
  const dx = maxX - minX;
  const dy = maxY - minY;
  const dz = maxZ - minZ;
  return 2 * (dx * dy + dy * dz + dz * dx);
}

const BVH_MAP = new WeakMap<FactoryStore, FactoryBvh>();

/**
 * Retrieves or creates the incrementally synchronized {@link FactoryBvh} for `store`.
 * Precondition: `store.activeEdit === null` so the tree only observes committed revisions.
 */
export function getSyncedFactoryBvh(store: FactoryStore): FactoryBvh {
  let bvh = BVH_MAP.get(store);
  if (bvh === undefined) {
    bvh = new FactoryBvh(store);
    BVH_MAP.set(store, bvh);
  }
  bvh.sync();
  return bvh;
}
