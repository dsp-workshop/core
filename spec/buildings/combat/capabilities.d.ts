import type { FactoryError } from "../../error.js";
import type { FactoryView } from "../../factory.js";
import type { AnyBuilding } from "../building.js";
import type { ConveyorBelt } from "../logistics/conveyor-belt.js";

/** Target engagement priority for a turret altitude layer. */
export declare const TurretTargetPriority: {
  /** Do not target enemies in this altitude layer (`0`). */
  readonly Disabled: 0;
  /** Engage enemies in this altitude layer at low priority (`1`). */
  readonly Low: 1;
  /** Engage enemies in this altitude layer at normal priority (`2`). */
  readonly Normal: 2;
  /** Engage enemies in this altitude layer at high priority (`3`). */
  readonly High: 3;
};

/** Union of valid {@link TurretTargetPriority} values. */
export type TurretTargetPriority = (typeof TurretTargetPriority)[keyof typeof TurretTargetPriority];

/** Read-only capability for turret buildings that can be assigned to a turret group. */
export interface CanJoinTurretGroup {
  /** Assigned turret group (`1..5`), or `undefined` if ungrouped (defaults to `undefined`). */
  readonly group: number | undefined;
}

/** Mutable capability for turret buildings that can be assigned to a turret group inside an active `editFactory` session. */
export interface CanJoinTurretGroupDraft extends CanJoinTurretGroup {
  /** Assigned turret group (`1..5`), or `undefined` to clear (defaults to `undefined`). */
  group: number | undefined;
}

/** Read-only capability for turrets that can target ground enemies. */
export interface CanTargetGround {
  /** Target engagement priority for ground enemies. */
  readonly groundPriority: TurretTargetPriority;
}

/** Mutable capability for turrets that can target ground enemies inside an active `editFactory` session. */
export interface CanTargetGroundDraft extends CanTargetGround {
  /** Target engagement priority for ground enemies. */
  groundPriority: TurretTargetPriority;
}

/** Read-only capability for turrets that can target low-altitude air enemies. */
export interface CanTargetLowAir {
  /** Target engagement priority for low-altitude air enemies. */
  readonly lowAirPriority: TurretTargetPriority;
}

/** Mutable capability for turrets that can target low-altitude air enemies inside an active `editFactory` session. */
export interface CanTargetLowAirDraft extends CanTargetLowAir {
  /** Target engagement priority for low-altitude air enemies. */
  lowAirPriority: TurretTargetPriority;
}

/** Read-only capability for turrets that can target high-altitude air enemies. */
export interface CanTargetHighAir {
  /** Target engagement priority for high-altitude air enemies. */
  readonly highAirPriority: TurretTargetPriority;
}

/** Mutable capability for turrets that can target high-altitude air enemies inside an active `editFactory` session. */
export interface CanTargetHighAirDraft extends CanTargetHighAir {
  /** Target engagement priority for high-altitude air enemies. */
  highAirPriority: TurretTargetPriority;
}

/** Read-only capability for turrets that can target space enemies. */
export interface CanTargetSpace {
  /** Target engagement priority for space enemies. */
  readonly spacePriority: TurretTargetPriority;
}

/** Mutable capability for turrets that can target space enemies inside an active `editFactory` session. */
export interface CanTargetSpaceDraft extends CanTargetSpace {
  /** Target engagement priority for space enemies. */
  spacePriority: TurretTargetPriority;
}

/** Capability for ammo-consuming turrets that automatically load ammunition from an underlying conveyor belt. */
export interface CanLoadAmmo {
  /**
   * Resolves the conveyor belt supplying ammunition to this turret using native DSP
   * coordinate-matching rules within its owning factory or {@link FactoryView}.
   *
   * @returns Matched {@link ConveyorBelt}, or `undefined` if unmatched.
   * @throws {@link FactoryError} (`BUILDING_REMOVED`) if this turret has been removed.
   */
  resolveAmmoBelt(): ConveyorBelt | undefined;
}

/** Discriminated union of all turret buildings. */
export type Turret = Extract<AnyBuilding, CanJoinTurretGroup>;

/** Discriminated union of all belt-fed ammo-loading turret buildings. */
export type AmmoTurret = Extract<AnyBuilding, CanLoadAmmo>;
