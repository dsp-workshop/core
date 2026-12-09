import type {
  AssemblingMachineDraft,
  AssemblingMachineInitOptions,
} from "./buildings/assembling-machine.js";
import type {
  AnyBuilding,
  AnyBuildingDraft,
  Building,
  BuildingInitOptions,
  CanStack,
  Port,
  Slot,
} from "./buildings/building.js";
import type { ChemicalPlantDraft, ChemicalPlantInitOptions } from "./buildings/chemical-plant.js";
import type {
  ConveyorBelt,
  ConveyorBeltDraft,
  ConveyorBeltInitOptions,
} from "./buildings/conveyor-belt.js";
import type { DepotMkI, DepotMkIDraft, DepotMkIInitOptions } from "./buildings/depot-mk-i.js";
import type { DepotMkII, DepotMkIIDraft, DepotMkIIInitOptions } from "./buildings/depot-mk-ii.js";
import type { Fractionator, FractionatorInitOptions } from "./buildings/fractionator.js";
import type { Lab, LabDraft, LabInitOptions } from "./buildings/lab.js";
import type {
  MiniatureParticleColliderDraft,
  MiniatureParticleColliderInitOptions,
} from "./buildings/miniature-particle-collider.js";
import type { OilRefineryDraft, OilRefineryInitOptions } from "./buildings/oil-refinery.js";
import type {
  SatelliteSubstation,
  SatelliteSubstationInitOptions,
} from "./buildings/satellite-substation.js";
import type { SmelterDraft, SmelterInitOptions } from "./buildings/smelter.js";
import type { Sorter, SorterDraft, SorterEndpoint, SorterInitOptions } from "./buildings/sorter.js";
import type { Splitter, SplitterDraft, SplitterInitOptions } from "./buildings/splitter.js";
import type { SprayCoater, SprayCoaterInitOptions } from "./buildings/spray-coater.js";
import type {
  StorageTank,
  StorageTankDraft,
  StorageTankInitOptions,
} from "./buildings/storage-tank.js";
import type { TeslaTower, TeslaTowerInitOptions } from "./buildings/tesla-tower.js";
import type {
  TrafficMonitorDraft,
  TrafficMonitorInitOptions,
} from "./buildings/traffic-monitor.js";
import type {
  WirelessPowerTower,
  WirelessPowerTowerInitOptions,
} from "./buildings/wireless-power-tower.js";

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
 * Downstreams (spatial BVH, instanced 3D renderers) can scan these slices linearly with zero allocation.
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
  /** Dense effective yaw angles in degrees (`float32`). */
  readonly yaw: FactoryFloat32Column;
  /** Dense bank tilt angles in degrees (`float32`). */
  readonly tilt: FactoryFloat32Column;
  /** Dense assigned recipe identifiers (`uint16`, `0` when unset). */
  readonly recipeId: FactoryUint16Column;
  /** Dense assigned filter identifiers (`uint16`, `0` when unset). */
  readonly filterId: FactoryUint16Column;
  /** Dense downstream belt slot index for belts (`int32`, `-1` when none or non-belt). */
  readonly beltOutSlot: FactoryInt32Column;
  /** Dense primary upstream belt slot index for belts (`int32`, `-1` when none or non-belt). */
  readonly beltMainInSlot: FactoryInt32Column;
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

/**
 * Opaque non-empty incremental delta patch produced by {@link Factory.edit} and {@link Factory.apply}.
 *
 * Passing a patch returned by {@link Factory.edit} into {@link Factory.apply} reverts that edit
 * in `O(Δ)` time and returns the inverse (redo) patch.
 */
export interface FactoryPatch {
  /** Approximate memory footprint of this incremental patch in bytes. */
  readonly byteLength: number;
}

/**
 * Scoped mutable editing session passed to {@link Factory.edit}.
 *
 * All graph operations (adding/removing buildings, connecting/disconnecting cargo edges, and
 * stacking/unstacking buildings) and per-building property edits through `*Draft` handles apply
 * atomically when the {@link Factory.edit} callback returns, or roll back completely if it throws.
 * Mutating through a closed draft or draft handle throws {@link FactoryError} with code `"DRAFT_CLOSED"`.
 */
export interface FactoryDraft {
  /** Active buildings currently owned by the factory in dense slot order. */
  readonly buildings: readonly AnyBuildingDraft[];

  /**
   * Finds an active building by its stable {@link Building.id} and returns its draft handle.
   *
   * @param id - Stable building identifier.
   * @returns Draft handle, or `undefined` if absent or removed.
   */
  getBuilding(id: number): AnyBuildingDraft | undefined;

