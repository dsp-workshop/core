import type { ItemId } from "../../catalog/items.js";
import type { FactoryError } from "../../error.js";
import type { FixedArrayDraft } from "../building.js";

/** Read-only capability for buildings with cell-based grid cargo storage. */
export interface CanGridStore {
  /** Number of trailing inventory cells blocked from automation (`0..filterIds.length`; defaults to `10` for `BattlefieldAnalysisBase` and `0` for depots). */
  readonly bannedCount: number;
  /** Per-cell item filter ID array (`30` cells for Depot Mk.I, `60` cells for Depot Mk.II and Battlefield Analysis Base), with `undefined` for unfiltered cells. */
  readonly filterIds: readonly (ItemId | undefined)[];
}

/** Mutable capability for buildings with cell-based grid cargo storage inside an active `editFactory` session. */
export interface CanGridStoreDraft extends CanGridStore {
  /** Number of trailing inventory cells blocked from automation (`0..filterIds.length`). */
  bannedCount: number;
  /** Mutable fixed-length per-cell item filter ID array (`0..filterIds.length - 1`; assign `undefined` to clear). */
  readonly filterIds: FixedArrayDraft<ItemId | undefined>;
}

/** Logistics transport mode for a station storage entry. */
export declare const TransportMode: {
  /** Hold items in storage without dispatching or requesting transports (`0`). */
  readonly Storage: 0;
  /** Supply stored items to matching demanding stations (`1`). */
  readonly Supply: 1;
  /** Request items from matching supplying stations (`2`). */
  readonly Demand: 2;
};

/** Union of valid {@link TransportMode} values. */
export type TransportMode = (typeof TransportMode)[keyof typeof TransportMode];

/** Sandbox inventory lock mode for a station storage entry. */
export declare const StationStoreSandboxMode: {
  /** Normal operation without sandbox locking (`0`). */
  readonly Disabled: 0;
  /** Keep storage full at its configured capacity (`1`). */
  readonly KeepFull: 1;
  /** Keep storage half full at half its configured capacity (`2`). */
  readonly KeepHalf: 2;
  /** Keep storage empty by continuously clearing incoming items (`3`). */
  readonly KeepEmpty: 3;
};

/** Union of valid {@link StationStoreSandboxMode} values. */
export type StationStoreSandboxMode =
  (typeof StationStoreSandboxMode)[keyof typeof StationStoreSandboxMode];

/** Direction-agnostic read-only handle for a single station storage entry. */
export interface StationStore {
  /** Stored item identifier, or `undefined` if this storage entry is unconfigured. */
  readonly itemId: ItemId | undefined;
  /** Maximum storage capacity (`0..10000` for planetary, `0..20000` for interstellar; `0` when unconfigured). */
  readonly maxCount: number;
  /** Sandbox inventory lock mode (defaults to {@link StationStoreSandboxMode.Disabled}). */
  readonly sandboxMode: StationStoreSandboxMode;
  /** Average sandbox proliferator points per item in `0..4` (defaults to `0`). */
  readonly sandboxProliferator: number;
}

/** Mutable {@link StationStore} handle valid only inside an active `editFactory` session. */
export interface StationStoreDraft extends StationStore {
  /**
   * Stored item identifier, or `undefined` to clear this storage entry (must be unique across all
   * storage entries of the owning station).
   *
   * Assigning an item to an empty entry initializes `maxCount` to the station's base capacity
   * (`5000` for planetary, `10000` for interstellar) and sets its transport modes to
   * {@link TransportMode.Supply}. Assigning `undefined` clears `maxCount`, resets `sandboxMode`
   * and `sandboxProliferator`, resets transport modes to {@link TransportMode.Storage}, and clears
   * any output port bindings referencing this entry.
   */
  itemId: ItemId | undefined;
  /** Maximum storage capacity (`0..10000` for planetary, `0..20000` for interstellar; requires non-undefined `itemId`). */
  maxCount: number;
  /**
   * Sandbox inventory lock mode (requires non-undefined `itemId`).
   * Setting `Disabled` or `KeepEmpty` resets `sandboxProliferator` to `0`.
   */
  sandboxMode: StationStoreSandboxMode;
  /** Average sandbox proliferator points per item in `0..4` (requires `KeepFull` or `KeepHalf`). */
  sandboxProliferator: number;
}

/** Read-only capability for buildings with station-style bulk item storage, output port bindings, and stacked belt output. */
export interface CanStationStore {
  /** Fixed-length array of station storage entries (`4` for planetary, `5` for interstellar). */
  readonly storage: readonly StationStore[];
  /**
   * Fixed 12-element output port binding array mapping each belt port (`0..11`) to a zero-based
   * storage index (`0..3` for planetary; `0..5` for interstellar where `5` binds the dedicated
   * Space Warper buffer), or `undefined` if unbound.
   */
  readonly portBindings: readonly (number | undefined)[];
  /** Fixed cargo stack count for belt outputs (`1..4`), or `undefined` to follow researched technology cap (defaults to `undefined`). */
  readonly outputStackSize: number | undefined;
}

