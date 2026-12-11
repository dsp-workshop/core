import type { ItemId } from "../catalog/items.js";
import type { BuildingKind, UprightBuilding, UprightBuildingInitOptions } from "./building.js";

/** Creation options for adding a {@link SprayCoater} via {@link FactoryDraft.add}. */
export interface SprayCoaterInitOptions extends UprightBuildingInitOptions {
  /** Fixed spray coater item identifier. */
  readonly itemId: typeof ItemId.SprayCoater;
}

/** Read-only spray coater building. */
export interface SprayCoater extends UprightBuilding {
  /** Fixed building kind tag (`"SprayCoater"`). */
  readonly kind: typeof BuildingKind.SprayCoater;
  /** Fixed spray coater item identifier. */
  readonly itemId: typeof ItemId.SprayCoater;
}
