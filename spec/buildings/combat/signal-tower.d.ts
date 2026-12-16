import type { ItemId } from "../../catalog/items.js";
import type { BuildingKind, UprightBuilding, UprightBuildingInitOptions } from "../building.js";
import type { CanSupplyPower } from "../power/capabilities.js";

/** Creation options for adding a {@link SignalTower} via {@link BuildingDraftCollection.add}. */
export interface SignalTowerInitOptions extends UprightBuildingInitOptions {
  /** Fixed Signal Tower item identifier. */
  readonly itemId: typeof ItemId.SignalTower;
}

/** Read-only Signal Tower extending missile guidance coverage and acting as a power-supplying grid node. */
export interface SignalTower extends UprightBuilding, CanSupplyPower {
  /** Fixed building kind tag (`"SignalTower"`). */
  readonly kind: typeof BuildingKind.SignalTower;
  /** Fixed Signal Tower item identifier. */
  readonly itemId: typeof ItemId.SignalTower;
}
