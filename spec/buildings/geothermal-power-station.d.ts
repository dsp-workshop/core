import type { ItemId } from "../catalog/items.js";
import type {
  BuildingKind,
  CanConnectPower,
  UprightBuilding,
  UprightBuildingInitOptions,
} from "./building.js";

/** Creation options for adding a {@link GeothermalPowerStation} via {@link FactoryDraft.add}. */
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
