# Editing

English | [简体中文](./editing.zh-CN.md)

This guide covers `@dspws/core`'s read/write micro-kernel: `createFactory`, `editFactory`, `draft.buildings.*`, `draft.merge`, LIFO rollback, and session guards.

## 1. Read-Only Handles & Domain Collections

A `Factory` exposes strictly read-only domain collections:

- `factory.buildings` (`FactoryBuildingCollection`):
  - `.size`: active building count in `O(1)`.
  - `.get(id)`: `O(1)` lookup returning a lightweight read-only `AnyBuilding` handle (or `undefined`).
  - `.has(id)`: `O(1)` membership test without allocating a handle.
  - `[Symbol.iterator]()`: iterates active handles in dense slot order (`for (const b of factory.buildings)`).
  - `.columns`: zero-copy `BuildingColumns` SoA typed arrays (see [Columns](./columns.md)).

Handles are bound to a stable integer `id`. After removal or transaction rollback, `handle.isRemoved` becomes `true`, while `id` and `kind` stay readable; accessing any other property throws `FactoryError("BUILDING_REMOVED")`.

## 2. Atomic Transactions (`editFactory`)

All mutations happen synchronously inside `editFactory(factory, draft => ...)`:

```ts
import { createFactory, editFactory, ItemId, RecipeId } from "@dspws/core";

const factory = createFactory();

const smelterId = editFactory(factory, (draft) => {
  const b0 = draft.buildings.add({ itemId: ItemId.ConveyorBeltMkI, position: { x: 0, y: 0, z: 0 } });
  const b1 = draft.buildings.add({ itemId: ItemId.ConveyorBeltMkI, position: { x: 0, y: 1, z: 0 } });
  draft.buildings.connect(b0, b1);

  const smelter = draft.buildings.add({ itemId: ItemId.ArcSmelter, position: { x: 3, y: 0, z: 0 } });
  smelter.recipeId = RecipeId.IronIngot;
  smelter.forceAcceleration = true;
  return smelter.id;
});
```

- **In-place cargo reversal (`draft.buildings.reverse`)**: Reverses cargo flow without changing stable `buildingId`s or world positions:
  - `draft.buildings.reverse(belt)`: reverses the entire owning main belt chain in place (preserving signals, attached sorters with cargo tick offsets, spatial addons, closed loops, and side-branch T-merges), recomputing horizontal `yaw`, negating bank `tilt`, flipping endpoint facility ports (aligned with native DSP bidirectional ports, detaching only on junction conflicts), and detaching external downstream merges on side branches.
  - `draft.buildings.reverse(sorter)`: swaps `input <-> output` in place (rotating both endpoint quaternions 180° around local up to preserve pitch, `±90°` roll tilt, and skew invariants) while keeping `itemId`, `filterId`, and swapped belt/slot bindings with offsets.
- **Atomic LIFO rollback**: If the callback throws at any point, every addition, removal, connection, reversal, stack, setting edit, and ID allocation is undone in reverse order, and any draft handles created during the aborted transaction are invalidated.
- **`BuildingDraftCollection extends BuildingCollection`**: Read-only helpers typed against `BuildingCollection` accept `factory.buildings`, `view.buildings`, and `draft.buildings` interchangeably.
- **Session guards**:
  - Calling `editFactory`, `diagnoseFactory`, `diagnoseMerge`, `encodeFactory`, `cloneFactory`, `factoryToBlueprint`, or `history.undo()`/`redo()` while an `editFactory` session is open on the same factory throws `FactoryError("EDIT_ACTIVE")`.
  - Calling mutators on a `FactoryDraft`, `BuildingDraftCollection`, or `*Draft` handle after `editFactory` returns throws `FactoryError("DRAFT_CLOSED")`.

## 3. Rigid-Body Module Merging (`draft.merge`)

`draft.merge(source, options?: FactoryMergeOptions)` copies all buildings, settings, internal connections, and internal stacks from `source` (`Factory` or `FactoryView`) into the target draft with optional `{ origin, anchor, yaw }` placement, returning `FactoryMergeResult` (`{ buildings: ReadonlyMap<number, AnyBuildingDraft> }`). Self-merge (`draft.merge(factory)` or `draft.merge(filterFactory(factory, ...))`) is also officially supported for in-canvas copy/paste—source data is snapshotted upfront before mutating the target store:

```ts
editFactory(target, (draft) => {
  const { buildings: idMap } = draft.merge(moduleView, {
    origin: { x: 0, y: 0, z: 0 },
    anchor: { x: 20, y: 0, z: 0 },
    yaw: 90,
  });

  // Wire newly created seam belts to existing target belts in the same transaction
  const targetBelt = draft.buildings.get(existingBeltId);
  const incomingBelt = idMap.get(sourceEntryBeltId);
  if (targetBelt?.kind === "ConveyorBelt" && incomingBelt?.kind === "ConveyorBelt") {
    draft.buildings.connect(targetBelt, incomingBelt);
  }
});
```

Pass a filtered `FactoryView` from `filterFactory` (see [Views](./views.md)) to exclude reused seam belts before calling `diagnoseMerge` and `draft.merge`.
