import type { ItemId } from "../items.js";
import type {
  Building,
  BuildingKind,
  CanPlace,
  CanPower,
  PlacementAddOptions,
} from "./building.js";

/** Creation options for adding a {@link SatelliteSubstation} via {@link FactoryDraft.add}. */
export interface SatelliteSubstationAddOptions extends PlacementAddOptions {
  /** Fixed satellite substation item identifier. */
  readonly itemId: typeof ItemId.SatelliteSubstation;
}

/** Read-only satellite substation wide-area power distribution and charging node. */
export interface SatelliteSubstation extends Building, CanPlace, CanPower {
  /** Fixed building kind tag (`"SatelliteSubstation"`). */
  readonly kind: typeof BuildingKind.SatelliteSubstation;
  /** Fixed satellite substation item identifier. */
  readonly itemId: typeof ItemId.SatelliteSubstation;
}
