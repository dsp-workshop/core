import type { ItemId } from "../items.js";
import type {
  Building,
  BuildingKind,
  CanPlace,
  CanPower,
  PlacementAddOptions,
} from "./building.js";

/** Creation options for adding a {@link WirelessPowerTower} via {@link FactoryDraft.add}. */
export interface WirelessPowerTowerAddOptions extends PlacementAddOptions {
  /** Fixed wireless power tower item identifier. */
  readonly itemId: typeof ItemId.WirelessPowerTower;
}

/** Read-only wireless power tower distribution and mecha-charging node. */
export interface WirelessPowerTower extends Building, CanPlace, CanPower {
  /** Fixed building kind tag (`"WirelessPowerTower"`). */
  readonly kind: typeof BuildingKind.WirelessPowerTower;
  /** Fixed wireless power tower item identifier. */
  readonly itemId: typeof ItemId.WirelessPowerTower;
}
