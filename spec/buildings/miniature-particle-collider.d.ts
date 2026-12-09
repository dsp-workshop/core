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

/** Union of miniature particle collider recipe identifiers. */
export type MiniatureParticleColliderRecipeId =
  | typeof RecipeId.Deuterium
  | typeof RecipeId.MassEnergyStorage
  | typeof RecipeId.StrangeMatter;

/** Creation options for adding a {@link MiniatureParticleCollider} via {@link FactoryDraft.add}. */
export interface MiniatureParticleColliderInitOptions extends UprightBuildingInitOptions {
  /** Fixed miniature particle collider item identifier. */
  readonly itemId: typeof ItemId.MiniatureParticleCollider;
}

/** Read-only miniature particle collider with 9 fixed sorter slots. */
export interface MiniatureParticleCollider extends UprightBuilding, HasSlots, CanProduce {
  /** Fixed building kind tag (`"MiniatureParticleCollider"`). */
  readonly kind: typeof BuildingKind.MiniatureParticleCollider;
  /** Fixed miniature particle collider item identifier. */
  readonly itemId: typeof ItemId.MiniatureParticleCollider;
  /** Active catalog recipe identifier, or `undefined` if unconfigured. */
  readonly recipeId: MiniatureParticleColliderRecipeId | undefined;
}

/** Mutable {@link MiniatureParticleCollider} handle valid only inside an active {@link Factory.edit} session. */
export interface MiniatureParticleColliderDraft
  extends Omit<MiniatureParticleCollider, keyof CanProduce>,
    CanProduceDraft {
  /**
   * Active catalog recipe identifier, or `undefined` if unconfigured.
   * Clearing the recipe resets `forceAcceleration` to `false`.
   */
  recipeId: MiniatureParticleColliderRecipeId | undefined;
}
