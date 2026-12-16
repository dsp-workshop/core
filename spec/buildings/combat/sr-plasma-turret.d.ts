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

/** Creation options for adding an {@link SRPlasmaTurret} via {@link BuildingDraftCollection.add}. */
export interface SRPlasmaTurretInitOptions extends UprightBuildingInitOptions {
  /** Fixed Short-Range Plasma Turret item identifier. */
  readonly itemId: typeof ItemId.SRPlasmaTurret;
}

/**
 * Read-only Short-Range Plasma Turret targeting ground and low-altitude air enemies with automatic
 * belt ammo loading.
 *
 * Defaults: `group = undefined`, `groundPriority = High`, `lowAirPriority = Normal`.
 */
export interface SRPlasmaTurret
  extends UprightBuilding,
    CanConsumePower,
    CanJoinTurretGroup,
    CanTargetGround,
    CanTargetLowAir,
    CanLoadAmmo {
  /** Fixed building kind tag (`"SRPlasmaTurret"`). */
  readonly kind: typeof BuildingKind.SRPlasmaTurret;
  /** Fixed Short-Range Plasma Turret item identifier. */
  readonly itemId: typeof ItemId.SRPlasmaTurret;
}

/** Mutable {@link SRPlasmaTurret} handle valid only inside an active `editFactory` session. */
export interface SRPlasmaTurretDraft
  extends Omit<
      SRPlasmaTurret,
      keyof CanJoinTurretGroup | keyof CanTargetGround | keyof CanTargetLowAir
    >,
    CanJoinTurretGroupDraft,
    CanTargetGroundDraft,
    CanTargetLowAirDraft {}
