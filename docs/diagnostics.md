# Diagnostics

English | [简体中文](./diagnostics.zh-CN.md)

`@dspws/core` provides two pure-TypeScript, non-mutating diagnostic entry points aligned with native *Dyson Sphere Program* blueprint-paste validation rules:

- `diagnoseFactory(factory: FactoryView, options?: DiagnoseOptions): readonly Diagnostic[]`
- `diagnoseMerge(target: FactoryView, source: FactoryView, options?: DiagnoseMergeOptions): readonly MergeDiagnostic[]`

## 1. Usage

```ts
import {
  DiagnosticLatitudeMode,
  diagnoseFactory,
  diagnoseMerge,
  filterFactory,
} from "@dspws/core";

// 1. Validate a factory against up to 45° latitude (dynamic per-row compression centered at y = 0)
const issues = diagnoseFactory(factory, {
  maxLatitude: 45,
  latitudeMode: DiagnosticLatitudeMode.Dynamic,
});

// 2. Preview pasting a module at (anchor, yaw) using cumulative narrowest compression
const incomingView = filterFactory(moduleFactory, (id) => !reusedSeamIds.has(id));
const mergeIssues = diagnoseMerge(targetFactory, incomingView, {
  origin: { x: 0, y: 0, z: 0 },
  anchor: { x: 24, y: 0, z: 0 },
  yaw: 90,
  maxLatitude: 46.8,
  latitudeMode: DiagnosticLatitudeMode.Narrowest,
});
```

`diagnoseMerge` checks both `source`-against-`target` and internal `source`-against-`source` conflicts, returning two-sided `MergeDiagnostic` objects (`{ code, source: DiagnosticRef[], target: DiagnosticRef[] }`). Its diagnostics match running `diagnoseFactory` on the post-merge factory (with findings classified into `source` and `target` refs), while caching target auxiliary indices and source self-diagnostics by revision so dragging large paste ghosts across huge factories stays fast.

Both `diagnoseFactory` and `diagnoseMerge` throw `FactoryError("EDIT_ACTIVE")` if called while an `editFactory` transaction is open on a participating factory.

## 2. All `28` Diagnostic Codes (`DiagnosticCode`)

