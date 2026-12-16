import type { ItemId } from "../../catalog/items.js";
import type { BuildingKind, UprightBuilding, UprightBuildingInitOptions } from "../building.js";
import type { CanSupplyPower } from "./capabilities.js";

/** Creation options for adding a {@link WirelessPowerTower} via {@link BuildingDraftCollection.add}. */
export interface WirelessPowerTowerInitOptions extends UprightBuildingInitOptions {
  /** Fixed wireless power tower item identifier. */
  readonly itemId: typeof ItemId.WirelessPowerTower;
}

/** Read-only wireless power tower distribution and mecha-charging node. */
export interface WirelessPowerTower extends UprightBuilding, CanSupplyPower {
  /** Fixed building kind tag (`"WirelessPowerTower"`). */
  readonly kind: typeof BuildingKind.WirelessPowerTower;
  /** Fixed wireless power tower item identifier. */
  readonly itemId: typeof ItemId.WirelessPowerTower;
}
