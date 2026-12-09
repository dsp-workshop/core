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

/** Smelter item identifiers supporting in-place model upgrades. */
export type SmelterItemId =
  | typeof ItemId.ArcSmelter
  | typeof ItemId.PlaneSmelter
  | typeof ItemId.NegentropySmelter;

/** Union of smelter recipe identifiers. */
export type SmelterRecipeId =
  | typeof RecipeId.IronIngot
  | typeof RecipeId.Magnet
  | typeof RecipeId.CopperIngot
  | typeof RecipeId.StoneBrick
  | typeof RecipeId.EnergeticGraphite
  | typeof RecipeId.SiliconOre
  | typeof RecipeId.CrystalSilicon
  | typeof RecipeId.Glass
  | typeof RecipeId.HighPuritySilicon
  | typeof RecipeId.Diamond
  | typeof RecipeId.DiamondAdvanced
  | typeof RecipeId.Steel
  | typeof RecipeId.TitaniumIngot
  | typeof RecipeId.TitaniumAlloy;

/** Creation options for adding a {@link Smelter} via {@link FactoryDraft.add}. */
export interface SmelterInitOptions extends UprightBuildingInitOptions {
  /** Smelter tier item identifier. */
  readonly itemId: SmelterItemId;
}

/** Read-only smelter with 12 fixed sorter slots supporting in-place tier upgrades. */
export interface Smelter extends UprightBuilding, HasSlots, CanProduce {
  /** Fixed building kind tag (`"Smelter"`). */
  readonly kind: typeof BuildingKind.Smelter;
  /** Active smelter tier. */
  readonly itemId: SmelterItemId;
  /** Active catalog recipe identifier, or `undefined` if unconfigured. */
  readonly recipeId: SmelterRecipeId | undefined;
}

/** Mutable {@link Smelter} handle valid only inside an active {@link Factory.edit} session. */
export interface SmelterDraft extends Omit<Smelter, keyof CanProduce>, CanProduceDraft {
  /** Active smelter tier. Assigning upgrades or downgrades the facility in place. */
  itemId: SmelterItemId;
  /**
   * Active catalog recipe identifier, or `undefined` if unconfigured.
   * Clearing the recipe resets `forceAcceleration` to `false`.
   */
  recipeId: SmelterRecipeId | undefined;
}
