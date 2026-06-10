/**
 * Version conflict error for optimistic locking
 *
 * Thrown when an update fails because the entity version doesn't match.
 * This happens when another user modified the entity between read and write.
 */

/**
 * Entity was modified by another user since it was last read.
 * The currentData field contains the server's current state.
 */
export class VersionConflictError<T = unknown> extends Error {
  readonly statusCode = 409;
  readonly code = 'VERSION_CONFLICT';
  readonly currentVersion: number;
  readonly currentData: T;

  constructor(message: string, currentVersion: number, currentData: T) {
    super(message);
    this.name = 'VersionConflictError';
    this.currentVersion = currentVersion;
    this.currentData = currentData;
  }
}

/** Check if an error is a version conflict error */
export function isVersionConflictError(
  error: unknown,
): error is VersionConflictError {
  return error instanceof VersionConflictError;
}
