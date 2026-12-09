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

/** Creation options for adding a {@link DepotMkII} via {@link FactoryDraft.add}. */
export interface DepotMkIIAddOptions extends PlacementAddOptions {
  /** Fixed Mk.II storage depot item identifier. */
  readonly itemId: typeof ItemId.DepotMkII;
}

/**
 * Read-only Mk.II storage depot (60 inventory cells, 12 external sorter slots per layer, stackable up to 8 layers).
 */
export interface DepotMkII extends Building, CanPlace, HasSlots, CanStack, CanStore {
  /** Fixed building kind tag (`"DepotMkII"`). */
  readonly kind: typeof BuildingKind.DepotMkII;
  /** Fixed Mk.II storage depot item identifier. */
  readonly itemId: typeof ItemId.DepotMkII;
  /** Immediately underlying Mk.II storage depot, or `undefined` if unstacked. */
  readonly stackBottom: DepotMkII | undefined;
  /** Immediately overlying Mk.II storage depot, or `undefined` if none. */
  readonly stackTop: DepotMkII | undefined;
}

/** Mutable {@link DepotMkII} handle valid only inside an active {@link Factory.edit} session. */
export interface DepotMkIIDraft extends Omit<DepotMkII, keyof CanStore>, CanStoreDraft {}
