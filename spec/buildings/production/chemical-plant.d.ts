import type { ChemicalPlantItemId } from "../../catalog/items.js";
import type { ChemicalPlantRecipeId } from "../../catalog/recipes.js";
import type {
  BuildingKind,
  HasSlots,
  Slot,
  UprightBuilding,
  UprightBuildingInitOptions,
} from "../building.js";
import type { CanConsumePower } from "../power/capabilities.js";
import type { CanProduce, CanProduceDraft } from "./capabilities.js";

/** Creation options for adding a {@link ChemicalPlant} via {@link BuildingDraftCollection.add}. */
export interface ChemicalPlantInitOptions extends UprightBuildingInitOptions {
  /** Chemical plant tier item identifier. */
  readonly itemId: ChemicalPlantItemId;
}

/** Read-only chemical plant with 8 fixed sorter slots supporting in-place tier upgrades. */
export interface ChemicalPlant extends UprightBuilding, HasSlots, CanProduce, CanConsumePower {
  /** Fixed building kind tag (`"ChemicalPlant"`). */
  readonly kind: typeof BuildingKind.ChemicalPlant;
  /** Active chemical plant tier. */
  readonly itemId: ChemicalPlantItemId;
  /** Eight physical sorter slots ordered by native slot index (`0..7`). */
  readonly slots: readonly [Slot, Slot, Slot, Slot, Slot, Slot, Slot, Slot];
  /** Active catalog recipe identifier, or `undefined` if unconfigured. */
  readonly recipeId: ChemicalPlantRecipeId | undefined;
}

/** Mutable {@link ChemicalPlant} handle valid only inside an active `editFactory` session. */
export interface ChemicalPlantDraft extends Omit<ChemicalPlant, keyof CanProduce>, CanProduceDraft {
  /** Active chemical plant tier. Assigning upgrades or downgrades the facility in place. */
  itemId: ChemicalPlantItemId;
  /**
   * Active catalog recipe identifier, or `undefined` if unconfigured.
   * Clearing the recipe resets `forceAcceleration` to `false`.
   */
  recipeId: ChemicalPlantRecipeId | undefined;
}
