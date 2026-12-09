import type { Pose } from "../geometry.js";
import type { ItemId } from "../items.js";
import type { Building, BuildingKind, Slot } from "./building.js";
import type { ConveyorBelt } from "./conveyor-belt.js";

/** Sorter item identifiers supporting in-place model upgrades. */
export type SorterItemId =
  | typeof ItemId.SorterMkI
  | typeof ItemId.SorterMkII
  | typeof ItemId.SorterMkIII
  | typeof ItemId.PileSorter;

/** Read-only input or output endpoint of a {@link Sorter}, describing physical placement and cargo connection. */
export interface SorterEndpoint extends Pose {
  /** Sorter owning this endpoint. */
  readonly building: Sorter;
  /** Signed cargo tick offset (`-128..127`) when connected to a conveyor belt, or `undefined` when unconnected or attached to a slot. */
  readonly offset: number | undefined;
  /** Connected conveyor belt, or `undefined` if unconnected or connected to a slot. */
  readonly belt: ConveyorBelt | undefined;
  /** Connected facility slot, or `undefined` if unconnected or connected to a belt. */
  readonly slot: Slot | undefined;
}

/** Creation options for adding a {@link Sorter} via {@link FactoryDraft.add}. */
export interface SorterInitOptions {
  /** Sorter tier item identifier. */
  readonly itemId: SorterItemId;
  /** Physical placement of the input (pickup) endpoint. */
  readonly input: Pose;
  /** Physical placement of the output (insertion) endpoint. */
  readonly output: Pose;
}

/** Read-only cargo sorter with fixed input and output endpoints. */
export interface Sorter extends Building {
  /** Fixed building kind tag (`"Sorter"`). */
  readonly kind: typeof BuildingKind.Sorter;
  /** Active sorter tier. */
  readonly itemId: SorterItemId;
  /** Input (pickup) endpoint of this sorter. */
  readonly input: SorterEndpoint;
  /** Output (insertion) endpoint of this sorter. */
  readonly output: SorterEndpoint;
  /** Item filter restricting picked cargo, or `undefined` for unfiltered transfer. */
  readonly filterId: ItemId | undefined;
}

/** Mutable {@link Sorter} handle valid only inside an active {@link Factory.edit} session. */
export interface SorterDraft extends Sorter {
  /** Active sorter tier. Assigning upgrades or downgrades the sorter in place. */
  itemId: SorterItemId;
  /** Item filter restricting picked cargo, or `undefined` for unfiltered transfer. */
  filterId: ItemId | undefined;
}
