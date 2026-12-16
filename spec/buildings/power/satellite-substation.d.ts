import type { ItemId } from "../../catalog/items.js";
import type { BuildingKind, UprightBuilding, UprightBuildingInitOptions } from "../building.js";
import type { CanSupplyPower } from "./capabilities.js";

/** Creation options for adding a {@link SatelliteSubstation} via {@link BuildingDraftCollection.add}. */
export interface SatelliteSubstationInitOptions extends UprightBuildingInitOptions {
  /** Fixed satellite substation item identifier. */
  readonly itemId: typeof ItemId.SatelliteSubstation;
}

/** Read-only satellite substation wide-area power distribution and charging node. */
export interface SatelliteSubstation extends UprightBuilding, CanSupplyPower {
  /** Fixed building kind tag (`"SatelliteSubstation"`). */
  readonly kind: typeof BuildingKind.SatelliteSubstation;
  /** Fixed satellite substation item identifier. */
  readonly itemId: typeof ItemId.SatelliteSubstation;
}
