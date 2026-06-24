/**
 * Salted contributor key (receipt Plan 2, phase 2.5). The HMAC must be
 * deterministic per (user, secret) so the contribution job can delete-by-key,
 * and distinct across users and across deployment secrets so a key cannot be
 * enumerated back to a user from the facts table alone.
 */

import { describe, test, expect } from 'bun:test';
import { createHmac } from 'crypto';
import {
  contributorKey,
  receiptKey,
  resolveContributorSecret,
  CONTRIBUTOR_KEY_SECRET_ENV,
} from '../community-contributor-key';

describe('contributorKey', () => {
  test('is a deterministic HMAC-SHA256 of the user id under the secret', () => {
    const userId = '11111111-1111-4111-8111-111111111111';
    const key = contributorKey(userId, 'secret-a');
    expect(key).toBe(
      createHmac('sha256', 'secret-a').update(userId).digest('hex'),
    );
    // Stable across calls (delete-by-key relies on this).
    expect(contributorKey(userId, 'secret-a')).toBe(key);
    // 64 hex chars (sha256).
    expect(key).toMatch(/^[0-9a-f]{64}$/);
  });

  test('differs across users and across deployment secrets', () => {
    const u1 = '11111111-1111-4111-8111-111111111111';
    const u2 = '22222222-2222-4222-8222-222222222222';
    expect(contributorKey(u1, 'secret-a')).not.toBe(
      contributorKey(u2, 'secret-a'),
    );
    // Rotating the deployment secret re-keys everyone (no cross-deploy linkage).
    expect(contributorKey(u1, 'secret-a')).not.toBe(
      contributorKey(u1, 'secret-b'),
    );
  });
});

describe('receiptKey', () => {
  test('is a deterministic HMAC-SHA256 of the receipt id under the secret', () => {
    const receiptId = '33333333-3333-4333-8333-333333333333';
    const key = receiptKey(receiptId, 'secret-a');
    expect(key).toBe(
      createHmac('sha256', 'secret-a').update(receiptId).digest('hex'),
    );
    // Stable across calls (per-receipt upsert/delete relies on this).
    expect(receiptKey(receiptId, 'secret-a')).toBe(key);
    expect(key).toMatch(/^[0-9a-f]{64}$/);
  });

  test('differs across receipts and across deployment secrets', () => {
    const r1 = '33333333-3333-4333-8333-333333333333';
    const r2 = '44444444-4444-4444-8444-444444444444';
    expect(receiptKey(r1, 'secret-a')).not.toBe(receiptKey(r2, 'secret-a'));
    expect(receiptKey(r1, 'secret-a')).not.toBe(receiptKey(r1, 'secret-b'));
  });
});

describe('resolveContributorSecret', () => {
  test('returns the configured secret when set', () => {
    const secret = resolveContributorSecret({
      [CONTRIBUTOR_KEY_SECRET_ENV]: 'configured-secret',
    });
    expect(secret).toBe('configured-secret');
  });

  test('throws when unset (no fallback: local must mimic production)', () => {
    expect(() => resolveContributorSecret({})).toThrow(
      CONTRIBUTOR_KEY_SECRET_ENV,
    );
  });
});
