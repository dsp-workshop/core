import type { ItemId } from "../../catalog/items.js";
import type {
  BuildingKind,
  CanStack,
  HasSlots,
  Slot,
  UprightBuilding,
  UprightBuildingInitOptions,
} from "../building.js";
import type { CanGridStore, CanGridStoreDraft } from "./capabilities.js";
import type { LogisticsDistributor } from "./logistics-distributor.js";
import type { Splitter } from "./splitter.js";

/** Creation options for adding a {@link DepotMkI} via {@link BuildingDraftCollection.add}. */
export interface DepotMkIInitOptions extends UprightBuildingInitOptions {
  /** Fixed Mk.I storage depot item identifier. */
  readonly itemId: typeof ItemId.DepotMkI;
}

/**
 * Read-only Mk.I storage depot (30 inventory cells, 12 external sorter slots per layer, stackable up to 8 layers).
 *
 * May stack directly onto another {@link DepotMkI} or onto a {@link Splitter} (arbitrary upper-layer yaw);
 * the combined stack height cannot exceed 8 layers.
 */
export interface DepotMkI extends UprightBuilding, HasSlots, CanStack, CanGridStore {
  /** Fixed building kind tag (`"DepotMkI"`). */
  readonly kind: typeof BuildingKind.DepotMkI;
  /** Fixed Mk.I storage depot item identifier. */
  readonly itemId: typeof ItemId.DepotMkI;
  /** Twelve physical sorter slots ordered by native slot index (`0..11`). */
  readonly slots: readonly [Slot, Slot, Slot, Slot, Slot, Slot, Slot, Slot, Slot, Slot, Slot, Slot];
  /** Immediately underlying Mk.I storage depot or splitter, or `undefined` if unstacked. */
  readonly stackBottom: DepotMkI | Splitter | undefined;
  /** Immediately overlying Mk.I storage depot or logistics distributor, or `undefined` if none. */
  readonly stackTop: DepotMkI | LogisticsDistributor | undefined;
}

/** Mutable {@link DepotMkI} handle valid only inside an active `editFactory` session. */
export interface DepotMkIDraft extends Omit<DepotMkI, keyof CanGridStore>, CanGridStoreDraft {}
