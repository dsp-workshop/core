import type { ItemId } from "../../catalog/items.js";
import type {
  BuildingKind,
  HasPorts,
  Port,
  UprightBuilding,
  UprightBuildingInitOptions,
} from "../building.js";
import type { CanSupplyPower } from "./capabilities.js";

/** Operating mode for an {@link EnergyExchanger} (matches native DSP `targetState`). */
export declare const EnergyExchangerMode: {
  /** Discharge full accumulators into the local power grid (`-1`). */
  readonly Discharge: -1;
  /** Idle standby mode (`0`). */
  readonly Idle: 0;
  /** Charge empty accumulators from the local power grid (`1`). */
  readonly Charge: 1;
};

/** Union of valid {@link EnergyExchangerMode} values. */
export type EnergyExchangerMode = (typeof EnergyExchangerMode)[keyof typeof EnergyExchangerMode];

/** Creation options for adding an {@link EnergyExchanger} via {@link BuildingDraftCollection.add}. */
export interface EnergyExchangerInitOptions extends UprightBuildingInitOptions {
  /** Fixed energy exchanger item identifier. */
  readonly itemId: typeof ItemId.EnergyExchanger;
}

/** Read-only energy exchanger with four conveyor belt ports and power grid connectivity. */
export interface EnergyExchanger extends UprightBuilding, HasPorts, CanSupplyPower {
  /** Fixed building kind tag (`"EnergyExchanger"`). */
  readonly kind: typeof BuildingKind.EnergyExchanger;
  /** Fixed energy exchanger item identifier. */
  readonly itemId: typeof ItemId.EnergyExchanger;
  /** Four physical conveyor belt ports ordered by native port index (`0..3`). */
  readonly ports: readonly [Port, Port, Port, Port];
  /** Active operating mode (defaults to {@link EnergyExchangerMode.Idle}). */
  readonly mode: EnergyExchangerMode;
}

/** Mutable {@link EnergyExchanger} handle valid only inside an active `editFactory` session. */
export interface EnergyExchangerDraft extends EnergyExchanger {
  /** Active operating mode (defaults to {@link EnergyExchangerMode.Idle}). */
  mode: EnergyExchangerMode;
}
