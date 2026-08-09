/**
 * AddAiCreditsModal - the "Add 500 AI Credits" purchase surface (v2 pricing
 * D8). Pins:
 *  - the single pack renders from GET /api/credits/prices (aiPack), with the
 *    one-time price and the rollover explanation, and no dollar string other
 *    than the pack price;
 *  - Purchase opens the Paddle checkout with the pack's price id and the
 *    signed-in user's identity;
 *  - a completed checkout waits for processing, then shows the complete
 *    state and refreshes the AI quota (the combined meter's data source);
 *  - a missing price id (env not configured) leaves Purchase disabled.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const h = vi.hoisted(() => ({
  refreshAiQuota: vi.fn(async () => {}),
  presentWarning: vi.fn(),
  presentApiError: vi.fn(),
  paymentService: {
    initialize: vi.fn(async () => {}),
    openCheckout: vi.fn(),
    closeCheckout: vi.fn(),
    waitForPurchaseCompletion: vi.fn(async () => ({ found: true })),
  },
  fetchResponse: {
    ok: true,
    json: async () => ({
      tiers: [],
      aiPack: {
        priceId: 'pri_ai_500',
        credits: 500,
        price: 6.99,
        priceFmt: '$6.99',
      },
    }),
  } as { ok: boolean; json: () => Promise<unknown> },
}));

vi.mock('@/core/components/StandardModalLayout', () => ({
  default: ({ isOpen, title, children, onClose }: any) =>
    isOpen ? (
      <div>
        <h1>{title}</h1>
        <button data-testid="modal-close" onClick={onClose} />
        {children}
      </div>
    ) : null,
}));
vi.mock('@ionic/react', () => ({
  IonSpinner: () => <span data-testid="spinner" />,
  IonText: ({ children }: any) => <span>{children}</span>,
  IonIcon: () => <span data-testid="ion-icon" />,
  IonButton: ({ children, onClick, disabled, ...rest }: any) => (
    <button
      onClick={onClick}
      disabled={disabled}
      data-testid={rest['data-testid']}
    >
      {children}
    </button>
  ),
}));
vi.mock('@/core/services/payment', () => ({
  paymentService: h.paymentService,
}));
vi.mock('@/core/features/user-account/contexts/AuthContext', () => ({
  useAuth: () => ({
    user: { email: 'user@example.com', uid: 'fb-uid-1' },
    refreshAiQuota: h.refreshAiQuota,
  }),
}));
vi.mock('@/services/api/fetchWithAuth', () => ({
  fetchWithAuth: vi.fn(async () => h.fetchResponse),
}));
vi.mock('@/core/hooks/useAppToast', () => ({
  useAppToast: () => ({
    presentWarning: h.presentWarning,
    presentApiError: h.presentApiError,
  }),
}));
vi.mock('@/core/contexts/ThemeContext', () => ({
  useTheme: () => ({ isDark: false, palette: { pal: ['#336699'] } }),
}));
vi.mock('./AddAiCreditsModal.scss', () => ({}));

import { AddAiCreditsModal } from './AddAiCreditsModal';

type CheckoutEvent =
  | { type: 'completed'; transactionId?: string }
  | { type: 'closed' }
  | { type: 'error'; error?: string };

const lastCheckout = () => {
  const calls = h.paymentService.openCheckout.mock.calls;
  return calls[calls.length - 1];
};

describe('AddAiCreditsModal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    h.fetchResponse = {
      ok: true,
      json: async () => ({
        tiers: [],
        aiPack: {
          priceId: 'pri_ai_500',
          credits: 500,
          price: 6.99,
          priceFmt: '$6.99',
        },
      }),
    };
  });

  it('renders the single one-time pack with the rollover explanation', async () => {
    render(<AddAiCreditsModal isOpen onClose={vi.fn()} />);

    expect(screen.getByText('Add 500 AI Credits')).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByTestId('ai-pack-offer')).toBeInTheDocument(),
    );
    expect(screen.getByText('500 AI Credits')).toBeInTheDocument();
    expect(screen.getByText(/\$6\.99 \+ tax/)).toBeInTheDocument();
    // The rollover mechanic in plain words (monthly spends first, no expiry).
    expect(
      screen.getByText(/only after your monthly credits run out/),
    ).toBeInTheDocument();
    expect(screen.getByTestId('ai-pack-purchase')).toBeEnabled();
  });

  it('opens the Paddle checkout with the pack price id and the user identity', async () => {
    render(<AddAiCreditsModal isOpen onClose={vi.fn()} />);
    await waitFor(() =>
      expect(screen.getByTestId('ai-pack-purchase')).toBeEnabled(),
    );

    await userEvent.click(screen.getByTestId('ai-pack-purchase'));

    expect(h.paymentService.initialize).toHaveBeenCalledTimes(1);
    expect(h.paymentService.openCheckout).toHaveBeenCalledTimes(1);
    const [priceId, email, uid] = lastCheckout();
    expect(priceId).toBe('pri_ai_500');
    expect(email).toBe('user@example.com');
    expect(uid).toBe('fb-uid-1');
  });

  it('a completed checkout confirms processing, refreshes the quota, and shows the complete state', async () => {
    render(<AddAiCreditsModal isOpen onClose={vi.fn()} />);
    await waitFor(() =>
      expect(screen.getByTestId('ai-pack-purchase')).toBeEnabled(),
    );
    await userEvent.click(screen.getByTestId('ai-pack-purchase'));

    const onEvent = lastCheckout()[3] as (e: CheckoutEvent) => Promise<void>;
    await onEvent({ type: 'completed', transactionId: 'txn_ai_1' });

    expect(h.paymentService.waitForPurchaseCompletion).toHaveBeenCalledWith(
      'txn_ai_1',
    );
    expect(h.paymentService.closeCheckout).toHaveBeenCalled();
    expect(h.refreshAiQuota).toHaveBeenCalled();
    await waitFor(() =>
      expect(screen.getByTestId('ai-pack-complete')).toBeInTheDocument(),
    );
    expect(
      screen.getByText(/extra credits you purchased never expire/),
    ).toBeInTheDocument();
  });

  it('a closed checkout returns to the purchase state without warnings', async () => {
    render(<AddAiCreditsModal isOpen onClose={vi.fn()} />);
    await waitFor(() =>
      expect(screen.getByTestId('ai-pack-purchase')).toBeEnabled(),
    );
    await userEvent.click(screen.getByTestId('ai-pack-purchase'));

    const onEvent = lastCheckout()[3] as (e: CheckoutEvent) => Promise<void>;
    await onEvent({ type: 'closed' });

    await waitFor(() =>
      expect(screen.getByTestId('ai-pack-purchase')).toBeInTheDocument(),
    );
    expect(h.presentWarning).not.toHaveBeenCalled();
  });

  it('a missing price id (unconfigured env) leaves Purchase disabled', async () => {
    h.fetchResponse = {
      ok: true,
      json: async () => ({
        tiers: [],
        aiPack: { priceId: '', credits: 500, price: 6.99, priceFmt: '$6.99' },
      }),
    };
    render(<AddAiCreditsModal isOpen onClose={vi.fn()} />);
    await waitFor(() =>
      expect(screen.getByTestId('ai-pack-purchase')).toBeInTheDocument(),
    );
    expect(screen.getByTestId('ai-pack-purchase')).toBeDisabled();
  });

  it('a checkout error keeps the modal usable and warns', async () => {
    render(<AddAiCreditsModal isOpen onClose={vi.fn()} />);
    await waitFor(() =>
      expect(screen.getByTestId('ai-pack-purchase')).toBeEnabled(),
    );
    await userEvent.click(screen.getByTestId('ai-pack-purchase'));

    const onEvent = lastCheckout()[3] as (e: CheckoutEvent) => Promise<void>;
    await onEvent({ type: 'error', error: 'declined' });

    expect(h.presentWarning).toHaveBeenCalledWith(
      'Payment failed. Please try again or use a different payment method.',
    );
    await waitFor(() =>
      expect(screen.getByTestId('ai-pack-purchase')).toBeInTheDocument(),
    );
  });

  it('a failed pricing load surfaces an API error and leaves Purchase disabled', async () => {
    h.fetchResponse = { ok: false, json: async () => ({}) };
    render(<AddAiCreditsModal isOpen onClose={vi.fn()} />);
    await waitFor(() => expect(h.presentApiError).toHaveBeenCalled());
    // No price id loaded: the offer renders its default copy but cannot start
    // a checkout.
    expect(screen.getByTestId('ai-pack-purchase')).toBeDisabled();
  });

  it('a completed event without a transaction id still completes and refreshes', async () => {
    render(<AddAiCreditsModal isOpen onClose={vi.fn()} />);
    await waitFor(() =>
      expect(screen.getByTestId('ai-pack-purchase')).toBeEnabled(),
    );
    await userEvent.click(screen.getByTestId('ai-pack-purchase'));

    const onEvent = lastCheckout()[3] as (e: CheckoutEvent) => Promise<void>;
    await onEvent({ type: 'completed' });

    expect(h.paymentService.waitForPurchaseCompletion).not.toHaveBeenCalled();
    expect(h.refreshAiQuota).toHaveBeenCalled();
    await waitFor(() =>
      expect(screen.getByTestId('ai-pack-complete')).toBeInTheDocument(),
    );
  });

  it('an unfound purchase after reconciliation warns that processing continues', async () => {
    h.paymentService.waitForPurchaseCompletion.mockResolvedValueOnce({
      found: false,
    });
    render(<AddAiCreditsModal isOpen onClose={vi.fn()} />);
    await waitFor(() =>
      expect(screen.getByTestId('ai-pack-purchase')).toBeEnabled(),
    );
    await userEvent.click(screen.getByTestId('ai-pack-purchase'));

    const onEvent = lastCheckout()[3] as (e: CheckoutEvent) => Promise<void>;
    await onEvent({ type: 'completed', transactionId: 'txn_ai_1' });

    expect(h.presentWarning).toHaveBeenCalledWith(
      'Purchase processing. Credits will appear within 1 hour.',
    );
    expect(screen.queryByTestId('ai-pack-complete')).toBeNull();
  });

  it('a confirmation-wait failure still completes optimistically (credits arrive via webhook)', async () => {
    h.paymentService.waitForPurchaseCompletion.mockRejectedValueOnce(
      new Error('poll failed'),
    );
    render(<AddAiCreditsModal isOpen onClose={vi.fn()} />);
    await waitFor(() =>
      expect(screen.getByTestId('ai-pack-purchase')).toBeEnabled(),
    );
    await userEvent.click(screen.getByTestId('ai-pack-purchase'));

    const onEvent = lastCheckout()[3] as (e: CheckoutEvent) => Promise<void>;
    await onEvent({ type: 'completed', transactionId: 'txn_ai_1' });

    expect(h.refreshAiQuota).toHaveBeenCalled();
    await waitFor(() =>
      expect(screen.getByTestId('ai-pack-complete')).toBeInTheDocument(),
    );
  });

  it('a checkout-open failure resets the purchase state with an API error', async () => {
    h.paymentService.initialize.mockRejectedValueOnce(new Error('paddle down'));
    render(<AddAiCreditsModal isOpen onClose={vi.fn()} />);
    await waitFor(() =>
      expect(screen.getByTestId('ai-pack-purchase')).toBeEnabled(),
    );
    await userEvent.click(screen.getByTestId('ai-pack-purchase'));

    expect(h.presentApiError).toHaveBeenCalled();
    expect(h.paymentService.openCheckout).not.toHaveBeenCalled();
    expect(screen.getByTestId('ai-pack-purchase')).toBeEnabled();
  });

  it('the modal refuses to close while a purchase is in flight, then closes normally', async () => {
    const onClose = vi.fn();
    render(<AddAiCreditsModal isOpen onClose={onClose} />);
    await waitFor(() =>
      expect(screen.getByTestId('ai-pack-purchase')).toBeEnabled(),
    );
    await userEvent.click(screen.getByTestId('ai-pack-purchase'));
    expect(screen.getByText('Confirming your purchase...')).toBeInTheDocument();

    // In flight: the close guard swallows the request.
    await userEvent.click(screen.getByTestId('modal-close'));
    expect(onClose).not.toHaveBeenCalled();

    // Checkout dismissed: closing works again.
    const onEvent = lastCheckout()[3] as (e: CheckoutEvent) => Promise<void>;
    await onEvent({ type: 'closed' });
    await waitFor(() =>
      expect(screen.getByTestId('ai-pack-purchase')).toBeInTheDocument(),
    );
    await userEvent.click(screen.getByTestId('modal-close'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