| Category | Code | Native Rule Checked |
| --- | --- | --- |
| **Collision & Overlap** | `COLLIDE` | 3D SAT OBB–OBB and sphere–OBB build collider overlap via dynamic BVH (with latitude-compressed longitudinal scale). |
| | `BELT_OVERLAP` | Same-tier conveyor belt nodes falling into the same `0.2 m` spherical blueprint deduplication bucket. |
| | `SORTER_OVERLAP` | Same-tier sorters whose weighted endpoint vector `(71/81)·p1 + 1.4234567·p2` falls into the same `0.2 m` blueprint deduplication bucket regardless of roll. |
| **Support & Bounds** | `NEED_GROUND` | Elevated building lacks ground or valid stacked support beneath it. |
| | `NEED_DEPOT` | `LogisticsDistributor` lacks a valid top-layer `DepotMkI`/`DepotMkII` directly underneath with matching yaw. |
| | `STACK_LIMIT` | Vertical stack exceeds family limit (`8` layers, or `15` for `Lab`). |
| | `OUT_OF_HEIGHT` | Building elevation lies outside the supported planetary height range. |
| | `OUT_OF_LATITUDE_BOUNDS` | Building north–south position lies outside the selected `maxLatitude` safe strip `[-cap/2, +cap/2]` centered at `y = 0` (all offending buildings are aggregated into one diagnostic's `refs`). |
| | `OUT_OF_LONGITUDE_BOUNDS` | Factory east–west span exceeds the target band's longitude circumference (`1000` at equator down to `40` at `88.2°`, invariant to X translation; all offending buildings are aggregated into one diagnostic's `refs`). |
| **Ports, Slots & Sorters** | `PORT_OCCUPIED` | Incoming belt targets a building port already occupied by another belt. |
| | `PORT_CONFLICT` | Belt endpoint conflicts with an adjacent building port mouth or approach corridor. |
| | `SLOT_OCCUPIED` | Incoming sorter targets a facility slot already occupied by another sorter. |
| | `SORTER_TOO_CLOSE` | Sorter span is shorter than the minimum allowed span. |
| | `SORTER_TOO_FAR` | Sorter span exceeds the maximum allowed span. |
| | `SORTER_TOO_SKEW` | Sorter endpoint orientation exceeds maximum skew tolerance. |
| | `SORTER_BELT_TOO_FAR` | Sorter endpoint lies too far from its attached conveyor belt centerline. |
| | `SORTER_BURIED` | Both endpoints of a tilted sorter push its top normal below the planetary surface (`MayBeBuried`). |
| **Facility Spacing & Caps** | `STATION_TOO_CLOSE` | PLS–PLS `< 15 m` or any pair involving ILS `< 29 m`. |
| | `ADVANCED_MINER_TOO_CLOSE` | Advanced Mining Machine `< 25 m` from PLS or `< 29 m` from ILS. |
| | `EJECTOR_TOO_CLOSE` | Two EM-Rail Ejectors closer than `10.6 m`. |
| | `EJECTOR_BLOCKED` | Building with top height `> 4.9 m` intrudes into an EM-Rail Ejector firing clearance zone (`7.2 m + radius`, or `14.6 m` for Advanced Miner). |
| | `POWER_TOO_CLOSE` | Two non-accumulator power nodes closer than `3.5 m`. |
| | `WIND_TOO_CLOSE` | Two Wind Turbines closer than `10.5 m`. |
| | `GEOTHERMAL_TOO_CLOSE` | Two Geothermal Power Stations closer than `12 m`. |
| | `PLASMA_TOO_CLOSE` | Short-range Plasma Turret closer than `10.5 m` to another plasma turret. |
| | `SHIELD_TOO_CLOSE` | Two Planetary Shield Generators closer than `36 m`. |
| | `BATTLE_BASE_TOO_CLOSE` | Two Battlefield Analysis Bases closer than `10 m`. |
| | `EXCEEDED_MAXIMUM` | Per-planet limit exceeded (`80` Planetary Shield Generators or `256` Holo Beacons). |

## 3. Planetary Latitude Options (`DiagnoseOptions`)

`DiagnoseOptions` is strictly validated: `maxLatitude` must be a finite number in `[0, 90]` and `latitudeMode` must be `DiagnosticLatitudeMode.Dynamic` or `DiagnosticLatitudeMode.Narrowest` (invalid values throw `FactoryError`).

- **`maxLatitude`** (`0` to `90`, clamped internally to the planet's `88.2°` buildable polar row):
  - `0` or omitted: pure `0°` equatorial baseline with unlimited north–south and east–west capacity, `scaleX = 1` everywhere, and latitude-invariant diagnostics.
  - `> 0`: continuously resolves against DSP's 11 native planetary latitude bands (`0.36°/row`), enforcing the north–south safe strip `[-cap/2, +cap/2]` centered at `y = 0` (`OUT_OF_LATITUDE_BOUNDS`) and east–west longitude circumference (`OUT_OF_LONGITUDE_BOUNDS`). Both bounds codes aggregate all offending buildings into a single `Diagnostic.refs` array rather than emitting one entry per building.
- **`latitudeMode`** (`DiagnosticLatitudeMode`):
  - `DiagnosticLatitudeMode.Dynamic` (default): maps each building's `y` onto its exact meridional row inside the target zone centered at `y = 0` (East–West `scaleX` clamped `<= 1` so wider equator-ward edges never mask equatorial collisions). Out-of-bounds buildings emit `OUT_OF_LATITUDE_BOUNDS` and fall back to the cumulative narrowest `scaleX`.
  - `DiagnosticLatitudeMode.Narrowest`: uniformly applies the cumulative tightest East–West compression across `[0°, maxLatitude]` while enforcing both north–south and east–west zone capacities.
