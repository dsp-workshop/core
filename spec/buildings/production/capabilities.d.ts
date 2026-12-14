import type { RecipeId } from "../../catalog/recipes.js";

/** Read-only capability for recipe-driven production facilities. */
export interface CanProduce {
  /** Active catalog recipe identifier, or `undefined` if unconfigured. */
  readonly recipeId: RecipeId | undefined;
  /** Whether proliferator is forced into acceleration mode instead of extra products (defaults to `false`). */
  readonly forceAcceleration: boolean;
}

/** Mutable capability for recipe-driven production facilities inside an active `editFactory` session. */
export interface CanProduceDraft extends CanProduce {
  /**
   * Active catalog recipe identifier, or `undefined` if unconfigured.
   * Clearing the recipe resets `forceAcceleration` to `false`.
   */
  recipeId: RecipeId | undefined;
  /**
   * Whether proliferator is forced into acceleration mode instead of extra products (defaults to `false`).
   * Cleared to `false` when `recipeId` is unset or does not support extra products.
   */
  forceAcceleration: boolean;
}
