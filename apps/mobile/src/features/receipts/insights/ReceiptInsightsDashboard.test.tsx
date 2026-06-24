/**
 * ReceiptInsightsDashboard tests (Phase A / decision 10): personal analytics
 * ("My Receipts") are FREE for everyone - every viewer sees the real cards,
 * there are no locked previews and no paywall in the dashboard. A segment
 * toggle switches to the Shared Receipts (community) panel. The heavy children
 * (D3 sparkline, product detail, recap card, shared panel) are stubbed so the
 * test stays at the orchestration layer.
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import type { ReceiptInsightsDashboard as DashboardData } from '@my-eb-app/shared/schemas/budget-tracker';

const { mockGetInsights, mockTrackAction, changedStub } = vi.hoisted(() => ({
  mockGetInsights: vi.fn(),
  mockTrackAction: vi.fn(),
  // Minimal observable stub: the hook subscribes for live refresh, but this
  // suite never emits (the SSE refetch behavior is covered in the hook test).
  changedStub: {
    pipe: () => ({ subscribe: () => ({ unsubscribe: () => {} }) }),
  },
}));

vi.mock('../services/ReceiptApiService', () => ({
  receiptApiService: {
    getInsights: mockGetInsights,
    receiptsChanged$: changedStub,
  },
}));
vi.mock('@/services/onboarding-analytics.service', () => ({
  OnboardingAnalytics: { trackAction: mockTrackAction },
}));
vi.mock('@ionic/react', () => ({
  IonNote: ({ children, ...rest }: any) => (
    <span data-testid={rest['data-testid']}>{children}</span>
  ),
  IonLabel: ({ children }: any) => <span>{children}</span>,
  // Mode toggle: clicking a button bubbles to the segment, which reads the
  // clicked button's value and fires onIonChange (mirrors Ionic's behavior).
  IonSegment: ({ children, onIonChange, ...rest }: any) => (
    <div
      data-testid={rest['data-testid']}
      onClick={(e: any) => {
        const value = e.target?.getAttribute?.('data-value');
        if (value) onIonChange?.({ detail: { value } });
      }}
    >
      {children}
    </div>
  ),
  IonSegmentButton: ({ children, value, ...rest }: any) => (
    <button data-testid={rest['data-testid']} data-value={value}>
      {children}
    </button>
  ),
  IonSpinner: () => <span data-testid="spinner" />,
}));
vi.mock('@/core/components/Icon', () => ({ Icon: () => <span /> }));
vi.mock('./components/Sparkline', () => ({
  default: () => <svg data-testid="sparkline" />,
}));
vi.mock('./ProductDetailModal', () => ({ default: () => null }));
vi.mock('./MonthInReceiptsCard', () => ({
  default: () => <div data-testid="recap-card" />,
}));

import ReceiptInsightsDashboard from './ReceiptInsightsDashboard';

const ready = (over: Partial<DashboardData>): DashboardData => ({
  tier: 'premium',
  hasReceipts: true,
  cur: 'USD',
  inflation: {
    state: 'ready',
    headlinePct: 4.2,
    baselineLabel: 'vs your earliest prices',
    series: [
      { month: '2026-01', value: 100 },
      { month: '2026-02', value: 104.2 },
    ],
    comparisonPct: null,
    cur: 'USD',
    basis: { receipts: 5, products: 3, months: 2, conf: 'medium' },
  },
  priceWatch: [
    {
      prod: 'milk',
      name: 'Milk',
      current: 348,
      pct: 12,
      spark: [{ month: '2026-01', price: 310 }],
      best: 299,
      bestStore: 'Kroger',
      bestDate: '2026-01-10',
      count: 4,
    },
  ],
  shrinkflation: [],
  storeShowdown: {
    state: 'sparse',
    basketSize: 0,
    comparedCount: 0,
    stores: [],
    cheapest: null,
    mostShopped: null,
    savedPerBasket: 0,
    cur: 'USD',
  },
  savings: { total: 0, count: 0, products: [], cur: 'USD' },
  topProducts: [{ prod: 'milk', name: 'Milk', total: 920, count: 4 }],
  ...over,
});

const PREMIUM = ready({});
// Free now gets the SAME full card set; only the reported tier differs.
const FREE = ready({ tier: 'free' });

const EMPTY = ready({
  hasReceipts: false,
  priceWatch: [],
  topProducts: [],
  inflation: {
    state: 'empty',
    headlinePct: null,
    baselineLabel: 'vs your earliest prices',
    series: [],
    comparisonPct: null,
    cur: 'USD',
    basis: { receipts: 0, products: 0, months: 0, conf: 'low' },
  },
});

describe('ReceiptInsightsDashboard', () => {
  beforeEach(() => {
    mockGetInsights.mockReset();
    mockTrackAction.mockReset();
  });

  it('shows the personal insight cards (free for everyone) and drills in', async () => {
    mockGetInsights.mockResolvedValue(PREMIUM);
    render(<ReceiptInsightsDashboard budgetId="b1" currency="USD" />);
    expect(await screen.findByTestId('insight-pricewatch')).toBeTruthy();
    expect(screen.getByTestId('insight-topproducts')).toBeTruthy();
    expect(screen.getByTestId('insight-hero')).toBeTruthy();

    fireEvent.click(screen.getByTestId('pricewatch-row-milk'));
    expect(mockTrackAction).toHaveBeenCalledWith(
      'receipt_insight_product_open',
      { source: 'pricewatch' },
    );
  });

  it('free viewer gets the full cards too - no locked previews', async () => {
    mockGetInsights.mockResolvedValue(FREE);
    render(<ReceiptInsightsDashboard budgetId="b1" currency="USD" />);
    expect(await screen.findByTestId('insight-pricewatch')).toBeTruthy();
    expect(screen.getByTestId('insight-topproducts')).toBeTruthy();
    // The old locked previews are gone entirely.
    expect(screen.queryByTestId('insight-locked-pricewatch')).toBeNull();
    // tier is still reported for telemetry, even though it no longer gates.
    // dashboardView fires in a mount effect, which can flush AFTER the cards
    // appear under a loaded suite - await it instead of asserting on the same tick.
    await waitFor(() =>
      expect(mockTrackAction).toHaveBeenCalledWith(
        'receipt_insight_dashboard_view',
        { tier: 'free', hasReceipts: true },
      ),
    );
  });

  it('is the personal dashboard only - no Shared Receipts segment', async () => {
    // The community surface moved to its own top-level reports under Receipts;
    // the old My/Shared segment toggle is gone.
    mockGetInsights.mockResolvedValue(PREMIUM);
    render(<ReceiptInsightsDashboard budgetId="b1" currency="USD" />);
    expect(await screen.findByTestId('insight-pricewatch')).toBeTruthy();
    expect(screen.queryByTestId('insights-mode-toggle')).toBeNull();
    expect(screen.queryByTestId('insights-mode-shared')).toBeNull();
  });

  it('renders the designed empty hero when there are no receipts', async () => {
    mockGetInsights.mockResolvedValue(EMPTY);
    render(<ReceiptInsightsDashboard budgetId="b1" currency="USD" />);
    expect(await screen.findByTestId('insight-hero-empty')).toBeTruthy();
  });

  it('shows an error note when the fetch fails', async () => {
    mockGetInsights.mockRejectedValue(new Error('boom'));
    render(<ReceiptInsightsDashboard budgetId="b1" currency="USD" />);
    expect(await screen.findByTestId('insights-error')).toBeTruthy();
  });
});
