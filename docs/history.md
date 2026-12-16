# Incremental Undo / Redo History (`createHistory`)

English | [简体中文](./history.zh-CN.md)

`createHistory(factory, options?: HistoryOptions)` attaches a passive transaction observer to a `Factory` and records every committed `editFactory` session as a compact `O(Δ)` incremental patch.

## Usage

```ts
import { createFactory, createHistory, editFactory, ItemId } from "@dspws/core";

const factory = createFactory();
const history = createHistory(factory, {
  maxSteps: 200,
  maxBytes: 64 * 1024 * 1024, // 64 MiB soft budget
});

editFactory(factory, (draft) => {
  draft.buildings.add({ itemId: ItemId.TeslaTower, position: { x: 0, y: 0, z: 0 } });
});

console.log(history.canUndo, history.undoSteps.length); // true, 1
history.undo(); // reverts in O(delta)
history.redo(); // replays in O(delta)

history.clear();   // drops recorded stacks while staying attached
history.dispose(); // detaches observer permanently
```

## Design Invariants

- **Symmetric in-place replay**: Calling `undo()` applies the recorded inverse patch directly to the underlying `FactoryStore` and swaps the forward/reverse patch into the redo stack without re-allocating the factory.
- **No-op commits**: An `editFactory` callback that makes zero effective state changes does not push an empty step.
- **Aborted transactions**: Thrown callbacks roll back automatically and are never recorded in history.
- **Memory eviction**: When `maxSteps` or the soft `maxBytes` budget is exceeded, the oldest steps are evicted from the bottom of the undo stack.
- **Divergence & lifecycle protection**:
  - Attaching `history.undo()` / `history.redo()` validates that the factory's internal state version matches the tracker's expected version; external unrecorded mutations or calling methods after `dispose()` throw `FactoryError("INVALID_STATE")`.
  - Calling `undo()` or `redo()` while an `editFactory` session is open throws `FactoryError("EDIT_ACTIVE")`.
- **Always call `dispose()`** when discarding a history instance attached to a long-lived `Factory` so the store's listener reference can be garbage-collected.
