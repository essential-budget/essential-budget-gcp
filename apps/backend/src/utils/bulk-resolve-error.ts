/**
 * Map a thrown error from the bulk-resolve transaction into a stable code that
 * the frontend can switch on for user-facing copy. Never surfaces raw postgres
 * constraint names or SQL error messages, which were leaking into toasts (see
 * docs/production-incidents/2026-05-01-reconciliation-dialog-issues.md issue #4).
 *
 * Pure helper kept out of AtomicOperations.ts so it can be unit-tested without
 * pulling in the Cloud SQL connection bootstrap.
 */
export function mapBulkResolveError(error: unknown): string {
  if (error && typeof error === 'object' && 'code' in error) {
    switch ((error as { code?: string }).code) {
      case '23505':
        return 'already_resolved'; // unique_violation
      case '23503':
        return 'reference_not_found'; // foreign_key_violation
      case '40001':
      case '40P01':
        return 'concurrent_update'; // serialization_failure / deadlock_detected
    }
  }
  return 'transaction_failed';
}
