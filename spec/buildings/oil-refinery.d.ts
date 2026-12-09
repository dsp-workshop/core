import type { ItemId } from "../items.js";
import type { RecipeId } from "../recipes.js";
import type {
  BuildingKind,
  CanProduce,
  CanProduceDraft,
  HasSlots,
  UprightBuilding,
  UprightBuildingInitOptions,
} from "./building.js";

/** Union of oil refinery recipe identifiers. */
export type OilRefineryRecipeId =
  | typeof RecipeId.PlasmaRefining
  | typeof RecipeId.XRayCracking
  | typeof RecipeId.ReformedRefinement;

/** Creation options for adding an {@link OilRefinery} via {@link FactoryDraft.add}. */
export interface OilRefineryInitOptions extends UprightBuildingInitOptions {
  /** Fixed oil refinery item identifier. */
  readonly itemId: typeof ItemId.OilRefinery;
}

/** Read-only oil refinery with 9 fixed sorter slots. */
export interface OilRefinery extends UprightBuilding, HasSlots, CanProduce {
  /** Fixed building kind tag (`"OilRefinery"`). */
  readonly kind: typeof BuildingKind.OilRefinery;
  /** Fixed oil refinery item identifier. */
  readonly itemId: typeof ItemId.OilRefinery;
  /** Active catalog recipe identifier, or `undefined` if unconfigured. */
  readonly recipeId: OilRefineryRecipeId | undefined;
}

/** Mutable {@link OilRefinery} handle valid only inside an active {@link Factory.edit} session. */
export interface OilRefineryDraft extends Omit<OilRefinery, keyof CanProduce>, CanProduceDraft {
  /**
   * Active catalog recipe identifier, or `undefined` if unconfigured.
   * Clearing the recipe resets `forceAcceleration` to `false`.
   */
  recipeId: OilRefineryRecipeId | undefined;
}
