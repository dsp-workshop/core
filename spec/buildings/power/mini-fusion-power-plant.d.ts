import type { ItemId } from "../../catalog/items.js";
import type {
  BuildingKind,
  HasSlots,
  Slot,
  UprightBuilding,
  UprightBuildingInitOptions,
} from "../building.js";
import type { CanSupplyPower } from "./capabilities.js";

/** Creation options for adding a {@link MiniFusionPowerPlant} via {@link BuildingDraftCollection.add}. */
export interface MiniFusionPowerPlantInitOptions extends UprightBuildingInitOptions {
  /** Fixed mini fusion power plant item identifier. */
  readonly itemId: typeof ItemId.MiniFusionPowerPlant;
}

/** Read-only mini fusion power plant with five sorter slots and power grid connectivity. */
export interface MiniFusionPowerPlant extends UprightBuilding, HasSlots, CanSupplyPower {
  /** Fixed building kind tag (`"MiniFusionPowerPlant"`). */
  readonly kind: typeof BuildingKind.MiniFusionPowerPlant;
  /** Fixed mini fusion power plant item identifier. */
  readonly itemId: typeof ItemId.MiniFusionPowerPlant;
  /** Five physical sorter slots ordered by native slot index (`0..4`). */
  readonly slots: readonly [Slot, Slot, Slot, Slot, Slot];
}
