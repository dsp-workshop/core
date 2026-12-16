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

/** Creation options for adding a {@link GaussTurret} via {@link BuildingDraftCollection.add}. */
export interface GaussTurretInitOptions extends UprightBuildingInitOptions {
  /** Fixed Gauss Turret item identifier. */
  readonly itemId: typeof ItemId.GaussTurret;
}

/**
 * Read-only Gauss Turret targeting ground and low-altitude air enemies with automatic belt ammo
 * loading.
 *
 * Defaults: `group = undefined`, `groundPriority = High`, `lowAirPriority = High`.
 */
export interface GaussTurret
  extends UprightBuilding,
    CanConsumePower,
    CanJoinTurretGroup,
    CanTargetGround,
    CanTargetLowAir,
    CanLoadAmmo {
  /** Fixed building kind tag (`"GaussTurret"`). */
  readonly kind: typeof BuildingKind.GaussTurret;
  /** Fixed Gauss Turret item identifier. */
  readonly itemId: typeof ItemId.GaussTurret;
}

/** Mutable {@link GaussTurret} handle valid only inside an active `editFactory` session. */
export interface GaussTurretDraft
  extends Omit<
      GaussTurret,
      keyof CanJoinTurretGroup | keyof CanTargetGround | keyof CanTargetLowAir
    >,
    CanJoinTurretGroupDraft,
    CanTargetGroundDraft,
    CanTargetLowAirDraft {}
