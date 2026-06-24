/**
 * Durable storage-deletion outbox writer (Fix A,
 * 2026-06-21-receipt-storage-and-contribution-integrity.md).
 *
 * Receipt image/PDF objects in GCS are not removed by the Postgres cascade, so
 * every delete path enqueues the DERIVED object paths here. The drain cron
 * (storage-deletion.job.ts) deletes them from Storage and removes the queue row
 * only once Storage confirms.
 *
 * This is a free function, not a repository class, because it must run on the
 * CALLER's transaction client (`this.sqlClient` inside an `executeInTransaction`
 * block), so the to-delete record and the row removal commit or roll back
 * together. A repository class would bind its own client and break that
 * atomicity.
 */

import type { Sql, TransactionSql } from 'postgres';

/**
 * Enqueue Storage object paths for durable, retryable deletion. Pass the same
 * sql client as the row delete (the caller's transaction) so an aborted delete
 * never leaves a queued deletion and a committed delete always has a durable
 * record. Idempotent: re-enqueueing a path already queued is a no-op
 * (UNIQUE(object_path) + ON CONFLICT DO NOTHING), so overlapping delete paths,
 * retries, or double-taps never duplicate work.
 */
export async function enqueueStorageDeletions(
  sqlClient: Sql | TransactionSql,
  paths: string[],
): Promise<void> {
  if (paths.length === 0) return;
  const rows = [...new Set(paths)].map((object_path) => ({ object_path }));
  await sqlClient`
    INSERT INTO pending_storage_deletions ${sqlClient(rows, 'object_path')}
    ON CONFLICT (object_path) DO NOTHING
  `;
}
