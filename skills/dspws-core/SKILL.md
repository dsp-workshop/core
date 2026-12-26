---
name: dspws-core
description: Use when building, editing, analyzing, diagnosing, snapshotting, or converting Dyson Sphere Program factories with @dspws/core.
---

# `@dspws/core` Agent Guide

`@dspws/core` is a pure ES2024 TypeScript factory micro-kernel supporting all 48 planetary `BuildingKind` types (60 buildable items), atomic transactions, zero-copy ROI views, 30 native placement diagnostics, `O(Δ)` undo/redo history, `"DSPW"` binary snapshots, and lossless single-area and multi-area DSP blueprint projection.

## Core Mental Model

- **Unified planetary coordinates**: `Vector3` stores `(x, y, z)` on DSP's `segment = 200` planet sphere (`R = 200.2 m`, `0.36°/row`). `x` is east-west equatorial angle grids (periodic modulo `1000`, where `1` equatorial cell = `GRID_METRES ≈ 1.2579 m` from `@dspws/catalog`), `y` is absolute north-south latitude rows in `[-250, +250]` (`0` at the equator), and `z` is vertical elevation in height layers (`1` layer = `LAYER_METRES = 4/3 m` from `@dspws/catalog`). Do not confuse this with `@dspws/catalog`'s Unity `Y-up` metre frame `(x = east m, y = height m, z = north m)`. `yaw` is in degrees clockwise from `+Y` North (`0°` = `+Y`, `90°` = `+X`); `Pose.rotation` is a unit quaternion in local `(east, north, up)` coordinates.
- **Read vs. Write separation**:
  - Read via `factory.buildings` (`FactoryBuildingCollection`, exposing `size`, `get(id)`, `has(id)`, iteration, and `columns`) or `view.buildings` (`BuildingCollection`, omitting `columns`).
  - Mutate only inside `editFactory(factory, (draft) => { ... })`, using `draft.buildings.{add,remove,connect,disconnect,disconnectAll,reverse,stack,unstack,get,has,size}` and `draft.merge(source, options)`. Self-merge (`draft.merge(factory)` or `draft.merge(filterFactory(factory, ...))`) is supported because the source is snapshotted upfront.
  - Ports on `HasPorts` buildings are physically bidirectional in `@dspws/core`; `draft.buildings.reverse(belt)` flips connected endpoint ports unless blocked by a junction conflict. `TrafficMonitor` draft setters clamp `offset` to `[-5, 5]`, `targetRate` to `7200`/min, and tiny positive `soundLength` values (`<= 0.0001 s` → `0`).
  - `BuildingDraftCollection extends BuildingCollection`, so read-only helpers typed against `BuildingCollection` accept `factory.buildings`, `view.buildings`, and `draft.buildings`.
- **Handle-bound resolvers**:
  - `belt.resolvePath()`, `belt.resolveMainInputBelt()`, `belt.resolveAttachedTrafficMonitors()`, `belt.resolveAttachedSprayCoaters()`, `belt.resolveAttachedTurrets()`
  - `powerNode.resolveConnectedPowerNodes()`, `powerSupplier.resolvePoweredBuildings()`, `powerConsumer.resolvePowerSuppliers()` (evaluated using spherical `z = 0` surface chord distance)
  - `miner.resolveMiningArea()`, `pump.resolveWaterIntakes()`, etc.

## Canonical Recipes

```ts
import {
  blueprintToFactory,
  createFactory,
  createHistory,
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
  // const { buildings: idMap } = draft.merge(otherView, { origin: { x: 0, y: 0, z: 0 }, anchor: { x: 10, y: 105, z: 0 }, yaw: 90 });
});

// Zero-copy SoA scan for renderers and bulk loops
const cols = factory.buildings.columns;
for (let slot = 0; slot < cols.count; slot += 1) {
  void cols.buildingId[slot], cols.posX[slot], cols.posY[slot], cols.posZ[slot];
}

// Diagnose at actual planetary coordinates (outside editFactory)
const issues = diagnoseFactory(factory);
const mergeIssues = diagnoseMerge(factory, factory, {
  origin: { x: 0, y: 0, z: 0 },
  anchor: { x: 10, y: 0, z: 0 },
  yaw: 0,
});
void history, issues, mergeIssues, filterFactory, blueprintToFactory, factoryToBlueprint;
```

## Critical Invariants & Pitfalls

