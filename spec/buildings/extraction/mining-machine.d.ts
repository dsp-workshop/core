import type { ItemId } from "../../catalog/items.js";
import type { CircularSector } from "../../geometry.js";
import type {
  BuildingKind,
  HasPorts,
  Port,
  UprightBuilding,
  UprightBuildingInitOptions,
} from "../building.js";
import type { CanConsumePower } from "../power/capabilities.js";

/** Creation options for adding a {@link MiningMachine} via {@link BuildingDraftCollection.add}. */
export interface MiningMachineInitOptions extends UprightBuildingInitOptions {
  /** Fixed mining machine item identifier. */
  readonly itemId: typeof ItemId.MiningMachine;
}

/** Read-only mining machine with one conveyor belt port (output in-game; physically bidirectional in `@dspws/core`) and power consumption. */
export interface MiningMachine extends UprightBuilding, HasPorts, CanConsumePower {
  /** Fixed building kind tag (`"MiningMachine"`). */
  readonly kind: typeof BuildingKind.MiningMachine;
  /** Fixed mining machine item identifier. */
  readonly itemId: typeof ItemId.MiningMachine;
  /** Single physical conveyor belt port (`[ports[0]]`, physically bidirectional in `@dspws/core`). */
  readonly ports: readonly [Port];
  /**
   * Resolves this mining machine's horizontal vein-coverage sector in factory grid coordinates
   * (native `7.75 m` radius, `acos(0.73)` half-angle, apex offset `1.2 m` along its mining face).
   *
   * @returns Circular sector in factory grid coordinates.
   * @throws {@link FactoryError} (`BUILDING_REMOVED`) if this building has been removed.
   */
  resolveMiningArea(): CircularSector;
}
