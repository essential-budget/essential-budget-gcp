/**
 * Unit Tests: buildPromotionalGrantPlan
 *
 * Pure decision logic for manual/admin promotional credit grants. No DB/Redis
 * mocking is needed (the helper has no IO imports), so this test is immune to
 * the cross-file mock.module leakage that affects service-level tests.
 *
 * Covers:
 * - the credit-pack record (source 'promotion', priceId 'manual_grant', $0)
 * - the audit record (credits_granted_promotion + reason/grantedBy in eventData)
 * - the MAX_BALANCE ceiling
 * - rejection of non-positive / non-integer amounts
 */

import { describe, it, expect } from 'bun:test';
import { CREDIT_CONSTANTS } from '@my-eb-app/shared';
import {
  buildPromotionalGrantPlan,
  type GrantPromotionalCreditsParams,
} from '../promotional-grant';

const NOW = 1_700_000_000_000; // fixed timestamp for deterministic transactionId

const baseParams: GrantPromotionalCreditsParams = {
  pgUserId: 'user-123',
  firebaseUid: 'fb-123',
  userEmail: 'user@example.com',
  credits: 100,
  reason: 'Support goodwill',
  grantedBy: 'james',
};

describe('buildPromotionalGrantPlan', () => {
  it('builds a promotion credit-pack record for the requested amount', () => {
    const { pack } = buildPromotionalGrantPlan(baseParams, 0, NOW);

    expect(pack.source).toBe('promotion');
    expect(pack.creditsPurchased).toBe(100);
    expect(pack.amountPaid).toBe(0);
    expect(pack.currency).toBe('USD');
    expect(pack.priceId).toBe('manual_grant');
    expect(pack.userId).toBe('user-123');
    expect(pack.userEmail).toBe('user@example.com');
    expect(pack.transactionId).toBe(`promo_user-123_${NOW}`);
  });

  it('builds a credits_granted_promotion audit record with reason and grantedBy', () => {
    const { audit } = buildPromotionalGrantPlan(baseParams, 0, NOW);

    expect(audit.eventType).toBe('credits_granted_promotion');
    // Records $0 explicitly (no money moved), matching credits_granted_premium_signup.
    expect(audit.amount).toBe(0);
    expect(audit.currency).toBe('USD');
    expect(audit.userId).toBe('user-123');
    expect(audit.userEmail).toBe('user@example.com');
    expect(audit.eventData.credits).toBe(100);
    expect(audit.eventData.reason).toBe('Support goodwill');
    expect(audit.eventData.grantedBy).toBe('james');
  });

  it('defaults grantedBy to "unknown" when not provided', () => {
    const { grantedBy: _omit, ...withoutGrantedBy } = baseParams;
    const { audit } = buildPromotionalGrantPlan(withoutGrantedBy, 0, NOW);
    expect(audit.eventData.grantedBy).toBe('unknown');
  });

  it('allows a grant that lands exactly on MAX_BALANCE', () => {
    const credits = 100;
    const currentTotal = CREDIT_CONSTANTS.MAX_BALANCE - credits;
    expect(() =>
      buildPromotionalGrantPlan({ ...baseParams, credits }, currentTotal, NOW),
    ).not.toThrow();
  });

  it('rejects a grant that would exceed MAX_BALANCE', () => {
    const currentTotal = CREDIT_CONSTANTS.MAX_BALANCE - 50;
    expect(() =>
      buildPromotionalGrantPlan(
        { ...baseParams, credits: 100 },
        currentTotal,
        NOW,
      ),
    ).toThrow(/maximum balance/i);
  });

  it('rejects non-positive or non-integer amounts', () => {
    expect(() =>
      buildPromotionalGrantPlan({ ...baseParams, credits: 0 }, 0, NOW),
    ).toThrow();
    expect(() =>
      buildPromotionalGrantPlan({ ...baseParams, credits: -5 }, 0, NOW),
    ).toThrow();
    expect(() =>
      buildPromotionalGrantPlan({ ...baseParams, credits: 1.5 }, 0, NOW),
    ).toThrow();
  });
});
