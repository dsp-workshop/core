import type { Factory } from "./factory.js";

/** Options for creating a {@link FactoryHistory} tracker bound to a {@link Factory}. */
export interface HistoryOptions {
  /**
   * Maximum number of retained undo steps before discarding oldest steps.
   * Must be a positive integer when provided; unbounded when omitted.
   */
  readonly maxSteps?: number;
  /**
   * Soft maximum cumulative byte budget of retained steps before discarding oldest steps.
   * Always retains at least one step even if that single step exceeds `maxBytes`; eviction may
   * also run during {@link undo} and {@link redo}. Must be a positive integer when provided;
   * unbounded when omitted.
   */
  readonly maxBytes?: number;
}

/** Read-only metadata describing a single recorded edit step in a {@link FactoryHistory}. */
export interface HistoryStep {
  /** Monotonically increasing identifier unique within this history instance. */
  readonly id: number;
  /** Approximate memory footprint of this step in bytes. */
  readonly byteLength: number;
}

/**
 * Attached undo/redo history tracker bound to a {@link Factory}.
 *
 * Automatically records every committed `editFactory` session in contiguous revision order.
 * Committing a new edit after {@link undo} truncates any redo steps past {@link cursor}.
 */
export interface FactoryHistory {
  /** Underlying factory tracked by this history instance. */
  readonly factory: Factory;
  /** Whether at least one step can be undone via {@link undo} (reflects cursor position even if out of sync). */
  readonly canUndo: boolean;
  /** Whether at least one step can be redone via {@link redo} (reflects cursor position even if out of sync). */
  readonly canRedo: boolean;
  /** Ordered read-only list of all currently retained edit steps (oldest first). */
  readonly steps: readonly HistoryStep[];
  /**
   * Count of applied steps on the undo side (`0..steps.length`).
   * Steps `[0..cursor - 1]` are undoable; steps `[cursor..steps.length - 1]` are redoable.
   */
  readonly cursor: number;
  /** Approximate total memory footprint of all retained steps in bytes. */
  readonly byteLength: number;
  /** Whether {@link dispose} has been called on this instance. */
  readonly disposed: boolean;

  /**
   * Undoes the most recent recorded edit step on {@link factory}.
   *
   * @returns `true` if a step was undone, or `false` if {@link canUndo} is `false`.
   * @throws {@link FactoryError} (`INVALID_STATE` | `EDIT_ACTIVE`) if disposed, out of sync with `factory`, or an edit is active.
   */
  undo(): boolean;

  /**
   * Redoes the most recently undone edit step on {@link factory}.
   *
   * @returns `true` if a step was redone, or `false` if {@link canRedo} is `false`.
   * @throws {@link FactoryError} (`INVALID_STATE` | `EDIT_ACTIVE`) if disposed, out of sync with `factory`, or an edit is active.
   */
  redo(): boolean;

  /**
   * Discards all retained undo and redo steps while keeping this tracker attached, and resyncs
   * the tracker with the current revision of {@link factory} if it was out of sync.
   *
   * @throws {@link FactoryError} (`INVALID_STATE`) if disposed.
   */
  clear(): void;

  /**
   * Detaches this tracker from {@link factory} and releases all retained undo/redo steps.
   *
   * Calling {@link dispose} more than once is a safe no-op.
   */
  dispose(): void;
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
export declare function createHistory(factory: Factory, options?: HistoryOptions): FactoryHistory;
