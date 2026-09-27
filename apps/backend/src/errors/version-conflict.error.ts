/**
 * Version conflict error for optimistic locking
 *
 * Thrown when an update fails because the entity version doesn't match:
 * the row changed between the caller's read and write, by another member, by
 * the same user in another tab or device, or by a system write.
 */
import type { ConflictModifiedBy } from '@my-eb-app/shared/schemas';

/**
 * Entity changed since it was last read.
 * The currentData field contains the server's current state. `modifiedBy`,
 * when present, says who made the newer change (accounts only, bug batch
 * R005c); it is computed inside the same locked transaction as the version
 * check and never carries a user id.
 */
export class VersionConflictError<T = unknown> extends Error {
  readonly statusCode = 409;
  readonly code = 'VERSION_CONFLICT';
  readonly currentVersion: number;
  readonly currentData: T;
  readonly modifiedBy?: ConflictModifiedBy;

  constructor(
    message: string,
    currentVersion: number,
    currentData: T,
    modifiedBy?: ConflictModifiedBy,
  ) {
    super(message);
    this.name = 'VersionConflictError';
    this.currentVersion = currentVersion;
    this.currentData = currentData;
    this.modifiedBy = modifiedBy;
  }
}

/**
 * The one conflict sentence every entity uses, e.g. "This receipt changed
 * since you opened it. Please refresh and try again."
 *
 * Deliberately neutral (bug batch plan L1): the newer change may have been
 * the same user in this or another tab, a budget member, or a system write,
 * so the message never guesses "another user". Attribution, where it exists
 * (accounts), travels separately in `modifiedBy`.
 *
 * @param noun - lowercase entity noun as a user would say it ("receipt", "list")
 */
export function versionConflictMessage(noun: string): string {
  return `This ${noun} changed since you opened it. Please refresh and try again.`;
}

/** Check if an error is a version conflict error */
export function isVersionConflictError(
  error: unknown,
): error is VersionConflictError {
  return error instanceof VersionConflictError;
}
