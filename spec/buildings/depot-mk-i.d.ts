import type { ItemId } from "../items.js";
import type {
  Building,
  BuildingKind,
  CanPlace,
  CanStack,
  CanStore,
  CanStoreDraft,
  HasSlots,
  PlacementAddOptions,
} from "./building.js";
import type { Splitter } from "./splitter.js";

/** Creation options for adding a {@link DepotMkI} via {@link FactoryDraft.add}. */
export interface DepotMkIAddOptions extends PlacementAddOptions {
  /** Fixed Mk.I storage depot item identifier. */
  readonly itemId: typeof ItemId.DepotMkI;
}

/**
 * Read-only Mk.I storage depot (30 inventory cells, 12 external sorter slots per layer, stackable up to 8 layers).
 *
 * May stack directly onto another {@link DepotMkI} or onto a {@link Splitter} with matching yaw;
 * the combined stack height cannot exceed 8 layers.
 */
export interface DepotMkI extends Building, CanPlace, HasSlots, CanStack, CanStore {
  /** Fixed building kind tag (`"DepotMkI"`). */
  readonly kind: typeof BuildingKind.DepotMkI;
  /** Fixed Mk.I storage depot item identifier. */
  readonly itemId: typeof ItemId.DepotMkI;
  /** Immediately underlying Mk.I storage depot or splitter, or `undefined` if unstacked. */
  readonly stackBottom: DepotMkI | Splitter | undefined;
  /** Immediately overlying Mk.I storage depot, or `undefined` if none. */
  readonly stackTop: DepotMkI | undefined;
}

/** Mutable {@link DepotMkI} handle valid only inside an active {@link Factory.edit} session. */
export interface DepotMkIDraft extends Omit<DepotMkI, keyof CanStore>, CanStoreDraft {}
