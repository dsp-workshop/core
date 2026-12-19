import type { ItemId } from "../../catalog/items.js";
import type {
  BuildingKind,
  HasPorts,
  Port,
  UprightBuilding,
  UprightBuildingInitOptions,
} from "../building.js";
import type { CanConsumePower } from "../power/capabilities.js";

/** Creation options for adding a {@link Fractionator} via {@link BuildingDraftCollection.add}. */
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
  /** Three physical conveyor belt ports ordered by native port index (`0..2`). */
  readonly ports: readonly [Port, Port, Port];
}
