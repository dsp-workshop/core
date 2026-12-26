# Diagnostics

English | [简体中文](./diagnostics.zh-CN.md)

`@dspws/core` provides two pure-TypeScript, non-mutating diagnostic entry points aligned with native *Dyson Sphere Program* blueprint-paste validation rules on the unified spherical planet model:

- `diagnoseFactory(factory: FactoryView): readonly Diagnostic[]`
- `diagnoseMerge(target: FactoryView, source: FactoryView, options?: FactoryMergeOptions): readonly MergeDiagnostic[]`

## 1. Usage

```ts
import {
  diagnoseFactory,
  diagnoseMerge,
  filterFactory,
} from "@dspws/core";

// 1. Validate a factory directly at its actual planetary coordinates (x_eq, y_lat, z)
const issues = diagnoseFactory(factory);

// 2. Preview pasting a module at another latitude band or orientation
const incomingView = filterFactory(moduleFactory, (id) => !reusedSeamIds.has(id));
const mergeIssues = diagnoseMerge(targetFactory, incomingView, {
  origin: { x: 0, y: 0, z: 0 },
  anchor: { x: 24, y: 105, z: 0 },
  yaw: 90,
});
```

`diagnoseMerge` evaluates both `source`-against-`target` and transformed `source`-against-`source` conflicts, returning two-sided `MergeDiagnostic` objects (`{ code, source: DiagnosticRef[], target: DiagnosticRef[] }`). Passing an empty `target` validates placing `source` at any destination latitude band or orientation without copying or mutating it.

Both `diagnoseFactory` and `diagnoseMerge` throw `FactoryError("EDIT_ACTIVE")` if called while an `editFactory` transaction is open on a participating factory.

## 2. All `30` Diagnostic Codes (`DiagnosticCode`)

