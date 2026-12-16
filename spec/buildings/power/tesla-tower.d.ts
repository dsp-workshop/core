import type { ItemId } from "../../catalog/items.js";
import type { BuildingKind, UprightBuilding, UprightBuildingInitOptions } from "../building.js";
import type { CanSupplyPower } from "./capabilities.js";

/** Creation options for adding a {@link TeslaTower} via {@link BuildingDraftCollection.add}. */
export interface TeslaTowerInitOptions extends UprightBuildingInitOptions {
  /** Fixed Tesla tower item identifier. */
  readonly itemId: typeof ItemId.TeslaTower;
}

/** Read-only Tesla tower power distribution node. */
export interface TeslaTower extends UprightBuilding, CanSupplyPower {
  /** Fixed building kind tag (`"TeslaTower"`). */
  readonly kind: typeof BuildingKind.TeslaTower;
  /** Fixed Tesla tower item identifier. */
  readonly itemId: typeof ItemId.TeslaTower;
}
