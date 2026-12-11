import type { Building, FactoryView } from "../contracts.js";
import { FactoryError, FactoryErrorCode } from "./error.js";
import { type FactoryStore, slotOf } from "./factory-store.js";

/** Internal ROI binding linking a {@link FactoryView} to its underlying {@link FactoryStore}. */
export interface FactoryViewBinding {
  readonly store: FactoryStore;
  readonly isFiltered: boolean;
  readonly allowedIds: ReadonlySet<number> | null;
  readonly predicate: ((buildingId: number) => boolean) | null;
  includesId(id: number): boolean;
  includesSlot(slot: number): boolean;
  collectSlots(): number[];
  collectIds(): number[];
}

const VIEW_BINDINGS = new WeakMap<FactoryView, FactoryViewBinding>();

/** Associates `view` with its internal {@link FactoryViewBinding}. */
export function registerFactoryViewBinding(view: FactoryView, binding: FactoryViewBinding): void {
  VIEW_BINDINGS.set(view, binding);
}

/** Retrieves and validates the internal {@link FactoryViewBinding} for `view`. */
export function requireFactoryViewBinding(view: FactoryView, name = "factory"): FactoryViewBinding {
  if (view === null || typeof view !== "object") {
    throw new FactoryError(
      FactoryErrorCode.INVALID_ARGUMENT,
      `${name} must be a Factory or FactoryView object.`,
    );
  }
  const binding = VIEW_BINDINGS.get(view);
  if (binding === undefined) {
    throw new FactoryError(
      FactoryErrorCode.INVALID_ARGUMENT,
      `${name} is not a recognized Factory or FactoryView instance.`,
    );
  }
  return binding;
}

/** Creates an unfiltered root {@link FactoryViewBinding} wrapping `store`. */
export function createRootViewBinding(store: FactoryStore): FactoryViewBinding {
  return {
    store,
    isFiltered: false,
    allowedIds: null,
    predicate: null,
    includesId(id: number): boolean {
      return slotOf(store, id) >= 0;
    },
    includesSlot(slot: number): boolean {
      return slot >= 0 && slot < store.count;
    },
    collectSlots(): number[] {
      const slots: number[] = [];
      for (let i = 0; i < store.count; i += 1) {
        slots.push(i);
      }
      return slots;
    },
    collectIds(): number[] {
      const ids: number[] = [];
      for (let i = 0; i < store.count; i += 1) {
        ids.push(store.buildingId[i] ?? 0);
      }
      return ids;
    },
  };
}

function buildCombinedPredicate(
  source: FactoryViewBinding,
  localSet: ReadonlySet<number> | null,
  localFn: ((buildingId: number) => boolean) | null,
): ((buildingId: number) => boolean) | null {
  if (source.predicate === null) {
    return localFn;
  }
  const prevFn = source.predicate;
  if (localFn !== null) {
    return (id: number) => prevFn(id) && localFn(id);
  }
  if (localSet !== null && source.allowedIds === null) {
    return (id: number) => prevFn(id) && localSet.has(id);
  }
  return prevFn;
}

export type BuildingSelector =
  | readonly (Building | number)[]
  | ReadonlySet<number>
  | ((buildingId: number) => boolean);

/** Creates a composed zero-copy {@link FactoryViewBinding} applying `selector` over `source`. */
export function createFilteredViewBinding(
  source: FactoryViewBinding,
  selector: BuildingSelector,
): FactoryViewBinding {
  const store = source.store;
  let localSet: Set<number> | null = null;
  let localFn: ((buildingId: number) => boolean) | null = null;

  if (typeof selector === "function") {
    localFn = selector;
  } else if (Array.isArray(selector)) {
    localSet = new Set<number>();
    for (let i = 0; i < selector.length; i += 1) {
      const item = selector[i] as Building | number;
      let id: number;
      if (typeof item === "number") {
        id = item;
      } else if (item !== null && typeof item === "object" && typeof item.id === "number") {
        id = item.id;
      } else {
        throw new FactoryError(
          FactoryErrorCode.INVALID_ARGUMENT,
          `Invalid selector entry at index ${i}.`,
        );
      }
      if (!Number.isInteger(id) || id < 1) {
        throw new FactoryError(
          FactoryErrorCode.INVALID_ARGUMENT,
          `Invalid building ID in selector: ${String(id)}.`,
        );
      }
      if (source.allowedIds === null || source.allowedIds.has(id)) {
        localSet.add(id);
      }
    }
  } else if (
    selector !== null &&
    typeof selector === "object" &&
    typeof (selector as { readonly has?: unknown }).has === "function"
  ) {
    const setSelector = selector as ReadonlySet<number>;
    localSet = new Set<number>();
    for (const id of setSelector) {
      if (typeof id !== "number" || !Number.isInteger(id) || id < 1) {
        throw new FactoryError(
          FactoryErrorCode.INVALID_ARGUMENT,
          `Invalid building ID in selector: ${String(id)}.`,
        );
      }
      if (source.allowedIds === null || source.allowedIds.has(id)) {
        localSet.add(id);
      }
    }
  } else {
    throw new FactoryError(
      FactoryErrorCode.INVALID_ARGUMENT,
      "Selector must be an array of buildings/IDs, a ReadonlySet<number>, or a predicate.",
    );
  }

  let nextAllowedIds: ReadonlySet<number> | null = null;
  if (localSet !== null) {
    nextAllowedIds = localSet;
  } else if (source.allowedIds !== null) {
    nextAllowedIds = source.allowedIds;
  }

  const nextPredicate = buildCombinedPredicate(source, localSet, localFn);

  const includesId = (id: number): boolean => {
    if (nextAllowedIds !== null && !nextAllowedIds.has(id)) {
      return false;
    }
    if (nextPredicate !== null && !nextPredicate(id)) {
      return false;
    }
    return true;
  };

  return {
    store,
    isFiltered: true,
    allowedIds: nextAllowedIds,
    predicate: nextPredicate,
    includesId,
    includesSlot(slot: number): boolean {
      if (slot < 0 || slot >= store.count) {
        return false;
      }
      return includesId(store.buildingId[slot] ?? 0);
    },
    collectSlots(): number[] {
      const slots: number[] = [];
      for (let i = 0; i < store.count; i += 1) {
        if (includesId(store.buildingId[i] ?? 0)) {
          slots.push(i);
        }
      }
      return slots;
    },
    collectIds(): number[] {
      const ids: number[] = [];
      for (let i = 0; i < store.count; i += 1) {
        const id = store.buildingId[i] ?? 0;
        if (includesId(id)) {
          ids.push(id);
        }
      }
      return ids;
    },
  };
}
