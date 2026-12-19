import type { ItemId } from "../../catalog/items.js";
import type {
  BuildingKind,
  CanStack,
  HasSlots,
  Slot,
  UprightBuilding,
  UprightBuildingInitOptions,
} from "../building.js";
import type { BattlefieldAnalysisBase } from "../combat/battlefield-analysis-base.js";
import type { CanGridStore, CanGridStoreDraft } from "./capabilities.js";
import type { LogisticsDistributor } from "./logistics-distributor.js";

/** Creation options for adding a {@link DepotMkII} via {@link BuildingDraftCollection.add}. */
export interface DepotMkIIInitOptions extends UprightBuildingInitOptions {
  /** Fixed Mk.II storage depot item identifier. */
  readonly itemId: typeof ItemId.DepotMkII;
}

/**
 * Read-only Mk.II storage depot (60 inventory cells, 12 external sorter slots per layer, stackable up to 8 layers).
 *
 * May stack directly onto another {@link DepotMkII} with matching yaw, or onto a
 * {@link BattlefieldAnalysisBase} with `±90°` yaw transposition; the combined stack height cannot
 * exceed 8 layers.
 */
export interface DepotMkII extends UprightBuilding, HasSlots, CanStack, CanGridStore {
  /** Fixed building kind tag (`"DepotMkII"`). */
  readonly kind: typeof BuildingKind.DepotMkII;
  /** Fixed Mk.II storage depot item identifier. */
  readonly itemId: typeof ItemId.DepotMkII;
  /** Twelve physical sorter slots ordered by native slot index (`0..11`). */
  readonly slots: readonly [Slot, Slot, Slot, Slot, Slot, Slot, Slot, Slot, Slot, Slot, Slot, Slot];
  /** Immediately underlying Mk.II storage depot or Battlefield Analysis Base, or `undefined` if unstacked. */
  readonly stackBottom: DepotMkII | BattlefieldAnalysisBase | undefined;
  /** Immediately overlying Mk.II storage depot or logistics distributor, or `undefined` if none. */
  readonly stackTop: DepotMkII | LogisticsDistributor | undefined;
}

/** Mutable {@link DepotMkII} handle valid only inside an active `editFactory` session. */
export interface DepotMkIIDraft extends Omit<DepotMkII, keyof CanGridStore>, CanGridStoreDraft {}
