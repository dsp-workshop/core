import type { ItemId } from "../../catalog/items.js";
import type { Vector3 } from "../../geometry.js";
import type {
  BuildingKind,
  HasPorts,
  Port,
  UprightBuilding,
  UprightBuildingInitOptions,
} from "../building.js";
import type { CanConsumePower } from "../power/capabilities.js";

/** Creation options for adding a {@link WaterPump} via {@link BuildingDraftCollection.add}. */
export interface WaterPumpInitOptions extends UprightBuildingInitOptions {
  /** Fixed water pump item identifier. */
  readonly itemId: typeof ItemId.WaterPump;
}

/** Read-only water pump with one conveyor belt port (output in-game; physically bidirectional in `@dspws/core`) and power consumption. */
export interface WaterPump extends UprightBuilding, HasPorts, CanConsumePower {
  /** Fixed building kind tag (`"WaterPump"`). */
  readonly kind: typeof BuildingKind.WaterPump;
  /** Fixed water pump item identifier. */
  readonly itemId: typeof ItemId.WaterPump;
  /** Single physical conveyor belt port (`[ports[0]]`, physically bidirectional in `@dspws/core`). */
  readonly ports: readonly [Port];
  /**
   * Resolves the four water-intake locations in factory grid coordinates (all four intakes must
   * sit over liquid with sufficient depth in-game).
   *
   * @returns Four water-intake coordinates in factory grid units.
   * @throws {@link FactoryError} (`BUILDING_REMOVED`) if this building has been removed.
   */
  resolveWaterIntakes(): readonly Vector3[];
}
