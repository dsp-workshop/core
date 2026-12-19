import type { GroundCombatDroneItemId, ItemId } from "../../catalog/items.js";
import type {
  BuildingKind,
  CanStack,
  FixedArrayDraft,
  HasSlots,
  Slot,
  UprightBuilding,
  UprightBuildingInitOptions,
} from "../building.js";
import type { CanGridStore, CanGridStoreDraft } from "../logistics/capabilities.js";
import type { DepotMkII } from "../logistics/depot-mk-ii.js";
import type { CanCharge, CanChargeDraft, CanConsumePower } from "../power/capabilities.js";

/** Construction drone task priority mode for a {@link BattlefieldAnalysisBase}. */
export declare const ConstructionDronePriority: {
  /** Balance building construction and repair tasks equally (`0`). */
  readonly Balanced: 0;
  /** Prioritize constructing new structures before repairing damaged ones (`1`). */
  readonly Construct: 1;
  /** Prioritize repairing damaged structures before constructing new ones (`2`). */
  readonly Repair: 2;
};

/** Union of valid {@link ConstructionDronePriority} values. */
export type ConstructionDronePriority =
  (typeof ConstructionDronePriority)[keyof typeof ConstructionDronePriority];

/** Creation options for adding a {@link BattlefieldAnalysisBase} via {@link BuildingDraftCollection.add}. */
export interface BattlefieldAnalysisBaseInitOptions extends UprightBuildingInitOptions {
  /** Fixed Battlefield Analysis Base item identifier. */
  readonly itemId: typeof ItemId.BattlefieldAnalysisBase;
}

/**
 * Read-only Battlefield Analysis Base combining 60-cell grid storage (default `bannedCount = 10`),
 * nine sorter slots, configurable charging power (`1.2..12` MW, default `2.4` MW), battlefield
 * debris pickup, construction drone management, and a 12-slot ground combat drone squadron.
 *
 * May serve as the base layer beneath a stacked {@link DepotMkII} (with `±90°` yaw transposition;
 * combined stack height up to `8` layers), but cannot itself stack on top of another building.
 */
export interface BattlefieldAnalysisBase
  extends UprightBuilding,
    HasSlots,
    CanStack,
    CanGridStore,
    CanConsumePower,
    CanCharge {
  /** Fixed building kind tag (`"BattlefieldAnalysisBase"`). */
  readonly kind: typeof BuildingKind.BattlefieldAnalysisBase;
  /** Fixed Battlefield Analysis Base item identifier. */
  readonly itemId: typeof ItemId.BattlefieldAnalysisBase;
  /** Nine physical sorter slots ordered by native slot index (`0..8`). */
  readonly slots: readonly [Slot, Slot, Slot, Slot, Slot, Slot, Slot, Slot, Slot];
  /** Always `undefined`; a Battlefield Analysis Base cannot be stacked on top of another building. */
  readonly stackBottom: undefined;
  /** Immediately overlying Mk.II storage depot, or `undefined` if none. */
  readonly stackTop: DepotMkII | undefined;
  /** Whether automatic battlefield loot pickup is enabled (defaults to `true`). */
  readonly autoPick: boolean;
  /** Whether automatic reconstruction of destroyed buildings is enabled (defaults to `true`). */
  readonly autoReconstruct: boolean;
  /** Whether construction drones are enabled (defaults to `true`). */
  readonly constructionDroneEnabled: boolean;
  /** Construction drone task priority (defaults to {@link ConstructionDronePriority.Balanced}). */
  readonly constructionDronePriority: ConstructionDronePriority;
  /** Whether the ground combat drone squadron is enabled for deployment (defaults to `true`). */
  readonly combatDroneEnabled: boolean;
  /** Whether lost ground combat drones are automatically replenished from storage (defaults to `true`). */
  readonly combatDroneAutoReplenish: boolean;
  /** Fixed 12-element per-slot ground combat drone item ID array (defaults to all `ItemId.Prototype`, `undefined` for empty slots). */
  readonly combatDroneIds: readonly (GroundCombatDroneItemId | undefined)[];
}

/** Mutable {@link BattlefieldAnalysisBase} handle valid only inside an active `editFactory` session. */
export interface BattlefieldAnalysisBaseDraft
  extends Omit<BattlefieldAnalysisBase, keyof CanGridStore | keyof CanCharge>,
    CanGridStoreDraft,
    CanChargeDraft {
  /** Whether automatic battlefield loot pickup is enabled (defaults to `true`). */
  autoPick: boolean;
  /** Whether automatic reconstruction of destroyed buildings is enabled (defaults to `true`). */
  autoReconstruct: boolean;
  /** Whether construction drones are enabled (defaults to `true`). */
  constructionDroneEnabled: boolean;
  /** Construction drone task priority (defaults to {@link ConstructionDronePriority.Balanced}). */
  constructionDronePriority: ConstructionDronePriority;
  /** Whether the ground combat drone squadron is enabled for deployment (defaults to `true`). */
  combatDroneEnabled: boolean;
  /** Whether lost ground combat drones are automatically replenished from storage (defaults to `true`). */
  combatDroneAutoReplenish: boolean;
  /** Mutable fixed 12-element per-slot ground combat drone item ID array (`0..11`; assign `undefined` to clear). */
  readonly combatDroneIds: FixedArrayDraft<GroundCombatDroneItemId | undefined>;
}
