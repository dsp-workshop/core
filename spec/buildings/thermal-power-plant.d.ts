import type { ItemId } from "../catalog/items.js";
import type {
  BuildingKind,
  CanSupplyPower,
  HasSlots,
  UprightBuilding,
  UprightBuildingInitOptions,
} from "./building.js";

/** Creation options for adding a {@link ThermalPowerPlant} via {@link FactoryDraft.add}. */
export interface ThermalPowerPlantInitOptions extends UprightBuildingInitOptions {
  /** Fixed thermal power plant item identifier. */
  readonly itemId: typeof ItemId.ThermalPowerPlant;
}

/** Read-only thermal power plant with five sorter slots and power grid connectivity. */
export interface ThermalPowerPlant extends UprightBuilding, HasSlots, CanSupplyPower {
  /** Fixed building kind tag (`"ThermalPowerPlant"`). */
  readonly kind: typeof BuildingKind.ThermalPowerPlant;
  /** Fixed thermal power plant item identifier. */
  readonly itemId: typeof ItemId.ThermalPowerPlant;
}