1. **Never pass `draft` or call guarded APIs while `editFactory` is active**: Passing `draft` where a `Factory` or `FactoryView` is expected throws `FactoryError("INVALID_ARGUMENT")`. Calling `editFactory`, `history.undo()`, `history.redo()`, `diagnoseFactory`, `diagnoseMerge`, `encodeFactory`, `cloneFactory`, or `factoryToBlueprint` on the active factory (or a view of it) while `editFactory` is open throws `FactoryError("EDIT_ACTIVE")`.
2. **Disconnect and unstack before removing**: `draft.buildings.remove(id)` throws `INVALID_STATE` if connections or stacks remain. Call `draft.buildings.disconnectAll(b)` and `draft.buildings.unstack(b)` (and unstack `b.stackTop` if any) first.
3. **Never wrap building handles with `Object.create()` or object spread**: Handle methods validate private identity; passing a copied or prototype-wrapped handle throws `INVALID_ARGUMENT`.
4. **Use `factory.buildings.columns` for hot loops (single-pass lifetime)**: Avoid iterating `factory.buildings` when scanning 10k+ buildings, and never cache `.subarray()` slices or `cols.slotOf(id)` indices across `editFactory`, `undo`, or `redo` calls. Do not transfer `column.buffer` directly because backing buffers contain slack capacity; pass `(column.buffer, column.byteOffset, column.byteLength)` or copy with `column.slice()`. Check `cols.geometryRevision`, `cols.topologyRevision`, and `cols.revision` to skip rebuilds, noting that in-place tier changes (`itemId`) bump `revision` without bumping `geometryRevision`.
5. **Diagnostics & `diagnoseMerge` rules**:
   - `diagnoseFactory(factory)` takes a single `FactoryView` argument and checks all buildings at their actual `(x mod 1000, y ∈ [-250, +250], z)` coordinates.
   - `diagnoseMerge(target, source, options)` handles cross-latitude placement: single-band sources rescale local longitude pitch onto the destination band (with `0°/90°/180°/270°` rotation and slot-sorter re-snapping); multi-band sources enforce the 4 tropic rules (`BLUEPRINT_AREA_CROSS_TROPIC`, `BLUEPRINT_AREA_NOT_ENOUGH_SPACE`, `BLUEPRINT_NOT_ALIGN_TROPIC_ANCHOR`, `BLUEPRINT_WRONG_TROPIC_RATIO`), permitting 2-area ratio reuse only when the source's pole-side `areaSegments > 4` (polar-cap `areaSegments === 4` sources require exact segment equality). Pivoting around the same exact pole (`±250`) applies a rigid 3D spin around the polar axis.
   - `OUT_OF_LONGITUDE_BOUNDS`, `SLOT_OCCUPIED`, `EJECTOR_BLOCKED`, and the 4 `BLUEPRINT_*` codes are emitted only by `diagnoseMerge`. Exclude reused seam belts with `filterFactory(source, (id) => !seamSet.has(id))` before `diagnoseMerge` and `draft.merge` to avoid false `BELT_OVERLAP` or `COLLIDE` reports.
6. **`FactoryHistory` single-stack rule & cleanup**: Always call `history.dispose()` when discarding a `FactoryHistory`. Committing a new edit after `undo()` truncates the redo tail. Calling `clear()` drops retained steps and resyncs an out-of-sync tracker. Concurrent `FactoryHistory` instances on the same `Factory` with interleaved `undo()`/`redo()` are unsupported.
7. **Blueprint projection rules**: Single-area imports (`areas.length === 1`) use primary `localOffsetY` bounds with `0.2`-row contraction. Equatorial blueprints (`areaSegments === 200`) keep `stepX = 1` and prefer `shiftY = 0` inside `[-80, +80]` (shifting or centering only to preserve valid links or reduce overlap), while non-equatorial blueprints evaluate both northern and southern latitude bands with native `stepX` and `x mod 1000`. Multi-area blueprints reconstruct exact absolute planetary latitude rows from their `areaSegments` tropic sequence and split along native tropic boundaries on export. Raw vertical belt coordinates are preserved verbatim on import; micro-slope offsets are applied on export.

## Reference Docs

- Exact TypeScript contract: `spec/index.d.ts`
- Editing & merging: `docs/editing.md`
- Views & cloning: `docs/views.md`
- SoA columns: `docs/columns.md`
- Buildings & resolvers: `docs/buildings.md`
- Diagnostics & tropics: `docs/diagnostics.md`
- Undo/redo history: `docs/history.md`
- Binary snapshots: `docs/snapshots.md`
- Blueprint projection: `docs/blueprint.md`
- Error codes (`FactoryErrorCode`): `docs/errors.md`
