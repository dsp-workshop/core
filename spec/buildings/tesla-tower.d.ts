import type { ItemId } from "../items.js";
import type {
  BuildingKind,
  CanPower,
  UprightBuilding,
  UprightBuildingInitOptions,
} from "./building.js";

/** Creation options for adding a {@link TeslaTower} via {@link FactoryDraft.add}. */
export interface TeslaTowerInitOptions extends UprightBuildingInitOptions {
  /** Fixed Tesla tower item identifier. */
  readonly itemId: typeof ItemId.TeslaTower;
}

/** Read-only Tesla tower power distribution node. */
export interface TeslaTower extends UprightBuilding, CanPower {
  /** Fixed building kind tag (`"TeslaTower"`). */
  readonly kind: typeof BuildingKind.TeslaTower;
  /** Fixed Tesla tower item identifier. */
  readonly itemId: typeof ItemId.TeslaTower;
}
