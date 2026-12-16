import type { ItemId } from "../../catalog/items.js";
import type { BuildingKind, UprightBuilding, UprightBuildingInitOptions } from "../building.js";
import type { CanConnectPower } from "./capabilities.js";

/** Creation options for adding an {@link Accumulator} via {@link BuildingDraftCollection.add}. */
export interface AccumulatorInitOptions extends UprightBuildingInitOptions {
  /** Fixed accumulator item identifier (`2206`; placed full accumulators normalize to `2206` in DSP). */
  readonly itemId: typeof ItemId.Accumulator;
}

/** Read-only ground-placed accumulator energy storage unit and grid-only power node. */
export interface Accumulator extends UprightBuilding, CanConnectPower {
  /** Fixed building kind tag (`"Accumulator"`). */
  readonly kind: typeof BuildingKind.Accumulator;
  /** Fixed accumulator item identifier. */
  readonly itemId: typeof ItemId.Accumulator;
}
