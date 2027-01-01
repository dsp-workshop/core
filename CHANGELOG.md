# Changelog

All notable changes to `@dspws/core` will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.2.1] - 2027-01-01

### Fixed

- Laterally slide perpendicular belt-attached sorter endpoints along the belt during cross-latitude `draft.merge()` and `diagnoseMerge()` transforms (matching native `BlueprintUtils.RefreshBuildPreview`), eliminating false `SORTER_TOO_SKEW` diagnostics when pasting single-area blueprints into higher latitude bands (such as Band 4 / 100-segment rows) while preserving existing endpoint orientations and deliberate Z-roll.

## [0.2.0] - 2026-12-28

### Added

- Unified spherical planetary coordinate model covering all 12 symmetric latitude bands and 23 directed zones (`[-250, +250]` including `areaSegments = 4` polar caps), with lossless multi-area cross-tropic, equatorial-ring, and high-latitude single-area blueprint projection.
- Added `SORTER_OVERLAP` and `SORTER_BURIED` diagnostics to catch same-tier sorter overlap and ground-buried sorter spans.

### Changed

- **Breaking:** Replaced single-area planar latitude diagnostics (`maxLatitude`, `DiagnosticLatitudeMode`) with the unified spherical planetary grid and multi-area tropic checks (`BLUEPRINT_AREA_CROSS_TROPIC`, `BLUEPRINT_AREA_NOT_ENOUGH_SPACE`, `BLUEPRINT_NOT_ALIGN_TROPIC_ANCHOR`, `BLUEPRINT_WRONG_TROPIC_RATIO`).
- Aligned blueprint import, upper-layer stacking orientation, parameter handling, and placement diagnostics with native DSP blueprint pasting rules.
- Narrowed fixed building ports, slots, and station storage collections to readonly tuples.
- Accelerated incremental diagnostics, large `diagnoseMerge` validation, BVH queries, and `cloneFactory`.
- Switched npm release workflow to OIDC Trusted Publishing and automated GitHub Release creation.

## [0.1.0] - 2026-12-16

### Added

- Dense Structure-of-Arrays (SoA) factory micro-kernel (`createFactory`, `editFactory`, `filterFactory`, `cloneFactory`) supporting all 48 concrete `BuildingKind` types across 60 buildable Dyson Sphere Program planetary items.
- Atomic transaction engine with LIFO rollback, in-place direction reversal (`draft.buildings.reverse()` for conveyor belt chains and sorters), station output port binding persistence across belt disconnects, `draft.merge()` rigid-body placement, zero-copy `FactoryView` region-of-interest filtering, and O(Δ) incremental undo/redo history (`createHistory`).
- Native DSP placement and collision diagnostics (`diagnoseFactory`, `diagnoseMerge`) covering 26 `DiagnosticCode` checks: SAT OBB/sphere collision via dynamic BVH, belt deduplication overlap, ground/stack/depot support, elevation, continuous planetary latitude/longitude-zone capacity (`maxLatitude`, `DiagnosticLatitudeMode.Dynamic` / `Narrowest`, `OUT_OF_LATITUDE_BOUNDS`, `OUT_OF_LONGITUDE_BOUNDS`), port/slot conflicts, sorter geometry, facility minimum spacing, ejector muzzle clearance, and per-planet limits.
- Lazy handle-bound topology and spatial resolvers for conveyor belt Bezier centerlines, power transmission networks and coverage, belt-mounted addons (monitors, spray coaters, turrets), and extractor work areas.
- Self-contained `"DSPW"` v1 binary snapshot codec (`encodeFactory`, `decodeFactory`) with CRC-32 verification and lossless native DSP blueprint projection (`blueprintToFactory`, `factoryToBlueprint`).
- Strict bidirectional API spec verification (`spec/index.d.ts`).
