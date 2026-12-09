# `@dspws/core`

Pure ES2024 TypeScript factory engine, catalog contracts, binary snapshot codec, and native Dyson Sphere Program (DSP) blueprint projection built on a dense Structure-of-Arrays (SoA) memory layout.

## Features

- **Zero-Node / zero-DOM runtime**: Compiled with `"types": []` and pure ES2024 built-ins, running identically in browsers, Web Workers, and Node.js (`>=22`).
- **Single workspace dependency**: Depends solely on [`@dspws/blueprint`](../blueprint/README.md) via its public package contract (`import { ... } from "@dspws/blueprint"`).
- **Dense SoA columnar core (`59` bytes/building dense primary slice)**: Contiguous typed arrays (`Float32Array`, `Int32Array`, `Uint16Array`, `Uint8Array`) with swap-remove compaction and O(1) ID lookup via `factory.columns` for zero-allocation downstream scans.
- **Strict read/write separation**: Read-only handles on `Factory` cannot mutate state directly; mutations occur inside atomic `factory.edit(draft => ...)` transactions with full LIFO rollback on throw and incremental O(Δ) `FactoryPatch` undo/redo via `factory.apply(patch)`.
- **Independent cloning & subset selection**: `factory.clone()` and `factory.clone(selection)` duplicate factories or selected building subgraphs while preserving stable IDs, allocator state, and internal connections/stacks.
- **Self-contained v1 binary codec**: `encodeFactory` / `decodeFactory` serialize complete factories into uncompressed `"DSPW"` binary snapshots protected by CRC-32.
- **Lossless native DSP blueprint projection**: `blueprintToFactory` and `factoryToBlueprint` convert cleanly across single-area DSP `Blueprint` objects, preserving 18 building kinds (`30` item IDs), belt paths, vertical belt micro-slope fitting, dual-endpoint sorter Euler orientations, port priorities, recipe/acceleration modes, 128-int monitor parameters, storage cell filters/bans, tank flow switches, stacks, derived belt addons, and negative coordinate area rebasing.

## Installation

```bash
pnpm add @dspws/core @dspws/blueprint
```

## Architecture & Supported Building Kinds

Every building in a `Factory` uses one of the `18` `BuildingKind` tags covering `30` v1 catalog `ItemId`s:

