# `@dspws/core`

English | [简体中文](./README.zh-CN.md)

`@dspws/core` is a pure ES2024 TypeScript factory micro-kernel built on a dense Structure-of-Arrays (SoA) memory layout. It provides native *Dyson Sphere Program* (DSP) placement and collision diagnostics, a binary snapshot codec, incremental undo/redo history, and lossless DSP blueprint projection.

Part of the [DSP Workshop](https://dspws.net) open-source ecosystem ([`@dspws/blueprint`](https://github.com/dsp-workshop/blueprint) · [`@dspws/catalog`](https://github.com/dsp-workshop/catalog) · [`@dspws/core`](https://github.com/dsp-workshop/core)).

## Features

- Runs purely on ES2024 built-ins with zero Node or DOM dependencies, working identically in browsers, Web Workers, and Node.js (`>=22`).
- Depends only on [`@dspws/blueprint`](https://github.com/dsp-workshop/blueprint) and [`@dspws/catalog`](https://github.com/dsp-workshop/catalog) through their public package exports.
- Covers all 48 concrete `BuildingKind` types across 60 buildable planetary DSP items: logistics, production, power, extraction, Dyson launching, combat/defense, and utility Holo Beacons.
- Stores buildings in dense SoA typed arrays (`Float32Array`, `Int32Array`, `Uint16Array`, `Uint8Array`) with swap-remove compaction. `factory.buildings.columns` (`BuildingColumns`) supports zero-allocation linear scans and `O(1)` ID lookup, alongside `.get(id)`, `.has(id)`, and `.size` on `factory.buildings`.
- Enforces read/write separation. Handles from `Factory` and `FactoryView` are read-only; mutations happen on `draft.buildings` (`add`, `remove`, `connect`, `disconnect`, `disconnectAll`, `reverse`, `stack`, `unstack`) inside atomic `editFactory(factory, draft => ...)` transactions with LIFO rollback on throw. `draft.merge(source, options)` handles planetary placement (cross-latitude pitch rescaling, `[0, 1000)` wraparound, and slot-sorter re-snapping) and returns `{ buildings }`.
- `filterFactory(source, selector)` builds composable zero-copy ROI views (`FactoryView`) that mask out-of-view connections and stacks across reads, resolvers, diagnostics, snapshots, blueprint exports, `O(k)` sparse cloning (`cloneFactory(view)`), and merging (`draft.merge(view)`).
- `createHistory(factory, options)` records committed `editFactory` sessions automatically in `O(Δ)` memory, with `undo()`, `redo()`, `clear()`, `dispose()`, `maxSteps`, and a soft `maxBytes` budget.
- Building handles expose lazy, revision-cached topology and spatial resolvers, including `belt.resolvePath()`, `belt.resolveMainInputBelt()`, `belt.resolveAttachedTrafficMonitors()`, `belt.resolveAttachedSprayCoaters()`, `belt.resolveAttachedTurrets()`, `powerNode.resolveConnectedPowerNodes()`, `powerSupplier.resolvePoweredBuildings()`, `powerConsumer.resolvePowerSuppliers()`, `miner.resolveMiningArea()`, and `pump.resolveWaterIntakes()`.
- `diagnoseFactory(view)` and `diagnoseMerge(target, source, options)` implement 30 pure-TS placement diagnostic rules on the unified spherical planet model. They check 3D build collider collisions, native `BELT_OVERLAP` deduplication buckets, ground/stack/depot support, height and latitude/longitude bounds, tropic alignment/ratio/space rules for multi-area pastes, port and slot conflicts, sorter geometry, facility minimum spacing, EM-Rail Ejector muzzle clearance, and per-planet caps.
- `encodeFactory` and `decodeFactory` serialize full factories or filtered views into uncompressed `"DSPW"` v1 binary snapshots with CRC-32 protection.
- `blueprintToFactory` and `factoryToBlueprint` convert both single-area and multi-area DSP `Blueprint` objects across all 23 planetary latitude zones (including the polar caps). They preserve all 48 building kinds, raw vertical belt coordinates on import (re-applying micro-slope offsets on export), dual-endpoint sorter Euler orientations, station/distributor/turret/battle-base/holo-beacon/monitor parameters, stacks, and native tropic boundary splitting and reconstruction.

## Installation

```bash
pnpm add @dspws/core @dspws/blueprint @dspws/catalog
```

## Supported Building Kinds (`48` Kinds / `60` Items)

| Category | `BuildingKind` Values |
| --- | --- |
| **Logistics & Transport** | `ConveyorBelt` (Mk.I–III), `Sorter` (Mk.I–III, Pile), `Splitter` (Layouts A/B/C), `AutomaticPiler`, `TrafficMonitor`, `SprayCoater`, `DepotMkI`, `DepotMkII`, `StorageTank`, `LogisticsDistributor`, `PlanetaryLogisticsStation`, `InterstellarLogisticsStation` |
| **Production** | `AssemblingMachine` (Mk.I–III, Re-composing), `Smelter` (Arc, Plane, Negentropy), `ChemicalPlant` (Standard, Quantum), `OilRefinery`, `MiniatureParticleCollider`, `Fractionator`, `Lab` (Matrix, Self-evolution) |
| **Power & Energy** | `TeslaTower`, `WirelessPowerTower`, `SatelliteSubstation`, `WindTurbine`, `ThermalPowerPlant`, `SolarPanel`, `Accumulator`, `RayReceiver`, `EnergyExchanger`, `MiniFusionPowerPlant`, `GeothermalPowerStation`, `ArtificialStar` |
| **Extraction** | `MiningMachine`, `AdvancedMiningMachine`, `WaterPump`, `OilExtractor` |
| **Dyson Sphere** | `EMRailEjector`, `VerticalLaunchingSilo` |
| **Combat & Defense** | `GaussTurret`, `LaserTurret`, `ImplosionCannon`, `PlasmaTurret`, `SRPlasmaTurret`, `MissileTurret`, `JammerTower`, `SignalTower`, `PlanetaryShieldGenerator`, `BattlefieldAnalysisBase` |
| **Utility** | `HoloBeacon` |

## Quick Start

### Building, Editing, Merging, and Undo/Redo History

```ts
import {
  createFactory,
  createHistory,
  editFactory,
  ItemId,
  RecipeId,
  SignalIconId,
} from "@dspws/core";

const factory = createFactory();
const history = createHistory(factory, { maxSteps: 200, maxBytes: 64 * 1024 * 1024 });

editFactory(factory, (draft) => {
  const b0 = draft.buildings.add({ itemId: ItemId.ConveyorBeltMkI, position: { x: 0, y: 0, z: 0 } });
  const b1 = draft.buildings.add({ itemId: ItemId.ConveyorBeltMkII, position: { x: 0, y: 1, z: 0 } });
  b0.signal = { iconId: SignalIconId.IronIngot, number: 60 };
  draft.buildings.connect(b0, b1);

  const smelter = draft.buildings.add({ itemId: ItemId.ArcSmelter, position: { x: 4, y: 0, z: 0 } });
  smelter.recipeId = RecipeId.IronIngot;
  smelter.forceAcceleration = true;
});

console.log(factory.buildings.size); // 3
history.undo(); // reverts in O(delta)
history.redo(); // replays cleanly
```

### Zero-Copy ROI Views (`filterFactory`), Cloning, and Merging

```ts
import { cloneFactory, editFactory, filterFactory } from "@dspws/core";

const fullCopy = cloneFactory(factory);
const roiView = filterFactory(factory, [...factory.buildings].slice(0, 2));
const partialCopy = cloneFactory(roiView);

editFactory(fullCopy, (draft) => {
  const { buildings: merged } = draft.merge(partialCopy, {
    anchor: { x: 20, y: 0, z: 0 },
    yaw: 90,
  });
  void merged.size;
});
```

### Lazy Resolvers & Placement Diagnostics

```ts
import {
  BuildingKind,
  diagnoseFactory,
  diagnoseMerge,
} from "@dspws/core";

const issues = diagnoseFactory(factory);
const mergeIssues = diagnoseMerge(factory, fullCopy, {
  anchor: { x: 20, y: 0, z: 0 },
  yaw: 90,
});

for (const b of factory.buildings) {
  if (b.kind === BuildingKind.ConveyorBelt) {
    const path = b.resolvePath();
    void path.curves;
  } else if (b.kind === BuildingKind.TeslaTower) {
    const neighbors = b.resolveConnectedPowerNodes();
    const covered = b.resolvePoweredBuildings();
    void neighbors, covered;
  }
}
void issues, mergeIssues;
```

### Zero-Copy Linear Scan via `factory.buildings.columns`

```ts
const cols = factory.buildings.columns;
for (let slot = 0; slot < cols.count; slot += 1) {
  const id = cols.buildingId[slot];
  const item = cols.itemId[slot];
  const x = cols.posX[slot];
  const y = cols.posY[slot];
  const z = cols.posZ[slot];
  // Process dense typed-array columns without allocating read handles
  void id, item, x, y, z;
}

const slotIndex = cols.slotOf(1);
```

### Binary Snapshot Codec & Blueprint Projection

```ts
import { BlueprintLayout, decodeBlueprint, encodeBlueprint } from "@dspws/blueprint";
import {
  blueprintToFactory,
  decodeFactory,
  encodeFactory,
  factoryToBlueprint,
  SignalIconId,
} from "@dspws/core";

const bytes = encodeFactory(factory);
const restoredFromBytes = decodeFactory(bytes);

const decodedBp = decodeBlueprint(
  encodeBlueprint(
    factoryToBlueprint(restoredFromBytes, {
      layout: BlueprintLayout.OneIcon,
      icon0: SignalIconId.Gear,
      shortDesc: "Smelting Array",
    }),
  ),
);
const restoredFromBlueprint = blueprintToFactory(decodedBp);
void restoredFromBlueprint;
```

## Diagnostics (`DiagnosticCode`)

`diagnoseFactory` and `diagnoseMerge` emit structured `Diagnostic` / `MergeDiagnostic` entries across `30` native DSP rules:

| Group | Codes |
| --- | --- |
| **Collision & Overlap** | `COLLIDE`, `BELT_OVERLAP` |
| **Support & Bounds** | `NEED_GROUND`, `NEED_DEPOT`, `STACK_LIMIT`, `OUT_OF_HEIGHT`, `OUT_OF_LATITUDE_BOUNDS`, `OUT_OF_LONGITUDE_BOUNDS` |
| **Multi-Area Tropics** | `BLUEPRINT_AREA_CROSS_TROPIC`, `BLUEPRINT_AREA_NOT_ENOUGH_SPACE`, `BLUEPRINT_NOT_ALIGN_TROPIC_ANCHOR`, `BLUEPRINT_WRONG_TROPIC_RATIO` |
| **Ports, Slots & Sorters** | `PORT_OCCUPIED`, `PORT_CONFLICT`, `SLOT_OCCUPIED`, `SORTER_TOO_CLOSE`, `SORTER_TOO_FAR`, `SORTER_TOO_SKEW`, `SORTER_BELT_TOO_FAR` |
| **Facility Spacing & Limits** | `STATION_TOO_CLOSE`, `ADVANCED_MINER_TOO_CLOSE`, `EJECTOR_TOO_CLOSE`, `EJECTOR_BLOCKED`, `POWER_TOO_CLOSE`, `WIND_TOO_CLOSE`, `GEOTHERMAL_TOO_CLOSE`, `PLASMA_TOO_CLOSE`, `SHIELD_TOO_CLOSE`, `BATTLE_BASE_TOO_CLOSE`, `EXCEEDED_MAXIMUM` |

## Error Handling (`FactoryErrorCode`)

All validation, domain constraint, history, snapshot codec, and blueprint projection failures throw `FactoryError` with `code: FactoryErrorCode`:

`BUILDING_REMOVED` · `INVALID_ARGUMENT` · `INVALID_STATE` · `OUT_OF_RANGE` · `UNSUPPORTED_BUILDING` · `INVALID_BLUEPRINT` · `INVALID_BYTES` · `EDIT_ACTIVE` · `DRAFT_CLOSED`

## Performance Baseline

Benchmarked with the 48-kind, 23-zone full-planet suite in [tests/bench/benchmark.test.ts](./tests/bench/benchmark.test.ts) on single-threaded Node.js v22+ (measuring SoA linear scans, binary snapshots, 150-building edit steps, full/1k subset clones, 50-building sparse merges, cold vs. incremental `diagnoseFactory`, 200-building and 2,000-building cross-zone `diagnoseMerge` probes, and 23-zone blueprint round-trips):

| Scale | SoA Columns | Column Scan | Edit / Undo / Redo | Snapshot Encode / Decode | Full / 1k Clone / Merge 50 | Cold / Incr `diagnoseFactory` | Merge 200b / 2k | 23-Zone BP Export / Import |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `10,000` | `55 B/bldg` | ~`0.4 ms` | ~`0.6 / 0.8 / 0.2 ms` (`3.7 KB` patch) | ~`2.4 / 8.3 ms` (`0.71 MB`) | ~`2.0 / 3.8 / 2.2 ms` | ~`69.9 / 0.50 ms` | ~`10.7 / 56.7 ms` | ~`20.6 / 23.3 ms` |
| `50,000` | `55 B/bldg` | ~`2.3 ms` | ~`0.2 / 0.04 / 0.03 ms` (`3.7 KB` patch) | ~`8.1 / 16.0 ms` (`3.50 MB`) | ~`2.5 / 0.9 / 0.2 ms` | ~`188.6 / 0.74 ms` | ~`21.7 / 51.7 ms` | — |
| `100,000` | `55 B/bldg` | ~`4.0 ms` | ~`0.3 / 0.04 / 0.03 ms` (`3.7 KB` patch) | ~`9.3 / 30.2 ms` (`6.98 MB`) | ~`6.5 / 1.0 / 0.1 ms` | ~`369.1 / 1.09 ms` | ~`34.4 / 37.5 ms` | ~`129.3 / 156.2 ms` |
| `500,000` | `55 B/bldg` | ~`1.8 ms` | ~`0.4 / 0.12 / 0.08 ms` (`3.7 KB` patch) | ~`46.6 / 126.6 ms` (`34.87 MB`) | ~`21.5 / 1.0 / 0.2 ms` | — | — | — |

Practical guidance for large factories:

- Group related mutations into a single `editFactory` call so history records one compact patch and caches invalidate once.
- Read `factory.buildings.columns` directly in render loops or full-factory scans instead of allocating handles per building.
- Use `diagnoseMerge` (or `filterFactory` on a local neighborhood) for interactive placement previews rather than running full `diagnoseFactory` on every frame.
- Move full `diagnoseFactory`, `factoryToBlueprint`, and `blueprintToFactory` calls into a Web Worker once factories grow past tens of thousands of buildings.

## Documentation & Agent Skill

- [Editing](./docs/editing.md) — `editFactory`, `draft.buildings.*` (`add`, `remove`, `connect`, `reverse`, `stack`), `draft.merge`, and atomic LIFO rollback.
- [Views](./docs/views.md) — `filterFactory` zero-copy `FactoryView` masking and `O(k)` sparse `cloneFactory`.
- [Columns](./docs/columns.md) — `factory.buildings.columns` SoA typed arrays, `slotOf`, and three monotonic revision counters.
- [Buildings](./docs/buildings.md) — 48 `BuildingKind` capability mixins, stacking/port/slot rules, and handle-bound lazy resolvers.
- [Diagnostics](./docs/diagnostics.md) — `diagnoseFactory`, `diagnoseMerge`, all 30 `DiagnosticCode` rules, and planetary tropic checks.
- [History](./docs/history.md) — `createHistory`, `O(Δ)` patches, `maxSteps` / `maxBytes` eviction, and lifecycle guards.
- [Snapshots](./docs/snapshots.md) — `encodeFactory` / `decodeFactory` (`"DSPW"` v1 binary codec with CRC-32).
- [Blueprint Projection](./docs/blueprint.md) — `blueprintToFactory` / `factoryToBlueprint` single-area and multi-area native DSP conversion.
- [Errors](./docs/errors.md) — All 9 `FactoryErrorCode` values and rollback guarantees.
- [Agent Skill (`SKILL.md`)](./skills/dspws-core/SKILL.md) — Concise reference for AI coding agents working with `@dspws/core` (installable via `npx skills add dsp-workshop/core`).

## Development

```bash
pnpm install
pnpm build
pnpm check
```

`pnpm check` runs TypeScript type checking, Biome lint and formatting checks, the bidirectional API specification gate (`check:spec` against [spec/index.d.ts](./spec/index.d.ts)), and the Vitest suite.

## License & Disclaimer

Licensed under the [MIT License](./LICENSE) (`Copyright (c) 2026 dsp-workshop`).

This is an independent third-party library. *Dyson Sphere Program* and its underlying gameplay mechanics and building specifications belong to Youthcat Studio.
