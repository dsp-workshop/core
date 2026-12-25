/**
 * Ownership registries and lifecycle assertions shared across `@dspws/core` facades.
 *
 * Kept intentionally tiny and side-effect free so read-only, snapshot, blueprint, and history
 * entry points can look up stores and view bindings without pulling in mutable draft handlers.
 */
import type { AnyBuilding, Factory } from "../contracts.js";
import { FactoryError, FactoryErrorCode } from "../engine/error.js";
import type { FactoryStore } from "../engine/factory-store.js";
import type { FactoryViewBinding } from "../engine/view.js";

/** Maps public root `Factory` instances (excluding filtered `FactoryView`s) to their backing `FactoryStore`. */
export const ROOT_FACTORY_STORE = new WeakMap<Factory, FactoryStore>();

/** Maps public root `Factory` instances (excluding filtered `FactoryView`s) to their root `FactoryViewBinding`. */
export const ROOT_FACTORY_VIEW = new WeakMap<Factory, FactoryViewBinding>();

/**
 * Caches read-only building handles per `FactoryViewBinding` to preserve view-scoped traversal.
 * Entries are pruned by `facade/read.ts` on commit/replay and by `facade/draft.ts` on rollback.
 */
export const VIEW_READ_HANDLE_CACHE = new WeakMap<FactoryViewBinding, Map<number, AnyBuilding>>();

/** Returns the internal {@link FactoryStore} bound to a public {@link Factory} handle. */
export function requireFactoryStore(factory: Factory): FactoryStore {
  if (factory === null || typeof factory !== "object") {
    throw new FactoryError(FactoryErrorCode.INVALID_ARGUMENT, "Expected a valid Factory instance.");
  }
  const store = ROOT_FACTORY_STORE.get(factory);
  if (store === undefined) {
    throw new FactoryError(FactoryErrorCode.INVALID_ARGUMENT, "Expected a valid Factory instance.");
  }
  return store;
}

/** Ensures no `editFactory()` transaction is currently active on `store`. */
export function assertNotEditing(store: FactoryStore, apiName: string): void {
  if (store.activeEdit !== null) {
    throw new FactoryError(
      FactoryErrorCode.EDIT_ACTIVE,
      `Cannot call ${apiName}() while an editFactory() transaction is active on this factory.`,
    );
  }
}
