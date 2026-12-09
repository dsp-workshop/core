/** Machine-readable error classification codes thrown via {@link CoreError}. */
export declare const CoreErrorCode: {
  readonly BUILDING_REMOVED: "BUILDING_REMOVED";
  readonly INVALID_ARGUMENT: "INVALID_ARGUMENT";
  readonly INVALID_STATE: "INVALID_STATE";
  readonly OUT_OF_RANGE: "OUT_OF_RANGE";
  readonly UNSUPPORTED_BUILDING: "UNSUPPORTED_BUILDING";
  readonly INVALID_BLUEPRINT: "INVALID_BLUEPRINT";
  readonly INVALID_BYTES: "INVALID_BYTES";
  readonly INVALID_PATCH: "INVALID_PATCH";
  readonly EDIT_ACTIVE: "EDIT_ACTIVE";
  readonly DRAFT_CLOSED: "DRAFT_CLOSED";
};

/** Union of valid {@link CoreErrorCode} values. */
export type CoreErrorCode = (typeof CoreErrorCode)[keyof typeof CoreErrorCode];

/**
 * Structured error thrown by factory operations, building validation, blueprint projection,
 * and binary serialization.
 */
export declare class CoreError extends Error {
  /** Machine-readable classification of the failure. */
  readonly code: CoreErrorCode;

  /**
   * Creates a {@link CoreError} with a structured classification code.
   *
   * @param code - Structured error classification.
   * @param message - Human-readable diagnostic description.
   * @param options - Optional standard error options (such as `cause`).
   */
  constructor(code: CoreErrorCode, message: string, options?: ErrorOptions);
}
