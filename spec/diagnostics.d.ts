import type { FactoryMergeOptions, FactoryView } from "./factory.js";

/** Machine-readable diagnostic codes emitted by DSP blueprint-paste rule diagnostics. */
export declare const DiagnosticCode: {
  /** Building build volume overlaps another building under native DSP blueprint-paste collision rules. */
  readonly COLLIDE: "COLLIDE";
  /** Same-tier conveyor belt nodes fall into the same native blueprint deduplication bucket. */
  readonly BELT_OVERLAP: "BELT_OVERLAP";
  /** Elevated building lacks valid ground or stacked support beneath it. */
  readonly NEED_GROUND: "NEED_GROUND";
  /** Logistics distributor lacks a valid top-layer storage depot (`DepotMkI` or `DepotMkII`) directly beneath it with matching yaw. */
  readonly NEED_DEPOT: "NEED_DEPOT";
  /** Vertical stack exceeds the maximum supported stack height for this building family. */
  readonly STACK_LIMIT: "STACK_LIMIT";
  /** Building elevation lies outside the supported planetary build height range. */
  readonly OUT_OF_HEIGHT: "OUT_OF_HEIGHT";
  /** Factory north-south span exceeds the selected target planetary latitude zone capacity. */
  readonly OUT_OF_LATITUDE_BOUNDS: "OUT_OF_LATITUDE_BOUNDS";
  /** Target building conveyor port aligned with a candidate belt is already occupied. */
  readonly PORT_OCCUPIED: "PORT_OCCUPIED";
  /** Conveyor belt endpoint conflicts with an adjacent building port mouth or approach corridor. */
  readonly PORT_CONFLICT: "PORT_CONFLICT";
  /** Target facility sorter slot aligned with a candidate sorter endpoint is already occupied. */
  readonly SLOT_OCCUPIED: "SLOT_OCCUPIED";
  /** Sorter endpoints are closer than the minimum allowed span. */
  readonly SORTER_TOO_CLOSE: "SORTER_TOO_CLOSE";
  /** Sorter endpoints exceed the maximum allowed span. */
  readonly SORTER_TOO_FAR: "SORTER_TOO_FAR";
  /** Sorter endpoint alignment exceeds the maximum allowed skew angle. */
  readonly SORTER_TOO_SKEW: "SORTER_TOO_SKEW";
  /** Sorter endpoint lies too far from its target conveyor belt centerline. */
  readonly SORTER_BELT_TOO_FAR: "SORTER_BELT_TOO_FAR";
  /** Two logistics stations lie closer than the minimum native spacing (`15 m` PLS–PLS, `29 m` involving ILS). */
  readonly STATION_TOO_CLOSE: "STATION_TOO_CLOSE";
  /** An advanced mining machine and a logistics station lie closer than the minimum native spacing (`25 m` with PLS, `29 m` with ILS). */
  readonly ADVANCED_MINER_TOO_CLOSE: "ADVANCED_MINER_TOO_CLOSE";
  /** Two EM-Rail Ejectors lie closer than the minimum native spacing (`10.6 m`). */
  readonly EJECTOR_TOO_CLOSE: "EJECTOR_TOO_CLOSE";
  /** A tall building (`top height > 4.9 m`) intrudes into an EM-Rail Ejector's muzzle clearance zone (`7.2 m + horizontal radius`, or `14.6 m` for an advanced mining machine). */
  readonly EJECTOR_BLOCKED: "EJECTOR_BLOCKED";
  /** Two non-accumulator power nodes lie closer than the minimum native spacing (`3.5 m`). */
  readonly POWER_TOO_CLOSE: "POWER_TOO_CLOSE";
  /** Two wind turbines lie closer than the minimum native spacing (`10.5 m`). */
  readonly WIND_TOO_CLOSE: "WIND_TOO_CLOSE";
  /** Two geothermal power stations lie closer than the minimum native spacing (`12 m`). */
  readonly GEOTHERMAL_TOO_CLOSE: "GEOTHERMAL_TOO_CLOSE";
  /** A short-range plasma turret lies closer than `10.5 m` to another short-range or long-range plasma turret. */
  readonly PLASMA_TOO_CLOSE: "PLASMA_TOO_CLOSE";
  /** Two planetary shield generators lie closer than the minimum native spacing (`36 m`). */
  readonly SHIELD_TOO_CLOSE: "SHIELD_TOO_CLOSE";
  /** Two battlefield analysis bases lie closer than the minimum native spacing (`10 m`). */
  readonly BATTLE_BASE_TOO_CLOSE: "BATTLE_BASE_TOO_CLOSE";
  /** Planet-wide building count exceeds the native per-planet limit (`80` for planetary shield generators, `256` for holo beacons). */
  readonly EXCEEDED_MAXIMUM: "EXCEEDED_MAXIMUM";
};

