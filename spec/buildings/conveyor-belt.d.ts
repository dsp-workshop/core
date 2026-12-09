import type { Box3, CubicBezier3, Pose } from "../geometry.js";
import type { ItemId } from "../items.js";
import type { SignalIconId } from "../signal-icons.js";
import type {
  BuildingKind,
  Port,
  UprightBuilding,
  UprightBuildingInitOptions,
} from "./building.js";
import type { Sorter } from "./sorter.js";
import type { SprayCoater } from "./spray-coater.js";
import type { TrafficMonitor } from "./traffic-monitor.js";

/** Conveyor belt item identifiers supporting in-place model upgrades. */
export type ConveyorBeltItemId =
  | typeof ItemId.ConveyorBeltMkI
  | typeof ItemId.ConveyorBeltMkII
  | typeof ItemId.ConveyorBeltMkIII;

/** Signal icon and numeric value displayed on a {@link ConveyorBelt} segment. */
export interface ConveyorBeltSignal {
  /** Displayed signal icon identifier. */
  readonly iconId: SignalIconId;
  /** Numeric value displayed alongside the icon. */
  readonly number: number;
}

/**
 * Lazy path snapshot for a {@link ConveyorBelt} segment derived on the reference equatorial grid.
 *
 * Reading `curves`, `bounds`, `pivotIndex`, or `stepCount` does not materialize per-step poses.
 * Individual cargo step poses may be queried lazily via {@link stepAt}, or materialized as an array via `steps`.
 */
export interface ConveyorBeltPath {
  /** Centerline cubic Bezier curves ordered along cargo flow. */
  readonly curves: readonly CubicBezier3[];
  /** Conservative axis-aligned bounding box covering all curve segments and cargo steps. */
  readonly bounds: Box3;
  /** Zero-based index into `steps` serving as the handoff reference step. */
  readonly pivotIndex: number;
  /** Total number of discrete cargo steps along this path segment. */
  readonly stepCount: number;
  /** Cached read-only array of all discrete cargo step poses ordered along cargo flow. */
  readonly steps: readonly Pose[];

  /**
   * Computes and returns the cargo step pose at `index` without materializing the full `steps` array.
   *
   * @param index - Zero-based step index in `0..stepCount - 1`.
   * @throws {@link FactoryError} (`OUT_OF_RANGE`) when `index` is outside `[0, stepCount - 1]`.
   */
  stepAt(index: number): Pose;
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
  /** Lazy path snapshot derived from the current layout and connections. */
  readonly path: ConveyorBeltPath;
  /** Bank tilt angle around the travel direction in degrees. */
  readonly tilt: number;
  /** Upstream belts feeding directly into this segment (at most three). */
  readonly inputBelts: readonly ConveyorBelt[];
  /** Primary upstream input belt determined by geometry and connections, or `undefined` if none. */
  readonly mainInputBelt: ConveyorBelt | undefined;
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
  /** Traffic monitors in this factory currently attached to this belt. */
  readonly trafficMonitors: readonly TrafficMonitor[];
  /** Spray coaters in this factory spraying cargo on this belt (`sc.cargoBelt === this`). */
  readonly cargoSprayCoaters: readonly SprayCoater[];
  /** Spray coaters in this factory drawing proliferator from this belt (`sc.proliferatorBelt === this`). */
  readonly proliferatorSprayCoaters: readonly SprayCoater[];
}

/** Mutable {@link ConveyorBelt} handle valid only inside an active {@link Factory.edit} session. */
export interface ConveyorBeltDraft extends ConveyorBelt {
  /** Active conveyor belt tier. Assigning upgrades or downgrades the segment in place. */
  itemId: ConveyorBeltItemId;
  /** Signal icon and numeric marker displayed on this segment, or `undefined` if none. */
  signal: ConveyorBeltSignal | undefined;
}
