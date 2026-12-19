import type { ItemId } from "../../catalog/items.js";
import type {
  BuildingKind,
  HasSlots,
  Slot,
  UprightBuilding,
  UprightBuildingInitOptions,
} from "../building.js";
import type { CanSupplyPower } from "./capabilities.js";

/** Creation options for adding an {@link ArtificialStar} via {@link BuildingDraftCollection.add}. */
export interface ArtificialStarInitOptions extends UprightBuildingInitOptions {
  /** Fixed artificial star item identifier. */
  readonly itemId: typeof ItemId.ArtificialStar;
}

/** Read-only artificial star generator with four sorter slots and power grid connectivity. */
export interface ArtificialStar extends UprightBuilding, HasSlots, CanSupplyPower {
  /** Fixed building kind tag (`"ArtificialStar"`). */
  readonly kind: typeof BuildingKind.ArtificialStar;
  /** Fixed artificial star item identifier. */
  readonly itemId: typeof ItemId.ArtificialStar;
  /** Four physical sorter slots ordered by native slot index (`0..3`). */
  readonly slots: readonly [Slot, Slot, Slot, Slot];
  /** Whether sandbox boost mode (`100x` output) is enabled (defaults to `false`). */
  readonly sandboxBoost: boolean;
}

/** Mutable {@link ArtificialStar} handle valid only inside an active `editFactory` session. */
export interface ArtificialStarDraft extends ArtificialStar {
  /** Whether sandbox boost mode (`100x` output) is enabled (defaults to `false`). */
  sandboxBoost: boolean;
}
