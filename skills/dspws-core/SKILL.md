---
name: dspws-core
description: Use when building, editing, analyzing, diagnosing, snapshotting, or converting Dyson Sphere Program factories with @dspws/core.
---

# `@dspws/core` Agent Guide

`@dspws/core` is a pure ES2024 TypeScript factory micro-kernel supporting all 48 planetary `BuildingKind` types (60 buildable items), atomic transactions, zero-copy ROI views, 26 native placement diagnostics, `O(Δ)` undo/redo history, `"DSPW"` binary snapshots, and lossless DSP blueprint projection.

## Core Mental Model

- **Coordinate & angle conventions**: `Vector3` uses `(x = east grid cells, y = north grid cells, z = vertical height layers)` (`1` equatorial cell = `GRID_METRES ≈ 1.2579 m`, `1` layer = `LAYER_METRES = 4/3 m`—do not confuse with `@dspws/catalog`'s Unity `Y-up` metre frame `(x = east m, y = height m, z = north m)`). `yaw` is in degrees clockwise from `+Y` North (`0°` = `+Y`, `90°` = `+X`); `Pose.rotation` is a unit quaternion in local `(east, north, up)` coordinates.
- **Read vs. Write separation**:
  - Read via `factory.buildings` (`FactoryBuildingCollection`, exposing `size`, `get(id)`, `has(id)`, iteration, and `columns`) or `view.buildings` (`BuildingCollection`, omitting `columns`).
  - Mutate **only** inside `editFactory(factory, (draft) => { ... })`, using `draft.buildings.{add,remove,connect,disconnect,disconnectAll,reverse,stack,unstack,get,has,size}` and `draft.merge(source, options)`. Self-merge (`draft.merge(factory)` or `draft.merge(filterFactory(factory, ...))`) is supported (source is snapshotted upfront).
  - Ports on `HasPorts` buildings are bidirectional; `draft.buildings.reverse(belt)` flips connected endpoint ports unless blocked by a junction conflict. `TrafficMonitor` draft setters silently clamp `offset` (`[-5, 5]`), `targetRate` (up to `7200`/min), and tiny positive `soundLength` (`<= 0.0001 s` → `0`).
  - `BuildingDraftCollection extends BuildingCollection`, so read-only helpers typed against `BuildingCollection` work with `factory.buildings`, `view.buildings`, and `draft.buildings`.
- **All building-domain resolvers live on handles**:
  - `belt.resolvePath()`, `belt.resolveMainInputBelt()`, `belt.resolveAttachedTrafficMonitors()`, `belt.resolveAttachedSprayCoaters()`, `belt.resolveAttachedTurrets()`
  - `powerNode.resolveConnectedPowerNodes()`, `powerSupplier.resolvePoweredBuildings()`, `powerConsumer.resolvePowerSuppliers()` (all evaluated using 2D horizontal planar XY distance, ignoring Z elevation)
  - `miner.resolveMiningArea()`, `pump.resolveWaterIntakes()`, etc.

## Canonical Recipes

```ts
import {
  blueprintToFactory,
  createFactory,
  createHistory,
  DiagnosticLatitudeMode,
  diagnoseFactory,
  diagnoseMerge,
  editFactory,
  factoryToBlueprint,
  filterFactory,
  ItemId,
  RecipeId,
} from "@dspws/core";

const factory = createFactory();
const history = createHistory(factory, { maxSteps: 200 });

editFactory(factory, (draft) => {
  const b0 = draft.buildings.add({ itemId: ItemId.ConveyorBeltMkI, position: { x: 0, y: 0, z: 0 } });
  const b1 = draft.buildings.add({ itemId: ItemId.ConveyorBeltMkI, position: { x: 0, y: 1, z: 0 } });
  draft.buildings.connect(b0, b1);

  const smelter = draft.buildings.add({ itemId: ItemId.ArcSmelter, position: { x: 3, y: 0, z: 0 } });
  smelter.recipeId = RecipeId.IronIngot;

  // Merge returns FactoryMergeResult: { buildings: ReadonlyMap<number, AnyBuildingDraft> }
  // const { buildings: idMap } = draft.merge(otherView, { anchor: { x: 10, y: 0, z: 0 }, yaw: 90 });
});

// Zero-copy SoA scan (preferred for renderers & bulk loops)
const cols = factory.buildings.columns;
for (let slot = 0; slot < cols.count; slot += 1) {
  void cols.buildingId[slot], cols.posX[slot], cols.posY[slot], cols.posZ[slot];
}

// Diagnostics (outside editFactory! Supports continuous 0..90 maxLatitude centered at y = 0 & Dynamic/Narrowest mode)
const issues = diagnoseFactory(factory, {
  maxLatitude: 45,
  latitudeMode: DiagnosticLatitudeMode.Dynamic,
});
void history, issues, diagnoseMerge, filterFactory, blueprintToFactory, factoryToBlueprint;
```

## Critical Invariants & Pitfalls

1. **Never pass `draft` or call guarded APIs while `editFactory` is active**: Passing `draft` where a `Factory` / `FactoryView` is expected throws `FactoryError("INVALID_ARGUMENT")`. Calling `editFactory`, `history.undo()`, `history.redo()`, `diagnoseFactory`, `diagnoseMerge`, `encodeFactory`, `cloneFactory`, or `factoryToBlueprint` on the active factory (or a view of it) while `editFactory` is open throws `FactoryError("EDIT_ACTIVE")`.
2. **Disconnect & unstack before removing**: `draft.buildings.remove(id)` throws `INVALID_STATE` if connections or stacks remain. Call `draft.buildings.disconnectAll(b)` and `draft.buildings.unstack(b)` (and unstack `b.stackTop` if any) first.
3. **Never wrap building handles with `Object.create()` or object spread**: Handle methods validate private brand/WeakMap identity; passing a copied or prototype-wrapped handle throws `INVALID_ARGUMENT`.
4. **Use `factory.buildings.columns` for hot loops (single-pass lifetime)**: Avoid iterating `factory.buildings` when scanning 10k+ buildings, and never cache `.subarray()` column slices or `cols.slotOf(id)` indices across `editFactory`, `undo`, or `redo` calls (buffer growth reallocates `ArrayBuffer`s and swap-remove compacts trailing slots). Check `cols.geometryRevision` / `cols.topologyRevision` / `cols.revision` to skip rebuilds, noting that in-place tier changes (`itemId`) bump `revision` without bumping `geometryRevision`.
5. **Diagnostics & `diagnoseMerge` invariants**:
   - `DiagnoseOptions` validates strictly: non-finite `maxLatitude` throws `INVALID_ARGUMENT`, values outside `[0, 90]` throw `OUT_OF_RANGE`, and unknown `latitudeMode` throws `INVALID_ARGUMENT` even when `maxLatitude` is `0`/omitted.
   - `OUT_OF_LATITUDE_BOUNDS` and `OUT_OF_LONGITUDE_BOUNDS` each emit a single aggregated diagnostic listing all offending building refs.
   - `diagnoseMerge` checks post-transform latitude/longitude bounds, evaluates rotated `Dynamic` mode source checks accurately, and reports `SLOT_OCCUPIED` on free sorter slots overlapping incoming facility slots. Exclude reused seam belts via `filterFactory(source, (id) => !seamSet.has(id))` before `diagnoseMerge` / `draft.merge` to avoid false `BELT_OVERLAP` / `COLLIDE` diagnostics.
6. **`FactoryHistory` single-stack rule & cleanup**: Always `history.dispose()` when discarding a `FactoryHistory`. Concurrent `FactoryHistory` instances on the same `Factory` with interleaved `undo()`/`redo()` are unsupported; on out-of-band mutation, `canUndo`/`canRedo` still reflect cursor position so `undo()`/`redo()` fail loudly with `FactoryError("INVALID_STATE")`.
7. **`factoryToBlueprint` coordinate rebasing & span limit**: `factoryToBlueprint` always shifts non-empty factories by `floor(minX)` / `floor(minY)` so minimum coordinates land in `[0, 1)` (including all-positive layouts), and throws `FactoryError("INVALID_BLUEPRINT")` if X or Y span exceeds `32767` (`INT16_MAX`).

## Reference Docs

- Exact TypeScript contract: `spec/index.d.ts`
- Editing & merging: `docs/editing.md`
- Views & cloning: `docs/views.md`
- SoA columns: `docs/columns.md`
- Buildings & resolvers: `docs/buildings.md`
- Diagnostics & latitude: `docs/diagnostics.md`
- Undo/redo history: `docs/history.md`
- Binary snapshots: `docs/snapshots.md`
- Blueprint projection: `docs/blueprint.md`
- Error codes (`FactoryErrorCode`): `docs/errors.md`
