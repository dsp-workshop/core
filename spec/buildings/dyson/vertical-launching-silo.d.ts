import type { ItemId } from "../../catalog/items.js";
import type {
  BuildingKind,
  HasSlots,
  Slot,
  UprightBuilding,
  UprightBuildingInitOptions,
} from "../building.js";
import type { CanConsumePower } from "../power/capabilities.js";

/** Creation options for adding a {@link VerticalLaunchingSilo} via {@link BuildingDraftCollection.add}. */
export interface VerticalLaunchingSiloInitOptions extends UprightBuildingInitOptions {
  /** Fixed vertical launching silo item identifier. */
  readonly itemId: typeof ItemId.VerticalLaunchingSilo;
}

/** Read-only vertical launching silo with three sorter slots and power consumption. */
export interface VerticalLaunchingSilo extends UprightBuilding, HasSlots, CanConsumePower {
  /** Fixed building kind tag (`"VerticalLaunchingSilo"`). */
  readonly kind: typeof BuildingKind.VerticalLaunchingSilo;
  /** Fixed vertical launching silo item identifier. */
  readonly itemId: typeof ItemId.VerticalLaunchingSilo;
  /** Three physical sorter slots ordered by native slot index (`0..2`). */
  readonly slots: readonly [Slot, Slot, Slot];
  /** Whether sandbox boost mode (rapid launching) is enabled (defaults to `false`). */
  readonly sandboxBoost: boolean;
}

/** Mutable {@link VerticalLaunchingSilo} handle valid only inside an active `editFactory` session. */
export interface VerticalLaunchingSiloDraft extends VerticalLaunchingSilo {
  /** Whether sandbox boost mode (rapid launching) is enabled (defaults to `false`). */
  sandboxBoost: boolean;
}
