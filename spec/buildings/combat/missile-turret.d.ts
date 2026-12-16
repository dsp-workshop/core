import type { ItemId } from "../../catalog/items.js";
import type { BuildingKind, UprightBuilding, UprightBuildingInitOptions } from "../building.js";
import type { CanConsumePower } from "../power/capabilities.js";
import type {
  CanJoinTurretGroup,
  CanJoinTurretGroupDraft,
  CanLoadAmmo,
  CanTargetGround,
  CanTargetGroundDraft,
  CanTargetHighAir,
  CanTargetHighAirDraft,
  CanTargetLowAir,
  CanTargetLowAirDraft,
  CanTargetSpace,
  CanTargetSpaceDraft,
} from "./capabilities.js";

/** Creation options for adding a {@link MissileTurret} via {@link BuildingDraftCollection.add}. */
export interface MissileTurretInitOptions extends UprightBuildingInitOptions {
  /** Fixed Missile Turret item identifier. */
  readonly itemId: typeof ItemId.MissileTurret;
}

/**
 * Read-only Missile Turret capable of targeting all four altitude layers with automatic belt ammo
 * loading.
 *
 * Defaults: `group = undefined`, `groundPriority = High`, `lowAirPriority = High`,
 * `highAirPriority = Disabled`, `spacePriority = High`.
 */
export interface MissileTurret
  extends UprightBuilding,
    CanConsumePower,
    CanJoinTurretGroup,
    CanTargetGround,
    CanTargetLowAir,
    CanTargetHighAir,
    CanTargetSpace,
    CanLoadAmmo {
  /** Fixed building kind tag (`"MissileTurret"`). */
  readonly kind: typeof BuildingKind.MissileTurret;
  /** Fixed Missile Turret item identifier. */
  readonly itemId: typeof ItemId.MissileTurret;
}

/** Mutable {@link MissileTurret} handle valid only inside an active `editFactory` session. */
export interface MissileTurretDraft
  extends Omit<
      MissileTurret,
      | keyof CanJoinTurretGroup
      | keyof CanTargetGround
      | keyof CanTargetLowAir
      | keyof CanTargetHighAir
      | keyof CanTargetSpace
    >,
    CanJoinTurretGroupDraft,
    CanTargetGroundDraft,
    CanTargetLowAirDraft,
    CanTargetHighAirDraft,
    CanTargetSpaceDraft {}
