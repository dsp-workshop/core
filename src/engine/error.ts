/**
 * Structured error model for `@dspws/core`.
 *
 * All public and internal precondition failures throw `FactoryError` with a stable
 * `FactoryErrorCode` so callers and tests can match error categories programmatically
 * without coupling to human-readable message wording.
 */

/** Machine-readable error classification codes thrown via {@link FactoryError}. */
export const FactoryErrorCode = Object.freeze({
  BUILDING_REMOVED: "BUILDING_REMOVED",
  INVALID_ARGUMENT: "INVALID_ARGUMENT",
  INVALID_STATE: "INVALID_STATE",
  OUT_OF_RANGE: "OUT_OF_RANGE",
  UNSUPPORTED_BUILDING: "UNSUPPORTED_BUILDING",
  INVALID_BLUEPRINT: "INVALID_BLUEPRINT",
  INVALID_BYTES: "INVALID_BYTES",
  EDIT_ACTIVE: "EDIT_ACTIVE",
  DRAFT_CLOSED: "DRAFT_CLOSED",
} as const);

/** Union of valid {@link FactoryErrorCode} values. */
export type FactoryErrorCode = (typeof FactoryErrorCode)[keyof typeof FactoryErrorCode];

/**
 * Structured error thrown by factory operations, building validation, blueprint projection,
 * and binary serialization.
 */
export class FactoryError extends Error {
  /** Machine-readable classification of the failure. */
  readonly code: FactoryErrorCode;

  /**
   * Creates a {@link FactoryError} with a structured classification code.
   *
   * @param code - Structured error classification.
   * @param message - Human-readable diagnostic description.
   * @param options - Optional standard error options (such as `cause`).
   */
  constructor(code: FactoryErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "FactoryError";
    this.code = code;
  }
}
