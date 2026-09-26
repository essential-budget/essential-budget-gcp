/**
 * Error thrown when a mutation fails due to version conflict (optimistic locking).
 * Contains the server's current version and data for conflict resolution.
 */
export class VersionConflictError<T = unknown> extends Error {
  readonly name = 'VersionConflictError';
  readonly code = 'VERSION_CONFLICT';
  readonly statusCode = 409;
  readonly currentVersion: number;
  readonly currentData: T;
  /**
   * Who made the newer change, when the server said (account conflicts).
   * Typed `unknown` because this package does not depend on the shared
   * schemas: the app's API client validates the wire value against
   * `ConflictModifiedBySchema` (`@my-eb-app/shared`) before constructing the
   * error, and readers narrow it with that package's `parseConflictModifiedBy`.
   */
  readonly modifiedBy?: unknown;

  constructor(
    message: string,
    currentVersion: number,
    currentData: T,
    modifiedBy?: unknown,
  ) {
    super(message);
    Object.setPrototypeOf(this, VersionConflictError.prototype);
    this.currentVersion = currentVersion;
    this.currentData = currentData;
    this.modifiedBy = modifiedBy;
  }
}

export function isVersionConflictError(
  error: unknown,
): error is VersionConflictError {
  return error instanceof VersionConflictError;
}
