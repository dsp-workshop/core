import type { ItemId } from "../catalog/items.js";
import type {
  BuildingKind,
  CanConsumePower,
  HasPorts,
  UprightBuilding,
  UprightBuildingInitOptions,
} from "./building.js";

/** Creation options for adding a {@link Fractionator} via {@link FactoryDraft.add}. */
export interface FractionatorInitOptions extends UprightBuildingInitOptions {
  /** Fixed fractionator item identifier. */
  readonly itemId: typeof ItemId.Fractionator;
}

/** Read-only fractionator with three direct conveyor belt ports. */
export interface Fractionator extends UprightBuilding, HasPorts, CanConsumePower {
  /** Fixed building kind tag (`"Fractionator"`). */
  readonly kind: typeof BuildingKind.Fractionator;
  /** Fixed fractionator item identifier. */
  readonly itemId: typeof ItemId.Fractionator;
}