| `BuildingKind` | `ItemId` Variants | Capabilities & Limits |
| --- | --- | --- |
| `ConveyorBelt` | `ConveyorBeltMkI` (`2001`), `MkII` (`2002`), `MkIII` (`2003`) | Up to 3 input belts, 8 sorter attachments, tilt, icon/count belt signal, Bezier path helper |
| `Sorter` | `SorterMkI` (`2011`), `MkII` (`2012`), `MkIII` (`2013`), `PileSorter` (`2014`) | Dual 3D `Pose` endpoints, signed `int8` belt offset (`-128..127`), item filter, native span (`1..4`) |
| `Splitter` | `Splitter` (`2020`, layouts `A`/`B`/`C`, models `38..40`) | `4` ports, input/output priority + filter, stackable up to `8` layers |
| `TrafficMonitor` | `TrafficMonitor` (`2030`) | Derived `targetBelt`, cargo threshold/period/comparison, triggers, palette colors, `ToneId` speaker, falloff |
| `SprayCoater` | `SprayCoater` (`2313`) | Derived `cargoBelt` and `proliferatorBelt` belt links |
| `Fractionator` | `Fractionator` (`2314`) | `3` physical belt ports (`ports[0..2]`) with belt-owned link projection |
| `AssemblingMachine` | `AssemblingMachineMkI` (`2303`), `MkII` (`2304`), `MkIII` (`2305`), `ReComposingAssembler` (`2318`) | `CanProduce` (`RecipeType.Assemble`, `forceAcceleration`), `HasSlots` (`12` slots) |
| `Smelter` | `ArcSmelter` (`2302`), `PlaneSmelter` (`2315`), `NegentropySmelter` (`2319`) | `CanProduce` (`RecipeType.Smelt`, `forceAcceleration`), `HasSlots` (`12` slots) |
| `ChemicalPlant` | `ChemicalPlant` (`2309`), `QuantumChemicalPlant` (`2317`) | `CanProduce` (`RecipeType.Chemical`, `forceAcceleration`), `HasSlots` (`12` slots) |
| `OilRefinery` | `OilRefinery` (`2308`) | `CanProduce` (`RecipeType.Refine`, `forceAcceleration`), `HasSlots` (`9` slots) |
| `MiniatureParticleCollider` | `MiniatureParticleCollider` (`2310`) | `CanProduce` (`RecipeType.Particle`, `forceAcceleration`), `HasSlots` (`9` slots) |
| `Lab` | `MatrixLab` (`2901`), `SelfEvolutionLab` (`2902`) | Research mode or `RecipeType.Research` synchronized stack-wide; stackable up to `15` layers; bottom-layer slots |
| `TeslaTower` | `TeslaTower` (`2201`) | `CanPower` (`connectedNodes` and `coveredBuildings`) |
| `WirelessPowerTower` | `WirelessPowerTower` (`2202`) | `CanPower` long-range node links and coverage |
| `SatelliteSubstation` | `SatelliteSubstation` (`2212`) | `CanPower` wide-area power distribution and coverage |
| `DepotMkI` | `DepotMkI` (`2101`) | `CanStore` (`30` cells, `bannedCount`, `filterIds`), `HasSlots`, stackable up to `8` layers (including on `Splitter`) |
| `DepotMkII` | `DepotMkII` (`2102`) | `CanStore` (`60` cells, `bannedCount`, `filterIds`), `HasSlots`, stackable up to `8` layers |
| `StorageTank` | `StorageTank` (`2106`) | `4` fluid belt ports per layer, `inputEnabled` / `outputEnabled` switches, stackable up to `8` layers |

## Quick Start

### Building, Editing, and Incremental Undo/Redo

```ts
import {
  BuildingKind,
  createFactory,
  ItemId,
  RecipeId,
  SignalIconId,
} from "@dspws/core";

const factory = createFactory();

const undoPatch = factory.edit((draft) => {
  const b0 = draft.add({ itemId: ItemId.ConveyorBeltMkI, position: { x: 0, y: 0, z: 0 } });
  const b1 = draft.add({ itemId: ItemId.ConveyorBeltMkII, position: { x: 0, y: 1, z: 0 } });
  b0.signal = { iconId: SignalIconId.IronIngot, number: 60 };
  draft.connect(b0, b1);

  const smelter = draft.add({ itemId: ItemId.ArcSmelter, position: { x: 4, y: 0, z: 0 } });
  smelter.recipeId = RecipeId.IronIngot;
  smelter.forceAcceleration = true;
});

if (undoPatch) {
  const redoPatch = factory.apply(undoPatch); // reverts in O(delta)
  factory.apply(redoPatch); // replays edit cleanly
}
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

### Cloning & Subset Extraction

```ts
const fullCopy = factory.clone();
const partialCopy = factory.clone(factory.buildings.slice(0, 2));
```

### Binary Snapshot Codec

```ts
import { decodeFactory, encodeFactory } from "@dspws/core";

const bytes = encodeFactory(factory);
const restored = decodeFactory(bytes);
```

### Native Blueprint Projection (`@dspws/blueprint` Integration)

```ts
import { BlueprintLayout, decodeBlueprint, encodeBlueprint } from "@dspws/blueprint";
import { blueprintToFactory, factoryToBlueprint, SignalIconId } from "@dspws/core";

// Import a decoded DSP blueprint into a typed Factory
const decodedBp = decodeBlueprint(rawBlueprintText);
const importedFactory = blueprintToFactory(decodedBp);

