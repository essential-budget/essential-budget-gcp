/**
 * CreditsDisplay - the Billing-page panel that shows the two credit systems:
 * the included monthly Premium Subscriber Credits (the AI allowance) and the
 * separately-purchased Icon Generation Credit packs.
 *
 * This test pins the MONETIZATION COPY of the AI meter to the credits-only
 * presentation (v2 pricing D7): the tooltips speak the AI_CREDITS_MONTHLY
 * figure with NO dollar amounts anywhere, and the subtext shows CREDITS
 * REMAINING via the shared drift-free cents -> credits mapping (fractional
 * internal cents round a started credit up; used + remaining always equals
 * the limit). InfoPopover (a click-triggered floating popover with its own
 * tests) is mocked to render its `content` inline so the tooltip string
 * CreditsDisplay passes is directly assertable; useAuth and useCreditBalance
 * are mocked so the component's own subscriber/non-subscriber branches are
 * what is under test.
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

const popoverText = () =>
  screen
    .getAllByTestId('info-popover')
    .map((p) => p.textContent ?? '')
    .join(' ');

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

  it('active subscriber: the AI tooltip speaks the 500-credit allowance with no dollar amounts (D7)', () => {
    h.hasActiveSubscription = true;
    h.aiQuota = { percentUsed: 20, usedCents: 100, limitCents: 500 };
    const { container } = render(
      <CreditsDisplay onSubscribeClick={noop} onPurchaseCreditsClick={noop} />,
    );
    expect(popoverText()).toContain('500 monthly AI credits');
    // No dollar figure may appear anywhere on the panel: the allowance is
    // presented ONLY as credits.
    expect(container.textContent).not.toContain('$');
  });

  it('non-subscriber: the subscribe tooltip offers 500 monthly AI credits with no dollar value', () => {
    h.hasActiveSubscription = false;
    const { container } = render(
      <CreditsDisplay onSubscribeClick={noop} onPurchaseCreditsClick={noop} />,
    );
    expect(popoverText()).toContain('Subscribe to get 500 monthly AI credits');
    expect(container.textContent).not.toContain('$');
  });

  it('active subscriber: the subtext shows credits REMAINING from the quota', () => {
    h.hasActiveSubscription = true;
    h.aiQuota = { percentUsed: 40, usedCents: 200, limitCents: 500 };
    render(
      <CreditsDisplay onSubscribeClick={noop} onPurchaseCreditsClick={noop} />,
    );
    // The live meter is data-driven (aiQuota.limitCents = 500): 200c used ->
    // 300 of the 500 credits left.
    expect(screen.getByText(/300 of 500 credits left/)).toBeInTheDocument();
  });

  it('fractional internal cents round a started credit up with no drift', () => {
    h.hasActiveSubscription = true;
    // 200.4c consumed: the started credit counts as used (201), leaving 299 -
    // never a "299.6" or a total that disagrees with the limit.
    h.aiQuota = { percentUsed: 41, usedCents: 200.4, limitCents: 500 };
    render(
      <CreditsDisplay onSubscribeClick={noop} onPurchaseCreditsClick={noop} />,
    );
    expect(screen.getByText(/299 of 500 credits left/)).toBeInTheDocument();
  });

  it('subtext appends the reset date when the subscription carries one', () => {
    h.hasActiveSubscription = true;
    h.aiQuota = { percentUsed: 0, usedCents: 0, limitCents: 500 };
    h.subscriptionInfo = { expiryDate: '2026-09-01T00:00:00.000Z' };
    render(
      <CreditsDisplay onSubscribeClick={noop} onPurchaseCreditsClick={noop} />,
    );
    expect(
      screen.getByText(/500 of 500 credits left \(Resets on /),
    ).toBeInTheDocument();
  });

  // ------------------------------------------------------------------
  // Combined meter: purchased rollover credits (v2 pricing D8, D-P5b)
  // ------------------------------------------------------------------

  it('purchased credits extend the ONE bar: divider at the monthly boundary, caption shows both totals', () => {
    h.hasActiveSubscription = true;
    h.aiQuota = {
      percentUsed: 0,
      usedCents: 0,
      limitCents: 500,
      purchasedBalanceCents: 500,
      purchasedDrawnWindowCents: 0,
    };
    render(
      <CreditsDisplay onSubscribeClick={noop} onPurchaseCreditsClick={noop} />,
    );
    // Both totals in one caption (owner decision D-P5b).
    expect(
      screen.getByText(/1,000 of 500 monthly \+ 500 extra credits left/),
    ).toBeInTheDocument();
    // The divider sits at the monthly-allowance boundary (500 of 1000).
    expect(screen.getByTestId('credits-meter-divider')).toHaveStyle({
      left: '50%',
    });
  });

  it('no purchased credits: no divider, caption keeps the monthly-only wording', () => {
    h.hasActiveSubscription = true;
    h.aiQuota = { percentUsed: 40, usedCents: 200, limitCents: 500 };
    render(
      <CreditsDisplay onSubscribeClick={noop} onPurchaseCreditsClick={noop} />,
    );
    expect(screen.queryByTestId('credits-meter-divider')).toBeNull();
    expect(screen.getByText(/300 of 500 credits left/)).toBeInTheDocument();
  });

  it('draws shrink the combined remaining, never the extra total (rollover accounting)', () => {
    h.hasActiveSubscription = true;
    // Monthly exhausted; 30c drawn from the pack this window, 470c left.
    h.aiQuota = {
      percentUsed: 100,
      usedCents: 500,
      limitCents: 500,
      purchasedBalanceCents: 470,
      purchasedDrawnWindowCents: 30,
    };
    render(
      <CreditsDisplay onSubscribeClick={noop} onPurchaseCreditsClick={noop} />,
    );
    expect(
      screen.getByText(/470 of 500 monthly \+ 500 extra credits left/),
    ).toBeInTheDocument();
  });

  it('blocked (no monthly headroom, no balance): the Add 500 AI Credits button appears and fires', async () => {
    h.hasActiveSubscription = true;
    h.aiQuota = { percentUsed: 100, usedCents: 500, limitCents: 500 };
    const onAdd = vi.fn();
    render(
      <CreditsDisplay
        onSubscribeClick={noop}
        onPurchaseCreditsClick={noop}
        onAddAiCreditsClick={onAdd}
      />,
    );
    const button = screen.getByTestId('add-ai-credits-button');
    expect(button).toHaveTextContent('Add 500 AI Credits');
    button.click();
    expect(onAdd).toHaveBeenCalledTimes(1);
  });

  it('not blocked: the purchase surface stays hidden (D8 - it appears when blocked)', () => {
    h.hasActiveSubscription = true;
    h.aiQuota = {
      percentUsed: 100,
      usedCents: 500,
      limitCents: 500,
      purchasedBalanceCents: 250,
      purchasedDrawnWindowCents: 250,
    };
    render(
      <CreditsDisplay
        onSubscribeClick={noop}
        onPurchaseCreditsClick={noop}
        onAddAiCreditsClick={noop}
      />,
    );
    expect(screen.queryByTestId('add-ai-credits-button')).toBeNull();
  });
});
