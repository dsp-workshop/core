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

/** Chemical plant item identifiers supporting in-place model upgrades. */
export type ChemicalPlantItemId = typeof ItemId.ChemicalPlant | typeof ItemId.QuantumChemicalPlant;

/** Union of chemical plant recipe identifiers. */
export type ChemicalPlantRecipeId =
  | typeof RecipeId.Plastic
  | typeof RecipeId.SulfuricAcid
  | typeof RecipeId.OrganicCrystal
  | typeof RecipeId.Graphene
  | typeof RecipeId.GrapheneAdvanced
  | typeof RecipeId.CarbonNanotube
  | typeof RecipeId.CarbonNanotubeAdvanced
  | typeof RecipeId.ExplosiveUnit
  | typeof RecipeId.CrystalExplosiveUnit;

/** Creation options for adding a {@link ChemicalPlant} via {@link FactoryDraft.add}. */
export interface ChemicalPlantInitOptions extends UprightBuildingInitOptions {
  /** Chemical plant tier item identifier. */
  readonly itemId: ChemicalPlantItemId;
}

/** Read-only chemical plant with 8 fixed sorter slots supporting in-place tier upgrades. */
export interface ChemicalPlant extends UprightBuilding, HasSlots, CanProduce {
  /** Fixed building kind tag (`"ChemicalPlant"`). */
  readonly kind: typeof BuildingKind.ChemicalPlant;
  /** Active chemical plant tier. */
  readonly itemId: ChemicalPlantItemId;
  /** Active catalog recipe identifier, or `undefined` if unconfigured. */
  readonly recipeId: ChemicalPlantRecipeId | undefined;
}

/** Mutable {@link ChemicalPlant} handle valid only inside an active {@link Factory.edit} session. */
export interface ChemicalPlantDraft extends Omit<ChemicalPlant, keyof CanProduce>, CanProduceDraft {
  /** Active chemical plant tier. Assigning upgrades or downgrades the facility in place. */
  itemId: ChemicalPlantItemId;
  /**
   * Active catalog recipe identifier, or `undefined` if unconfigured.
   * Clearing the recipe resets `forceAcceleration` to `false`.
   */
  recipeId: ChemicalPlantRecipeId | undefined;
}
