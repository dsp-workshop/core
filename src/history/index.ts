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
 */
export function createHistory(factory: Factory, options?: HistoryOptions): FactoryHistory {
  const store = requireFactoryStore(factory);
  if (options !== undefined && (options === null || typeof options !== "object")) {
    throw new FactoryError(FactoryErrorCode.INVALID_ARGUMENT, "HistoryOptions must be an object.");
  }
  const maxSteps = validateOptionalPositiveInt(options?.maxSteps, "options.maxSteps");
  const maxBytes = validateOptionalPositiveInt(options?.maxBytes, "options.maxBytes");

  const entries: HistoryEntry[] = [];
  let cursor = 0;
  let nextStepId = 1;
  let totalBytes = 0;
  let disposed = false;
  let outOfSync = false;
  let applyingOwnPatch = false;
  let expectedStateVersion = store.stateVersion;
  let stepsSnapshot: readonly HistoryStep[] = EMPTY_STEPS;

  const rebuildStepsSnapshot = (): void => {
    if (entries.length === 0) {
      stepsSnapshot = EMPTY_STEPS;
      return;
    }
    const list = new Array<HistoryStep>(entries.length);
    for (let i = 0; i < entries.length; i += 1) {
      list[i] = entries[i]!.step;
    }
    stepsSnapshot = Object.freeze(list);
  };

  const unsubscribe = subscribeCommit(store, (rawPatch, origin) => {
    if (disposed) {
      return;
    }
    if (origin === "replay") {
      if (!applyingOwnPatch && entries.length > 0) {
        outOfSync = true;
      }
      return;
    }
    if (entries.length > 0 && store.stateVersion !== expectedStateVersion + 1) {
      outOfSync = true;
    }
    expectedStateVersion = store.stateVersion;
    const patch = rawPatch as FactoryPatch;
    if (cursor < entries.length) {
      for (let i = cursor; i < entries.length; i += 1) {
        totalBytes -= entries[i]!.step.byteLength;
      }
      entries.length = cursor;
    }

    const step: HistoryStep = Object.freeze({
      id: nextStepId++,
      byteLength: patch.byteLength,
    });
    entries.push({ step, patch });
    totalBytes += step.byteLength;
    cursor = entries.length;

    while (
      (maxSteps !== undefined && entries.length > maxSteps) ||
      (maxBytes !== undefined && entries.length > 1 && totalBytes > maxBytes)
    ) {
      const evicted = entries.shift();
      if (evicted === undefined) break;
      totalBytes -= evicted.step.byteLength;
      if (cursor > 0) {
        cursor -= 1;
      }
    }

    rebuildStepsSnapshot();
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
      return !disposed && cursor < entries.length;
    },
    get steps(): readonly HistoryStep[] {
      return stepsSnapshot;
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
      const entry = entries[cursor - 1]!;
      applyingOwnPatch = true;
      try {
        const redoPatch = applyPatch(store, entry.patch, undefined, true);
        totalBytes += redoPatch.byteLength - entry.step.byteLength;
        entry.patch = redoPatch;
        entry.step = Object.freeze({
          id: entry.step.id,
          byteLength: redoPatch.byteLength,
        });
        cursor -= 1;
        expectedStateVersion = store.stateVersion;
        rebuildStepsSnapshot();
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
      if (cursor >= entries.length) {
        return false;
      }
      if (outOfSync || store.stateVersion !== expectedStateVersion) {
        throw new FactoryError(
          FactoryErrorCode.INVALID_STATE,
          "FactoryHistory is out of sync with the factory state.",
        );
      }
      const entry = entries[cursor]!;
      applyingOwnPatch = true;
      try {
        const undoPatch = applyPatch(store, entry.patch, undefined, true);
        totalBytes += undoPatch.byteLength - entry.step.byteLength;
        entry.patch = undoPatch;
        entry.step = Object.freeze({
          id: entry.step.id,
          byteLength: undoPatch.byteLength,
        });
        cursor += 1;
        expectedStateVersion = store.stateVersion;
        rebuildStepsSnapshot();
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
      cursor = 0;
      totalBytes = 0;
      stepsSnapshot = EMPTY_STEPS;
    },
  };

  Object.freeze(history);
  return history;
}
