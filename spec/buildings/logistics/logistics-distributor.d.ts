import type { ItemId } from "../../catalog/items.js";
import type {
  BuildingKind,
  CanStack,
  UprightBuilding,
  UprightBuildingInitOptions,
} from "../building.js";
import type { CanCharge, CanChargeDraft, CanConsumePower } from "../power/capabilities.js";
import type { DepotMkI } from "./depot-mk-i.js";
import type { DepotMkII } from "./depot-mk-ii.js";

/** Delivery mode between a {@link LogisticsDistributor} and the player's Icarus inventory. */
export declare const PlayerDeliveryMode: {
  /** Do not deliver items to or recycle items from the player (`0`). */
  readonly Disabled: 0;
  /** Recycle matching items from the player into the underlying depot (`1`). */
  readonly Recycle: 1;
  /** Both supply items to and recycle items from the player (`2`). */
  readonly Both: 2;
  /** Supply matching items from the underlying depot to the player (`3`). */
  readonly Supply: 3;
};

/** Union of valid {@link PlayerDeliveryMode} values. */
export type PlayerDeliveryMode = (typeof PlayerDeliveryMode)[keyof typeof PlayerDeliveryMode];

/** Delivery mode between a {@link LogisticsDistributor} and other distributors on the same planet. */
export declare const DistributorDeliveryMode: {
  /** Do not exchange items with other distributors (`0`). */
  readonly Disabled: 0;
  /** Supply filtered items to demanding distributors (`1`). */
  readonly Supply: 1;
  /** Demand filtered items from supplying distributors (`2`). */
  readonly Demand: 2;
};

/** Union of valid {@link DistributorDeliveryMode} values. */
export type DistributorDeliveryMode =
  (typeof DistributorDeliveryMode)[keyof typeof DistributorDeliveryMode];

/** Creation options for adding a {@link LogisticsDistributor} via {@link BuildingDraftCollection.add}. */
export interface LogisticsDistributorInitOptions extends UprightBuildingInitOptions {
  /** Fixed logistics distributor item identifier. */
  readonly itemId: typeof ItemId.LogisticsDistributor;
}

/**
 * Read-only logistics distributor stacked directly on top of a top-layer {@link DepotMkI} or
 * {@link DepotMkII} via {@link BuildingDraftCollection.stack}.
 *
 * Implements {@link CanCharge} with `maxChargePower` in `0.9..9` MW (defaults to `1.8` MW),
 * {@link CanConsumePower}, and {@link CanStack} (cannot support further layers on top, and does
 * not count toward the 8-layer depot stack limit).
 */
export interface LogisticsDistributor
  extends UprightBuilding,
    CanStack,
    CanConsumePower,
    CanCharge {
  /** Fixed building kind tag (`"LogisticsDistributor"`). */
  readonly kind: typeof BuildingKind.LogisticsDistributor;
  /** Fixed logistics distributor item identifier. */
  readonly itemId: typeof ItemId.LogisticsDistributor;
  /** Underlying Mk.I or Mk.II storage depot this distributor is mounted on, or `undefined` if unmounted. */
  readonly stackBottom: DepotMkI | DepotMkII | undefined;
  /** Always `undefined`; nothing can be stacked on top of a logistics distributor. */
  readonly stackTop: undefined;
  /** Filtered item identifier for bot delivery, or `undefined` if unset. */
  readonly filterId: ItemId | undefined;
  /** Delivery mode with the player's Icarus inventory (defaults to {@link PlayerDeliveryMode.Both}). */
  readonly playerMode: PlayerDeliveryMode;
  /** Delivery mode with other logistics distributors (defaults to {@link DistributorDeliveryMode.Disabled}). */
  readonly distributorMode: DistributorDeliveryMode;
  /**
   * Whether to recycle all items from the player regardless of `filterId` (defaults to `false`).
   * Only enabled when `playerMode` is {@link PlayerDeliveryMode.Recycle} and `distributorMode` is
   * {@link DistributorDeliveryMode.Disabled}.
   */
  readonly recycleAll: boolean;
  /** Whether idle logistics bots automatically replenish up to capacity (defaults to `false`). */
  readonly botAutoReplenish: boolean;
}

/** Mutable {@link LogisticsDistributor} handle valid only inside an active `editFactory` session. */
export interface LogisticsDistributorDraft
  extends Omit<LogisticsDistributor, keyof CanCharge>,
    CanChargeDraft {
  /** Filtered item identifier for bot delivery, or `undefined` to clear. */
  filterId: ItemId | undefined;
  /**
   * Delivery mode with the player's Icarus inventory.
   * Setting any mode other than {@link PlayerDeliveryMode.Recycle} resets `recycleAll` to `false`.
   */
  playerMode: PlayerDeliveryMode;
  /**
   * Delivery mode with other logistics distributors.
   * Setting any mode other than {@link DistributorDeliveryMode.Disabled} resets `recycleAll` to `false`.
   */
  distributorMode: DistributorDeliveryMode;
  /**
   * Whether to recycle all items from the player regardless of `filterId`.
   * Setting `true` requires `playerMode` to be {@link PlayerDeliveryMode.Recycle} (throws
   * {@link FactoryError} with code `"INVALID_STATE"` otherwise) and resets `distributorMode` to
   * {@link DistributorDeliveryMode.Disabled}.
   */
  recycleAll: boolean;
  /** Whether idle logistics bots automatically replenish up to capacity. */
  botAutoReplenish: boolean;
}
