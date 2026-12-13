import type { AnyBuilding, PowerNode } from "./buildings/building.js";
import type { ConveyorBelt } from "./buildings/conveyor-belt.js";
import type { Sorter } from "./buildings/sorter.js";
import type { SprayCoater } from "./buildings/spray-coater.js";
import type { TrafficMonitor } from "./buildings/traffic-monitor.js";
import type { CubicBezier3, Pose } from "./geometry.js";

/**
 * Derived centerline geometry and discrete cargo step layout for a single {@link ConveyorBelt}
 * segment.
 *
 * Reading `curves`, `pivotIndex`, or `stepCount` does not materialize per-step poses; `steps` is
 * computed lazily on first access.
 */
export interface BeltPath {
  /** Centerline cubic Bezier curves ordered along cargo flow in factory coordinates. */
  readonly curves: readonly CubicBezier3[];
  /** Zero-based index into `steps` serving as the handoff reference step. */
  readonly pivotIndex: number;
  /** Total number of discrete cargo steps along this belt segment. */
  readonly stepCount: number;
  /** Lazily materialized read-only array of all discrete cargo step poses ordered along cargo flow. */
  readonly steps: readonly Pose[];
}

/**
 * Resolves and caches the derived DSP centerline curves and cargo steps for `belt` within its
 * owning factory or {@link FactoryView}.
 *
 * @param belt - Active conveyor belt handle.
 * @returns Derived {@link BeltPath}.
 * @throws {@link FactoryError} (`BUILDING_REMOVED`) if `belt` has been removed.
 */
export declare function resolveBeltPath(belt: ConveyorBelt): BeltPath;

/**
 * Resolves the primary upstream input belt selected by DSP routing rules for `belt` within its
 * owning factory or {@link FactoryView}.
 *
 * @param belt - Active conveyor belt handle.
 * @returns Primary upstream {@link ConveyorBelt}, or `undefined` if none.
 * @throws {@link FactoryError} (`BUILDING_REMOVED`) if `belt` has been removed.
 */
export declare function resolveMainInputBelt(belt: ConveyorBelt): ConveyorBelt | undefined;

/**
 * Resolves the conveyor belt monitored by `monitor` using native DSP coordinate-matching rules
 * within its owning factory or {@link FactoryView}.
 *
 * @param monitor - Active traffic monitor handle.
 * @returns Matched {@link ConveyorBelt}, or `undefined` if unmatched.
 * @throws {@link FactoryError} (`BUILDING_REMOVED`) if `monitor` has been removed.
 */
export declare function resolveTargetBelt(monitor: TrafficMonitor): ConveyorBelt | undefined;

/**
 * Resolves all traffic monitors currently attached to `belt` using native DSP coordinate-matching
 * rules within its owning factory or {@link FactoryView}.
 *
 * @param belt - Active conveyor belt handle.
 * @returns Matched {@link TrafficMonitor} handles in dense slot order.
 * @throws {@link FactoryError} (`BUILDING_REMOVED`) if `belt` has been removed.
 */
export declare function resolveTrafficMonitors(belt: ConveyorBelt): readonly TrafficMonitor[];

/**
 * Resolves the lower cargo belt sprayed by `sprayCoater` using native DSP coordinate-matching
 * rules within its owning factory or {@link FactoryView}.
 *
 * @param sprayCoater - Active spray coater handle.
 * @returns Matched cargo {@link ConveyorBelt}, or `undefined` if unmatched.
 * @throws {@link FactoryError} (`BUILDING_REMOVED`) if `sprayCoater` has been removed.
 */
export declare function resolveCargoBelt(sprayCoater: SprayCoater): ConveyorBelt | undefined;

/**
 * Resolves the upper proliferator supply belt feeding `sprayCoater` using native DSP
 * coordinate-matching rules within its owning factory or {@link FactoryView}.
 *
 * @param sprayCoater - Active spray coater handle.
 * @returns Matched proliferator {@link ConveyorBelt}, or `undefined` if unmatched.
 * @throws {@link FactoryError} (`BUILDING_REMOVED`) if `sprayCoater` has been removed.
 */
export declare function resolveProliferatorBelt(sprayCoater: SprayCoater): ConveyorBelt | undefined;

/**
 * Resolves all spray coaters spraying cargo on `belt` using native DSP coordinate-matching rules
 * within its owning factory or {@link FactoryView}.
 *
 * @param belt - Active conveyor belt handle.
 * @returns Matched {@link SprayCoater} handles in dense slot order.
 * @throws {@link FactoryError} (`BUILDING_REMOVED`) if `belt` has been removed.
 */
export declare function resolveCargoSprayCoaters(belt: ConveyorBelt): readonly SprayCoater[];

/**
 * Resolves all spray coaters drawing proliferator from `belt` using native DSP coordinate-matching
 * rules within its owning factory or {@link FactoryView}.
 *
 * @param belt - Active conveyor belt handle.
 * @returns Matched {@link SprayCoater} handles in dense slot order.
 * @throws {@link FactoryError} (`BUILDING_REMOVED`) if `belt` has been removed.
 */
export declare function resolveProliferatorSprayCoaters(belt: ConveyorBelt): readonly SprayCoater[];

/**
 * Resolves all power nodes directly linked to `node` by transmission lines using native DSP power
 * connection radii within its owning factory or {@link FactoryView}.
 *
 * @param node - Active power node handle.
 * @returns Directly connected {@link PowerNode} handles in dense slot order.
 * @throws {@link FactoryError} (`BUILDING_REMOVED`) if `node` has been removed.
 */
export declare function resolveConnectedPowerNodes(node: PowerNode): readonly PowerNode[];

/**
 * Resolves all power-consuming buildings covered by `node`'s power supply radius within its owning
 * factory or {@link FactoryView}.
 *
 * @param node - Active power node handle.
 * @returns Covered power-consuming building handles in dense slot order.
 * @throws {@link FactoryError} (`BUILDING_REMOVED`) if `node` has been removed.
 */
export declare function resolvePoweredBuildings(node: PowerNode): readonly AnyBuilding[];

/**
 * Resolves all power nodes whose power supply radius covers `building` within its owning factory
 * or {@link FactoryView}.
 *
 * @param building - Active building handle.
 * @returns Covering {@link PowerNode} handles in dense slot order (empty when outside all supply radii).
 * @throws {@link FactoryError} (`BUILDING_REMOVED`) if `building` has been removed.
 */
export declare function resolvePowerNodes(building: AnyBuilding): readonly PowerNode[];

/** Derived transfer speed of a {@link Sorter} computed from its tier and grid span. */
export type SorterSpeed =
  | {
      /** Standard sorter operating in discrete round trips per second. */
      readonly mode: "roundTrip";
      /** Round trips per second (`300000 / (inserterSTT * span)`). */
      readonly rate: number;
    }
  | {
      /** Pile sorter operating in bidirectional continuous item throughput. */
      readonly mode: "item";
      /** Items transferred per second (`120`). */
      readonly rate: number;
    };

/**
 * Resolves the native DSP transfer speed of `sorter` from its tier and grid span.
 *
 * @param sorter - Active sorter handle.
 * @returns Derived {@link SorterSpeed}.
 * @throws {@link FactoryError} (`BUILDING_REMOVED`) if `sorter` has been removed.
 */
export declare function resolveSorterSpeed(sorter: Sorter): SorterSpeed;
