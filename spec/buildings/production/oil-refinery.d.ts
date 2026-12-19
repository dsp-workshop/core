import type { ItemId } from "../../catalog/items.js";
import type { OilRefineryRecipeId } from "../../catalog/recipes.js";
import type {
  BuildingKind,
  HasSlots,
  Slot,
  UprightBuilding,
  UprightBuildingInitOptions,
} from "../building.js";
import type { CanConsumePower } from "../power/capabilities.js";
import type { CanProduce, CanProduceDraft } from "./capabilities.js";

/** Creation options for adding an {@link OilRefinery} via {@link BuildingDraftCollection.add}. */
export interface OilRefineryInitOptions extends UprightBuildingInitOptions {
  /** Fixed oil refinery item identifier. */
  readonly itemId: typeof ItemId.OilRefinery;
}

/** Read-only oil refinery with 9 fixed sorter slots. */
export interface OilRefinery extends UprightBuilding, HasSlots, CanProduce, CanConsumePower {
  /** Fixed building kind tag (`"OilRefinery"`). */
  readonly kind: typeof BuildingKind.OilRefinery;
  /** Fixed oil refinery item identifier. */
  readonly itemId: typeof ItemId.OilRefinery;
  /** Nine physical sorter slots ordered by native slot index (`0..8`). */
  readonly slots: readonly [Slot, Slot, Slot, Slot, Slot, Slot, Slot, Slot, Slot];
  /** Active catalog recipe identifier, or `undefined` if unconfigured. */
  readonly recipeId: OilRefineryRecipeId | undefined;
}

/** Mutable {@link OilRefinery} handle valid only inside an active `editFactory` session. */
export interface OilRefineryDraft extends Omit<OilRefinery, keyof CanProduce>, CanProduceDraft {
  /**
   * Active catalog recipe identifier, or `undefined` if unconfigured.
   * Clearing the recipe resets `forceAcceleration` to `false`.
   */
  recipeId: OilRefineryRecipeId | undefined;
}
