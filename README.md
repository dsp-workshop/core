# `@dspws/core`

Pure ES2024 TypeScript factory micro-kernel, catalog contracts, binary snapshot codec, standalone analysis & undo/redo history, pure-TS blueprint-paste diagnostics, and native Dyson Sphere Program (DSP) blueprint projection built on a dense Structure-of-Arrays (SoA) memory layout.

## Features

- **Zero-Node / zero-DOM runtime**: Compiled with `"types": []` and pure ES2024 built-ins, running identically in browsers, Web Workers, and Node.js (`>=22`).
- **Single workspace dependency**: Depends solely on [`@dspws/blueprint`](../blueprint/README.md) via its public package contract (`import { ... } from "@dspws/blueprint"`).
- **Dense SoA columnar core (`55` bytes/building dense primary slice)**: Contiguous typed arrays (`Float32Array`, `Int32Array`, `Uint16Array`, `Uint8Array`) with swap-remove compaction and O(1) ID lookup via `factory.columns` for zero-allocation downstream scans.
- **Strict read/write micro-kernel**: Read-only handles on `Factory` and `FactoryView` cannot mutate state directly; mutations occur inside atomic `editFactory(factory, draft => ...)` transactions with full LIFO rollback on throw and multi-factory placement via `draft.merge(source, options)`.
- **Zero-copy ROI views & independent cloning**: `filterFactory(source, selector)` creates composable zero-copy region-of-interest views (`FactoryView`) that mask out-of-view connections and stacks across reads, analysis, diagnostics, snapshots, blueprint exports, cloning (`cloneFactory(view)`), and merging (`draft.merge(view)`).
- **Standalone incremental history**: `createHistory(factory, options)` records committed `editFactory` sessions automatically in O(Δ) memory, supporting `undo()`, `redo()`, `clear()`, `dispose()`, `maxSteps`, and soft `maxBytes` budgets.
- **Standalone spatial & topology analysis**: `resolveBeltPath`, addon resolvers (`resolveTargetBelt`, `resolveTrafficMonitors`, `resolveCargoBelt`, `resolveProliferatorBelt`, `resolveCargoSprayCoaters`, `resolveProliferatorSprayCoaters`), and power-grid resolvers (`resolveConnectedPowerNodes`, `resolvePoweredBuildings`, `resolvePowerNodes`) compute derived links lazily over any `FactoryView` with revision-scoped caching.
- **Pure-TS blueprint-paste diagnostics**: `diagnoseFactory(view)` and `diagnoseMerge(target, source, options)` check native DSP placement rules (SAT OBB-OBB & sphere-OBB collision via an incremental dynamic BVH, native `BELT_OVERLAP` deduplication buckets, ground/stack support, elevation bounds, port conflicts, occupied slots, and sorter geometry).
- **Self-contained v1 binary codec**: `encodeFactory` / `decodeFactory` serialize complete factories or filtered views into uncompressed `"DSPW"` binary snapshots protected by CRC-32.
- **Lossless native DSP blueprint projection**: `blueprintToFactory` and `factoryToBlueprint` convert cleanly across single-area DSP `Blueprint` objects, preserving all 18 building kinds (`30` item IDs), vertical belt micro-slope fitting, dual-endpoint sorter Euler orientations, port priorities, recipe/acceleration modes, 128-int monitor parameters, storage cell filters/bans, tank flow switches, stacks, and negative coordinate area rebasing.

## Installation

```bash
pnpm add @dspws/core @dspws/blueprint
```

## Architecture & Supported Building Kinds

Every building in a `Factory` uses one of the `18` `BuildingKind` tags covering `30` v1 catalog `ItemId`s:

