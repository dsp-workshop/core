import type { ItemId } from "../items.js";
import type {
  Building,
  BuildingKind,
  CanPlace,
  HasPorts,
  PlacementAddOptions,
} from "./building.js";

/** Creation options for adding a {@link Fractionator} via {@link FactoryDraft.add}. */
export interface FractionatorAddOptions extends PlacementAddOptions {
  /** Fixed fractionator item identifier. */
  readonly itemId: typeof ItemId.Fractionator;
}

/** Read-only fractionator with three direct conveyor belt ports. */
export interface Fractionator extends Building, CanPlace, HasPorts {
  /** Fixed building kind tag (`"Fractionator"`). */
  readonly kind: typeof BuildingKind.Fractionator;
  /** Fixed fractionator item identifier. */
  readonly itemId: typeof ItemId.Fractionator;
}
