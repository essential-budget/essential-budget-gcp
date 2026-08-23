/**
 * The subscription page's two silent-failure surfaces.
 *
 * 1. The feature-icon map. `PREMIUM_FEATURES` names icons as strings;
 *    `getIconForFeature` resolves them to ionicons. An unmapped name fails
 *    SILENTLY - the feature renders a blank 2rem box where its icon belongs -
 *    so the only guard is pinning that every listed feature resolves.
 *    (receipt-outline and images-outline shipped unmapped exactly this way;
 *    found while adding sync-outline for Receipt-Based Budgeting, D5.)
 * 2. The "Will cancel on ..." row (defect D-061). It is gated on
 *    `status.cancelAtPeriodEnd`, which the backend could not send until
 *    migration 131 gave the flag a column, so the row had never rendered for
 *    a real user. Nothing else fails when this row is wrong: the page still
 *    looks complete while telling a leaving subscriber their plan renews.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { DateUtils } from '@my-eb-app/shared';
import { render, screen, act } from '@testing-library/react';
import { PREMIUM_FEATURES } from '@my-eb-app/shared';

const h = vi.hoisted(() => ({
  creditsDisplayProps: null as null | {
    onAddAiCreditsClick?: () => void;
    onPurchaseCreditsClick: () => void;
  },
  addAiCreditsProps: null as null | { isOpen: boolean; onClose: () => void },
  /** Overrides folded into the emitted subscription state, per test. */
  statusOverrides: {} as Record<string, unknown>,
}));

// The component module drags in payment/plaid/credits singletons and modals;
// the service stubs emit a settled premium state so the page renders, and
// the credits panel/modal mocks capture their props for the wiring test.
vi.mock('../services/SubscriptionService', () => ({
  subscriptionService: {
    getSubscriptionStatus: () => ({
      subscribe: (cb: (s: unknown) => void) => {
        cb({
          tier: 'premium',
          status: 'active',
          features: {
            aiAssistant: true,
            advancedCharts: true,
            priceIntelligence: true,
            unlimitedBudgets: true,
          },
          ...h.statusOverrides,
        });
        return { unsubscribe: vi.fn() };
      },
    }),
    isLoading: () => ({
      subscribe: (cb: (v: boolean) => void) => {
        cb(false);
        return { unsubscribe: vi.fn() };
      },
    }),
    getError: () => ({
      subscribe: (cb: (v: null) => void) => {
        cb(null);
        return { unsubscribe: vi.fn() };
      },
    }),
    refreshSubscriptionStatus: vi.fn(async () => {}),
  },
}));
vi.mock('@/core/services/payment', () => ({ paymentService: {} }));
vi.mock('./SubscribeToPremiumModal', () => ({
  SubscribeToPremiumModal: () => null,
}));
vi.mock('./CreditsDisplay', () => ({
  CreditsDisplay: (props: never) => {
    h.creditsDisplayProps = props;
    return null;
  },
}));
vi.mock('./PlaidCancellationWarning', () => ({
  PlaidCancellationWarning: () => null,
}));
vi.mock('@/features/credits', () => ({
  PurchaseCreditsModal: () => null,
  AddAiCreditsModal: (props: { isOpen: boolean; onClose: () => void }) => {
    h.addAiCreditsProps = props;
    return props.isOpen ? <div data-testid="ai-credits-modal-open" /> : null;
  },
}));
vi.mock('@/features/plaid', () => ({
  usePlaidAccounts: () => ({ accounts: [], hasConnectedAccounts: false }),
}));
vi.mock('./SubscriptionManagement.scss', () => ({}));

import {
  getIconForFeature,
  SubscriptionManagement,
} from './SubscriptionManagement';

/** The two icons rendered as custom components, not through the ionicon map. */
const CUSTOM_ICONS = new Set(['eb-pig', 'landmark']);

describe('getIconForFeature', () => {
  it('resolves an ionicon for EVERY listed premium feature (no silent blank boxes)', () => {
    for (const feature of PREMIUM_FEATURES) {
      if (CUSTOM_ICONS.has(feature.icon)) continue;
      expect
        .soft(getIconForFeature(feature.icon), `unmapped icon: ${feature.icon}`)
        .toBeDefined();
    }
  });

  it('resolves the Receipt-Based Budgeting sync icon (D5 entry)', () => {
    expect(getIconForFeature('sync-outline')).toBeDefined();
  });

  it('returns undefined for an unknown name (the render falls back explicitly)', () => {
    expect(getIconForFeature('no-such-icon')).toBeUndefined();
  });
});

describe('Pending cancellation row (D-061)', () => {
  const NEXT_BILLING = new Date('2026-09-17T12:00:00.000Z');

  beforeEach(() => {
    h.statusOverrides = {};
  });

  it('names the stop date when the subscription is scheduled to cancel', () => {
    h.statusOverrides = {
      cancelAtPeriodEnd: true,
      currentPeriodEnd: NEXT_BILLING,
      billing: { nextBillingDate: NEXT_BILLING },
    };

    render(<SubscriptionManagement />);

    expect(screen.getByText('Cancellation')).toBeInTheDocument();
    expect(
      screen.getByText(
        `Will cancel on ${DateUtils.formatDate(NEXT_BILLING, 'medium')}`,
      ),
    ).toBeInTheDocument();
  });

  it('stays silent while the subscription is renewing', () => {
    h.statusOverrides = {
      cancelAtPeriodEnd: false,
      billing: { nextBillingDate: NEXT_BILLING },
    };

    render(<SubscriptionManagement />);

    expect(screen.queryByText('Cancellation')).toBeNull();
    // The next billing date still renders; only the cancellation row is gated.
    expect(screen.getByText('Next Billing Date')).toBeInTheDocument();
  });

  it('falls back to the period-end wording when no billing date is known', () => {
    h.statusOverrides = { cancelAtPeriodEnd: true };

    render(<SubscriptionManagement />);

    expect(screen.getByText('Will cancel at period end')).toBeInTheDocument();
  });

  it('never claims a complimentary Premium is ending', () => {
    // A manual owner grant has no Paddle subscription behind it, so a stale
    // flag must not produce a cancellation date nobody scheduled.
    h.statusOverrides = {
      cancelAtPeriodEnd: true,
      manualPremiumOverride: true,
      billing: { nextBillingDate: NEXT_BILLING },
    };

    render(<SubscriptionManagement />);

    expect(screen.queryByText('Cancellation')).toBeNull();
  });
});

describe('AddAiCreditsModal wiring (D8)', () => {
  beforeEach(() => {
    h.creditsDisplayProps = null;
    h.addAiCreditsProps = null;
    h.statusOverrides = {};
  });

  it('the credits panel Add-500 action opens the purchase modal; close hides it', () => {
    render(<SubscriptionManagement />);

    expect(typeof h.creditsDisplayProps?.onAddAiCreditsClick).toBe('function');
    expect(screen.queryByTestId('ai-credits-modal-open')).toBeNull();

    act(() => h.creditsDisplayProps!.onAddAiCreditsClick!());
    expect(screen.getByTestId('ai-credits-modal-open')).toBeInTheDocument();

    act(() => h.addAiCreditsProps!.onClose());
    expect(screen.queryByTestId('ai-credits-modal-open')).toBeNull();
  });
});