/** Mutable capability for buildings with station-style bulk item storage inside an active `editFactory` session. */
export interface CanStationStoreDraft extends CanStationStore {
  /** Fixed-length array of mutable station storage handles (`4` for planetary, `5` for interstellar). */
  readonly storage: readonly StationStoreDraft[];
  /**
   * Mutable fixed 12-element output port binding array (`0..11`).
   *
   * Assigning a non-undefined index (`0..3` for planetary; `0..5` for interstellar where `5`
   * binds the dedicated Space Warper buffer) is permitted on output or unconnected ports and
   * throws `INVALID_STATE` when `ports[index]` currently has a connected input belt.
   * Assigning `undefined` clears the binding. Disconnecting an output belt preserves the binding
   * so reconnecting an output belt re-applies it automatically; connecting an input belt or
   * clearing the bound storage slot's `itemId` clears the binding.
   */
  readonly portBindings: FixedArrayDraft<number | undefined>;
  /** Fixed cargo stack count for belt outputs (`1..4`), or `undefined` to follow researched technology cap (defaults to `undefined`). */
  outputStackSize: number | undefined;
}

/** Read-only capability for planetary drone logistics transport. */
export interface CanPlanetaryTransport {
  /** Local planetary transport mode per storage entry (same length as `storage`). */
  readonly localModes: readonly TransportMode[];
  /** Maximum transport range of logistics drones in degrees (`1..180`, defaults to `180`). */
  readonly droneRange: number;
  /** Minimum load percentage required to dispatch logistics drones (`1..100`, integer, defaults to `10`). */
  readonly minDroneLoad: number;
  /** Whether idle logistics drones automatically replenish up to station capacity (defaults to `false`). */
  readonly droneAutoReplenish: boolean;
}

/** Mutable capability for planetary drone logistics transport inside an active `editFactory` session. */
export interface CanPlanetaryTransportDraft extends CanPlanetaryTransport {
  /**
   * Mutable local planetary transport mode array per storage entry (same length as `storage`).
   *
   * Assigning `localModes[index]` throws {@link FactoryError} (`INVALID_STATE`) if
   * `storage[index].itemId` is `undefined`.
   */
  readonly localModes: FixedArrayDraft<TransportMode>;
  /** Maximum transport range of logistics drones in degrees (`1..180`, defaults to `180`). */
  droneRange: number;
  /** Minimum load percentage required to dispatch logistics drones (`1..100`, integer, defaults to `10`). */
  minDroneLoad: number;
  /** Whether idle logistics drones automatically replenish up to station capacity (defaults to `false`). */
  droneAutoReplenish: boolean;
}

/** Read-only capability for interstellar vessel logistics transport. */
export interface CanInterstellarTransport {
  /** Remote interstellar transport mode per storage entry (same length as `storage`). */
  readonly remoteModes: readonly TransportMode[];
  /** Maximum transport range of logistics vessels in light-years (`1..60`), or `undefined` for unlimited (defaults to `undefined`). */
  readonly vesselRange: number | undefined;
  /** Whether logistics vessels may collect cargo from orbital collectors (defaults to `true`). */
  readonly includeOrbitalCollector: boolean;
  /** Minimum distance in AU at which logistics vessels engage space warpers (`0.2..60`, defaults to `12`). */
  readonly warpDistance: number;
  /** Whether space warpers are strictly required for interstellar trips beyond `warpDistance` (defaults to `true`). */
  readonly warperRequired: boolean;
  /** Minimum load percentage required to dispatch logistics vessels (`1..100`, integer, defaults to `100`). */
  readonly minVesselLoad: number;
  /** Whether idle logistics vessels automatically replenish up to station capacity (defaults to `false`). */
  readonly vesselAutoReplenish: boolean;
}

/** Mutable capability for interstellar vessel logistics transport inside an active `editFactory` session. */
export interface CanInterstellarTransportDraft extends CanInterstellarTransport {
  /**
   * Mutable remote interstellar transport mode array per storage entry (same length as `storage`).
   *
   * Assigning `remoteModes[index]` throws {@link FactoryError} (`INVALID_STATE`) if
   * `storage[index].itemId` is `undefined`.
   */
  readonly remoteModes: FixedArrayDraft<TransportMode>;
  /** Maximum transport range of logistics vessels in light-years (`1..60`), or `undefined` for unlimited (defaults to `undefined`). */
  vesselRange: number | undefined;
  /** Whether logistics vessels may collect cargo from orbital collectors (defaults to `true`). */
  includeOrbitalCollector: boolean;
  /** Minimum distance in AU at which logistics vessels engage space warpers (`0.2..60`, defaults to `12`). */
  warpDistance: number;
  /** Whether space warpers are strictly required for interstellar trips beyond `warpDistance` (defaults to `true`). */
  warperRequired: boolean;
  /** Minimum load percentage required to dispatch logistics vessels (`1..100`, integer, defaults to `100`). */
  minVesselLoad: number;
  /** Whether idle logistics vessels automatically replenish up to station capacity (defaults to `false`). */
  vesselAutoReplenish: boolean;
}
