/**
 * Zero-copy typed-array column facade (`Factory.buildings.columns`) for renderers and bulk
 * analyzers.
 *
 * Design intent & lifetime invariants:
 * - Exposes only dense `[0..count - 1]` `.subarray()` views over primary SoA columns, hiding
 *   over-allocated capacity slack and stripping mutating typed-array methods (`set`, `fill`,
 *   `copyWithin`, `reverse`, `sort`) from the TypeScript type contract.
 * - Ephemeral single-pass lifetime: `.subarray()` slices and `slot` indices returned by `slotOf`
 *   must not be cached across `editFactory`, `undo`, or `redo` calls; capacity growth reallocates
 *   backing `ArrayBuffer`s and swap-remove compacts trailing entities into vacated slots.
 * - Revision semantics: `revision` bumps on every committed mutation (including in-place `itemId`
 *   tier upgrades and recipe/filter edits), whereas `geometryRevision` bumps only when anchor
 *   poses, splitter `variant`, stacks, or entity membership change (`itemId` upgrades preserve
 *   poses and therefore leave `geometryRevision` unchanged).
 */
import { type FactoryStore, slotOf } from "./factory-store.js";

type BuildingColumnView<T extends Float32Array | Int32Array | Uint16Array | Uint8Array> = Pick<
  T,
  | "length"
  | "byteLength"
  | "byteOffset"
  | "buffer"
  | "subarray"
  | "slice"
  | "at"
  | "entries"
  | "keys"
  | "values"
> & {
  readonly [index: number]: number;
  [Symbol.iterator](): ArrayIterator<number>;
};

/** Read-only view over a dense `Float32Array` building SoA column sliced to `[0..count - 1]`. */
export type BuildingFloat32Column = BuildingColumnView<Float32Array>;

/** Read-only view over a dense `Int32Array` building SoA column sliced to `[0..count - 1]`. */
export type BuildingInt32Column = BuildingColumnView<Int32Array>;

/** Read-only view over a dense `Uint16Array` building SoA column sliced to `[0..count - 1]`. */
export type BuildingUint16Column = BuildingColumnView<Uint16Array>;

/** Read-only view over a dense `Uint8Array` building SoA column sliced to `[0..count - 1]`. */
export type BuildingUint8Column = BuildingColumnView<Uint8Array>;

/**
 * Dense, read-only columnar view over all active buildings in a {@link FactoryStore}.
 *
 * Every typed-array slice has exact length `count` covering slots `0..count - 1` without holes.
 */
export interface BuildingColumns {
  readonly count: number;
  readonly revision: number;
  readonly geometryRevision: number;
  readonly topologyRevision: number;
  readonly buildingId: BuildingInt32Column;
  readonly itemId: BuildingUint16Column;
  readonly variant: BuildingUint8Column;
  readonly posX: BuildingFloat32Column;
  readonly posY: BuildingFloat32Column;
  readonly posZ: BuildingFloat32Column;
  readonly endPosX: BuildingFloat32Column;
  readonly endPosY: BuildingFloat32Column;
  readonly endPosZ: BuildingFloat32Column;
  readonly yaw: BuildingFloat32Column;
  readonly tilt: BuildingFloat32Column;
  readonly recipeId: BuildingUint16Column;
  readonly filterId: BuildingUint16Column;
  readonly beltOutSlot: BuildingInt32Column;
  readonly stackBottomSlot: BuildingInt32Column;
  readonly stackTopSlot: BuildingInt32Column;
  slotOf(buildingId: number): number;
}

/**
 * Creates a zero-copy {@link BuildingColumns} view backed by `store` typed arrays.
 * Each column getter returns `.subarray(0, store.count)` directly over the store's backing buffer.
 */
export function createBuildingColumns(store: FactoryStore): BuildingColumns {
  return {
    get count(): number {
      return store.count;
    },
    get revision(): number {
      return store.revision;
    },
    get geometryRevision(): number {
      return store.geometryRevision;
    },
    get topologyRevision(): number {
      return store.topologyRevision;
    },
    get buildingId(): BuildingInt32Column {
      return store.buildingId.subarray(0, store.count);
    },
    get itemId(): BuildingUint16Column {
      return store.itemId.subarray(0, store.count);
    },
    get variant(): BuildingUint8Column {
      return store.variant.subarray(0, store.count);
    },
    get posX(): BuildingFloat32Column {
      return store.posX.subarray(0, store.count);
    },
    get posY(): BuildingFloat32Column {
      return store.posY.subarray(0, store.count);
    },
    get posZ(): BuildingFloat32Column {
      return store.posZ.subarray(0, store.count);
    },
    get endPosX(): BuildingFloat32Column {
      return store.endPosX.subarray(0, store.count);
    },
    get endPosY(): BuildingFloat32Column {
      return store.endPosY.subarray(0, store.count);
    },
    get endPosZ(): BuildingFloat32Column {
      return store.endPosZ.subarray(0, store.count);
    },
    get yaw(): BuildingFloat32Column {
      return store.yaw.subarray(0, store.count);
    },
    get tilt(): BuildingFloat32Column {
      return store.tilt.subarray(0, store.count);
    },
    get recipeId(): BuildingUint16Column {
      return store.recipeId.subarray(0, store.count);
    },
    get filterId(): BuildingUint16Column {
      return store.filterId.subarray(0, store.count);
    },
    get beltOutSlot(): BuildingInt32Column {
      return store.beltOutSlot.subarray(0, store.count);
    },
    get stackBottomSlot(): BuildingInt32Column {
      return store.stackBottomSlot.subarray(0, store.count);
    },
    get stackTopSlot(): BuildingInt32Column {
      return store.stackTopSlot.subarray(0, store.count);
    },
    slotOf(buildingId: number): number {
      return slotOf(store, buildingId);
    },
  };
}
