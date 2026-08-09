/**
 * Free-tier receipt scan allowance (v2 pricing, decisions D1/D3, owner
 * 2026-08-08). One definition serves backend enforcement (the upload INSERT
 * counts against it atomically) and the mobile plan captions.
 *
 * The free allowance is LIFETIME, granted once at sign-up (existing accounts
 * re-granted at the migration 125 epoch, `users.free_scan_grant_at`), and
 * never refreshed. There is no monthly window and no first-month boost.
 *
 * Two dials:
 * - RECEIPT_QUOTA_FREE_LIFETIME: successful/pending scans ('P'/'C' ledger
 *   rows at/after the grant epoch). Hitting it is the conversion surface.
 * - RECEIPT_SCAN_ATTEMPT_CAP_FREE: parse ATTEMPTS ('P'/'C'/'F' rows - a
 *   failed, discarded photo releases its scan slot but still consumed an AI
 *   parse call, so attempts bound the free tier's first-parse spend).
 *
 * Both caps gate EVERY path that enters a parse: the upload INSERT, keeping
 * a held batch duplicate (H->P), and retrying a failed parse (F->P) - all
 * atomically against the scan-usage ledger. An in-place retry of a
 * still-under-cap failed row re-runs its existing ledger row (no new
 * attempt); that loop is bounded by the daily retry rate limit and the
 * unified monthly AI dollar budget instead.
 */
export const RECEIPT_QUOTA_FREE_LIFETIME = 10;
export const RECEIPT_SCAN_ATTEMPT_CAP_FREE = 20;

/**
 * The upload route's 429 error strings for the two free-tier caps. Shared so
 * the mobile error router matches the backend byte-for-byte (it routes these
 * to the upgrade paywall instead of a plain toast) - a hardcoded copy on
 * either side is exactly the string-drift bug this constant prevents.
 */
export const RECEIPT_SCAN_CAP_MESSAGE = 'Free scan limit reached';
export const RECEIPT_SCAN_ATTEMPT_CAP_MESSAGE =
  'Free scan attempt limit reached';
