/**
 * Unit tests for the live quota-context wiring (v2 pricing D1/D3): premium
 * gets NO count caps; free gets the lifetime dials plus the grant epoch from
 * users.free_scan_grant_at. Dependencies are swapped through the deps holder
 * (never mock.module - process-global, leaks across the pinned-order suite).
 */

import { describe, test, expect, afterEach } from 'bun:test';

// Standalone-run env BEFORE the dynamic imports below (static imports hoist
// above statements): db/config throws at import without a DATABASE_URL.
process.env.DATABASE_URL ||= 'postgresql://localhost:5432/unused';
process.env.FIREBASE_PROJECT_ID ||= 'test-project';

const { getQuotaContext, receiptQuotaContextDeps } = await import(
  '../receipt-quota-context'
);
const { RECEIPT_QUOTA_FREE_LIFETIME, RECEIPT_SCAN_ATTEMPT_CAP_FREE } =
  await import('../receipt-quota');

const originalDeps = { ...receiptQuotaContextDeps };

function stubDeps(isPremium: boolean, grantAt: Date | null) {
  receiptQuotaContextDeps.createSubscriptionService = (() => ({
    getSubscriptionStatus: async () => ({ isPremium }),
  })) as unknown as typeof receiptQuotaContextDeps.createSubscriptionService;
  receiptQuotaContextDeps.createUserRepository = (() => ({
    getFreeScanGrantAt: async () => grantAt,
  })) as unknown as typeof receiptQuotaContextDeps.createUserRepository;
}

afterEach(() => {
  receiptQuotaContextDeps.createSubscriptionService =
    originalDeps.createSubscriptionService;
  receiptQuotaContextDeps.createUserRepository =
    originalDeps.createUserRepository;
});

describe('getQuotaContext', () => {
  test('premium: no count caps, no grant epoch', async () => {
    stubDeps(true, new Date('2026-08-08T00:00:00Z'));
    expect(await getQuotaContext('user-1')).toEqual({
      limit: null,
      attemptLimit: null,
      grantAt: null,
      isPremium: true,
    });
  });

  test('free: the lifetime dials plus the grant epoch', async () => {
    const grantAt = new Date('2026-08-08T12:34:56Z');
    stubDeps(false, grantAt);
    expect(await getQuotaContext('user-1')).toEqual({
      limit: RECEIPT_QUOTA_FREE_LIFETIME,
      attemptLimit: RECEIPT_SCAN_ATTEMPT_CAP_FREE,
      grantAt,
      isPremium: false,
    });
  });

  test('free with a missing grant row: null epoch (counts everything, conservative)', async () => {
    stubDeps(false, null);
    const ctx = await getQuotaContext('user-1');
    expect(ctx.grantAt).toBeNull();
    expect(ctx.limit).toBe(RECEIPT_QUOTA_FREE_LIFETIME);
  });
});
