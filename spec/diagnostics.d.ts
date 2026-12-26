import type { FactoryMergeOptions, FactoryView } from "./factory.js";

/** Machine-readable diagnostic codes emitted by DSP blueprint-paste rule diagnostics. */
export declare const DiagnosticCode: {
  /** Building build volume overlaps another building under native DSP blueprint-paste collision rules. */
  readonly COLLIDE: "COLLIDE";
  /** Same-tier conveyor belt nodes fall into the same native DSP `hash_one` / `hash_two` (`0.2 m`) deduplication bucket with representative centroids `< 0.5 m` apart. */
  readonly BELT_OVERLAP: "BELT_OVERLAP";
  /** Same-tier sorters fall into the same native blueprint deduplication bucket and would be merged on paste. */
  readonly SORTER_OVERLAP: "SORTER_OVERLAP";
  /** Both endpoints of a tilted sorter push its top normal below the planetary surface (`MayBeBuried`). */
  readonly SORTER_BURIED: "SORTER_BURIED";
  /** Elevated or underground building lacks valid ground (`±0.5 m` / `±0.375` layers) or stacked support beneath it. */
  readonly NEED_GROUND: "NEED_GROUND";
  /** Logistics distributor lacks a valid top-layer storage depot (`DepotMkI` or `DepotMkII`) directly beneath it with matching yaw. */
  readonly NEED_DEPOT: "NEED_DEPOT";
  /** Vertical stack or altitude index exceeds the maximum supported stack height for this building family. */
  readonly STACK_LIMIT: "STACK_LIMIT";
  /** Building elevation lies outside the supported planetary build radius bounds (`1.0 m` to `264.5 m`, ≈ `48.225` layers above surface). */
  readonly OUT_OF_HEIGHT: "OUT_OF_HEIGHT";
  /** Building north-south position lies outside buildable planetary latitude rows (`[-250, +250]`). */
  readonly OUT_OF_LATITUDE_BOUNDS: "OUT_OF_LATITUDE_BOUNDS";
  /** Factory east-west span exceeds the planetary latitude band's longitude grid circumference (`1000` at equator down to `20` at `90°`). Emitted only by {@link diagnoseMerge}. */
  readonly OUT_OF_LONGITUDE_BOUNDS: "OUT_OF_LONGITUDE_BOUNDS";
  /** Single-area paste placement crosses a planetary tropic boundary into an incompatible latitude band. Emitted only by {@link diagnoseMerge}. */
  readonly BLUEPRINT_AREA_CROSS_TROPIC: "BLUEPRINT_AREA_CROSS_TROPIC";
  /** Multi-area paste placement does not fit inside the destination latitude bands' height, circumference, or polar bounds. Emitted only by {@link diagnoseMerge}. */
  readonly BLUEPRINT_AREA_NOT_ENOUGH_SPACE: "BLUEPRINT_AREA_NOT_ENOUGH_SPACE";
  /** Multi-area paste longitude does not align with a valid shared meridian anchor across its tropic boundaries. Emitted only by {@link diagnoseMerge}. */
  readonly BLUEPRINT_NOT_ALIGN_TROPIC_ANCHOR: "BLUEPRINT_NOT_ALIGN_TROPIC_ANCHOR";
  /** Multi-area paste orientation or tropic segment ratio is incompatible with the destination tropic boundary. Emitted only by {@link diagnoseMerge}. */
  readonly BLUEPRINT_WRONG_TROPIC_RATIO: "BLUEPRINT_WRONG_TROPIC_RATIO";
  /** Target building conveyor port aligned with a candidate belt is already occupied. */
  readonly PORT_OCCUPIED: "PORT_OCCUPIED";
  /** Conveyor belt endpoint conflicts with an adjacent building port mouth or approach corridor. */
  readonly PORT_CONFLICT: "PORT_CONFLICT";
  /** Target facility sorter slot aligned with a candidate sorter endpoint is already occupied. Emitted only by {@link diagnoseMerge}. */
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
  /** A tall existing building (`0.2 + z * LAYER_METRES + cullingHeight > 4.9 m`) intrudes into an EM-Rail Ejector's muzzle clearance zone (`7.2 m + horizontal radius`, or `14.6 m` for an advanced mining machine). Emitted only by {@link diagnoseMerge} against existing buildings, matching DSP blueprint paste. */
  readonly EJECTOR_BLOCKED: "EJECTOR_BLOCKED";
  /** Two power nodes (including against accumulators, excluding accumulator–accumulator pairs) lie closer than the minimum native spacing (`3.5 m`). */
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

/**
 * Diagnoses a {@link Factory} or filtered {@link FactoryView} at its actual unified planetary
 * coordinates `(x_eq, y_lat, z)` against native DSP spherical blueprint-paste collision, belt
 * deduplication bucket overlap, ground/stack support, elevation, planetary latitude bounds
 * (`[-250, +250]`), sorter, and spacing rules.
 *
 * Buildings outside a filtered {@link FactoryView} are ignored.
 *
 * @param factory - Full factory or filtered ROI view to diagnose.
 * @returns Structured diagnostics (empty when clean).
 * @throws {@link FactoryError} (`EDIT_ACTIVE` | `INVALID_ARGUMENT`) if an edit is active or `factory` is invalid.
 */
export declare function diagnoseFactory(factory: FactoryView): readonly Diagnostic[];

/**
 * Diagnoses merging `source` into `target` under planetary placement `options` (`origin`,
 * `anchor`, `yaw`) against native DSP spherical blueprint-paste collision, belt deduplication,
 * support/stack, port/slot conflict (`PORT_OCCUPIED` / `SLOT_OCCUPIED`), sorter, spacing, and
 * tropic alignment/ratio/space rules without mutating either factory.
 *
 * Single-band sources automatically rescale local longitude pitch onto the destination latitude
 * band (supporting `0°/90°/180°/270°` rotation and slot-sorter re-snapping); multi-band sources
 * evaluate native `SnapTropic` rules (ratio reuse for non-polar-cap 2-area sources whose pole-side
 * `areaSegments > 4`, exact segment equality for polar-cap 2-area sources and 3+ areas, shared
 * meridian anchor alignment, and `180°` hemisphere flip). Pivoting around the same exact pole
 * (`±250`) applies a rigid 3D spin around the planet's polar axis. Pass an empty `target` to test
 * placing `source` at any latitude band or orientation without copying or mutating it.
 *
 * @param target - Existing destination factory or filtered ROI view (may be empty for standalone compatibility checks).
 * @param source - Incoming source factory or filtered ROI view.
 * @param options - Optional planetary placement transform (`origin`, `anchor`, `yaw`).
 * @returns Structured two-sided diagnostics (empty when clean to merge).
 * @throws {@link FactoryError} (`EDIT_ACTIVE` | `INVALID_ARGUMENT`) if an edit is active on either factory or `options` are invalid.
 */
export declare function diagnoseMerge(
  target: FactoryView,
  source: FactoryView,
  options?: FactoryMergeOptions,
): readonly MergeDiagnostic[];
