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

  constructor(message: string, currentVersion: number, currentData: T) {
    super(message);
    Object.setPrototypeOf(this, VersionConflictError.prototype);
    this.currentVersion = currentVersion;
    this.currentData = currentData;
  }
}

export function isVersionConflictError(
  error: unknown,
): error is VersionConflictError {
  return error instanceof VersionConflictError;
}
