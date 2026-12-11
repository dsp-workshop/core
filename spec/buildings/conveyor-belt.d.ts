import type { ConveyorBeltItemId } from "../catalog/items.js";
import type { SignalIconId } from "../catalog/signal-icons.js";
import type {
  BuildingKind,
  Port,
  UprightBuilding,
  UprightBuildingInitOptions,
} from "./building.js";
import type { Sorter } from "./sorter.js";

/** Signal icon and numeric value displayed on a {@link ConveyorBelt} segment. */
export interface ConveyorBeltSignal {
  /** Displayed signal icon identifier. */
  readonly iconId: SignalIconId;
  /** Numeric value displayed alongside the icon. */
  readonly number: number;
}

/** Creation options for adding a {@link ConveyorBelt} via {@link FactoryDraft.add}. */
export interface ConveyorBeltInitOptions extends UprightBuildingInitOptions {
  /** Conveyor belt tier item identifier. */
  readonly itemId: ConveyorBeltItemId;
  /** Bank tilt angle around the travel direction in degrees (defaults to `0`). */
  readonly tilt?: number;
}

/** Read-only conveyor belt segment supporting up to three merging inputs, one output, and up to eight sorter ends. */
export interface ConveyorBelt extends UprightBuilding {
  /** Fixed building kind tag (`"ConveyorBelt"`). */
  readonly kind: typeof BuildingKind.ConveyorBelt;
  /** Active conveyor belt tier. */
  readonly itemId: ConveyorBeltItemId;
  /** Signal icon and numeric marker displayed on this segment, or `undefined` if none. */
  readonly signal: ConveyorBeltSignal | undefined;
  /** Bank tilt angle around the travel direction in degrees. */
  readonly tilt: number;
  /** Upstream belts feeding directly into this segment (at most three). */
  readonly inputBelts: readonly ConveyorBelt[];
  /** Downstream belt receiving output from this segment, or `undefined` if unconnected or connected to a port. */
  readonly outputBelt: ConveyorBelt | undefined;
  /** Building port feeding cargo directly into this segment, or `undefined` if none. */
  readonly inputPort: Port | undefined;
  /** Building port receiving cargo from this segment, or `undefined` if none. */
  readonly outputPort: Port | undefined;
  /** Sorters whose output endpoints place cargo onto this belt. */
  readonly inputSorters: readonly Sorter[];
  /** Sorters whose input endpoints pick cargo from this belt. */
  readonly outputSorters: readonly Sorter[];
}

/** Mutable {@link ConveyorBelt} handle valid only inside an active `editFactory` session. */
export interface ConveyorBeltDraft extends ConveyorBelt {
  /** Active conveyor belt tier. Assigning upgrades or downgrades the segment in place. */
  itemId: ConveyorBeltItemId;
  /** Signal icon and numeric marker displayed on this segment, or `undefined` if none. */
  signal: ConveyorBeltSignal | undefined;
}
