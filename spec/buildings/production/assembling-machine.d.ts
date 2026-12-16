import type { AssemblingMachineItemId } from "../../catalog/items.js";
import type { AssemblingMachineRecipeId } from "../../catalog/recipes.js";
import type {
  BuildingKind,
  HasSlots,
  UprightBuilding,
  UprightBuildingInitOptions,
} from "../building.js";
import type { CanConsumePower } from "../power/capabilities.js";
import type { CanProduce, CanProduceDraft } from "./capabilities.js";

/** Creation options for adding an {@link AssemblingMachine} via {@link BuildingDraftCollection.add}. */
export interface AssemblingMachineInitOptions extends UprightBuildingInitOptions {
  /** Assembling machine tier item identifier. */
  readonly itemId: AssemblingMachineItemId;
}

/** Read-only assembling machine with 12 fixed sorter slots supporting in-place tier upgrades. */
export interface AssemblingMachine extends UprightBuilding, HasSlots, CanProduce, CanConsumePower {
  /** Fixed building kind tag (`"AssemblingMachine"`). */
  readonly kind: typeof BuildingKind.AssemblingMachine;
  /** Active assembling machine tier. */
  readonly itemId: AssemblingMachineItemId;
  /** Active catalog recipe identifier, or `undefined` if unconfigured. */
  readonly recipeId: AssemblingMachineRecipeId | undefined;
}

/** Mutable {@link AssemblingMachine} handle valid only inside an active `editFactory` session. */
export interface AssemblingMachineDraft
  extends Omit<AssemblingMachine, keyof CanProduce>,
    CanProduceDraft {
  /** Active assembling machine tier. Assigning upgrades or downgrades the facility in place. */
  itemId: AssemblingMachineItemId;
  /**
   * Active catalog recipe identifier, or `undefined` if unconfigured.
   * Clearing the recipe resets `forceAcceleration` to `false`.
   */
  recipeId: AssemblingMachineRecipeId | undefined;
}
