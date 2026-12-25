import type { ItemId } from "../../catalog/items.js";
import type { OrientedRect } from "../../geometry.js";
import type {
  BuildingKind,
  HasPorts,
  Port,
  UprightBuilding,
  UprightBuildingInitOptions,
} from "../building.js";
import type { StationStore, StationStoreDraft, TransportMode } from "../logistics/capabilities.js";
import type { CanConsumePower } from "../power/capabilities.js";

/** Creation options for adding an {@link AdvancedMiningMachine} via {@link BuildingDraftCollection.add}. */
export interface AdvancedMiningMachineInitOptions extends UprightBuildingInitOptions {
  /** Fixed advanced mining machine item identifier. */
  readonly itemId: typeof ItemId.AdvancedMiningMachine;
}

/**
 * Read-only advanced mining machine with nine conveyor belt ports (outputs in-game; physically
 * bidirectional in `@dspws/core`), configurable mining speed (`100`–`300%`), stacked belt output,
 * and a single built-in drone-supply storage buffer.
 */
export interface AdvancedMiningMachine extends UprightBuilding, HasPorts, CanConsumePower {
  /** Fixed building kind tag (`"AdvancedMiningMachine"`). */
  readonly kind: typeof BuildingKind.AdvancedMiningMachine;
  /** Fixed advanced mining machine item identifier. */
  readonly itemId: typeof ItemId.AdvancedMiningMachine;
  /** Nine physical conveyor belt ports ordered by native port index (`0..8`, physically bidirectional in `@dspws/core`). */
  readonly ports: readonly [Port, Port, Port, Port, Port, Port, Port, Port, Port];
  /** Mining speed percentage in `100..300` (defaults to `100`). */
  readonly miningSpeed: number;
  /** Fixed cargo stack count for belt outputs (`1..4`), or `undefined` to follow researched technology cap (defaults to `undefined`). */
  readonly outputStackSize: number | undefined;
  /** Local planetary transport mode for the mined ore buffer (`Storage` or `Supply`; defaults to {@link TransportMode.Supply}). */
  readonly localMode: typeof TransportMode.Storage | typeof TransportMode.Supply;
  /** Single built-in storage buffer configuration (the mined item type is determined by covered veins in-game). */
  readonly storage: Omit<StationStore, "itemId">;
  /**
   * Resolves this advanced mining machine's horizontal vein-coverage rectangle in factory grid
   * coordinates (native `15.5 m × 12.5 m` rectangle centered `10 m` along its mining face).
   *
   * @returns Oriented rectangle in factory grid coordinates.
   * @throws {@link FactoryError} (`BUILDING_REMOVED`) if this building has been removed.
   */
  resolveMiningArea(): OrientedRect;
}

/** Mutable {@link AdvancedMiningMachine} handle valid only inside an active `editFactory` session. */
export interface AdvancedMiningMachineDraft extends Omit<AdvancedMiningMachine, "storage"> {
  /** Mining speed percentage in `100..300` (defaults to `100`). */
  miningSpeed: number;
  /** Fixed cargo stack count for belt outputs (`1..4`), or `undefined` to follow researched technology cap (defaults to `undefined`). */
  outputStackSize: number | undefined;
  /** Local planetary transport mode for the mined ore buffer (`Storage` or `Supply`; defaults to {@link TransportMode.Supply}). */
  localMode: typeof TransportMode.Storage | typeof TransportMode.Supply;
  /** Mutable handle for the single built-in storage buffer (`maxCount` in `0..10000`, `sandboxMode`, and `sandboxProliferator`). */
  readonly storage: Omit<StationStoreDraft, "itemId">;
}
