import type { ItemId } from "../items.js";
import type {
  Building,
  BuildingKind,
  CanPlace,
  CanPower,
  PlacementAddOptions,
} from "./building.js";

/** Creation options for adding a {@link TeslaTower} via {@link FactoryDraft.add}. */
export interface TeslaTowerAddOptions extends PlacementAddOptions {
  /** Fixed Tesla tower item identifier. */
  readonly itemId: typeof ItemId.TeslaTower;
}

/** Read-only Tesla tower power distribution node. */
export interface TeslaTower extends Building, CanPlace, CanPower {
  /** Fixed building kind tag (`"TeslaTower"`). */
  readonly kind: typeof BuildingKind.TeslaTower;
  /** Fixed Tesla tower item identifier. */
  readonly itemId: typeof ItemId.TeslaTower;
}
