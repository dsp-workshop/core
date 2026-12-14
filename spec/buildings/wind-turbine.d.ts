import type { ItemId } from "../catalog/items.js";
import type {
  BuildingKind,
  CanSupplyPower,
  UprightBuilding,
  UprightBuildingInitOptions,
} from "./building.js";

/** Creation options for adding a {@link WindTurbine} via {@link FactoryDraft.add}. */
export interface WindTurbineInitOptions extends UprightBuildingInitOptions {
  /** Fixed wind turbine item identifier. */
  readonly itemId: typeof ItemId.WindTurbine;
}

/** Read-only wind turbine power generator and grid node. */
export interface WindTurbine extends UprightBuilding, CanSupplyPower {
  /** Fixed building kind tag (`"WindTurbine"`). */
  readonly kind: typeof BuildingKind.WindTurbine;
  /** Fixed wind turbine item identifier. */
  readonly itemId: typeof ItemId.WindTurbine;
}
