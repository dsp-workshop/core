import type { ItemId } from "../../catalog/items.js";
import type { BuildingKind, UprightBuilding, UprightBuildingInitOptions } from "../building.js";
import type { CanConnectPower } from "./capabilities.js";

/** Creation options for adding a {@link GeothermalPowerStation} via {@link BuildingDraftCollection.add}. */
export interface GeothermalPowerStationInitOptions extends UprightBuildingInitOptions {
  /** Fixed geothermal power station item identifier. */
  readonly itemId: typeof ItemId.GeothermalPowerStation;
}

/** Read-only geothermal power station and grid-only power node (zero supply radius). */
export interface GeothermalPowerStation extends UprightBuilding, CanConnectPower {
  /** Fixed building kind tag (`"GeothermalPowerStation"`). */
  readonly kind: typeof BuildingKind.GeothermalPowerStation;
  /** Fixed geothermal power station item identifier. */
  readonly itemId: typeof ItemId.GeothermalPowerStation;
}
