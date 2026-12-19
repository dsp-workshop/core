import type { ItemId } from "../../catalog/items.js";
import type {
  BuildingKind,
  HasPorts,
  Port,
  UprightBuilding,
  UprightBuildingInitOptions,
} from "../building.js";
import type { CanSupplyPower } from "./capabilities.js";

/** Operating mode for a {@link RayReceiver}. */
export declare const RayReceiverMode: {
  /** Direct power generation mode (`0`). */
  readonly PowerGeneration: 0;
  /** Critical photon generation mode (`1`; maps to `ItemId.CriticalPhoton` in blueprints). */
  readonly PhotonGeneration: 1;
};

/** Union of valid {@link RayReceiverMode} values. */
export type RayReceiverMode = (typeof RayReceiverMode)[keyof typeof RayReceiverMode];

/** Creation options for adding a {@link RayReceiver} via {@link BuildingDraftCollection.add}. */
export interface RayReceiverInitOptions extends UprightBuildingInitOptions {
  /** Fixed ray receiver item identifier. */
  readonly itemId: typeof ItemId.RayReceiver;
}

/** Read-only ray receiver with two conveyor belt ports and power grid connectivity. */
export interface RayReceiver extends UprightBuilding, HasPorts, CanSupplyPower {
  /** Fixed building kind tag (`"RayReceiver"`). */
  readonly kind: typeof BuildingKind.RayReceiver;
  /** Fixed ray receiver item identifier. */
  readonly itemId: typeof ItemId.RayReceiver;
  /** Two physical conveyor belt ports ordered by native port index (`0..1`). */
  readonly ports: readonly [Port, Port];
  /** Active operating mode (defaults to {@link RayReceiverMode.PowerGeneration}). */
  readonly mode: RayReceiverMode;
}

/** Mutable {@link RayReceiver} handle valid only inside an active `editFactory` session. */
export interface RayReceiverDraft extends RayReceiver {
  /** Active operating mode (defaults to {@link RayReceiverMode.PowerGeneration}). */
  mode: RayReceiverMode;
}