| `BuildingKind` | `ItemId` Variants | Capabilities & Limits |
| --- | --- | --- |
| `ConveyorBelt` | `ConveyorBeltMkI` (`2001`), `MkII` (`2002`), `MkIII` (`2003`) | Up to 3 input belts, 8 sorter attachments, explicit `yaw`/`tilt`, icon/count belt signal, `resolveBeltPath` Bezier solver |
| `Sorter` | `SorterMkI` (`2011`), `MkII` (`2012`), `MkIII` (`2013`), `PileSorter` (`2014`) | Dual 3D `Pose` endpoints, signed `int8` belt offset (`-128..127`), item filter, native span (`1..4`) |
| `Splitter` | `Splitter` (`2020`, layouts `A`/`B`/`C`, models `38..40`) | `4` ports, input/output priority + filter, stackable up to `8` layers |
| `TrafficMonitor` | `TrafficMonitor` (`2030`) | Cargo threshold/period/comparison, triggers, palette colors, `ToneId` speaker, falloff; linked lazily via `resolveTargetBelt` |
| `SprayCoater` | `SprayCoater` (`2313`) | Dual belt pass-through resolved lazily via `resolveCargoBelt` and `resolveProliferatorBelt` |
| `Fractionator` | `Fractionator` (`2314`) | `3` physical belt ports (`ports[0..2]`) with belt-owned link projection |
| `AssemblingMachine` | `AssemblingMachineMkI` (`2303`), `MkII` (`2304`), `MkIII` (`2305`), `ReComposingAssembler` (`2318`) | `CanProduce` (`RecipeType.Assemble`, `forceAcceleration`), `HasSlots` (`12` slots) |
| `Smelter` | `ArcSmelter` (`2302`), `PlaneSmelter` (`2315`), `NegentropySmelter` (`2319`) | `CanProduce` (`RecipeType.Smelt`, `forceAcceleration`), `HasSlots` (`12` slots) |
| `ChemicalPlant` | `ChemicalPlant` (`2309`), `QuantumChemicalPlant` (`2317`) | `CanProduce` (`RecipeType.Chemical`, `forceAcceleration`), `HasSlots` (`12` slots) |
| `OilRefinery` | `OilRefinery` (`2308`) | `CanProduce` (`RecipeType.Refine`, `forceAcceleration`), `HasSlots` (`9` slots) |
| `MiniatureParticleCollider` | `MiniatureParticleCollider` (`2310`) | `CanProduce` (`RecipeType.Particle`, `forceAcceleration`), `HasSlots` (`9` slots) |
| `Lab` | `MatrixLab` (`2901`), `SelfEvolutionLab` (`2902`) | Research mode or `RecipeType.Research` synchronized stack-wide; stackable up to `15` layers; bottom-layer slots |
| `TeslaTower` | `TeslaTower` (`2201`) | `PowerNode` (`22m` link / `14m` cover via `resolveConnectedPowerNodes`, `resolvePoweredBuildings`, `resolvePowerNodes`) |
| `WirelessPowerTower` | `WirelessPowerTower` (`2202`) | `PowerNode` long-range node links (`88m` link / `14m` cover) |
| `SatelliteSubstation` | `SatelliteSubstation` (`2212`) | `PowerNode` wide-area power distribution and coverage (`52m` cover) |
| `DepotMkI` | `DepotMkI` (`2101`) | `CanStore` (`30` cells, `bannedCount`, `filterIds`), `HasSlots`, stackable up to `8` layers (including on `Splitter`) |
| `DepotMkII` | `DepotMkII` (`2102`) | `CanStore` (`60` cells, `bannedCount`, `filterIds`), `HasSlots`, stackable up to `8` layers |
| `StorageTank` | `StorageTank` (`2106`) | `4` fluid belt ports per layer, `inputEnabled` / `outputEnabled` switches, stackable up to `8` layers |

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
const history = createHistory(factory, { maxSteps: 100 });

