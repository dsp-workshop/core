import type { ItemId } from "../items.js";
import type { BuildingKind, UprightBuilding, UprightBuildingInitOptions } from "./building.js";
import type { ConveyorBelt } from "./conveyor-belt.js";

/** Creation options for adding a {@link SprayCoater} via {@link FactoryDraft.add}. */
export interface SprayCoaterInitOptions extends UprightBuildingInitOptions {
  /** Fixed spray coater item identifier. */
  readonly itemId: typeof ItemId.SprayCoater;
}

/** Read-only spray coater that applies proliferator from a supply belt onto cargo passing along a cargo belt. */
export interface SprayCoater extends UprightBuilding {
  /** Fixed building kind tag (`"SprayCoater"`). */
  readonly kind: typeof BuildingKind.SprayCoater;
  /** Fixed spray coater item identifier. */
  readonly itemId: typeof ItemId.SprayCoater;
  /** Derived belt carrying cargo to be sprayed, or `undefined` if none. */
  readonly cargoBelt: ConveyorBelt | undefined;
  /** Derived belt supplying proliferator fluid/cargo, or `undefined` if none. */
  readonly proliferatorBelt: ConveyorBelt | undefined;
}
