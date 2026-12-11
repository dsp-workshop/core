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
 * Dense, read-only columnar view over all active buildings in a {@link Factory}.
 *
 * Every typed-array slice has exact length `count` covering slots `0..count - 1` without holes.
 * Downstreams (instanced 3D renderers, spatial index builders, analytics, simulators) can iterate
 * these slices linearly with zero per-building object allocation.
 */
export interface FactoryColumns {
  /** Number of active buildings in the factory. */
  readonly count: number;
  /** Monotonic revision incremented on any structural, geometric, or setting mutation. */
  readonly revision: number;
  /** Monotonic revision incremented when building positions, yaws, tilts, variants, or stacks change. */
  readonly geometryRevision: number;
  /** Monotonic revision incremented when buildings are added/removed or belt/port/slot connections change. */
  readonly topologyRevision: number;
  /** Dense stable building identifiers (`int32`, `>= 1`). */
  readonly buildingId: FactoryInt32Column;
  /** Dense native building item identifiers (`uint16`). */
  readonly itemId: FactoryUint16Column;
  /** Dense building variant index (`uint8`): {@link SplitterLayout} (`0`, `1`, or `2`) for splitters, `0` for all other buildings. */
  readonly variant: FactoryUint8Column;
  /** Dense X coordinates in grid cells (`float32`; sorter input endpoint X for sorters). */
  readonly posX: FactoryFloat32Column;
  /** Dense Y coordinates in grid cells (`float32`; sorter input endpoint Y for sorters). */
  readonly posY: FactoryFloat32Column;
  /** Dense Z elevations in height layers (`float32`; sorter input endpoint Z for sorters). */
  readonly posZ: FactoryFloat32Column;
  /** Dense sorter output endpoint X coordinates in grid cells (`float32`; equals `posX` for single-pose buildings). */
  readonly endPosX: FactoryFloat32Column;
  /** Dense sorter output endpoint Y coordinates in grid cells (`float32`; equals `posY` for single-pose buildings). */
  readonly endPosY: FactoryFloat32Column;
  /** Dense sorter output endpoint Z elevations in height layers (`float32`; equals `posZ` for single-pose buildings). */
  readonly endPosZ: FactoryFloat32Column;
  /** Dense horizontal yaw angles in degrees (`float32`). */
  readonly yaw: FactoryFloat32Column;
  /** Dense bank tilt angles in degrees (`float32`). */
  readonly tilt: FactoryFloat32Column;
  /** Dense assigned recipe identifiers (`uint16`, `0` when unset). */
  readonly recipeId: FactoryUint16Column;
  /** Dense assigned filter identifiers (`uint16`, `0` when unset). */
  readonly filterId: FactoryUint16Column;
  /** Dense downstream belt slot index for belts (`int32`, `-1` when none or non-belt). */
  readonly beltOutSlot: FactoryInt32Column;
  /** Dense underlying stacked building slot index (`int32`, `-1` when not stacked on a lower building). */
  readonly stackBottomSlot: FactoryInt32Column;
  /** Dense overlying stacked building slot index (`int32`, `-1` when nothing is stacked on top). */
  readonly stackTopSlot: FactoryInt32Column;

  /**
   * Resolves a stable {@link Building.id} to its current dense slot index in `[0..count - 1]`.
   *
   * @param buildingId - Stable building identifier.
   * @returns Dense slot index, or `-1` if the building is not present or has been removed.
   */
  slotOf(buildingId: number): number;
}
