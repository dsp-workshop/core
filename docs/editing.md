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

`draft.buildings.reverse` reverses cargo flow in place without changing stable `buildingId`s or world positions:

- For a belt, it reverses the owning main belt chain in place, keeping signals, attached sorters with cargo tick offsets, spatial addons, closed loops, and side-branch T-merges intact. Horizontal `yaw` is recomputed and bank `tilt` is negated. Endpoint facility ports flip to match native DSP bidirectional port rules (detaching only on junction conflicts), and external downstream merges on side branches are detached.
- For a sorter, it swaps `input <-> output` in place and rotates both endpoint quaternions 180° around local up to preserve pitch, `±90°` roll tilt, and skew invariants. `itemId`, `filterId`, and the swapped belt/slot bindings and offsets are kept.

If the callback throws at any point, every addition, removal, connection, reversal, stack, setting edit, and ID allocation is undone in LIFO order. Any draft handles created during the aborted transaction are invalidated.

`BuildingDraftCollection extends BuildingCollection`, so read-only helpers typed against `BuildingCollection` accept `factory.buildings`, `view.buildings`, and `draft.buildings` interchangeably.

Session guards prevent re-entrant or stale access:

- `editFactory` is strictly synchronous; returning a promise or mutating asynchronously after the callback returns is not supported.
- Before removing a building with `draft.buildings.remove()`, disconnect all links (`draft.buildings.disconnectAll(b)`) and unstack both `b` and `b.stackTop` if present; otherwise `remove()` throws `FactoryError("INVALID_STATE")`.
- Calling `editFactory`, `diagnoseFactory`, `diagnoseMerge`, `encodeFactory`, `cloneFactory`, `factoryToBlueprint`, or `history.undo()`/`redo()` while an `editFactory` session is open on the same factory throws `FactoryError("EDIT_ACTIVE")`.
- After `editFactory` returns or throws, `*Draft` handles become read-only for identity checks and mutating through `FactoryDraft`, `BuildingDraftCollection`, or `*Draft` throws `FactoryError("DRAFT_CLOSED")`.

## 3. Planetary Module Merging (`draft.merge`)

`draft.merge(source, options?: FactoryMergeOptions)` copies all buildings, settings, internal connections, and internal stacks from `source` (`Factory` or `FactoryView`) into the target draft using planetary placement (`origin` defaults to `{ x: 0, y: 0, z: 0 }`, `anchor` defaults to `{ x: 0, y: 0, z: 0 }`, `yaw` defaults to `0`). Placement applies cross-latitude longitude pitch rescaling, `[0, 1000)` longitude wraparound, and automatic slot-sorter re-snapping. It returns `FactoryMergeResult` (`{ buildings: ReadonlyMap<number, AnyBuildingDraft> }`). Self-merge (`draft.merge(factory)` or `draft.merge(filterFactory(factory, ...))`) is also supported for in-canvas copy/paste; source data is snapshotted upfront before mutating the target store.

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
