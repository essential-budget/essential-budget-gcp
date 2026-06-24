/**
 * Community price pool - salted contributor key (receipt Plan 2, phase 2.5).
 *
 * The shared price pool stores NO user FK (Plan 2 section 4.2). Instead each
 * contributed fact carries a one-way SALTED contributor key: an HMAC of the
 * user id under a per-deployment secret. This lets the rollup job count
 * DISTINCT contributors per cell for k-anonymity (decision 1: >= 20) WITHOUT
 * ever storing who contributed, and lets the contribution job delete a single
 * user's staged facts (refresh / revocation) by recomputing their key.
 *
 * The secret lives only in the app layer (Cloud Run env / Secret Manager, and
 * the macOS Keychain locally), never in SQL or the database, so even a database
 * compromise cannot reverse a key back to a user id. The facts table is
 * internal-only (read solely by the rollup job), so the salt's job is to defeat
 * enumeration of the known user-id space, not to protect an exposed surface.
 *
 * The secret is REQUIRED in every environment (no fallback) so local dev mimics
 * production: the contribution job reads it the same way everywhere and fails
 * loudly if it is missing, rather than silently using a divergent, weak salt.
 */

import { createHmac } from 'crypto';

/** Env var holding the per-deployment HMAC secret. */
export const CONTRIBUTOR_KEY_SECRET_ENV = 'RECEIPT_CONTRIBUTOR_KEY_SECRET';

/**
 * Resolve the deployment secret, or throw if it is not configured. There is no
 * fallback: a missing secret is a misconfiguration, and failing the (cron-only)
 * contribution job loudly is safer than silently contributing under a weak,
 * shared default salt. Configure it locally with `npm run setup-secrets`
 * (Keychain) and in production with `scripts/security/secrets/set-prod-secrets.sh`
 * (Secret Manager). Generate the value with `openssl rand -hex 32`.
 */
export function resolveContributorSecret(
  env: Record<string, string | undefined> = process.env,
): string {
  const secret = env[CONTRIBUTOR_KEY_SECRET_ENV];
  if (secret && secret.length > 0) return secret;
  throw new Error(
    `${CONTRIBUTOR_KEY_SECRET_ENV} is not set. The community-price contribution ` +
      'job requires it (generate with: openssl rand -hex 32; set it once and ' +
      'never change it). Configure it via npm run setup-secrets locally or ' +
      'scripts/security/secrets/set-prod-secrets.sh in production.',
  );
}

/** HMAC-SHA256(userId) under the deployment secret, hex-encoded. */
export function contributorKey(userId: string, secret: string): string {
  return createHmac('sha256', secret).update(userId).digest('hex');
}

/**
 * HMAC-SHA256(receiptId) under the deployment secret, hex-encoded. Stored on
 * each fact so the contribution job can upsert/delete a single receipt's facts
 * (delete-by-receipt-key, then re-insert that receipt's eligible lines) without
 * rebuilding the pool. One-way and internal-only, like the contributor key.
 */
export function receiptKey(receiptId: string, secret: string): string {
  return createHmac('sha256', secret).update(receiptId).digest('hex');
}