  /** Adds a new conveyor belt segment to the factory. */
  add(options: ConveyorBeltInitOptions): ConveyorBeltDraft;
  /** Adds a new cargo sorter to the factory. */
  add(options: SorterInitOptions): SorterDraft;
  /** Adds a new four-way splitter to the factory. */
  add(options: SplitterInitOptions): SplitterDraft;
  /** Adds a new traffic monitor to the factory. */
  add(options: TrafficMonitorInitOptions): TrafficMonitorDraft;
  /** Adds a new spray coater to the factory. */
  add(options: SprayCoaterInitOptions): SprayCoater;
  /** Adds a new fractionator to the factory. */
  add(options: FractionatorInitOptions): Fractionator;
  /** Adds a new assembling machine to the factory. */
  add(options: AssemblingMachineInitOptions): AssemblingMachineDraft;
  /** Adds a new smelter to the factory. */
  add(options: SmelterInitOptions): SmelterDraft;
  /** Adds a new chemical plant to the factory. */
  add(options: ChemicalPlantInitOptions): ChemicalPlantDraft;
  /** Adds a new oil refinery to the factory. */
  add(options: OilRefineryInitOptions): OilRefineryDraft;
  /** Adds a new miniature particle collider to the factory. */
  add(options: MiniatureParticleColliderInitOptions): MiniatureParticleColliderDraft;
  /** Adds a new matrix lab layer to the factory. */
  add(options: LabInitOptions): LabDraft;
  /** Adds a new Tesla tower to the factory. */
  add(options: TeslaTowerInitOptions): TeslaTower;
  /** Adds a new wireless power tower to the factory. */
  add(options: WirelessPowerTowerInitOptions): WirelessPowerTower;
  /** Adds a new satellite substation to the factory. */
  add(options: SatelliteSubstationInitOptions): SatelliteSubstation;
  /** Adds a new Mk.I storage depot to the factory. */
  add(options: DepotMkIInitOptions): DepotMkIDraft;
  /** Adds a new Mk.II storage depot to the factory. */
  add(options: DepotMkIIInitOptions): DepotMkIIDraft;
  /** Adds a new fluid storage tank to the factory. */
  add(options: StorageTankInitOptions): StorageTankDraft;
  /** Adds a new building matching the discriminated `itemId` inside `options`. */
  add(options: BuildingInitOptions): AnyBuildingDraft;

  /**
   * Removes an active building from this factory.
   *
   * Throws {@link FactoryError} (`INVALID_STATE`) if the building still has explicit connections or
   * stacking links. Derived relations (belt addons, power grid links) are cleared automatically.
   *
   * @param building - Building handle or stable `buildingId` to remove.
   * @returns `true` if removed, or `false` if the building is already removed or not present.
   */
  remove(building: Building | number): boolean;

  /** Connects `from` belt's tail output into `to` downstream belt. */
  connect(from: ConveyorBelt, to: ConveyorBelt): void;
  /** Connects `from` belt's tail output into `to` building port. */
  connect(from: ConveyorBelt, to: Port): void;
  /** Connects `from` building port as an output feeding cargo into `to` belt. */
  connect(from: Port, to: ConveyorBelt): void;
  /** Connects `from` belt to `to` sorter's input endpoint at `offset` (`-128..127`, defaults to `0`). */
  connect(from: ConveyorBelt, to: Sorter, offset?: number): void;
  /** Connects `from` sorter's output endpoint to `to` belt at `offset` (`-128..127`, defaults to `0`). */
  connect(from: Sorter, to: ConveyorBelt, offset?: number): void;
  /** Connects `from` facility slot to `to` sorter's input endpoint. */
  connect(from: Slot, to: Sorter): void;
  /** Connects `from` sorter's output endpoint to `to` facility slot. */
  connect(from: Sorter, to: Slot): void;

  /** Disconnects a single-connection endpoint (port, slot, or sorter endpoint). No-op if unconnected. */
  disconnect(endpoint: Port | Slot | SorterEndpoint): void;
  /** Disconnects `from` belt's tail output from `to` downstream belt. No-op if not connected. */
  disconnect(from: ConveyorBelt, to: ConveyorBelt): void;
  /** Disconnects `from` belt's tail output from `to` building port. No-op if not connected. */
  disconnect(from: ConveyorBelt, to: Port): void;
  /** Disconnects `from` building port from `to` belt. No-op if not connected. */
  disconnect(from: Port, to: ConveyorBelt): void;
  /** Disconnects `from` belt from `to` sorter's input endpoint. No-op if not connected. */
  disconnect(from: ConveyorBelt, to: Sorter): void;
  /** Disconnects `from` sorter's output endpoint from `to` belt. No-op if not connected. */
  disconnect(from: Sorter, to: ConveyorBelt): void;
  /** Disconnects `from` facility slot from `to` sorter's input endpoint. No-op if not connected. */
  disconnect(from: Slot, to: Sorter): void;
  /** Disconnects `from` sorter's output endpoint from `to` facility slot. No-op if not connected. */
  disconnect(from: Sorter, to: Slot): void;

