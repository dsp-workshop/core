import type { SmelterItemId } from "../../catalog/items.js";
import type { SmelterRecipeId } from "../../catalog/recipes.js";
import type {
  BuildingKind,
  HasSlots,
  Slot,
  UprightBuilding,
  UprightBuildingInitOptions,
} from "../building.js";
import type { CanConsumePower } from "../power/capabilities.js";
import type { CanProduce, CanProduceDraft } from "./capabilities.js";

/** Creation options for adding a {@link Smelter} via {@link BuildingDraftCollection.add}. */
export interface SmelterInitOptions extends UprightBuildingInitOptions {
  /** Smelter tier item identifier. */
  readonly itemId: SmelterItemId;
}

/** Read-only smelter with 12 fixed sorter slots supporting in-place tier upgrades. */
export interface Smelter extends UprightBuilding, HasSlots, CanProduce, CanConsumePower {
  /** Fixed building kind tag (`"Smelter"`). */
  readonly kind: typeof BuildingKind.Smelter;
  /** Active smelter tier. */
  readonly itemId: SmelterItemId;
  /** Twelve physical sorter slots ordered by native slot index (`0..11`). */
  readonly slots: readonly [Slot, Slot, Slot, Slot, Slot, Slot, Slot, Slot, Slot, Slot, Slot, Slot];
  /** Active catalog recipe identifier, or `undefined` if unconfigured. */
  readonly recipeId: SmelterRecipeId | undefined;
}

/** Mutable {@link Smelter} handle valid only inside an active `editFactory` session. */
export interface SmelterDraft extends Omit<Smelter, keyof CanProduce>, CanProduceDraft {
  /** Active smelter tier. Assigning upgrades or downgrades the facility in place. */
  itemId: SmelterItemId;
  /**
   * Active catalog recipe identifier, or `undefined` if unconfigured.
   * Clearing the recipe resets `forceAcceleration` to `false`.
   */
  recipeId: SmelterRecipeId | undefined;
}
