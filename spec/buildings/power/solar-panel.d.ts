import type { ItemId } from "../../catalog/items.js";
import type { BuildingKind, UprightBuilding, UprightBuildingInitOptions } from "../building.js";
import type { CanConnectPower } from "./capabilities.js";

/** Creation options for adding a {@link SolarPanel} via {@link BuildingDraftCollection.add}. */
export interface SolarPanelInitOptions extends UprightBuildingInitOptions {
  /** Fixed solar panel item identifier. */
  readonly itemId: typeof ItemId.SolarPanel;
}

/** Read-only solar panel generator and grid-only power node (zero supply radius). */
export interface SolarPanel extends UprightBuilding, CanConnectPower {
  /** Fixed building kind tag (`"SolarPanel"`). */
  readonly kind: typeof BuildingKind.SolarPanel;
  /** Fixed solar panel item identifier. */
  readonly itemId: typeof ItemId.SolarPanel;
}