editFactory(factory, (draft) => {
  const b0 = draft.add({ itemId: ItemId.ConveyorBeltMkI, position: { x: 0, y: 0, z: 0 } });
  const b1 = draft.add({ itemId: ItemId.ConveyorBeltMkII, position: { x: 0, y: 1, z: 0 } });
  b0.signal = { iconId: SignalIconId.IronIngot, number: 60 };
  draft.connect(b0, b1);

  const smelter = draft.add({ itemId: ItemId.ArcSmelter, position: { x: 4, y: 0, z: 0 } });
  smelter.recipeId = RecipeId.IronIngot;
  smelter.forceAcceleration = true;
});

history.undo(); // reverts in O(delta)
history.redo(); // replays cleanly
```

### Zero-Copy ROI Views (`filterFactory`) & Cloning

```ts
import { cloneFactory, filterFactory } from "@dspws/core";

const fullCopy = cloneFactory(factory);
const roiView = filterFactory(factory, factory.buildings.slice(0, 2));
const partialCopy = cloneFactory(roiView);
```

### Lazy Analysis & Placement Diagnostics

```ts
import {
  BuildingKind,
  diagnoseFactory,
  diagnoseMerge,
  resolveBeltPath,
  resolveConnectedPowerNodes,
} from "@dspws/core";

const issues = diagnoseFactory(factory);
const mergeIssues = diagnoseMerge(factory, fullCopy, {
  anchor: { x: 20, y: 0, z: 0 },
  yaw: 90,
});

for (const b of factory.buildings) {
  if (b.kind === BuildingKind.ConveyorBelt) {
    const path = resolveBeltPath(b);
    void path.curves;
  } else if (b.kind === BuildingKind.TeslaTower) {
    const neighbors = resolveConnectedPowerNodes(b);
    void neighbors;
  }
}
void issues, mergeIssues;
```

### Zero-Copy Linear Scan via `factory.columns`

```ts
const cols = factory.columns;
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

