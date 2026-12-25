# Changelog

All notable changes to `@dspws/core` will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.1] - 2026-12-25

### Added

- Added `DiagnosticCode.SORTER_OVERLAP` to detect same-tier sorters that collapse onto identical native blueprint deduplication coordinates, and `DiagnosticCode.SORTER_BURIED` to detect sorters buried underground.

## [0.1.0] - 2026-12-16

### Added

- Dense Structure-of-Arrays (SoA) factory micro-kernel (`createFactory`, `editFactory`, `filterFactory`, `cloneFactory`) supporting all 48 concrete `BuildingKind` types across 60 buildable Dyson Sphere Program planetary items.
- Atomic transaction engine with LIFO rollback, in-place direction reversal (`draft.buildings.reverse()` for conveyor belt chains and sorters), station output port binding persistence across belt disconnects, `draft.merge()` rigid-body placement, zero-copy `FactoryView` region-of-interest filtering, and O(Δ) incremental undo/redo history (`createHistory`).
- Native DSP placement and collision diagnostics (`diagnoseFactory`, `diagnoseMerge`) covering 26 `DiagnosticCode` checks: SAT OBB/sphere collision via dynamic BVH, belt deduplication overlap, ground/stack/depot support, elevation, continuous planetary latitude/longitude-zone capacity (`maxLatitude`, `DiagnosticLatitudeMode.Dynamic` / `Narrowest`, `OUT_OF_LATITUDE_BOUNDS`, `OUT_OF_LONGITUDE_BOUNDS`), port/slot conflicts, sorter geometry, facility minimum spacing, ejector muzzle clearance, and per-planet limits.
- Lazy handle-bound topology and spatial resolvers for conveyor belt Bezier centerlines, power transmission networks and coverage, belt-mounted addons (monitors, spray coaters, turrets), and extractor work areas.
- Self-contained `"DSPW"` v1 binary snapshot codec (`encodeFactory`, `decodeFactory`) with CRC-32 verification and lossless native DSP blueprint projection (`blueprintToFactory`, `factoryToBlueprint`).
- Strict bidirectional API spec verification (`spec/index.d.ts`).
