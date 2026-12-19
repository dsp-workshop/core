import type { ItemId } from "../../catalog/items.js";
import type {
  BuildingKind,
  HasSlots,
  Slot,
  UprightBuilding,
  UprightBuildingInitOptions,
} from "../building.js";
import type { CanSupplyPower } from "./capabilities.js";

/** Creation options for adding a {@link ThermalPowerPlant} via {@link BuildingDraftCollection.add}. */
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
  /** Five physical sorter slots ordered by native slot index (`0..4`). */
  readonly slots: readonly [Slot, Slot, Slot, Slot, Slot];
}
