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

/** Creation options for adding a {@link JammerTower} via {@link BuildingDraftCollection.add}. */
export interface JammerTowerInitOptions extends UprightBuildingInitOptions {
  /** Fixed Jammer Tower item identifier. */
  readonly itemId: typeof ItemId.JammerTower;
}

/**
 * Read-only Jammer Tower targeting ground and low-altitude air enemies with configurable firing
 * phase offset and automatic belt ammo loading.
 *
 * Defaults: `group = undefined`, `groundPriority = High`, `lowAirPriority = High`, `phaseShift = 0`.
 */
export interface JammerTower
  extends UprightBuilding,
    CanConsumePower,
    CanJoinTurretGroup,
    CanTargetGround,
    CanTargetLowAir,
    CanLoadAmmo {
  /** Fixed building kind tag (`"JammerTower"`). */
  readonly kind: typeof BuildingKind.JammerTower;
  /** Fixed Jammer Tower item identifier. */
  readonly itemId: typeof ItemId.JammerTower;
  /** Firing cycle phase shift in seconds within `0..5` (quantized to `0.1` s / `6`-tick steps, defaults to `0`). */
  readonly phaseShift: number;
}

/** Mutable {@link JammerTower} handle valid only inside an active `editFactory` session. */
export interface JammerTowerDraft
  extends Omit<
      JammerTower,
      keyof CanJoinTurretGroup | keyof CanTargetGround | keyof CanTargetLowAir
    >,
    CanJoinTurretGroupDraft,
    CanTargetGroundDraft,
    CanTargetLowAirDraft {
  /** Firing cycle phase shift in seconds within `0..5` (quantized to `0.1` s / `6`-tick steps, defaults to `0`). */
  phaseShift: number;
}
