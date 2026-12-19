import type { ItemId } from "../../catalog/items.js";
import type { MiniatureParticleColliderRecipeId } from "../../catalog/recipes.js";
import type {
  BuildingKind,
  HasSlots,
  Slot,
  UprightBuilding,
  UprightBuildingInitOptions,
} from "../building.js";
import type { CanConsumePower } from "../power/capabilities.js";
import type { CanProduce, CanProduceDraft } from "./capabilities.js";

/** Creation options for adding a {@link MiniatureParticleCollider} via {@link BuildingDraftCollection.add}. */
export interface MiniatureParticleColliderInitOptions extends UprightBuildingInitOptions {
  /** Fixed miniature particle collider item identifier. */
  readonly itemId: typeof ItemId.MiniatureParticleCollider;
}

/** Read-only miniature particle collider with 9 fixed sorter slots. */
export interface MiniatureParticleCollider
  extends UprightBuilding,
    HasSlots,
    CanProduce,
    CanConsumePower {
  /** Fixed building kind tag (`"MiniatureParticleCollider"`). */
  readonly kind: typeof BuildingKind.MiniatureParticleCollider;
  /** Fixed miniature particle collider item identifier. */
  readonly itemId: typeof ItemId.MiniatureParticleCollider;
  /** Nine physical sorter slots ordered by native slot index (`0..8`). */
  readonly slots: readonly [Slot, Slot, Slot, Slot, Slot, Slot, Slot, Slot, Slot];
  /** Active catalog recipe identifier, or `undefined` if unconfigured. */
  readonly recipeId: MiniatureParticleColliderRecipeId | undefined;
}

/** Mutable {@link MiniatureParticleCollider} handle valid only inside an active `editFactory` session. */
export interface MiniatureParticleColliderDraft
  extends Omit<MiniatureParticleCollider, keyof CanProduce>,
    CanProduceDraft {
  /**
   * Active catalog recipe identifier, or `undefined` if unconfigured.
   * Clearing the recipe resets `forceAcceleration` to `false`.
   */
  recipeId: MiniatureParticleColliderRecipeId | undefined;
}
