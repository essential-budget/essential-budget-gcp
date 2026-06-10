/**
 * Lazy backfill for the shared `plaid_institutions` metadata cache.
 *
 * Called from the GET /api/plaid/items route on every request that lists a
 * user's bank connections. The pre-fix implementation issued one Plaid call
 * per missing institution per request via `Promise.all` with no caps and no
 * negative cache: a user with N un-cached items triggered N parallel Plaid
 * calls, and a transient Plaid outage forced every subsequent request to
 * retry from scratch.
 *
 * This module enforces three controls:
 *
 *   1. Per-request cap (`MAX_BACKFILL_PER_REQUEST = 5`). Anything over this
 *      is deferred to subsequent requests so the route response time stays
 *      bounded.
 *   2. Concurrency cap (`MAX_CONCURRENT_PLAID_CALLS = 3`). Plaid calls run
 *      in batches so a request never fans out 50 concurrent calls.
 *   3. Negative cache with TTL (`RETRY_FAILED_AFTER_MS = 1 hour`). On
 *      Plaid failure we write a row with logo=NULL and fetched_at=NOW().
 *      Subsequent requests within the TTL skip the retry; after the TTL
 *      expires, the institution is eligible for a fresh attempt.
 *
 * The route updates its in-memory `cached` map after a successful fetch
 * so the rest of the response sees the freshly-backfilled metadata
 * without an extra DB round-trip.
 */

import type { PlaidInstitutionRow } from '../repositories/plaid.repository';

export const MAX_BACKFILL_PER_REQUEST = 5;
export const MAX_CONCURRENT_PLAID_CALLS = 3;
export const RETRY_FAILED_AFTER_MS = 60 * 60 * 1000;

export interface PlaidServiceLike {
  getInstitutionMetadataById(institutionId: string): Promise<{
    institutionLogo: string | null;
  } | null>;
}

export interface PlaidRepoLike {
  upsertInstitution(metadata: {
    institutionId: string;
    name: string | null;
    logo: string | null;
    primaryColor: string | null;
    url: string | null;
  }): Promise<void>;
  markInstitutionFetchFailed(institutionId: string): Promise<void>;
}

/**
 * Decide which institution_ids need a fresh Plaid fetch.
 *
 * - Not in the cache map -> fetch.
 * - In the cache with a non-null logo (including empty string) -> never
 *   re-fetch; that row is the authoritative result.
 * - In the cache with logo === NULL (negative cache marker) -> fetch only
 *   if the row's fetched_at is older than RETRY_FAILED_AFTER_MS.
 *
 * Caps the result at MAX_BACKFILL_PER_REQUEST so a user with many
 * un-cached items does not trigger an unbounded Plaid fan-out in a
 * single request.
 */
export function selectInstitutionsToBackfill(
  distinctInstitutionIds: string[],
  cached: Map<string, PlaidInstitutionRow>,
  now: number = Date.now(),
): string[] {
  const eligible = distinctInstitutionIds.filter((id) => {
    const row = cached.get(id);
    if (!row) return true;
    // Successful fetch (any non-null logo) is permanent.
    if (row.logo !== null) return false;
    // Negative cache: retry only after TTL.
    return now - row.fetched_at.getTime() > RETRY_FAILED_AFTER_MS;
  });
  return eligible.slice(0, MAX_BACKFILL_PER_REQUEST);
}

/**
 * Backfill the supplied institution_ids with bounded concurrency. Mutates
 * `cached` in-place so the caller's downstream lookups see the new rows
 * without an extra DB round-trip. On Plaid failure for a given id, writes
 * a negative-cache row and leaves `cached` unchanged for that id.
 *
 * Returns counts for logging/observability.
 */
export async function backfillInstitutions(
  institutionIds: string[],
  cached: Map<string, PlaidInstitutionRow>,
  plaidService: PlaidServiceLike,
  plaidRepo: PlaidRepoLike,
  concurrency: number = MAX_CONCURRENT_PLAID_CALLS,
): Promise<{ succeeded: number; failed: number; skippedNoMetadata: number }> {
  let succeeded = 0;
  let failed = 0;
  let skippedNoMetadata = 0;

  const chunkSize = Math.max(1, concurrency);
  for (let i = 0; i < institutionIds.length; i += chunkSize) {
    const chunk = institutionIds.slice(i, i + chunkSize);
    await Promise.all(
      chunk.map(async (institutionId) => {
        try {
          const metadata =
            await plaidService.getInstitutionMetadataById(institutionId);
          if (!metadata) {
            // Plaid returned "no such institution" rather than an error; record
            // a negative-cache marker so we don't retry on every page load.
            await plaidRepo.markInstitutionFetchFailed(institutionId);
            skippedNoMetadata++;
            return;
          }
          await plaidRepo.upsertInstitution({
            institutionId,
            name: null,
            logo: metadata.institutionLogo,
            primaryColor: null,
            url: null,
          });
          cached.set(institutionId, {
            institution_id: institutionId,
            name: null,
            logo: metadata.institutionLogo ?? '',
            primary_color: null,
            url: null,
            fetched_at: new Date(),
            updated_at: new Date(),
          });
          succeeded++;
        } catch (err) {
          // Record a negative-cache marker so subsequent requests in the
          // TTL window do not re-call Plaid. We do not rethrow -- a
          // partial backfill is preferable to a 500 on the whole list.
          console.warn(
            '[PlaidInstitutionBackfill] Plaid fetch failed; marking negative cache',
            {
              institutionId,
              error: err instanceof Error ? err.message : String(err),
            },
          );
          await plaidRepo.markInstitutionFetchFailed(institutionId);
          failed++;
        }
      }),
    );
  }

  return { succeeded, failed, skippedNoMetadata };
}
