import type { ItemId } from "../../catalog/items.js";
import type { BuildingKind, UprightBuilding, UprightBuildingInitOptions } from "../building.js";
import type { CanConsumePower } from "../power/capabilities.js";
import type {
  CanJoinTurretGroup,
  CanJoinTurretGroupDraft,
  CanTargetGround,
  CanTargetGroundDraft,
  CanTargetLowAir,
  CanTargetLowAirDraft,
} from "./capabilities.js";

/** Creation options for adding a {@link LaserTurret} via {@link BuildingDraftCollection.add}. */
export interface LaserTurretInitOptions extends UprightBuildingInitOptions {
  /** Fixed Laser Turret item identifier. */
  readonly itemId: typeof ItemId.LaserTurret;
}

/**
 * Read-only energy-powered Laser Turret targeting ground and low-altitude air enemies without
 * belt-fed ammunition.
 *
 * Defaults: `group = undefined`, `groundPriority = High`, `lowAirPriority = High`.
 */
export interface LaserTurret
  extends UprightBuilding,
    CanConsumePower,
    CanJoinTurretGroup,
    CanTargetGround,
    CanTargetLowAir {
  /** Fixed building kind tag (`"LaserTurret"`). */
  readonly kind: typeof BuildingKind.LaserTurret;
  /** Fixed Laser Turret item identifier. */
  readonly itemId: typeof ItemId.LaserTurret;
}

/** Mutable {@link LaserTurret} handle valid only inside an active `editFactory` session. */
export interface LaserTurretDraft
  extends Omit<
      LaserTurret,
      keyof CanJoinTurretGroup | keyof CanTargetGround | keyof CanTargetLowAir
    >,
    CanJoinTurretGroupDraft,
    CanTargetGroundDraft,
    CanTargetLowAirDraft {}
