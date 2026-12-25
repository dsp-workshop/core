/**
 * Attached O(Δ) undo/redo history tracker (`FactoryHistory`) for a root `Factory`.
 *
 * Design & invariants:
 * - Passive commit subscription (`subscribeCommit`): Records every non-empty committed edit
 *   as an incremental inverse `FactoryPatch`. When a new edit commits while `cursor < entries.length`,
 *   the stale redo tail is truncated immediately.
 * - Symmetric patch swapping on undo/redo: Each history slot stores a single `FactoryPatch`.
 *   Calling `undo()` applies `entries[cursor - 1].patch` and replaces it with the returned
 *   symmetric redo patch; calling `redo()` swaps it back. This halves memory usage compared to
 *   storing separate forward/reverse diffs.
 * - Divergence detection (`outOfSync` + `expectedStateVersion`): If an external `replay`
 *   (e.g., a second `FactoryHistory` instance bound to the same `Factory`) mutates the store
 *   out of band, subsequent `undo()` / `redo()` fail loudly with `INVALID_STATE` instead of
 *   silently corrupting the factory.
 * - Bounded memory retention: Enforces optional `maxSteps` and `maxBytes` budgets by evicting
 *   the oldest entries first (always retaining at least the newest single step when `maxBytes`
 *   is smaller than one large transaction).
 */
import type { Factory, FactoryHistory, HistoryOptions, HistoryStep } from "../contracts.js";
import { applyPatch, type FactoryPatch } from "../engine/edit-patch.js";
import { FactoryError, FactoryErrorCode } from "../engine/error.js";
import { subscribeCommit } from "../engine/factory-store.js";
import { requireFactoryStore } from "../facade/registry.js";

interface HistoryEntry {
  step: HistoryStep;
  patch: FactoryPatch;
}

const EMPTY_STEPS: readonly HistoryStep[] = Object.freeze([]);

function validateOptionalPositiveInt(value: unknown, name: string): number | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1) {
    throw new FactoryError(
      FactoryErrorCode.INVALID_ARGUMENT,
      `${name} must be a positive integer when provided.`,
    );
  }
  return value;
}

/**
 * Attaches a new undo/redo {@link FactoryHistory} tracker to `factory`.
 *
 * Every subsequent committed `editFactory` session on `factory` is recorded automatically.
 *
 * @param factory - Target factory to track.
 * @param options - Optional retention limits (`maxSteps`, `maxBytes`).
 * @throws {@link FactoryError} (`INVALID_ARGUMENT`) if `maxSteps` or `maxBytes` is not a positive integer.
 */
