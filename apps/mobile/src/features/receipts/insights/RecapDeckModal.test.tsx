/**
 * RecapDeckModal tests (Plan 2, Phase 2.0c; free for all in Phase A). Every
 * viewer gets the full deck and a working Share (render image -> share ->
 * telemetry) regardless of tier - recaps are the free, shareable artifact, so
 * there is no locked slide or Unlock CTA. Sparse degrades to a scan-more
 * nudge; empty says so. The heavy bits (modal shell, image render, share
 * sheet) are stubbed so the test stays at the deck's orchestration.
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import type { ReceiptRecap } from '@my-eb-app/shared/schemas/budget-tracker';

const { mockUseRecap, mockRender, mockShare, mockTrack } = vi.hoisted(() => ({
  mockUseRecap: vi.fn(),
  mockRender: vi.fn(),
  mockShare: vi.fn(),
  mockTrack: vi.fn(),
}));

vi.mock('./useReceiptRecap', () => ({ useReceiptRecap: mockUseRecap }));
vi.mock('./recapImage', () => ({ renderRecapImage: mockRender }));
vi.mock('./shareRecap', () => ({ shareRecapImage: mockShare }));
vi.mock('@/services/onboarding-analytics.service', () => ({
  OnboardingAnalytics: { trackAction: mockTrack },
}));
vi.mock('@/core/components/StandardModalLayout', () => ({
  default: ({ isOpen, title, children, footer }: any) =>
    isOpen ? (
      <div data-testid="modal">
        <div data-testid="modal-title">{title}</div>
        {children}
        <div data-testid="modal-footer">{footer}</div>
      </div>
    ) : null,
}));
vi.mock('@ionic/react', () => ({
  IonNote: ({ children, ...rest }: any) => (
    <span data-testid={rest['data-testid']}>{children}</span>
  ),
  IonSpinner: () => <span data-testid="spinner" />,
}));
vi.mock('@/core/hooks/useAppToast', () => ({
  useAppToast: () => ({ present: vi.fn() }),
}));

import RecapDeckModal from './RecapDeckModal';

const premiumYear: ReceiptRecap = {
  period: 'year',
  key: '2025',
  tier: 'premium',
  state: 'ready',
  cur: 'USD',
  receiptsScanned: 40,
  itemsBought: 200,
  totalSpend: 50000,
  storesVisited: 4,
  topStore: { store: 'Kroger', visits: 20, spend: 30000 },
  topProducts: [{ prod: 'milk', name: 'Milk', total: 1710, count: 5 }],
  savings: { total: 1800, count: 3, products: [], cur: 'USD' },
  inflationPct: 4.2,
  movers: [],
  delights: [{ kind: 'most-bought', name: 'Milk', value: 5, unit: 'times' }],
  basis: { receipts: 40, products: 10, months: 8, conf: 'high' },
};

function renderDeck(over: {
  data?: ReceiptRecap | null;
  isLoading?: boolean;
  error?: boolean;
  period?: 'year' | 'month';
}) {
  mockUseRecap.mockReturnValue({
    data: over.data ?? null,
    isLoading: over.isLoading ?? false,
    error: over.error ?? false,
  });
  return render(
    <RecapDeckModal
      budgetId="b1"
      period={over.period ?? 'year'}
      periodKey={over.data?.key ?? '2025'}
      currency="USD"
      isOpen
      onClose={() => {}}
    />,
  );
}

beforeEach(() => {
  mockUseRecap.mockReset();
  mockRender
    .mockReset()
    .mockResolvedValue(new Blob(['x'], { type: 'image/png' }));
  mockShare.mockReset().mockResolvedValue('shared');
  mockTrack.mockReset();
});

describe('RecapDeckModal', () => {
  it('premium ready: full deck of slides, and Share renders + shares the image', async () => {
    renderDeck({ data: premiumYear, period: 'year' });
    expect(screen.getByTestId('recap-slide-cover')).toBeTruthy();
    expect(screen.getByTestId('recap-slide-counters')).toBeTruthy();
    expect(screen.getByTestId('recap-slide-top')).toBeTruthy();
    expect(screen.getByTestId('recap-slide-stats')).toBeTruthy();
    expect(screen.getByTestId('recap-slide-delights')).toBeTruthy();
    expect(mockTrack).toHaveBeenCalledWith('receipt_recap_open', {
      period: 'year',
      tier: 'premium',
    });

    fireEvent.click(screen.getByTestId('recap-share'));
    await waitFor(() => expect(mockShare).toHaveBeenCalled());
    expect(mockRender).toHaveBeenCalled();
    expect(mockTrack).toHaveBeenCalledWith('receipt_recap_share', {
      period: 'year',
      outcome: 'shared',
    });
  });

  it('free: gets the full shareable deck (recaps are free), no lock/unlock', () => {
    // The backend returns the full payload for free now, so the free deck is
    // identical to premium bar the reported tier.
    renderDeck({ data: { ...premiumYear, tier: 'free' } });
    expect(screen.getByTestId('recap-slide-top')).toBeTruthy();
    expect(screen.getByTestId('recap-slide-stats')).toBeTruthy();
    expect(screen.getByTestId('recap-slide-delights')).toBeTruthy();
    // Share, not a lock or an unlock CTA.
    expect(screen.getByTestId('recap-share')).toBeTruthy();
    expect(screen.queryByTestId('recap-slide-locked')).toBeNull();
    expect(screen.queryByTestId('recap-unlock')).toBeNull();
  });

  it('sparse premium: a scan-more nudge instead of thin stats', () => {
    renderDeck({ data: { ...premiumYear, state: 'sparse' } });
    expect(screen.getByTestId('recap-slide-nudge')).toBeTruthy();
    expect(screen.queryByTestId('recap-slide-top')).toBeNull();
  });

  it('empty period says so and offers no share', () => {
    renderDeck({ data: { ...premiumYear, state: 'empty' } });
    expect(screen.getByTestId('recap-empty')).toBeTruthy();
    expect(screen.queryByTestId('recap-share')).toBeNull();
  });

  it('shows a spinner while loading', () => {
    renderDeck({ data: null, isLoading: true });
    expect(screen.getByTestId('recap-loading')).toBeTruthy();
  });
});
