import type { ItemId } from "../catalog/items.js";
import type {
  BuildingKind,
  CanConsumePower,
  HasPorts,
  UprightBuilding,
  UprightBuildingInitOptions,
} from "./building.js";

/** Creation options for adding an {@link OilExtractor} via {@link FactoryDraft.add}. */
export interface OilExtractorInitOptions extends UprightBuildingInitOptions {
  /** Fixed oil extractor item identifier. */
  readonly itemId: typeof ItemId.OilExtractor;
}

/** Read-only oil extractor with one conveyor belt output port and power consumption. */
export interface OilExtractor extends UprightBuilding, HasPorts, CanConsumePower {
  /** Fixed building kind tag (`"OilExtractor"`). */
  readonly kind: typeof BuildingKind.OilExtractor;
  /** Fixed oil extractor item identifier. */
  readonly itemId: typeof ItemId.OilExtractor;
}
