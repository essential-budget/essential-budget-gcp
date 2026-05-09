/**
 * Unit tests for verifyPlaidWebhookClaims.
 *
 * The full verifyPlaidWebhook function depends on JWK fetching and
 * ECDSA signature verification, which are hard to unit-test without a
 * real Plaid environment. The post-signature claim checks (iat presence
 * and freshness, body-hash equality) were extracted into the standalone
 * verifyPlaidWebhookClaims so each rejection path is testable here.
 *
 * Plaid's documented contract is at
 * https://plaid.com/docs/api/webhooks/webhook-verification/. Hardening
 * notes are in the source-file JSDoc above the export.
 */

import { describe, it, expect } from 'bun:test';
import { createHash } from 'crypto';
import { verifyPlaidWebhookClaims } from '../PlaidWebhookVerifier';

function hashOf(body: string): string {
  return createHash('sha256').update(body).digest('hex');
}

const NOW_MS = Date.UTC(2026, 4, 8, 12, 0, 0); // 2026-05-08T12:00:00Z
const NOW_SEC = Math.floor(NOW_MS / 1000);

describe('verifyPlaidWebhookClaims', () => {
  const RAW_BODY = JSON.stringify({
    webhook_type: 'ITEM',
    webhook_code: 'ERROR',
    item_id: 'item-id',
  });

  it('returns true for a fresh, well-formed payload with matching body hash', () => {
    const payload = {
      iat: NOW_SEC,
      request_body_sha256: hashOf(RAW_BODY),
    };
    expect(verifyPlaidWebhookClaims(payload, RAW_BODY, NOW_MS)).toBe(true);
  });

  it('rejects when iat is missing', () => {
    const payload = { request_body_sha256: hashOf(RAW_BODY) };
    expect(verifyPlaidWebhookClaims(payload, RAW_BODY, NOW_MS)).toBe(false);
  });

  it('rejects when iat is non-numeric (e.g. string)', () => {
    const payload = {
      iat: String(NOW_SEC),
      request_body_sha256: hashOf(RAW_BODY),
    };
    expect(verifyPlaidWebhookClaims(payload, RAW_BODY, NOW_MS)).toBe(false);
  });

  it('rejects when iat is older than 5 minutes', () => {
    const payload = {
      iat: NOW_SEC - 6 * 60, // 6 minutes ago
      request_body_sha256: hashOf(RAW_BODY),
    };
    expect(verifyPlaidWebhookClaims(payload, RAW_BODY, NOW_MS)).toBe(false);
  });

  it('accepts iat exactly at the 5-minute boundary (inclusive)', () => {
    const payload = {
      iat: NOW_SEC - 5 * 60, // exactly 5 minutes ago
      request_body_sha256: hashOf(RAW_BODY),
    };
    expect(verifyPlaidWebhookClaims(payload, RAW_BODY, NOW_MS)).toBe(true);
  });

  it('rejects when iat is more than 60 seconds in the future', () => {
    // Defence against forged future-dated tokens: a token with iat far in
    // the future could otherwise be defer-replayed indefinitely until the
    // window catches up.
    const payload = {
      iat: NOW_SEC + 120, // 2 minutes in the future
      request_body_sha256: hashOf(RAW_BODY),
    };
    expect(verifyPlaidWebhookClaims(payload, RAW_BODY, NOW_MS)).toBe(false);
  });

  it('accepts modest clock skew (iat slightly in the future)', () => {
    const payload = {
      iat: NOW_SEC + 30, // 30 seconds in the future
      request_body_sha256: hashOf(RAW_BODY),
    };
    expect(verifyPlaidWebhookClaims(payload, RAW_BODY, NOW_MS)).toBe(true);
  });

  it('rejects when request_body_sha256 is missing', () => {
    const payload = { iat: NOW_SEC };
    expect(verifyPlaidWebhookClaims(payload, RAW_BODY, NOW_MS)).toBe(false);
  });

  it('rejects when request_body_sha256 has the wrong length', () => {
    // The length check fires before the constant-time compare so
    // timingSafeEqual cannot throw on unequal-length buffers.
    const payload = {
      iat: NOW_SEC,
      request_body_sha256: 'abc123',
    };
    expect(verifyPlaidWebhookClaims(payload, RAW_BODY, NOW_MS)).toBe(false);
  });

  it('rejects when the body-hash mismatches the actual body', () => {
    const payload = {
      iat: NOW_SEC,
      request_body_sha256: hashOf('different-body'),
    };
    expect(verifyPlaidWebhookClaims(payload, RAW_BODY, NOW_MS)).toBe(false);
  });

  it('rejects when request_body_sha256 is empty string', () => {
    const payload = { iat: NOW_SEC, request_body_sha256: '' };
    expect(verifyPlaidWebhookClaims(payload, RAW_BODY, NOW_MS)).toBe(false);
  });

  it('rejects when request_body_sha256 is non-string', () => {
    const payload = {
      iat: NOW_SEC,
      request_body_sha256: 123 as unknown as string,
    };
    expect(verifyPlaidWebhookClaims(payload, RAW_BODY, NOW_MS)).toBe(false);
  });
});