/** Discriminated string literal union of all {@link DiagnosticCode} values. */
export type DiagnosticCode = (typeof DiagnosticCode)[keyof typeof DiagnosticCode];

/** Structured reference to a building, port, or slot involved in a diagnostic. */
export type DiagnosticRef =
  | {
      readonly kind: "building";
      readonly buildingId: number;
    }
  | {
      readonly kind: "port";
      readonly buildingId: number;
      /** Zero-based native port index. */
      readonly portIndex: number;
    }
  | {
      readonly kind: "slot";
      readonly buildingId: number;
      /** Zero-based native slot index. */
      readonly slotIndex: number;
    };

/** Structured diagnostic issue reported by {@link diagnoseFactory}. */
export interface Diagnostic {
  /** Machine-readable classification of the issue. */
  readonly code: DiagnosticCode;
  /** Buildings, ports, or slots involved in this issue (empty if purely geometric). */
  readonly refs: readonly DiagnosticRef[];
}

/** Structured two-factory diagnostic issue reported by {@link diagnoseMerge}. */
export interface MergeDiagnostic {
  /** Machine-readable classification of the issue. */
  readonly code: DiagnosticCode;
  /** Involved buildings, ports, or slots in the incoming `source` view. */
  readonly source: readonly DiagnosticRef[];
  /** Involved buildings, ports, or slots in the existing `target` view (empty for self-conflicts or geometric issues). */
  readonly target: readonly DiagnosticRef[];
}

/** Optional planetary latitude evaluation settings for {@link diagnoseFactory}. */
export interface DiagnoseOptions {
  /** Maximum target planetary latitude in degrees (`0` to `88.2`). */
  readonly maxLatitude?: number;
}

/** Combined placement and latitude diagnostic options for {@link diagnoseMerge}. */
export interface DiagnoseMergeOptions extends FactoryMergeOptions, DiagnoseOptions {}

/**
 * Diagnoses a {@link Factory} or filtered {@link FactoryView} against native DSP blueprint-paste
 * collision, belt deduplication bucket overlap, ground/stack support, elevation, sorter, and
 * optional planetary latitude-zone rules.
 *
 * Buildings outside a filtered {@link FactoryView} are ignored.
 *
 * @param factory - Full factory or filtered ROI view to diagnose.
 * @param options - Optional planetary latitude evaluation settings.
 * @returns Structured diagnostics (empty when clean).
 */
export declare function diagnoseFactory(
  factory: FactoryView,
  options?: DiagnoseOptions,
): readonly Diagnostic[];

/**
 * Diagnoses merging `source` into `target` against native DSP blueprint-paste collision,
 * belt deduplication, support/stack, port-conflict, sorter, and optional planetary latitude rules
 * without mutating either factory.
 *
 * Checks both `source`-against-`target` and internal `source`-against-`source` conflicts (such as
 * overlapping tiled copies). Pass filtered ROI views from `filterFactory` to exclude replaced
 * target buildings or reused source seam belts in `O(1)`.
 *
 * @param target - Existing destination factory or filtered ROI view.
 * @param source - Incoming source factory or filtered ROI view.
 * @param options - Optional rigid-body placement and planetary latitude evaluation settings.
 * @returns Structured two-sided diagnostics (empty when clean to merge).
 */
export declare function diagnoseMerge(
  target: FactoryView,
  source: FactoryView,
  options?: DiagnoseMergeOptions,
): readonly MergeDiagnostic[];
