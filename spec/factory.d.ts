import type { AnyBuildingDraft, Building } from "./buildings/building.js";
import type { BuildingCollection, BuildingDraftCollection } from "./buildings/collection.js";
import type { BuildingColumns } from "./buildings/columns.js";
import type { Vector3 } from "./geometry.js";

/**
 * Planetary placement options for merging or diagnosing a `source` factory view onto a `target`.
 *
 * When `origin` equals `anchor` and `yaw` is `0`, placement is an identity copy. When both
 * `origin` and `anchor` lie on the same exact pole (`y = ±250`), `yaw` and `(anchor.x - origin.x)`
 * act as a rigid 3D spin around the planet's polar axis, preserving each building's latitude row
 * and distance from the pole. All other placements follow native DSP's spherical lat/lon grid
 * mapping: single-zone sources rescale local longitude pitch via
 * `(anchor.x + rx * dstStepX, anchor.y + ry)`, while multi-zone sources stay in equatorial units
 * via `(anchor.x + rx * xScale, anchor.y + ry)` to keep tropic alignments rigid. Moving an
 * off-pole horizontal span onto the degenerate `y = ±250` parallel collapses onto the pole and is
 * reported by {@link diagnoseMerge} (`BELT_OVERLAP` / `COLLIDE`), matching native blueprint paste.
 * Whenever a building lands on an exact pole (`|y| ≈ 250`, where DSP's polar tangent basis does
 * not co-rotate with longitude), its resulting `yaw` and sorter endpoint quaternions receive polar
 * basis compensation in addition to `options.yaw` so world-space alignment with neighboring
 * meridians is preserved.
 */
export interface FactoryMergeOptions {
  /** Pivot origin in `source` planetary coordinates (defaults to `{ x: 0, y: 0, z: 0 }`). */
  readonly origin?: Vector3;
  /** Destination anchor in `target` planetary coordinates (defaults to `{ x: 0, y: 0, z: 0 }`). */
  readonly anchor?: Vector3;
  /** Clockwise horizontal yaw around the local surface normal in degrees (defaults to `0`). */
  readonly yaw?: number;
}

/** Structured result returned by {@link FactoryDraft.merge}. */
export interface FactoryMergeResult {
  /** Ordered map from each included `source` building ID to its newly created {@link AnyBuildingDraft} handle. */
  readonly buildings: ReadonlyMap<number, AnyBuildingDraft>;
}

/**
 * Scoped mutable editing session passed to {@link editFactory}.
 *
 * Domain-specific mutations live on dedicated sub-collections (such as {@link buildings}), while
 * cross-domain factory-level operations (such as {@link merge}) sit on the draft root. All edits
 * apply atomically when the callback returns, or roll back completely if it throws. Mutating
 * through a closed draft throws {@link FactoryError} with code `"DRAFT_CLOSED"`.
 */
export interface FactoryDraft {
  /** Mutable building domain collection scoped to this editing session. */
  readonly buildings: BuildingDraftCollection;

  /**
   * Merges all included entities (buildings, per-building settings, internal connections, and
   * internal stacks) from `source` into this draft, applying optional planetary placement
   * (cross-latitude pitch rescaling, `[0, 1000)` longitude wraparound, same-pole rigid spin,
   * exact-pole basis yaw compensation, and slot-sorter re-snapping).
   *
   * Pass a filtered ROI view from {@link filterFactory} to exclude specific buildings (such as
   * reused seam belts) and their touching links without copying `source` first. Any cross-factory
   * connections or stacking links can be performed freely afterward in the same `editFactory`
   * session using the returned draft handles.
   *
   * @param source - Source factory or ROI view to copy from (including this factory itself for self-merge; source is snapshotted upfront and never mutated).
   * @param options - Optional planetary placement into this factory.
   * @returns {@link FactoryMergeResult} containing the ordered map from source building IDs to newly created draft handles.
   */
  merge(source: FactoryView, options?: FactoryMergeOptions): FactoryMergeResult;
}

/**
 * Read-only logical view over a full {@link Factory} or a zero-copy ROI subset created via
 * {@link filterFactory}.
 *
 * Buildings outside a filtered view (along with any navigation links, connections, or stacks
 * crossing out of the view) are treated as absent across all read, export, analysis, merge, and
 * diagnostic operations.
 */
export interface FactoryView {
  /** Read-only building domain collection visible in this view. */
  readonly buildings: BuildingCollection;
}

/**
 * Root-level read-only building domain collection exposed on {@link Factory}, augmenting
 * {@link BuildingCollection} with zero-copy Structure-of-Arrays columnar storage.
 */
export interface FactoryBuildingCollection extends BuildingCollection {
  /** Dense read-only SoA columnar view synchronized with all committed edits in this factory. */
  readonly columns: BuildingColumns;
}

/**
 * Read-only factory container backed by dense Structure-of-Arrays (SoA) storage.
 *
 * All handles exposed directly on {@link Factory} are strictly read-only. State mutations are
 * performed atomically through {@link editFactory}, which is tree-shakable for read-only consumers.
 */
export interface Factory extends FactoryView {
  /** Root-level read-only building domain collection including dense SoA {@link BuildingColumns}. */
  readonly buildings: FactoryBuildingCollection;
}

/** Creates a new empty {@link Factory}. */
export declare function createFactory(): Factory;

/**
 * Returns a zero-copy logical ROI view over `source` retaining only buildings matched by `selector`
 * (composable with further {@link filterFactory} calls).
 *
 * @param source - Source factory or existing ROI view to filter.
 * @param selector - Building handles/IDs, ID set, or predicate over stable building IDs.
 */
export declare function filterFactory(
  source: FactoryView,
  selector:
    | readonly (Building | number)[]
    | ReadonlySet<number>
    | ((buildingId: number) => boolean),
): FactoryView;

/**
 * Executes an atomic editing session on `factory` via a scoped {@link FactoryDraft}.
 *
 * Returning normally commits all edits, updates internal revisions, closes the draft, and returns
 * the callback's return value. Throwing any error rolls back all edits in reverse LIFO order
 * (restoring factory state, handles, and the ID allocator), closes the draft, and rethrows
 * the error.
 *
 * @param factory - Target factory to mutate.
 * @param fn - Synchronous editing callback receiving the mutable {@link FactoryDraft}.
 * @returns Value returned by `fn`.
 * @throws {@link FactoryError} (`EDIT_ACTIVE`) on re-entrant nested calls.
 */
export declare function editFactory<T>(factory: Factory, fn: (draft: FactoryDraft) => T): T;

/**
 * Creates an independent deep copy of `source` (either a full {@link Factory} or a filtered
 * {@link FactoryView}), preserving original stable IDs, allocator high-water mark, placement,
 * settings, and internal links whose endpoints are both visible in `source`.
 *
 * @param source - Source factory or filtered ROI view to clone.
 * @returns New independent {@link Factory} instance.
 * @throws {@link FactoryError} (`EDIT_ACTIVE` | `INVALID_ARGUMENT`) if an edit is active on `source` or `source` is invalid.
 */
export declare function cloneFactory(source: FactoryView): Factory;
