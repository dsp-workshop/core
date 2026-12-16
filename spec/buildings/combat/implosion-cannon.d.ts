import type { ItemId } from "../../catalog/items.js";
import type { BuildingKind, UprightBuilding, UprightBuildingInitOptions } from "../building.js";
import type { CanConsumePower } from "../power/capabilities.js";
import type {
  CanJoinTurretGroup,
  CanJoinTurretGroupDraft,
  CanLoadAmmo,
  CanTargetGround,
  CanTargetGroundDraft,
  CanTargetLowAir,
  CanTargetLowAirDraft,
} from "./capabilities.js";

/** Creation options for adding an {@link ImplosionCannon} via {@link BuildingDraftCollection.add}. */
export interface ImplosionCannonInitOptions extends UprightBuildingInitOptions {
  /** Fixed Implosion Cannon item identifier. */
  readonly itemId: typeof ItemId.ImplosionCannon;
}

/**
 * Read-only Implosion Cannon targeting ground and low-altitude air enemies with automatic belt
 * ammo loading.
 *
 * Defaults: `group = undefined`, `groundPriority = High`, `lowAirPriority = Normal`.
 */
export interface ImplosionCannon
  extends UprightBuilding,
    CanConsumePower,
    CanJoinTurretGroup,
    CanTargetGround,
    CanTargetLowAir,
    CanLoadAmmo {
  /** Fixed building kind tag (`"ImplosionCannon"`). */
  readonly kind: typeof BuildingKind.ImplosionCannon;
  /** Fixed Implosion Cannon item identifier. */
  readonly itemId: typeof ItemId.ImplosionCannon;
}

/** Mutable {@link ImplosionCannon} handle valid only inside an active `editFactory` session. */
export interface ImplosionCannonDraft
  extends Omit<
      ImplosionCannon,
      keyof CanJoinTurretGroup | keyof CanTargetGround | keyof CanTargetLowAir
    >,
    CanJoinTurretGroupDraft,
    CanTargetGroundDraft,
    CanTargetLowAirDraft {}
