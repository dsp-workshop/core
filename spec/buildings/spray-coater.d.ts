import type { ItemId } from "../items.js";
import type { Building, BuildingKind, CanPlace, PlacementAddOptions } from "./building.js";
import type { ConveyorBelt } from "./conveyor-belt.js";

/** Creation options for adding a {@link SprayCoater} via {@link FactoryDraft.add}. */
export interface SprayCoaterAddOptions extends PlacementAddOptions {
  /** Fixed spray coater item identifier. */
  readonly itemId: typeof ItemId.SprayCoater;
}

/** Read-only spray coater that applies proliferator from a supply belt onto cargo passing along a cargo belt. */
export interface SprayCoater extends Building, CanPlace {
  /** Fixed building kind tag (`"SprayCoater"`). */
  readonly kind: typeof BuildingKind.SprayCoater;
  /** Fixed spray coater item identifier. */
  readonly itemId: typeof ItemId.SprayCoater;
  /** Derived belt carrying cargo to be sprayed, or `undefined` if none. */
  readonly cargoBelt: ConveyorBelt | undefined;
  /** Derived belt supplying proliferator fluid/cargo, or `undefined` if none. */
  readonly proliferatorBelt: ConveyorBelt | undefined;
}