export function createHistory(factory: Factory, options?: HistoryOptions): FactoryHistory {
  const store = requireFactoryStore(factory);
  if (options !== undefined && (options === null || typeof options !== "object")) {
    throw new FactoryError(FactoryErrorCode.INVALID_ARGUMENT, "HistoryOptions must be an object.");
  }
  const maxSteps = validateOptionalPositiveInt(options?.maxSteps, "options.maxSteps");
  const maxBytes = validateOptionalPositiveInt(options?.maxBytes, "options.maxBytes");

  const entries: HistoryEntry[] = [];
  // Logical queue start; evicted front slots are cleared to `undefined` so GC can reclaim patches in O(1).
  let head = 0;
  let cursor = 0;
  let nextStepId = 1;
  let totalBytes = 0;
  let disposed = false;
  // Latches on external replay or unexpected `stateVersion` jump until `clear()` or `dispose()`.
  let outOfSync = false;
  let applyingOwnPatch = false;
  let expectedStateVersion = store.stateVersion;
  let stepsSnapshot: readonly HistoryStep[] | null = EMPTY_STEPS;

  const entryCount = (): number => entries.length - head;

  const compactQueue = (): void => {
    if (head === 0) return;
    const len = entries.length - head;
    for (let i = 0; i < len; i += 1) {
      entries[i] = entries[head + i]!;
    }
    entries.length = len;
    head = 0;
  };

  const getStepsSnapshot = (): readonly HistoryStep[] => {
    if (stepsSnapshot !== null) {
      return stepsSnapshot;
    }
    const len = entryCount();
    if (len === 0) {
      stepsSnapshot = EMPTY_STEPS;
      return EMPTY_STEPS;
    }
    const list = new Array<HistoryStep>(len);
    for (let i = 0; i < len; i += 1) {
      list[i] = entries[head + i]!.step;
    }
    stepsSnapshot = Object.freeze(list);
    return stepsSnapshot;
  };

  const unsubscribe = subscribeCommit(store, (rawPatch, origin) => {
    if (disposed) {
      return;
    }
    if (origin === "replay") {
      if (!applyingOwnPatch && entryCount() > 0) {
        outOfSync = true;
      }
      return;
    }
    if (entryCount() > 0 && store.stateVersion !== expectedStateVersion + 1) {
      outOfSync = true;
    }
    expectedStateVersion = store.stateVersion;
    const patch = rawPatch as FactoryPatch;
    const len = entryCount();
    if (cursor < len) {
      const end = entries.length;
      for (let i = head + cursor; i < end; i += 1) {
        totalBytes -= entries[i]!.step.byteLength;
      }
      entries.length = head + cursor;
    }

    const step: HistoryStep = Object.freeze({
      id: nextStepId++,
      byteLength: patch.byteLength,
    });
    entries.push({ step, patch });
    totalBytes += step.byteLength;
    cursor = entryCount();

    const evictForBudget = (allowTailRedoEviction: boolean): void => {
      while (
        (maxSteps !== undefined && entryCount() > maxSteps) ||
        (maxBytes !== undefined && entryCount() > 1 && totalBytes > maxBytes)
      ) {
        // Evict the oldest undo entry when `cursor > 0`; when `cursor === 0` only redo tail remains.
        if (allowTailRedoEviction && cursor === 0) {
          const evicted = entries.pop()!;
          totalBytes -= evicted.step.byteLength;
        } else {
          const evicted = entries[head]!;
          entries[head] = undefined as unknown as HistoryEntry;
          head += 1;
          totalBytes -= evicted.step.byteLength;
          if (cursor > 0) {
            cursor -= 1;
          }
        }
      }
      if (head >= 64 && head * 2 >= entries.length) {
        compactQueue();
      }
    };

    evictForBudget(false);

    stepsSnapshot = null;
  });

  const history: FactoryHistory = {
    get factory(): Factory {
      return factory;
    },
    // Intentionally reflect cursor position even when `outOfSync` so concurrent multi-history
    // misuse fails loudly with `INVALID_STATE` on `undo()`/`redo()` instead of silently disabling.
    get canUndo(): boolean {
      return !disposed && cursor > 0;
    },
    get canRedo(): boolean {
      return !disposed && cursor < entryCount();
    },
    get steps(): readonly HistoryStep[] {
      return getStepsSnapshot();
    },
    get cursor(): number {
      return cursor;
    },
    get byteLength(): number {
      return totalBytes;
    },
    get disposed(): boolean {
      return disposed;
    },

    undo(): boolean {
      if (disposed) {
        throw new FactoryError(
          FactoryErrorCode.INVALID_STATE,
          "Cannot undo on a disposed FactoryHistory.",
        );
      }
      if (store.activeEdit !== null) {
        throw new FactoryError(
          FactoryErrorCode.EDIT_ACTIVE,
          "Cannot undo while an editFactory session is active.",
        );
      }
      if (cursor === 0) {
        return false;
      }
      if (outOfSync || store.stateVersion !== expectedStateVersion) {
        throw new FactoryError(
          FactoryErrorCode.INVALID_STATE,
          "FactoryHistory is out of sync with the factory state.",
        );
      }
      const entry = entries[head + cursor - 1]!;
      applyingOwnPatch = true;
      try {
        // Skip `applyPatch`'s version check because `FactoryHistory` guards sync via `expectedStateVersion`.
        const redoPatch = applyPatch(store, entry.patch, undefined, true);
        totalBytes += redoPatch.byteLength - entry.step.byteLength;
        entry.patch = redoPatch;
        entry.step = Object.freeze({
          id: entry.step.id,
          byteLength: redoPatch.byteLength,
        });
        cursor -= 1;
        // Re-check `maxBytes` because the swapped reverse patch can be larger than the applied patch.
        while (maxBytes !== undefined && entryCount() > 1 && totalBytes > maxBytes) {
          if (cursor > 0) {
            const evicted = entries[head]!;
            entries[head] = undefined as unknown as HistoryEntry;
            head += 1;
            totalBytes -= evicted.step.byteLength;
            cursor -= 1;
          } else {
            const evicted = entries.pop()!;
            totalBytes -= evicted.step.byteLength;
          }
        }
        if (head >= 64 && head * 2 >= entries.length) {
          compactQueue();
        }
        expectedStateVersion = store.stateVersion;
        stepsSnapshot = null;
        return true;
      } finally {
        applyingOwnPatch = false;
      }
    },

    redo(): boolean {
      if (disposed) {
        throw new FactoryError(
          FactoryErrorCode.INVALID_STATE,
          "Cannot redo on a disposed FactoryHistory.",
        );
      }
      if (store.activeEdit !== null) {
        throw new FactoryError(
          FactoryErrorCode.EDIT_ACTIVE,
          "Cannot redo while an editFactory session is active.",
        );
      }
      if (cursor >= entryCount()) {
        return false;
      }
      if (outOfSync || store.stateVersion !== expectedStateVersion) {
        throw new FactoryError(
          FactoryErrorCode.INVALID_STATE,
          "FactoryHistory is out of sync with the factory state.",
        );
      }
      const entry = entries[head + cursor]!;
      applyingOwnPatch = true;
      try {
        // Skip `applyPatch`'s version check because `FactoryHistory` guards sync via `expectedStateVersion`.
        const undoPatch = applyPatch(store, entry.patch, undefined, true);
        totalBytes += undoPatch.byteLength - entry.step.byteLength;
        entry.patch = undoPatch;
        entry.step = Object.freeze({
          id: entry.step.id,
          byteLength: undoPatch.byteLength,
        });
        cursor += 1;
        // Re-check `maxBytes` because the swapped reverse patch can be larger than the applied patch.
        while (maxBytes !== undefined && entryCount() > 1 && totalBytes > maxBytes) {
          if (cursor > 0) {
            const evicted = entries[head]!;
            entries[head] = undefined as unknown as HistoryEntry;
            head += 1;
            totalBytes -= evicted.step.byteLength;
            cursor -= 1;
          } else {
            const evicted = entries.pop()!;
            totalBytes -= evicted.step.byteLength;
          }
        }
        if (head >= 64 && head * 2 >= entries.length) {
          compactQueue();
        }
        expectedStateVersion = store.stateVersion;
        stepsSnapshot = null;
        return true;
      } finally {
        applyingOwnPatch = false;
      }
    },

    clear(): void {
      if (disposed) {
        throw new FactoryError(
          FactoryErrorCode.INVALID_STATE,
          "Cannot clear a disposed FactoryHistory.",
        );
      }
      entries.length = 0;
      head = 0;
      cursor = 0;
      totalBytes = 0;
      outOfSync = false;
      expectedStateVersion = store.stateVersion;
      stepsSnapshot = EMPTY_STEPS;
    },

    dispose(): void {
      if (disposed) {
        return;
      }
      disposed = true;
      unsubscribe();
      entries.length = 0;
      head = 0;
      cursor = 0;
      totalBytes = 0;
      stepsSnapshot = EMPTY_STEPS;
    },
  };

  Object.freeze(history);
  return history;
}
