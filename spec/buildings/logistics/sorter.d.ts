import type { ItemId, SorterItemId } from "../../catalog/items.js";
import type { FactoryError } from "../../error.js";
import type { Pose } from "../../geometry.js";
import type { Building, BuildingKind, Slot } from "../building.js";
import type { CanConsumePower } from "../power/capabilities.js";
import type { ConveyorBelt } from "./conveyor-belt.js";

/** Derived transfer speed of a {@link Sorter} computed from its tier and grid span. */
export type SorterSpeed =
  | {
      /** Standard sorter operating in discrete round trips per second. */
      readonly mode: "roundTrip";
      /** Round trips per second (`300000 / (inserterSTT * span)`). */
      readonly rate: number;
    }
  | {
      /** Pile sorter operating in bidirectional continuous item throughput. */
      readonly mode: "item";
      /** Items transferred per second (`120`). */
      readonly rate: number;
    };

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

/** Creation options for adding a {@link Sorter} via {@link BuildingDraftCollection.add}. */
export interface SorterInitOptions {
  /** Sorter tier item identifier. */
  readonly itemId: SorterItemId;
  /** Physical placement of the input (pickup) endpoint. */
  readonly input: Pose;
  /** Physical placement of the output (insertion) endpoint. */
  readonly output: Pose;
}

/** Read-only cargo sorter with fixed input and output endpoints. */
export interface Sorter extends Building, CanConsumePower {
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
  /**
   * Resolves the native DSP transfer speed of this sorter from its tier and grid span.
   *
   * @returns Derived {@link SorterSpeed}.
   * @throws {@link FactoryError} (`BUILDING_REMOVED`) if this sorter has been removed.
   */
  resolveSpeed(): SorterSpeed;
}

/** Mutable {@link Sorter} handle valid only inside an active `editFactory` session. */
export interface SorterDraft extends Sorter {
  /** Active sorter tier. Assigning upgrades or downgrades the sorter in place. */
  itemId: SorterItemId;
  /** Item filter restricting picked cargo, or `undefined` for unfiltered transfer. */
  filterId: ItemId | undefined;
}
