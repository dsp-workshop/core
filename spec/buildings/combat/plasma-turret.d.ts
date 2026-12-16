import type { ItemId } from "../../catalog/items.js";
import type { BuildingKind, UprightBuilding, UprightBuildingInitOptions } from "../building.js";
import type { CanConsumePower } from "../power/capabilities.js";
import type {
  CanJoinTurretGroup,
  CanJoinTurretGroupDraft,
  CanLoadAmmo,
  CanTargetHighAir,
  CanTargetHighAirDraft,
  CanTargetSpace,
  CanTargetSpaceDraft,
} from "./capabilities.js";

/** Creation options for adding a {@link PlasmaTurret} via {@link BuildingDraftCollection.add}. */
export interface PlasmaTurretInitOptions extends UprightBuildingInitOptions {
  /** Fixed Plasma Turret item identifier. */
  readonly itemId: typeof ItemId.PlasmaTurret;
}

/**
 * Read-only long-range Plasma Turret targeting high-altitude air and space enemies with automatic
 * belt ammo loading.
 *
 * Defaults: `group = undefined`, `highAirPriority = Disabled`, `spacePriority = High`.
 */
export interface PlasmaTurret
  extends UprightBuilding,
    CanConsumePower,
    CanJoinTurretGroup,
    CanTargetHighAir,
    CanTargetSpace,
    CanLoadAmmo {
  /** Fixed building kind tag (`"PlasmaTurret"`). */
  readonly kind: typeof BuildingKind.PlasmaTurret;
  /** Fixed Plasma Turret item identifier. */
  readonly itemId: typeof ItemId.PlasmaTurret;
}

/** Mutable {@link PlasmaTurret} handle valid only inside an active `editFactory` session. */
export interface PlasmaTurretDraft
  extends Omit<
      PlasmaTurret,
      keyof CanJoinTurretGroup | keyof CanTargetHighAir | keyof CanTargetSpace
    >,
    CanJoinTurretGroupDraft,
    CanTargetHighAirDraft,
    CanTargetSpaceDraft {}
