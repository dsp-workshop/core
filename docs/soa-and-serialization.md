# SoA Columnar Views, Binary Snapshots & Blueprint Projection

English | [简体中文](./soa-and-serialization.zh-CN.md)

## 1. Zero-Copy SoA Columnar Access (`factory.buildings.columns`)

For renderers, spatial indexers, and bulk analytics over 100k–500k buildings, scan dense typed-array columns directly through `factory.buildings.columns` (`BuildingColumns`) without allocating per-building handle objects:

```ts
const cols = factory.buildings.columns;
const { count, buildingId, itemId, posX, posY, posZ, yaw, recipeId } = cols;

for (let slot = 0; slot < count; slot += 1) {
  const id = buildingId[slot]!;
  const item = itemId[slot]!;
  const x = posX[slot]!;
  const y = posY[slot]!;
  const z = posZ[slot]!;
  void id, item, x, y, z, yaw[slot], recipeId[slot];
}

// O(1) ID -> dense slot lookup (-1 if absent)
const slot = cols.slotOf(42);
```

### Three Monotonic Revision Counters
- `cols.revision`: Increments on **any** committed mutation (structure, geometry, or metadata/settings).
- `cols.geometryRevision`: Increments only when positions, yaws, tilts, splitter variants, or stacks change (recipe/filter edits leave `geometryRevision` unchanged so spatial grids & BVHs skip rebuilds).
- `cols.topologyRevision`: Increments only when buildings are added/removed or belt/port/slot connections change.

Every column getter returns a read-only `.subarray(0, count)` view with no holes (removals compact via swap-remove).

## 2. Binary Snapshot Codec (`encodeFactory` / `decodeFactory`)

Serialize any `Factory` or filtered `FactoryView` into a compact, uncompressed `"DSPW"` v1 little-endian binary snapshot protected by IEEE CRC-32:

```ts
import { decodeFactory, encodeFactory } from "@dspws/core";

const bytes = encodeFactory(factory);     // fast bulk TypedArray copy (~30 ms for 100k buildings)
const restored = decodeFactory(bytes);    // validates magic, version, bounds, and CRC-32
```

- Ideal for fast Web Worker transfers (`postMessage(bytes, [bytes.buffer])`), disk caching, or server storage.
- Corrupted headers, truncated payloads, invalid pools, or CRC-32 mismatches throw `FactoryError("INVALID_BYTES")`.

## 3. Native DSP Blueprint Projection (`blueprintToFactory` / `factoryToBlueprint`)

Convert losslessly between `@dspws/core` factories and `@dspws/blueprint` `Blueprint` objects:

```ts
import { BlueprintLayout, decodeBlueprint, encodeBlueprint } from "@dspws/blueprint";
import { blueprintToFactory, factoryToBlueprint, SignalIconId } from "@dspws/core";

const bp = factoryToBlueprint(factory, {
  layout: BlueprintLayout.OneIcon,
  icon0: SignalIconId.Gear,
  shortDesc: "Smelting Array",
});
const text = encodeBlueprint(bp);

const imported = blueprintToFactory(decodeBlueprint(text));
```

- **Supported scope**: Single-area planar blueprints covering all 48 `BuildingKind` types / 60 buildable items. Multi-area blueprints throw `FactoryError("INVALID_BLUEPRINT")`, and unknown/non-planetary items throw `FactoryError("UNSUPPORTED_BUILDING")`.
- **Fidelity details**:
  - Automatic negative-coordinate area rebasing + post-shift `float32` precision validation.
  - Vertical belt micro-slope taper normalization on import and restoration on export.
  - Dual-endpoint sorter Euler pitch/yaw/tilt round-tripping and automatic slot snapping.
  - Two-phase post-connection restoration for Splitter priorities/filters and Logistics Station output port bindings.
  - Full preservation of 128-int Traffic Monitor parameters, Depot/BattleBase cell filters & partitions, Turret priorities/groups, and HoloBeacon UTF-8 `content`.
