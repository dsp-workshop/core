# Views

English | [简体中文](./views.zh-CN.md)

`filterFactory` creates composable, zero-copy region-of-interest views (`FactoryView`) over an existing `Factory` or `FactoryView`, and `cloneFactory` materializes any view into an independent `Factory` in `O(k)` time.

## 1. Zero-Copy Filtering (`filterFactory`)

`filterFactory(source, selector)` accepts an array of building handles or IDs, a `ReadonlySet<number>`, or a predicate `(buildingId: number) => boolean`:

```ts
import { cloneFactory, filterFactory } from "@dspws/core";

const subset = filterFactory(factory, [1, 2, 3, 4, 5]);
console.log(subset.buildings.size); // Only matched buildings

// Views are composable: narrow an existing view further without copying backing buffers
const beltSubset = filterFactory(subset, (id) => subset.buildings.get(id)?.kind === "ConveyorBelt");
```

- Array and `ReadonlySet<number>` selectors snapshot the selected IDs upfront and evaluate membership in `O(k log k)` when cloning. Predicate selectors (`(buildingId: number) => boolean`) evaluate live against the underlying factory in `O(N)` time on scan/clone.
- `FactoryView.buildings` exposes `size`, `get`, `has`, and iteration, omitting `.columns` (dense SoA columns live only on `Factory.buildings`).
- Any connection or stack pointing outside a `FactoryView` is masked to `undefined` or omitted consistently across handle reads, lazy resolvers, diagnostics (`diagnoseFactory` / `diagnoseMerge`), binary snapshots (`encodeFactory`), blueprint projection (`factoryToBlueprint`), `cloneFactory`, and `draft.merge`.
- When a `Splitter`'s priority input or output port connects to a belt outside the `FactoryView`, `cloneFactory`, `draft.merge`, `encodeFactory`, and `factoryToBlueprint` demote that priority to an internal priority/filter preset so priority intent survives boundary clipping.
- Views reference the underlying `Factory` store directly and track its mutations live without duplicating typed arrays.

## 2. Sparse Cloning (`cloneFactory`)

`cloneFactory(source)` materializes a `Factory` or filtered `FactoryView` into a completely independent `Factory`:

```ts
// Sparse clone preserving original building IDs, allocator high-water mark, and internal links
const independentCopy = cloneFactory(subset);
```

- Runs in `O(k log k)` time for array/`ReadonlySet` selectors (and `O(N)` for predicate-only selectors, where `N` is the source factory size).
- Preserves original `buildingId`s, the ID allocator high-water mark (`nextId`), settings, internal connections, and internal stacks while omitting cross-boundary links.
- Useful for clipboard snapshots, isolated sub-blueprint exports, and excluding reused seam belts before calling `diagnoseMerge` or `draft.merge` (see [Editing](./editing.md)).
- Calling `cloneFactory` while an `editFactory` transaction is active on the underlying factory throws `FactoryError("EDIT_ACTIVE")`.
