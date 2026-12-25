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
 *   tier upgrades and recipe/filter edits), `geometryRevision` bumps only when anchor poses,
 *   splitter `variant`, stacks, or entity membership change (`itemId` upgrades preserve poses),
 *   and `topologyRevision` bumps when buildings are added/removed or belt/port/slot edges change.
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
  let cachedCount = -1;
  let cachedBuffer: ArrayBufferLike | null = null;
  let buildingIdView: BuildingInt32Column = store.buildingId.subarray(0, store.count);
  let itemIdView: BuildingUint16Column = store.itemId.subarray(0, store.count);
  let variantView: BuildingUint8Column = store.variant.subarray(0, store.count);
  let posXView: BuildingFloat32Column = store.posX.subarray(0, store.count);
  let posYView: BuildingFloat32Column = store.posY.subarray(0, store.count);
  let posZView: BuildingFloat32Column = store.posZ.subarray(0, store.count);
  let endPosXView: BuildingFloat32Column = store.endPosX.subarray(0, store.count);
  let endPosYView: BuildingFloat32Column = store.endPosY.subarray(0, store.count);
  let endPosZView: BuildingFloat32Column = store.endPosZ.subarray(0, store.count);
  let yawView: BuildingFloat32Column = store.yaw.subarray(0, store.count);
  let tiltView: BuildingFloat32Column = store.tilt.subarray(0, store.count);
  let recipeIdView: BuildingUint16Column = store.recipeId.subarray(0, store.count);
  let filterIdView: BuildingUint16Column = store.filterId.subarray(0, store.count);
  let beltOutSlotView: BuildingInt32Column = store.beltOutSlot.subarray(0, store.count);
  let stackBottomSlotView: BuildingInt32Column = store.stackBottomSlot.subarray(0, store.count);
  let stackTopSlotView: BuildingInt32Column = store.stackTopSlot.subarray(0, store.count);

  const ensureViews = (): void => {
    const count = store.count;
    // Single-buffer check relies on `ensurePrimaryCapacity` reallocating all 16 primary columns in lockstep.
    const buffer = store.buildingId.buffer;
    if (count === cachedCount && buffer === cachedBuffer) return;
    cachedCount = count;
    cachedBuffer = buffer;
    buildingIdView = store.buildingId.subarray(0, count);
    itemIdView = store.itemId.subarray(0, count);
    variantView = store.variant.subarray(0, count);
    posXView = store.posX.subarray(0, count);
    posYView = store.posY.subarray(0, count);
    posZView = store.posZ.subarray(0, count);
    endPosXView = store.endPosX.subarray(0, count);
    endPosYView = store.endPosY.subarray(0, count);
    endPosZView = store.endPosZ.subarray(0, count);
    yawView = store.yaw.subarray(0, count);
    tiltView = store.tilt.subarray(0, count);
    recipeIdView = store.recipeId.subarray(0, count);
    filterIdView = store.filterId.subarray(0, count);
    beltOutSlotView = store.beltOutSlot.subarray(0, count);
    stackBottomSlotView = store.stackBottomSlot.subarray(0, count);
    stackTopSlotView = store.stackTopSlot.subarray(0, count);
  };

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
      ensureViews();
      return buildingIdView;
    },
    get itemId(): BuildingUint16Column {
      ensureViews();
      return itemIdView;
    },
    get variant(): BuildingUint8Column {
      ensureViews();
      return variantView;
    },
    get posX(): BuildingFloat32Column {
      ensureViews();
      return posXView;
    },
    get posY(): BuildingFloat32Column {
      ensureViews();
      return posYView;
    },
    get posZ(): BuildingFloat32Column {
      ensureViews();
      return posZView;
    },
    get endPosX(): BuildingFloat32Column {
      ensureViews();
      return endPosXView;
    },
    get endPosY(): BuildingFloat32Column {
      ensureViews();
      return endPosYView;
    },
    get endPosZ(): BuildingFloat32Column {
      ensureViews();
      return endPosZView;
    },
    get yaw(): BuildingFloat32Column {
      ensureViews();
      return yawView;
    },
    get tilt(): BuildingFloat32Column {
      ensureViews();
      return tiltView;
    },
    get recipeId(): BuildingUint16Column {
      ensureViews();
      return recipeIdView;
    },
    get filterId(): BuildingUint16Column {
      ensureViews();
      return filterIdView;
    },
    get beltOutSlot(): BuildingInt32Column {
      ensureViews();
      return beltOutSlotView;
    },
    get stackBottomSlot(): BuildingInt32Column {
      ensureViews();
      return stackBottomSlotView;
    },
    get stackTopSlot(): BuildingInt32Column {
      ensureViews();
      return stackTopSlotView;
    },
    slotOf(buildingId: number): number {
      return slotOf(store, buildingId);
    },
  };
}