const decodedBp = decodeBlueprint(encodeBlueprint(factoryToBlueprint(restoredFromBytes, {
  layout: BlueprintLayout.OneIcon,
  icon0: SignalIconId.Gear,
  shortDesc: "Smelting Array",
})));
const restoredFromBlueprint = blueprintToFactory(decodedBp);
void restoredFromBlueprint;
```

## Diagnostics (`DiagnosticCode`)

`diagnoseFactory` and `diagnoseMerge` emit structured `Diagnostic` / `MergeDiagnostic` entries with machine-readable `DiagnosticCode` tags:

| Code | Meaning |
| --- | --- |
| `COLLIDE` | Building build volume overlaps another building under native DSP collider bounds. |
| `BELT_OVERLAP` | Same-tier conveyor belt nodes fall into the same native blueprint deduplication bucket. |
| `NEED_GROUND` | Elevated building lacks valid ground or stacked support beneath it. |
| `STACK_LIMIT` | Vertical stack exceeds the family maximum (`8` layers, or `15` for labs). |
| `OUT_OF_HEIGHT` | Building elevation lies outside the supported planetary height range. |
| `PORT_OCCUPIED` | Target building port aligned with an incoming belt is already occupied. |
| `PORT_CONFLICT` | Conveyor belt intersects an adjacent building port corridor at a conflicting direction. |
| `SLOT_OCCUPIED` | Target facility sorter slot aligned with an incoming sorter endpoint is already occupied. |
| `SORTER_TOO_CLOSE` | Sorter endpoints are closer than the minimum allowed span. |
| `SORTER_TOO_FAR` | Sorter endpoints exceed the maximum allowed span. |
| `SORTER_TOO_SKEW` | Sorter endpoint orientation exceeds the maximum allowed skew angle. |
| `SORTER_BELT_TOO_FAR` | Sorter endpoint lies too far from its attached conveyor belt centerline. |

## Error Handling (`FactoryErrorCode`)

All validation, domain constraint, history, snapshot codec, and blueprint projection failures throw `FactoryError`, exposing a machine-readable `code: FactoryErrorCode`:

| Error Code | Cause |
| --- | --- |
| `BUILDING_REMOVED` | Accessed a building handle whose entity was removed or whose creation transaction rolled back. |
| `INVALID_ARGUMENT` | Supplied invalid types, malformed `Vector3`/`Quaternion`, wrong upgrade tier family, unknown item/recipe/tone/icon IDs, invalid history options, or incompatible stack kinds. |
| `INVALID_STATE` | Attempted self-connections, already-occupied endpoints/slots/ports, disconnecting/removing connected buildings improperly, priority filter without output priority, upper-`Lab` slot attachment, or operating on a disposed/out-of-sync `FactoryHistory`. |
| `OUT_OF_RANGE` | Exceeded distance caps (belt, port, sorter), height stack caps (`8` layers / `15` for labs), joint tolerance, signed offset bounds, cell/slot/port index bounds, or monitor numeric limits. |
| `UNSUPPORTED_BUILDING` | Encountered an item ID outside the 30 supported v1 items or an unexpected `modelIndex` during creation or blueprint import. |
| `INVALID_BLUEPRINT` | Rejected multi-area blueprints, duplicate/non-contiguous indices, invalid blueprint parameters/recipes/filters, invalid Fractionator/Tank/Depot/Monitor settings, or shifted geometry failing placement limits. |
| `INVALID_BYTES` | Rejected malformed `"DSPW"` snapshot magic, unsupported snapshot version, truncated payload, corrupted indices/pools, or CRC-32 checksum mismatch. |
| `EDIT_ACTIVE` | Attempted a re-entrant `editFactory()`, `history.undo()`/`redo()`, or snapshot/read mutation while an edit session was already open. |
| `DRAFT_CLOSED` | Read or mutated a `FactoryDraft` or `*Draft` handle after its `editFactory()` session finished or rolled back. |

## Performance Baseline

Measured across deterministic 18-building-kind synthetic factories (`tests/bench/benchmark.test.ts` on Node.js, synchronous single-threaded execution):

| Scale | SoA Footprint | Linear Scan | `encodeFactory` / `decodeFactory` | `editFactory` (150 edits) | `undo` / `redo` | Full Clone / 1k ROI Clone | `diagnoseFactory` / `diagnoseMerge` (8 bldgs) | Blueprint Export / Import |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `10,000` | `550 KB` (`55.0 B/bldg`) | `0.43 ms` | `5.4 ms` / `21.1 ms` (`0.71 MB`) | `0.75 ms` (`3,744 B`) | `0.66 ms` / `0.16 ms` | `1.7 ms` / `3.22 ms` | `63.73 ms` / `3.26 ms` | `15.3 ms` / `22.3 ms` |
| `50,000` | `2.75 MB` (`55.0 B/bldg`) | `0.20 ms` | `31.0 ms` / `44.1 ms` (`3.54 MB`) | `0.24 ms` (`3,744 B`) | `0.11 ms` / `0.04 ms` | `3.7 ms` / `2.24 ms` | `360.37 ms` / `1.22 ms` | — |
| `100,000` | `5.50 MB` (`55.0 B/bldg`) | `11.67 ms` | `54.1 ms` / `129.9 ms` (`7.09 MB`) | `0.35 ms` (`3,744 B`) | `0.04 ms` / `0.03 ms` | `10.8 ms` / `8.72 ms` | `644.42 ms` / `0.58 ms` | `69.3 ms` / `136.2 ms` |
| `500,000` | `27.50 MB` (`55.0 B/bldg`) | `4.79 ms` | `78.0 ms` / `346.3 ms` (`35.43 MB`) | `0.48 ms` (`3,744 B`) | `0.12 ms` / `0.07 ms` | `26.2 ms` / `13.56 ms` | — | — |

## Development

```bash
pnpm install
pnpm build
pnpm check
```

`pnpm check` runs TypeScript type checking (`src` compiled under `"types": []`, `tests`, and catalog codegen), Biome lint and formatting checks, the bidirectional API specification gate (`check:spec` against [spec/index.d.ts](./spec/index.d.ts)), and the Vitest suite.
