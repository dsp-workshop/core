import { type FactoryStore, slotOf } from "./factory-store.js";

type FactoryColumnView<T extends Float32Array | Int32Array | Uint16Array | Uint8Array> = Pick<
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

/** Read-only view over a dense `Float32Array` SoA column sliced to `[0..count - 1]`. */
export type FactoryFloat32Column = FactoryColumnView<Float32Array>;

/** Read-only view over a dense `Int32Array` SoA column sliced to `[0..count - 1]`. */
export type FactoryInt32Column = FactoryColumnView<Int32Array>;

/** Read-only view over a dense `Uint16Array` SoA column sliced to `[0..count - 1]`. */
export type FactoryUint16Column = FactoryColumnView<Uint16Array>;

/** Read-only view over a dense `Uint8Array` SoA column sliced to `[0..count - 1]`. */
export type FactoryUint8Column = FactoryColumnView<Uint8Array>;

/**
 * Dense, read-only columnar view over all active buildings in a {@link FactoryStore}.
 *
 * Every typed-array slice has exact length `count` covering slots `0..count - 1` without holes.
 */
export interface FactoryColumns {
  readonly count: number;
  readonly revision: number;
  readonly geometryRevision: number;
  readonly topologyRevision: number;
  readonly buildingId: FactoryInt32Column;
  readonly itemId: FactoryUint16Column;
  readonly variant: FactoryUint8Column;
  readonly posX: FactoryFloat32Column;
  readonly posY: FactoryFloat32Column;
  readonly posZ: FactoryFloat32Column;
  readonly endPosX: FactoryFloat32Column;
  readonly endPosY: FactoryFloat32Column;
  readonly endPosZ: FactoryFloat32Column;
  readonly yaw: FactoryFloat32Column;
  readonly tilt: FactoryFloat32Column;
  readonly recipeId: FactoryUint16Column;
  readonly filterId: FactoryUint16Column;
  readonly beltOutSlot: FactoryInt32Column;
  readonly beltMainInSlot: FactoryInt32Column;
  readonly stackBottomSlot: FactoryInt32Column;
  readonly stackTopSlot: FactoryInt32Column;
  slotOf(buildingId: number): number;
}

/**
 * Creates a zero-copy {@link FactoryColumns} view backed by `store` typed arrays.
 * Each column getter returns `.subarray(0, store.count)` directly over the store's backing buffer.
 */
export function createFactoryColumns(store: FactoryStore): FactoryColumns {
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
    get buildingId(): FactoryInt32Column {
      return store.buildingId.subarray(0, store.count);
    },
    get itemId(): FactoryUint16Column {
      return store.itemId.subarray(0, store.count);
    },
    get variant(): FactoryUint8Column {
      return store.variant.subarray(0, store.count);
    },
    get posX(): FactoryFloat32Column {
      return store.posX.subarray(0, store.count);
    },
    get posY(): FactoryFloat32Column {
      return store.posY.subarray(0, store.count);
    },
    get posZ(): FactoryFloat32Column {
      return store.posZ.subarray(0, store.count);
    },
    get endPosX(): FactoryFloat32Column {
      return store.endPosX.subarray(0, store.count);
    },
    get endPosY(): FactoryFloat32Column {
      return store.endPosY.subarray(0, store.count);
    },
    get endPosZ(): FactoryFloat32Column {
      return store.endPosZ.subarray(0, store.count);
    },
    get yaw(): FactoryFloat32Column {
      return store.yaw.subarray(0, store.count);
    },
    get tilt(): FactoryFloat32Column {
      return store.tilt.subarray(0, store.count);
    },
    get recipeId(): FactoryUint16Column {
      return store.recipeId.subarray(0, store.count);
    },
    get filterId(): FactoryUint16Column {
      return store.filterId.subarray(0, store.count);
    },
    get beltOutSlot(): FactoryInt32Column {
      return store.beltOutSlot.subarray(0, store.count);
    },
    get beltMainInSlot(): FactoryInt32Column {
      return store.beltMainInSlot.subarray(0, store.count);
    },
    get stackBottomSlot(): FactoryInt32Column {
      return store.stackBottomSlot.subarray(0, store.count);
    },
    get stackTopSlot(): FactoryInt32Column {
      return store.stackTopSlot.subarray(0, store.count);
    },
    slotOf(buildingId: number): number {
      return slotOf(store, buildingId);
    },
  };
}
