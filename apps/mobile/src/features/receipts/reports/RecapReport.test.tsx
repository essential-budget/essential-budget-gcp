/**
 * Recaps report tests: the toolbar period props driving the fetch (Monthly /
 * Yearly plus arrow offsets), the date-range and navigation callbacks, the
 * ready/sparse/empty/error states, and the share action. Counters render as
 * plain numbers (no count-up animation), so the panel and cover always agree.
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import type { ReceiptRecap } from '@my-eb-app/shared/schemas/budget-tracker';
import { monthKeyAtOffset, yearKeyAtOffset } from '../recap/recapPeriods';

const { mockService, mockPresent, mockRender, mockShare } = vi.hoisted(() => ({
  // receiptsChanged$ is attached inside the async module factory below
  // (rxjs cannot be referenced from a hoisted block).
  mockService: {
    getRecapYear: vi.fn(),
    getRecapMonth: vi.fn(),
  } as {
    getRecapYear: ReturnType<typeof vi.fn>;
    getRecapMonth: ReturnType<typeof vi.fn>;
    receiptsChanged$?: unknown;
  },
  mockPresent: vi.fn(),
  mockRender: vi.fn(),
  mockShare: vi.fn(),
}));

vi.mock('../services/ReceiptApiService', async () => {
  const { Subject } = await import('rxjs');
  mockService.receiptsChanged$ = new Subject<string | null>();
  return { receiptApiService: mockService };
});
vi.mock('@/core/hooks/useAppToast', () => ({
  useAppToast: () => ({ present: mockPresent }),
}));
vi.mock('../recap/recapImage', () => ({
  renderRecapImage: mockRender,
}));
vi.mock('../recap/shareRecap', () => ({
  shareRecapImage: mockShare,
}));
vi.mock(
  '@/features/budget-tracker/reports/components/charts/ChartLayout',
  () => ({
    default: ({ legend, chart, isEmpty, emptyMessage }: any) => (
      <div data-testid="chart-layout">
        <div>{legend}</div>
        <div data-testid="chart-area">{chart({ width: 600, height: 400 })}</div>
        {isEmpty && <div data-testid="cl-empty">{emptyMessage}</div>}
      </div>
    ),
  }),
);

import RecapReport from './RecapReport';

const MONTH_KEY = monthKeyAtOffset(new Date(), 0);
const PRIOR_MONTH_KEY = monthKeyAtOffset(new Date(), -1);
const YEAR_KEY = yearKeyAtOffset(new Date(), 0);

const RECAP: ReceiptRecap = {
  period: 'month',
  key: MONTH_KEY,
  tier: 'free',
  state: 'ready',
  cur: 'USD',
  receiptsScanned: 14,
  itemsBought: 96,
  totalSpend: 48210,
  storesVisited: 4,
  topStore: { store: 'Neighborhood Market', visits: 6, spend: 30000 },
  topProducts: [
    { prod: 'milk', name: 'Milk', total: 4200, count: 8 },
    { prod: 'eggs', name: 'Eggs', total: 2100, count: 4 },
  ],
  // Year recaps only; month recaps carry null (schema contract).
  priceTrendPct: null,
  movers: [
    {
      prod: 'milk',
      name: 'Milk',
      current: 356,
      baseline: 329,
      pct: 8.2,
      displayUnit: 'gal',
    },
  ],
  delights: [
    { kind: 'most-bought', name: 'Milk', value: 8, unit: 'times' },
    { kind: 'biggest-haul', value: 9100, unit: 'money' },
  ],
  basis: { receipts: 14, products: 12, months: 1, conf: 'high' },
};

describe('RecapReport', () => {
  beforeEach(() => {
    mockService.getRecapMonth.mockReset().mockResolvedValue(RECAP);
    mockService.getRecapYear.mockReset().mockResolvedValue({
      ...RECAP,
      period: 'year',
      key: YEAR_KEY,
      receiptsScanned: 121,
      priceTrendPct: 3.4,
    });
    mockPresent.mockReset();
    mockRender.mockReset().mockResolvedValue(new Blob(['x']));
    mockShare.mockReset().mockResolvedValue('shared');
  });

  it('fetches the current month at offset 0 and renders the recap cards', async () => {
    render(
      <RecapReport
        budgetId="b1"
        currency="USD"
        selectedPeriod="monthly"
        periodOffset={0}
      />,
    );
    expect(await screen.findByTestId('recap-cover')).toHaveTextContent(
      'receipts scanned',
    );
    expect(mockService.getRecapMonth).toHaveBeenCalledWith('b1', MONTH_KEY);
    expect(mockService.getRecapYear).not.toHaveBeenCalled();
    expect(screen.getByTestId('recap-top-products')).toHaveTextContent('Milk');
    expect(screen.getByTestId('recap-movers')).toHaveTextContent('+8.2%');
    expect(screen.getByTestId('recap-delights')).toHaveTextContent(
      'You bought Milk 8 times',
    );
    // The cover and the panel counter show the SAME number immediately (no
    // count-up animation to disagree with).
    expect(screen.getByTestId('recap-cover')).toHaveTextContent('14');
    expect(screen.getByTestId('recap-legend')).toHaveTextContent('14');
    expect(screen.getByTestId('recap-legend')).toHaveTextContent('$482.10');
  });

  it('the toolbar arrows walk to prior months through periodOffset', async () => {
    render(
      <RecapReport
        budgetId="b1"
        currency="USD"
        selectedPeriod="monthly"
        periodOffset={-1}
      />,
    );
    await waitFor(() => {
      expect(mockService.getRecapMonth).toHaveBeenCalledWith(
        'b1',
        PRIOR_MONTH_KEY,
      );
    });
  });

  it('the Yearly period fetches the year recap', async () => {
    render(
      <RecapReport
        budgetId="b1"
        currency="USD"
        selectedPeriod="yearly"
        periodOffset={0}
      />,
    );
    await waitFor(() => {
      expect(mockService.getRecapYear).toHaveBeenCalledWith('b1', YEAR_KEY);
    });
    expect(mockService.getRecapMonth).not.toHaveBeenCalled();
  });

  it('publishes the date range text and navigation bounds', async () => {
    const onDateRangeChange = vi.fn();
    const onNavigationStateChange = vi.fn();
    render(
      <RecapReport
        budgetId="b1"
        currency="USD"
        selectedPeriod="yearly"
        periodOffset={0}
        onDateRangeChange={onDateRangeChange}
        onNavigationStateChange={onNavigationStateChange}
      />,
    );
    await waitFor(() => {
      expect(onDateRangeChange).toHaveBeenCalledWith(YEAR_KEY);
    });
    // At the current period the forward arrow is disabled; back is allowed.
    expect(onNavigationStateChange).toHaveBeenCalledWith(true, false);
  });

  it.each(['payperiod', 'daily', 'weekly', 'quarterly'] as const)(
    'does not apply a leftover %s offset to the month recap',
    async (leftover) => {
      const onDateRangeChange = vi.fn();
      render(
        <RecapReport
          budgetId="b1"
          currency="USD"
          selectedPeriod={leftover}
          periodOffset={-10}
          onDateRangeChange={onDateRangeChange}
        />,
      );
      await waitFor(() => {
        expect(mockService.getRecapMonth).toHaveBeenCalledWith('b1', MONTH_KEY);
      });
      expect(mockService.getRecapMonth).not.toHaveBeenCalledWith(
        'b1',
        monthKeyAtOffset(new Date(), -10),
      );
      expect(mockService.getRecapYear).not.toHaveBeenCalled();
    },
  );

  it('publishes the SHORT month form to the toolbar, matching the other reports (D-044)', async () => {
    // Pin the clock (Date only, timers stay real for waitFor) so the exact
    // label is assertable: "Aug 2026", never "August 2026".
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 7, 5));
    try {
      const onDateRangeChange = vi.fn();
      render(
        <RecapReport
          budgetId="b1"
          currency="USD"
          selectedPeriod="monthly"
          periodOffset={0}
          onDateRangeChange={onDateRangeChange}
        />,
      );
      await waitFor(() => {
        expect(onDateRangeChange).toHaveBeenCalledWith('Aug 2026');
      });
      expect(onDateRangeChange).not.toHaveBeenCalledWith('August 2026');
    } finally {
      vi.useRealTimers();
    }
  });

  it('a sparse period shows the scan-more nudge instead of thin stats', async () => {
    mockService.getRecapMonth.mockResolvedValue({
      ...RECAP,
      state: 'sparse',
      topProducts: null,
      priceTrendPct: null,
      movers: null,
      delights: null,
    });
    render(
      <RecapReport
        budgetId="b1"
        currency="USD"
        selectedPeriod="monthly"
        periodOffset={0}
      />,
    );
    expect(await screen.findByTestId('recap-sparse')).toHaveTextContent(
      'Just getting started',
    );
    expect(screen.queryByTestId('recap-top-products')).toBeNull();
  });

  it('an empty period says so plainly and hides Share', async () => {
    mockService.getRecapMonth.mockResolvedValue({
      ...RECAP,
      state: 'empty',
      receiptsScanned: 0,
      topProducts: null,
      priceTrendPct: null,
      movers: null,
      delights: null,
    });
    render(
      <RecapReport
        budgetId="b1"
        currency="USD"
        selectedPeriod="monthly"
        periodOffset={0}
      />,
    );
    expect(await screen.findByTestId('recap-empty')).toHaveTextContent(
      'No receipts in',
    );
    expect(screen.queryByTestId('recap-share')).toBeNull();
  });

  it('Share renders the image and reports a save', async () => {
    mockShare.mockResolvedValue('saved');
    render(
      <RecapReport
        budgetId="b1"
        currency="USD"
        selectedPeriod="monthly"
        periodOffset={0}
      />,
    );
    await screen.findByTestId('recap-cover');
    fireEvent.click(screen.getByTestId('recap-share'));
    await waitFor(() => {
      expect(mockShare).toHaveBeenCalled();
    });
    expect(mockRender).toHaveBeenCalled();
    expect(mockPresent).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Recap image saved.' }),
    );
  });

  it('renders the error state when the recap fails to load', async () => {
    mockService.getRecapMonth.mockRejectedValue(new Error('boom'));
    render(
      <RecapReport
        budgetId="b1"
        currency="USD"
        selectedPeriod="monthly"
        periodOffset={0}
      />,
    );
    expect(await screen.findByTestId('recap-error')).toBeInTheDocument();
  });
});