| Category | Code | Native Rule Checked |
| --- | --- | --- |
| **Collision & Overlap** | `COLLIDE` | 3D build collider overlap (OBB–OBB and sphere–OBB) on the spherical planet. |
| | `BELT_OVERLAP` | Same-tier conveyor belt nodes falling into the same `0.2 m` spherical blueprint deduplication bucket. |
| | `SORTER_OVERLAP` | Same-tier sorters whose weighted endpoint vector `(71/81)·p1 + 1.4234567·p2` falls into the same `0.2 m` blueprint deduplication bucket regardless of roll. |
| **Support & Bounds** | `NEED_GROUND` | Ground-required building deviates from ground elevation beyond `±0.5 m` (`±0.375` layers) or lacks valid stacked support beneath it. |
| | `NEED_DEPOT` | `LogisticsDistributor` lacks a valid top-layer `DepotMkI`/`DepotMkII` directly underneath with matching yaw (`<= 0.01°`). |
| | `STACK_LIMIT` | Vertical stack exceeds family limit (`8` layers, or `15` for `Lab`), checked by both stack depth and altitude index. |
| | `OUT_OF_HEIGHT` | Building primary radial elevation lies outside the supported planetary height range (`1.0 m`–`264.5 m`, matching DSP blueprint paste). |
| | `OUT_OF_LATITUDE_BOUNDS` | Building north–south position lies outside buildable planetary rows (`[-250, +250]`, `±90°`). Aggregated into one diagnostic with all offending building refs. |
| | `OUT_OF_LONGITUDE_BOUNDS` | *(merge-only)* Factory east–west span exceeds the destination latitude band's longitude circumference (`1000` at equator down to `20` at `90°`). Emitted with empty `refs` when purely geometric. |
| **Multi-Area Tropics** | `BLUEPRINT_AREA_CROSS_TROPIC` | *(merge-only)* Single-area paste placement crosses a tropic boundary into an incompatible latitude band. |
| | `BLUEPRINT_AREA_NOT_ENOUGH_SPACE` | *(merge-only)* Multi-area paste placement does not fit inside destination band height, circumference, or polar bounds. |
| | `BLUEPRINT_NOT_ALIGN_TROPIC_ANCHOR` | *(merge-only)* Multi-area paste longitude does not align with a valid shared meridian anchor across its tropic boundaries. |
| | `BLUEPRINT_WRONG_TROPIC_RATIO` | *(merge-only)* Multi-area paste orientation or tropic segment ratio is incompatible with the destination tropic boundary. |
| **Ports, Slots & Sorters** | `PORT_OCCUPIED` | Belt targets a building port already occupied by another belt. |
| | `PORT_CONFLICT` | Belt endpoint conflicts with an adjacent building port mouth or approach corridor. |
| | `SLOT_OCCUPIED` | *(merge-only)* Incoming sorter targets a facility slot already occupied by another sorter (checked bidirectionally on both `inputSorter` and `outputSorter`). |
| | `SORTER_TOO_CLOSE` | Sorter span is shorter than the minimum allowed span. |
| | `SORTER_TOO_FAR` | Sorter span exceeds the maximum allowed span. |
| | `SORTER_TOO_SKEW` | Sorter endpoint orientation exceeds maximum skew tolerance. |
| | `SORTER_BELT_TOO_FAR` | Sorter endpoint lies too far from its attached conveyor belt centerline. |
| | `SORTER_BURIED` | Both endpoints of a tilted sorter push its top normal below the planetary surface (`MayBeBuried`). |
| **Facility Spacing & Caps** | `STATION_TOO_CLOSE` | PLS–PLS `< 15 m` or any pair involving ILS `< 29 m`. |
| | `ADVANCED_MINER_TOO_CLOSE` | Advanced Mining Machine `< 25 m` from PLS or `< 29 m` from ILS. |
| | `EJECTOR_TOO_CLOSE` | Two EM-Rail Ejectors closer than `10.6 m`. |
| | `EJECTOR_BLOCKED` | *(merge-only)* Existing/incoming building with top height `> 4.9 m` intrudes into an EM-Rail Ejector firing clearance zone (`7.2 m + radius`, or `14.6 m` for Advanced Miner). |
| | `POWER_TOO_CLOSE` | Power node closer than `3.5 m` to another power node (accumulator–accumulator pairs and incoming accumulators on merge are exempt). |
| | `WIND_TOO_CLOSE` | Two Wind Turbines closer than `10.5 m`. |
| | `GEOTHERMAL_TOO_CLOSE` | Two Geothermal Power Stations closer than `12 m`. |
| | `PLASMA_TOO_CLOSE` | Short-range Plasma Turret closer than `10.5 m` to another plasma turret. |
| | `SHIELD_TOO_CLOSE` | Two Planetary Shield Generators closer than `36 m`. |
| | `BATTLE_BASE_TOO_CLOSE` | Two Battlefield Analysis Bases closer than `10 m`. |
| | `EXCEEDED_MAXIMUM` | Per-planet limit exceeded (`80` Planetary Shield Generators or `256` Holo Beacons, reported in ascending building ID order). |

## 3. Unified Planetary Coordinates & Cross-Latitude Checks

Every building lives directly in unified planetary coordinates `(x_eq, y_lat, z)` on DSP's standard `segment = 200` sphere (`R = 200.2 m`, `0.36°/row`, periodic longitude `[0, 1000)`):

- `diagnoseFactory(factory)` validates buildings exactly where they sit on the sphere, with native `0 / 1000` seam wraparound and cross-pole spacing handled natively in 3D metre space.
- `diagnoseMerge(target, source, options)` handles cross-latitude placement: single-band sources automatically rescale local longitude pitch onto the destination latitude band (`0°/90°/180°/270°` rotation and slot-sorter re-snapping), while multi-band sources require `0°` or `180°` yaw and enforce native `SnapTropic` rules (ratio reuse for non-polar-cap 2-area sources whose pole-side `areaSegments > 4`, exact segment equality for polar-cap 2-area sources and 3+ areas, shared meridian anchor alignment, and `180°` hemisphere flip). Pivoting around the same exact pole (`±250`) applies a rigid 3D spin around the planet's polar axis, keeping every building in its original latitude band and checking shared meridian alignment on the resulting longitude shift.
- `OUT_OF_LONGITUDE_BOUNDS`, `SLOT_OCCUPIED`, `EJECTOR_BLOCKED`, and the four `BLUEPRINT_*` codes are emitted only by `diagnoseMerge`. Geometric bounds/alignment diagnostics may carry empty `source`/`target` ref lists when no single building pair owns the failure.