// Export a Factory back to a Blueprint structure and serialize to DSP string format
const exportedBp = factoryToBlueprint(importedFactory, {
  layout: BlueprintLayout.OneIcon,
  icon0: SignalIconId.Gear,
  shortDesc: "Smelting Array",
});
const blueprintString = encodeBlueprint(exportedBp);
```

## Error Handling (`FactoryErrorCode`)

All validation, domain constraint, snapshot codec, and blueprint projection failures throw `FactoryError`, exposing a machine-readable `code: FactoryErrorCode`:

| Error Code | Cause |
| --- | --- |
| `BUILDING_REMOVED` | Accessed a building handle whose entity was removed or whose creation transaction rolled back. |
| `INVALID_ARGUMENT` | Supplied invalid types, malformed `Vector3`/`Quaternion`, wrong upgrade tier family, unknown item/recipe/tone/icon IDs, or incompatible stack kinds. |
| `INVALID_STATE` | Attempted self-connections, already-occupied endpoints/slots/ports, disconnecting/removing connected buildings improperly, priority filter without output priority, or upper-`Lab` slot attachment. |
| `OUT_OF_RANGE` | Exceeded distance caps (belt, port, sorter), height stack caps (`8` layers / `15` for labs), joint tolerance, signed offset bounds, cell/slot/port index bounds, or monitor numeric limits. |
| `UNSUPPORTED_BUILDING` | Encountered an item ID outside the 30 supported v1 items or an unexpected `modelIndex` during creation or blueprint import. |
| `INVALID_BLUEPRINT` | Rejected multi-area blueprints, duplicate/non-contiguous indices, invalid blueprint parameters/recipes/filters, invalid Fractionator/Tank/Depot/Monitor settings, or shifted geometry failing placement limits. |
| `INVALID_BYTES` | Rejected malformed `"DSPW"` snapshot magic, unsupported snapshot version, truncated payload, corrupted indices/pools, or CRC-32 checksum mismatch. |
| `INVALID_PATCH` | Applied an incompatible `FactoryPatch` or a patch whose base state revision does not match the target factory. |
| `EDIT_ACTIVE` | Attempted a re-entrant `edit()`, `apply()`, or snapshot operation while an edit session was already open. |
| `DRAFT_CLOSED` | Read or mutated a `FactoryDraft` or `*Draft` handle after its `edit()` session finished or rolled back. |

## Performance Baseline

Measured across deterministic 18-building-kind synthetic factories (`tests/bench/benchmark.test.ts` on Node.js, synchronous single-threaded execution):

| Scale | SoA Footprint | Linear Scan | `encodeFactory` / `decodeFactory` | Incremental `edit` (150 edits) | `apply` Undo / Redo | Full Clone / 1k Subset | Blueprint Export / Import |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `10,000` | `590 KB` (`59.0 B/bldg`) | `0.60 ms` | `11.3 ms` / `55.6 ms` (`0.71 MB`) | `2.32 ms` (`3,744 B`) | `2.03 ms` / `0.48 ms` | `2.1 ms` / `7.95 ms` | `25.7 ms` / `53.2 ms` |
| `50,000` | `2.95 MB` (`59.0 B/bldg`) | `1.57 ms` | `59.3 ms` / `124.6 ms` (`3.54 MB`) | `1.79 ms` (`3,744 B`) | `0.76 ms` / `0.72 ms` | `5.0 ms` / `3.71 ms` | — |
| `100,000` | `5.90 MB` (`59.0 B/bldg`) | `4.30 ms` | `80.9 ms` / `253.2 ms` (`7.09 MB`) | `2.48 ms` (`3,744 B`) | `1.48 ms` / `1.75 ms` | `11.3 ms` / `6.21 ms` | `77.3 ms` / `433.1 ms` |
| `500,000` | `29.50 MB` (`59.0 B/bldg`) | `26.10 ms` | `1,611 ms` / `2,042 ms` (`35.43 MB`) | `967 ms` (`3,744 B`) | `6.62 ms` / `7.08 ms` | `479.9 ms` / `4.92 ms` | — |

## Development

```bash
pnpm install
pnpm build
pnpm check
```

`pnpm check` runs TypeScript type checking (`src` compiled under `"types": []`, `tests`, and catalog codegen), Biome lint and formatting checks, the bidirectional API specification gate (`check:spec` against [spec/index.d.ts](./spec/index.d.ts)), and the Vitest suite.
