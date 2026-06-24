/**
 * Receipt image Storage cleanup (receipt plan 1, sections 6 and 7.11).
 *
 * Best-effort, fire-and-forget deletion of receipt image objects after the
 * owning DB rows are gone (budget delete cascade, receipt delete). Failures
 * are logged and swallowed: the rows are already deleted, so a failed object
 * delete only leaves an orphaned object, which the weekly orphan sweep
 * (Phase 2, existing cron-jobs pattern) reclaims. Never call this before
 * the deleting transaction commits.
 */

import '../lib/firebase-admin'; // ensures the admin app is initialized

export function getReceiptStorageBucketName(): string {
  return (
    process.env.FIREBASE_STORAGE_BUCKET ||
    `${process.env.FIREBASE_PROJECT_ID}.firebasestorage.app`
  );
}

/**
 * Queue deletion of receipt image objects. Returns immediately; deletion
 * runs in the background. No-op for an empty list and in test environments
 * without storage credentials (errors are caught per file).
 */
export function scheduleReceiptImageCleanup(paths: string[]): void {
  if (paths.length === 0) return;

  void (async () => {
    try {
      // Lazy import avoids a static cycle (receipt-image.service imports
      // the bucket name from this module). deleteReceiptImages handles
      // both the Firebase bucket and the RECEIPT_STORAGE_DIR fs driver.
      const { deleteReceiptImages } = await import('./receipt-image.service');
      await deleteReceiptImages(paths);
      console.log(
        `[Receipt Storage] Deleted ${paths.length} receipt image object(s)`,
      );
    } catch (error) {
      console.warn(
        '[Receipt Storage] Image cleanup unavailable; orphan sweep will reclaim:',
        error instanceof Error ? error.message : error,
      );
    }
  })();
}
