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
 * Dense, read-only columnar view over all active buildings in a {@link Factory}.
 *
 * Exposed via `factory.buildings.columns`. Every typed-array slice has exact length `count`
 * covering slots `0..count - 1` without holes so downstreams (instanced 3D renderers, spatial
 * index builders, analytics, simulators) can iterate linearly with zero per-building allocation.
 *
 * Lifetime & revision contract:
 * - `.subarray()` views and `slot` indices returned by `slotOf` are valid only until the next
 *   `editFactory`, `undo`, or `redo` call (capacity growth reallocates backing `ArrayBuffer`s and
 *   swap-remove compacts trailing slots).
 * - In-place building tier changes (`itemId`) increment `revision` without incrementing
 *   `geometryRevision` because anchor poses remain unchanged; consumers whose visual model or
 *   collider depends on `itemId` must track `revision` (or compare `itemId` per slot).
 * - Column views are subarrays over larger internal backing buffers with slack capacity. Do not
 *   transfer `column.buffer` directly or assume `column.byteOffset === 0`; use
 *   `(column.buffer, column.byteOffset, column.byteLength)` or copy via `column.slice()`.
 */
export interface BuildingColumns {
  /** Number of active buildings in the factory. */
  readonly count: number;
  /**
   * Monotonic revision incremented on any structural, geometric, tier (`itemId`), or setting
   * mutation.
   */
  readonly revision: number;
  /**
   * Monotonic revision incremented when building positions, yaws, tilts, variants, stacks, or
   * counts change (`itemId` tier changes leave `geometryRevision` unchanged).
   */
  readonly geometryRevision: number;
  /** Monotonic revision incremented when buildings are added/removed or belt/port/slot connections change. */
  readonly topologyRevision: number;
  /** Dense stable building identifiers (`int32`, `>= 1`). */
  readonly buildingId: BuildingInt32Column;
  /** Dense native building item identifiers (`uint16`). */
  readonly itemId: BuildingUint16Column;
  /** Dense building variant index (`uint8`): {@link SplitterLayout} (`0`, `1`, or `2`) for splitters, `0` for all other buildings. */
  readonly variant: BuildingUint8Column;
  /** Dense east-west equatorial angle coordinates in grid units (`float32`, periodic mod `1000`; sorter input endpoint X for sorters). */
  readonly posX: BuildingFloat32Column;
  /** Dense north-south latitude row coordinates (`float32`, buildable range `[-245, +245]`; sorter input endpoint Y for sorters). */
  readonly posY: BuildingFloat32Column;
  /** Dense Z elevations in height layers (`float32`; sorter input endpoint Z for sorters). */
  readonly posZ: BuildingFloat32Column;
  /** Dense sorter output endpoint east-west equatorial angle coordinates (`float32`, periodic mod `1000`; equals `posX` for single-pose buildings). */
  readonly endPosX: BuildingFloat32Column;
  /** Dense sorter output endpoint north-south latitude row coordinates (`float32`, buildable range `[-245, +245]`; equals `posY` for single-pose buildings). */
  readonly endPosY: BuildingFloat32Column;
  /** Dense sorter output endpoint Z elevations in height layers (`float32`; equals `posZ` for single-pose buildings). */
  readonly endPosZ: BuildingFloat32Column;
  /** Dense horizontal yaw angles in degrees (`float32`). */
  readonly yaw: BuildingFloat32Column;
  /** Dense bank tilt angles in degrees (`float32`). */
  readonly tilt: BuildingFloat32Column;
  /** Dense assigned recipe identifiers (`uint16`, `0` when unset). */
  readonly recipeId: BuildingUint16Column;
  /** Dense assigned filter identifiers (`uint16`, `0` when unset). */
  readonly filterId: BuildingUint16Column;
  /** Dense downstream belt slot index for belts (`int32`, `-1` when none or non-belt). */
  readonly beltOutSlot: BuildingInt32Column;
  /** Dense underlying stacked building slot index (`int32`, `-1` when not stacked on a lower building). */
  readonly stackBottomSlot: BuildingInt32Column;
  /** Dense overlying stacked building slot index (`int32`, `-1` when nothing is stacked on top). */
  readonly stackTopSlot: BuildingInt32Column;

  /**
   * Resolves a stable {@link Building.id} to its current dense slot index in `[0..count - 1]`.
   *
   * @param buildingId - Stable building identifier.
   * @returns Dense slot index, or `-1` if the building is not present or has been removed.
   */
  slotOf(buildingId: number): number;
}
