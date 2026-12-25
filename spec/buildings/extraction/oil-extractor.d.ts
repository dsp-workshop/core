import type { ItemId } from "../../catalog/items.js";
import type {
  BuildingKind,
  HasPorts,
  Port,
  UprightBuilding,
  UprightBuildingInitOptions,
} from "../building.js";
import type { CanConsumePower } from "../power/capabilities.js";

/** Creation options for adding an {@link OilExtractor} via {@link BuildingDraftCollection.add}. */
export interface OilExtractorInitOptions extends UprightBuildingInitOptions {
  /** Fixed oil extractor item identifier. */
  readonly itemId: typeof ItemId.OilExtractor;
}

/** Read-only oil extractor with one conveyor belt port (output in-game; physically bidirectional in `@dspws/core`) and power consumption. */
export interface OilExtractor extends UprightBuilding, HasPorts, CanConsumePower {
  /** Fixed building kind tag (`"OilExtractor"`). */
  readonly kind: typeof BuildingKind.OilExtractor;
  /** Fixed oil extractor item identifier. */
  readonly itemId: typeof ItemId.OilExtractor;
  /** Single physical conveyor belt port (`[ports[0]]`, physically bidirectional in `@dspws/core`). */
  readonly ports: readonly [Port];
}
