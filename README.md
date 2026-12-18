# `@dspws/core`

English | [简体中文](./README.zh-CN.md)

Pure ES2024 TypeScript factory micro-kernel, native *Dyson Sphere Program* (DSP) placement and collision diagnostics, binary snapshot codec, incremental undo/redo history, and lossless DSP blueprint projection built on a dense Structure-of-Arrays (SoA) memory layout.

Part of the [DSP Workshop](https://dspws.net) open-source ecosystem ([`@dspws/blueprint`](https://github.com/dsp-workshop/blueprint) · [`@dspws/catalog`](https://github.com/dsp-workshop/catalog) · [`@dspws/core`](https://github.com/dsp-workshop/core)).

## Features

- **Zero-Node / zero-DOM runtime**: Compiled with `"types": []` and pure ES2024 built-ins, running identically in browsers, Web Workers, and Node.js (`>=22`).
- **Clean upstream contracts**: Depends solely on [`@dspws/blueprint`](https://github.com/dsp-workshop/blueprint) and [`@dspws/catalog`](https://github.com/dsp-workshop/catalog) via their public package exports.
- **Full planetary facility coverage**: Supports all **48 concrete `BuildingKind` types** across **60 buildable planetary DSP items** (logistics, production, power, extraction, Dyson launching, combat/defense, and utility Holo Beacons).
- **Dense SoA columnar core**: Contiguous typed arrays (`Float32Array`, `Int32Array`, `Uint16Array`, `Uint8Array`) with swap-remove compaction and `O(1)` ID lookup via `factory.buildings.columns` (`BuildingColumns`), alongside `O(1)` `.get(id)` / `.has(id)` / `.size` access on `factory.buildings`.
- **Strict read/write micro-kernel**: Read-only handles on `Factory` and `FactoryView` cannot mutate state directly; building mutations occur on `draft.buildings` (`add`, `remove`, `connect`, `disconnect`, `disconnectAll`, `reverse`, `stack`, `unstack`) inside atomic `editFactory(factory, draft => ...)` transactions with full LIFO rollback on throw and rigid-body placement via `draft.merge(source, options)` returning `{ buildings }`.
- **Zero-copy ROI views & fast sparse cloning**: `filterFactory(source, selector)` creates composable zero-copy region-of-interest views (`FactoryView`) that mask out-of-view connections and stacks across reads, resolvers, diagnostics, snapshots, blueprint exports, `O(k)` sparse cloning (`cloneFactory(view)`), and merging (`draft.merge(view)`).
- **Standalone incremental history**: `createHistory(factory, options)` records committed `editFactory` sessions automatically in `O(Δ)` memory, supporting `undo()`, `redo()`, `clear()`, `dispose()`, `maxSteps`, and soft `maxBytes` budgets.
- **Lazy handle-bound topology & spatial resolvers**: Building handles expose revision-cached methods (`belt.resolvePath()`, `belt.resolveMainInputBelt()`, `belt.resolveAttachedTrafficMonitors()`, `belt.resolveAttachedSprayCoaters()`, `belt.resolveAttachedTurrets()`, `powerNode.resolveConnectedPowerNodes()`, `powerSupplier.resolvePoweredBuildings()`, `powerConsumer.resolvePowerSuppliers()`, `miner.resolveMiningArea()`, `pump.resolveWaterIntakes()`, etc.).
- **Pure-TS blueprint-paste diagnostics (`26` codes)**: `diagnoseFactory(view, options)` and `diagnoseMerge(target, source, options)` validate native DSP placement rules — SAT OBB-OBB & sphere-OBB collision via an in-place quickselect BVH, revision-cached merge auxiliary indices, native `BELT_OVERLAP` deduplication buckets, ground/stack/depot support, elevation and planetary latitude/longitude-zone capacity, port/slot conflicts, sorter geometry, facility minimum spacing, EM-Rail Ejector muzzle clearance, and per-planet limits.
- **Self-contained v1 binary snapshot codec**: `encodeFactory` / `decodeFactory` serialize complete factories or filtered views into uncompressed `"DSPW"` binary snapshots protected by CRC-32.
- **Lossless native DSP blueprint projection**: `blueprintToFactory` and `factoryToBlueprint` convert cleanly across single-area DSP `Blueprint` objects, preserving all 48 building kinds, vertical belt micro-slope fitting, dual-endpoint sorter Euler orientations, station/distributor/turret/battle-base/holo-beacon/monitor parameters, stacks, and negative coordinate area rebasing.

## Installation

```bash
pnpm add @dspws/core @dspws/blueprint @dspws/catalog
```

> **Note for standalone publishing**: Inside the multi-repo workspace, `core/package.json` references `@dspws/blueprint` and `@dspws/catalog` via `workspace:*`. Publish `@dspws/blueprint` and `@dspws/catalog` first; `pnpm publish` automatically rewrites `workspace:*` to the resolved semver versions in the published package.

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

const issues = diagnoseFactory(factory, { maxLatitude: 45 });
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

`diagnoseFactory` and `diagnoseMerge` emit structured `Diagnostic` / `MergeDiagnostic` entries across `26` native DSP rules:

| Group | Codes |
| --- | --- |
| **Collision & Overlap** | `COLLIDE`, `BELT_OVERLAP` |
| **Support & Bounds** | `NEED_GROUND`, `NEED_DEPOT`, `STACK_LIMIT`, `OUT_OF_HEIGHT`, `OUT_OF_LATITUDE_BOUNDS`, `OUT_OF_LONGITUDE_BOUNDS` |
| **Ports, Slots & Sorters** | `PORT_OCCUPIED`, `PORT_CONFLICT`, `SLOT_OCCUPIED`, `SORTER_TOO_CLOSE`, `SORTER_TOO_FAR`, `SORTER_TOO_SKEW`, `SORTER_BELT_TOO_FAR` |
| **Facility Spacing & Limits** | `STATION_TOO_CLOSE`, `ADVANCED_MINER_TOO_CLOSE`, `EJECTOR_TOO_CLOSE`, `EJECTOR_BLOCKED`, `POWER_TOO_CLOSE`, `WIND_TOO_CLOSE`, `GEOTHERMAL_TOO_CLOSE`, `PLASMA_TOO_CLOSE`, `SHIELD_TOO_CLOSE`, `BATTLE_BASE_TOO_CLOSE`, `EXCEEDED_MAXIMUM` |

## Error Handling (`FactoryErrorCode`)

All validation, domain constraint, history, snapshot codec, and blueprint projection failures throw `FactoryError` with `code: FactoryErrorCode`:

`BUILDING_REMOVED` · `INVALID_ARGUMENT` · `INVALID_STATE` · `OUT_OF_RANGE` · `UNSUPPORTED_BUILDING` · `INVALID_BLUEPRINT` · `INVALID_BYTES` · `EDIT_ACTIVE` · `DRAFT_CLOSED`

## Documentation & Agent Skill

- [Editing](./docs/editing.md) — `editFactory`, `draft.buildings.*` (`add`, `remove`, `connect`, `reverse`, `stack`), `draft.merge`, and atomic LIFO rollback.
- [Views](./docs/views.md) — `filterFactory` zero-copy `FactoryView` masking and `O(k)` sparse `cloneFactory`.
- [Columns](./docs/columns.md) — `factory.buildings.columns` SoA typed arrays, `slotOf`, and three monotonic revision counters.
- [Buildings](./docs/buildings.md) — 48 `BuildingKind` capability mixins, stacking/port/slot rules, and handle-bound lazy resolvers.
- [Diagnostics](./docs/diagnostics.md) — `diagnoseFactory`, `diagnoseMerge`, all 26 `DiagnosticCode` rules, and planetary latitude checks.
- [History](./docs/history.md) — `createHistory`, `O(Δ)` patches, `maxSteps` / `maxBytes` eviction, and lifecycle guards.
- [Snapshots](./docs/snapshots.md) — `encodeFactory` / `decodeFactory` (`"DSPW"` v1 binary codec with CRC-32).
- [Blueprint Projection](./docs/blueprint.md) — `blueprintToFactory` / `factoryToBlueprint` lossless native DSP conversion.
- [Errors](./docs/errors.md) — All 9 `FactoryErrorCode` values and rollback guarantees.
- [Agent Skill (`SKILL.md`)](./skills/dspws-core/SKILL.md) — Concise reference for AI coding agents working with `@dspws/core`.

## Development

```bash
pnpm install
pnpm build
pnpm check
```

`pnpm check` runs TypeScript type checking (`src` compiled under `"types": []` and `tests`), Biome lint and formatting checks, the bidirectional API specification gate (`check:spec` against [spec/index.d.ts](./spec/index.d.ts)), and the Vitest suite.

## License & Disclaimer

Licensed under the [MIT License](./LICENSE) (`Copyright (c) 2026 dsp-workshop`).

This is an independent third-party library. *Dyson Sphere Program* and its underlying gameplay mechanics and building specifications belong to Youthcat Studio.
