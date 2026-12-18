---
name: dspws-core
description: Use when building, editing, analyzing, diagnosing, snapshotting, or converting Dyson Sphere Program factories with @dspws/core.
---

# `@dspws/core` Agent Guide

`@dspws/core` is a pure ES2024 TypeScript factory micro-kernel supporting all 48 planetary `BuildingKind` types (60 buildable items), atomic transactions, zero-copy ROI views, 26 native placement diagnostics, `O(Δ)` undo/redo history, `"DSPW"` binary snapshots, and lossless DSP blueprint projection.

## Core Mental Model

- **Read vs. Write separation**:
  - Read via `factory.buildings` (`size`, `get(id)`, `has(id)`, `for (const b of factory.buildings)`, and `factory.buildings.columns`).
  - Mutate **only** inside `editFactory(factory, (draft) => { ... })`, using `draft.buildings.{add,remove,connect,disconnect,disconnectAll,reverse,stack,unstack,get,has,size}` and `draft.merge(source, options)`.
  - `BuildingDraftCollection extends BuildingCollection`, so read-only helpers typed against `BuildingCollection` work with `factory.buildings`, `view.buildings`, and `draft.buildings`.
- **All building-domain resolvers live on handles**:
  - `belt.resolvePath()`, `belt.resolveMainInputBelt()`, `belt.resolveAttachedTrafficMonitors()`, `belt.resolveAttachedSprayCoaters()`, `belt.resolveAttachedTurrets()`
  - `powerNode.resolveConnectedPowerNodes()`, `powerSupplier.resolvePoweredBuildings()`, `powerConsumer.resolvePowerSuppliers()`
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

1. **Never pass `draft` or call `diagnoseFactory` / `encodeFactory` / `history.undo()` inside `editFactory`**: Doing so throws `FactoryError("EDIT_ACTIVE")`. Finish `editFactory` first, then run diagnostics or serialization.
2. **Disconnect & unstack before removing**: `draft.buildings.remove(id)` throws `INVALID_STATE` if connections or stacks remain. Call `draft.buildings.disconnectAll(b)` and `draft.buildings.unstack(b)` (and unstack `b.stackTop` if any) first.
3. **Never wrap building handles with `Object.create()` or object spread**: Handle methods validate private brand/WeakMap identity; passing a copied or prototype-wrapped handle throws `INVALID_ARGUMENT`.
4. **Use `factory.buildings.columns` for hot loops**: Avoid iterating `factory.buildings` when you only need coordinates/itemIds/recipes on 10k+ buildings; check `cols.geometryRevision` / `cols.topologyRevision` / `cols.revision` to skip redundant rebuilds.
5. **Exclude seam belts before `diagnoseMerge` / `draft.merge`**: Use `filterFactory(source, (id) => !seamSet.has(id))` so reused belts do not trigger false `BELT_OVERLAP` / `COLLIDE` diagnostics.
6. **Always `history.dispose()`** when discarding a `FactoryHistory` on a long-lived factory.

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
