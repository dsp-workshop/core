import type { ItemId } from "../items.js";
import type {
  BuildingKind,
  CanPower,
  UprightBuilding,
  UprightBuildingInitOptions,
} from "./building.js";

/** Creation options for adding a {@link SatelliteSubstation} via {@link FactoryDraft.add}. */
export interface SatelliteSubstationInitOptions extends UprightBuildingInitOptions {
  /** Fixed satellite substation item identifier. */
  readonly itemId: typeof ItemId.SatelliteSubstation;
}

/** Read-only satellite substation wide-area power distribution and charging node. */
export interface SatelliteSubstation extends UprightBuilding, CanPower {
  /** Fixed building kind tag (`"SatelliteSubstation"`). */
  readonly kind: typeof BuildingKind.SatelliteSubstation;
  /** Fixed satellite substation item identifier. */
  readonly itemId: typeof ItemId.SatelliteSubstation;
}
