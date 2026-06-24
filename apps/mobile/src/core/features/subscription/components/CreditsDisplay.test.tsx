/**
 * CreditsDisplay - the Billing-page panel that shows the two credit systems:
 * the included monthly Premium Subscriber Credits (the AI quota) and the
 * separately-purchased Icon Generation Credit packs.
 *
 * This test pins the MONETIZATION COPY in the two AI-quota InfoPopover tooltips
 * to the canonical figure ($5 / 500 credits = MONTHLY_AI_BUDGET_CENTS, 500). The
 * "$3 / 300 credits" copy was stale after the 2026-06-20 budget bump and is
 * corrected in slice 9.7 (D19: "$5 is correct, fix the copy"); these assertions
 * fail loudly if it ever regresses. InfoPopover (a click-triggered floating
 * popover with its own tests) is mocked to render its `content` inline so the
 * tooltip string CreditsDisplay passes is directly assertable; useAuth and
 * useCreditBalance are mocked so the component's own subscriber/non-subscriber
 * branches are what is under test.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { AiQuota } from '@/core/features/user-account/contexts/AuthContext';

const h = vi.hoisted(() => ({
  aiQuota: null as AiQuota | null,
  hasActiveSubscription: false,
  subscriptionInfo: null as { expiryDate?: string; status?: string } | null,
  creditBalance: null as {
    packs: Array<{ creditsPurchased: number }>;
    total: number;
  } | null,
  creditsLoading: false,
  isLowBalance: false,
  isExpiringSoon: false,
  daysUntilExpiration: null as number | null,
}));

// InfoPopover renders its content only inside a click-triggered FloatingPortal in
// the real app; render the content inline here so the literal tooltip copy this
// component passes is directly assertable (InfoPopover's float mechanics have
// their own test).
vi.mock('@/core/components/InfoPopover', () => ({
  default: ({ content }: { content: React.ReactNode }) => (
    <span data-testid="info-popover">{content}</span>
  ),
}));
vi.mock('@/core/components/Icon', () => ({
  Icon: () => <span data-testid="icon" />,
}));
vi.mock('@/core/features/user-account/contexts/AuthContext', () => ({
  useAuth: () => ({
    aiQuota: h.aiQuota,
    hasActiveSubscription: h.hasActiveSubscription,
    subscriptionInfo: h.subscriptionInfo,
  }),
}));
vi.mock('@/features/credits', () => ({
  useCreditBalance: () => ({
    balance: h.creditBalance,
    isLoading: h.creditsLoading,
    isLowBalance: h.isLowBalance,
    isExpiringSoon: h.isExpiringSoon,
    daysUntilExpiration: h.daysUntilExpiration,
  }),
}));
vi.mock('./CreditsDisplay.scss', () => ({}));

import { CreditsDisplay } from './CreditsDisplay';

const noop = () => {};

describe('CreditsDisplay', () => {
  beforeEach(() => {
    h.aiQuota = null;
    h.hasActiveSubscription = false;
    h.subscriptionInfo = null;
    h.creditBalance = null;
    h.creditsLoading = false;
    h.isLowBalance = false;
    h.isExpiringSoon = false;
    h.daysUntilExpiration = null;
  });

  it('active subscriber: AI-quota tooltip states the $5 / 500-credit monthly allowance', () => {
    h.hasActiveSubscription = true;
    h.aiQuota = { percentUsed: 20, usedCents: 100, limitCents: 500 };
    render(
      <CreditsDisplay onSubscribeClick={noop} onPurchaseCreditsClick={noop} />,
    );
    const popovers = screen.getAllByTestId('info-popover');
    const text = popovers.map((p) => p.textContent ?? '').join(' ');
    expect(text).toContain('500-credit ($5)');
    // The corrected figure must not regress to the stale $3 / 300-credit copy.
    expect(text).not.toContain('300-credit');
    expect(text).not.toContain('($3)');
  });

  it('non-subscriber: subscribe tooltip offers 500 monthly AI credits ($5 value)', () => {
    h.hasActiveSubscription = false;
    render(
      <CreditsDisplay onSubscribeClick={noop} onPurchaseCreditsClick={noop} />,
    );
    const popovers = screen.getAllByTestId('info-popover');
    const text = popovers.map((p) => p.textContent ?? '').join(' ');
    expect(text).toContain('500 monthly AI credits ($5 value)');
    expect(text).not.toContain('300 monthly AI credits');
    expect(text).not.toContain('($3 value)');
  });

  it('active subscriber: the usage subtext renders the limit returned by the quota', () => {
    h.hasActiveSubscription = true;
    h.aiQuota = { percentUsed: 40, usedCents: 200, limitCents: 500 };
    render(
      <CreditsDisplay onSubscribeClick={noop} onPurchaseCreditsClick={noop} />,
    );
    // The live meter is data-driven (aiQuota.limitCents = 500), which is why the
    // tooltip copy must match it rather than a hardcoded stale number.
    expect(screen.getByText(/200 of 500 used - 40%/)).toBeInTheDocument();
  });
});
