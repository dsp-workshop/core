import type { ItemId } from "../items.js";
import type { RecipeId } from "../recipes.js";
import type {
  BuildingKind,
  CanProduce,
  CanProduceDraft,
  CanStack,
  HasSlots,
  UprightBuilding,
  UprightBuildingInitOptions,
} from "./building.js";

/** Matrix lab item identifiers supporting in-place model upgrades. */
export type LabItemId = typeof ItemId.MatrixLab | typeof ItemId.SelfEvolutionLab;

/** Union of matrix lab recipe identifiers. */
export type LabRecipeId =
  | typeof RecipeId.ElectromagneticMatrix
  | typeof RecipeId.EnergyMatrix
  | typeof RecipeId.StructureMatrix
  | typeof RecipeId.InformationMatrix
  | typeof RecipeId.UniverseMatrix
  | typeof RecipeId.GravityMatrix;

/** Creation options for adding a {@link Lab} via {@link FactoryDraft.add}. */
export interface LabInitOptions extends UprightBuildingInitOptions {
  /** Lab tier item identifier. */
  readonly itemId: LabItemId;
}

/**
 * Read-only single layer of a matrix lab (standalone or stacked up to 15 layers).
 *
 * Each layer has its own ID, placement, and model tier, while `researchMode`, `recipeId`,
 * and `forceAcceleration` are synchronized across the entire stack. Only the bottom layer exposes active slots.
 */
export interface Lab extends UprightBuilding, HasSlots, CanStack, CanProduce {
  /** Fixed building kind tag (`"Lab"`). */
  readonly kind: typeof BuildingKind.Lab;
  /** Active lab tier. */
  readonly itemId: LabItemId;
  /** Whether the lab stack is in technology research mode (`recipeId` is `undefined` when `true`). */
  readonly researchMode: boolean;
  /** Matrix synthesis recipe shared across the stack, or `undefined` when unconfigured or in research mode. */
  readonly recipeId: LabRecipeId | undefined;
  /** Immediately underlying lab layer, or `undefined` if this layer is the base. */
  readonly stackBottom: Lab | undefined;
  /** Immediately overlying lab layer, or `undefined` if none. */
  readonly stackTop: Lab | undefined;
}

/** Mutable {@link Lab} handle valid only inside an active {@link Factory.edit} session. */
export interface LabDraft extends Omit<Lab, keyof CanProduce>, CanProduceDraft {
  /** Active lab tier. Assigning upgrades or downgrades this layer in place. */
  itemId: LabItemId;
  /**
   * Whether the lab stack is in technology research mode.
   * Setting `true` clears `recipeId` and resets `forceAcceleration` to `false`.
   */
  researchMode: boolean;
  /**
   * Matrix synthesis recipe shared across the stack, or `undefined` when unconfigured or in research mode.
   * Setting a recipe disables `researchMode`; clearing it resets `forceAcceleration` to `false`.
   */
  recipeId: LabRecipeId | undefined;
}
