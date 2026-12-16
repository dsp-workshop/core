import type { ConveyorBeltItemId } from "../../catalog/items.js";
import type { SignalIconId } from "../../catalog/signal-icons.js";
import type { FactoryError } from "../../error.js";
import type { FactoryView } from "../../factory.js";
import type { CubicBezier3, Pose } from "../../geometry.js";
import type {
  BuildingKind,
  Port,
  UprightBuilding,
  UprightBuildingInitOptions,
} from "../building.js";
import type { AmmoTurret } from "../combat/capabilities.js";
import type { Sorter } from "./sorter.js";
import type { SprayCoater, SprayCoaterBeltRole } from "./spray-coater.js";
import type { TrafficMonitor } from "./traffic-monitor.js";

/**
 * Derived centerline geometry and discrete cargo step layout for a single {@link ConveyorBelt}
 * segment.
 *
 * Reading `curves`, `pivotIndex`, or `stepCount` does not materialize per-step poses; `steps` is
 * computed lazily on first access.
 */
export interface ConveyorBeltPath {
  /** Centerline cubic Bezier curves ordered along cargo flow in factory coordinates. */
  readonly curves: readonly CubicBezier3[];
  /** Zero-based index into `steps` serving as the handoff reference step. */
  readonly pivotIndex: number;
  /** Total number of discrete cargo steps along this belt segment. */
  readonly stepCount: number;
  /** Lazily materialized read-only array of all discrete cargo step poses ordered along cargo flow. */
  readonly steps: readonly Pose[];
}

/** Signal icon and numeric value displayed on a {@link ConveyorBelt} segment. */
export interface ConveyorBeltSignal {
  /** Displayed signal icon identifier. */
  readonly iconId: SignalIconId;
  /** Numeric value displayed alongside the icon. */
  readonly number: number;
}

/** Creation options for adding a {@link ConveyorBelt} via {@link BuildingDraftCollection.add}. */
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
  /**
   * Resolves and caches the derived DSP centerline curves and cargo steps for this belt within its
   * owning factory or {@link FactoryView}.
   *
   * @returns Derived {@link ConveyorBeltPath}.
   * @throws {@link FactoryError} (`BUILDING_REMOVED`) if this belt has been removed.
   */
  resolvePath(): ConveyorBeltPath;
  /**
   * Resolves the primary upstream input belt selected by DSP routing rules for this belt within its
   * owning factory or {@link FactoryView}.
   *
   * @returns Primary upstream {@link ConveyorBelt}, or `undefined` if none.
   * @throws {@link FactoryError} (`BUILDING_REMOVED`) if this belt has been removed.
   */
  resolveMainInputBelt(): ConveyorBelt | undefined;
  /**
   * Resolves all traffic monitors spatially attached to this conveyor belt using native DSP
   * coordinate-matching rules within its owning factory or {@link FactoryView}.
   *
   * @returns Matched {@link TrafficMonitor} handles in dense slot order.
   * @throws {@link FactoryError} (`BUILDING_REMOVED`) if this belt has been removed.
   */
  resolveAttachedTrafficMonitors(): readonly TrafficMonitor[];
  /**
   * Resolves spray coaters spatially attached to this conveyor belt using native DSP
   * coordinate-matching rules within its owning factory or {@link FactoryView}.
   *
   * @param role - Optional attachment layer filter (`"cargo"` for lower sprayed cargo belts,
   *   `"proliferator"` for upper proliferator supply belts; omit to return all attached coaters).
   * @returns Matched {@link SprayCoater} handles in dense slot order.
   * @throws {@link FactoryError} (`BUILDING_REMOVED`) if this belt has been removed.
   */
  resolveAttachedSprayCoaters(role?: SprayCoaterBeltRole): readonly SprayCoater[];
  /**
   * Resolves all belt-fed ammo-loading turrets spatially attached to this conveyor belt using
   * native DSP coordinate-matching rules within its owning factory or {@link FactoryView}.
   *
   * @returns Matched {@link AmmoTurret} handles in dense slot order.
   * @throws {@link FactoryError} (`BUILDING_REMOVED`) if this belt has been removed.
   */
  resolveAttachedTurrets(): readonly AmmoTurret[];
}

/** Mutable {@link ConveyorBelt} handle valid only inside an active `editFactory` session. */
export interface ConveyorBeltDraft extends ConveyorBelt {
  /** Active conveyor belt tier. Assigning upgrades or downgrades the segment in place. */
  itemId: ConveyorBeltItemId;
  /** Signal icon and numeric marker displayed on this segment, or `undefined` if none. */
  signal: ConveyorBeltSignal | undefined;
}