  /**
   * Disconnects all explicit cargo connections currently attached to `building`.
   * No-op if the building has no explicit connections or is not present.
   */
  disconnectAll(building: Building | number): void;

  /** Stacks `top` splitter directly on top of `bottom` splitter (maximum height `8` layers). */
  stack(top: Splitter, bottom: Splitter): void;
  /** Stacks `top` matrix lab layer directly on top of `bottom` lab layer (maximum height `15` layers). */
  stack(top: Lab, bottom: Lab): void;
  /** Stacks `top` Mk.I storage depot directly on top of a Mk.I depot or splitter (maximum height `8` layers). */
  stack(top: DepotMkI, bottom: DepotMkI | Splitter): void;
  /** Stacks `top` Mk.II storage depot directly on top of another Mk.II depot (maximum height `8` layers). */
  stack(top: DepotMkII, bottom: DepotMkII): void;
  /** Stacks `top` fluid storage tank directly on top of another storage tank (maximum height `8` layers). */
  stack(top: StorageTank, bottom: StorageTank): void;

  /**
   * Detaches `building` from its underlying stacked building without affecting `stackTop`.
   * No-op if `building` is not currently stacked on another building.
   */
  unstack(building: CanStack): void;
}

/**
 * Factory container backed by dense Structure-of-Arrays (SoA) storage with strict read/write separation.
 *
 * All read queries and building handles exposed directly on {@link Factory} are strictly read-only.
 * Every state mutation must occur inside {@link edit} (which commits atomically and returns an
 * incremental undo {@link FactoryPatch}) or by replaying a patch via {@link apply}.
 */
export interface Factory {
  /** Dense read-only SoA columnar view synchronized with all committed edits in this factory. */
  readonly columns: FactoryColumns;
  /** Active read-only building handles currently owned by this factory, in dense slot order. */
  readonly buildings: readonly AnyBuilding[];

  /**
   * Finds an active building by its stable {@link Building.id}.
   *
   * @param id - Stable building identifier.
   * @returns Lightweight read-only building handle, or `undefined` if absent or removed.
   */
  getBuilding(id: number): AnyBuilding | undefined;

  /**
   * Executes an atomic editing session on this factory via a scoped {@link FactoryDraft}.
   *
   * Returning normally commits all edits, bumps affected {@link columns} revisions, closes the draft,
   * and returns an incremental inverse {@link FactoryPatch} suitable for undo via {@link apply},
   * or `undefined` if the edit performed no observable state changes.
   * Throwing any error rolls back all edits in reverse LIFO order (restoring factory state, handles,
   * and the ID allocator), closes the draft, and rethrows the error.
   *
   * @param fn - Synchronous editing callback receiving the mutable {@link FactoryDraft}.
   * @returns Incremental inverse {@link FactoryPatch} reverting this edit, or `undefined` when unchanged.
   * @throws {@link FactoryError} (`EDIT_ACTIVE`) on re-entrant nested calls.
   */
  edit(fn: (draft: FactoryDraft) => void): FactoryPatch | undefined;

  /**
   * Applies an incremental {@link FactoryPatch} produced by {@link edit} or a previous {@link apply} call.
   *
   * Applying an undo patch reverts the edit and returns the corresponding redo patch; applying the
   * redo patch re-applies the edit and returns the undo patch.
   *
   * @param patch - Incremental patch matching this factory's current state revision.
   * @returns Incremental inverse patch reversing the applied changes.
   * @throws {@link FactoryError} (`EDIT_ACTIVE` | `INVALID_PATCH`) if an edit is active or the patch does not match this factory's current state.
   */
  apply(patch: FactoryPatch): FactoryPatch;

  /**
   * Creates an independent deep copy of this factory (or a selected subset of buildings),
   * preserving original stable IDs, allocator high-water mark, placement, settings, and internal links.
   *
   * When `selection` is provided, only explicit connections and adjacent stack links whose
   * endpoints are both in `selection` are retained.
   *
   * @param selection - Optional subset of building handles or IDs to clone.
   * @returns New independent {@link Factory} instance.
   */
  clone(selection?: readonly (Building | number)[]): Factory;
}

/** Creates a new empty {@link Factory}. */
export declare function createFactory(): Factory;
