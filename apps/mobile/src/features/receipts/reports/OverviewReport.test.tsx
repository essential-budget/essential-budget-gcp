/**
 * Overview report tests: honest tile states (month-to-date delta, building
 * price trend), movers, and the recap launcher navigating to the recap report.
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import type { ReceiptOverviewReport } from '@my-eb-app/shared/schemas/budget-tracker';

const { mockService, mockNavigate } = vi.hoisted(() => ({
  // receiptsChanged$ is attached inside the async module factory below
  // (rxjs cannot be referenced from a hoisted block).
  mockService: {
    getOverviewReport: vi.fn(),
  } as {
    getOverviewReport: ReturnType<typeof vi.fn>;
    receiptsChanged$?: unknown;
  },
  mockNavigate: vi.fn(),
}));

vi.mock('../services/ReceiptApiService', async () => {
  const { Subject } = await import('rxjs');
  mockService.receiptsChanged$ = new Subject<string | null>();
  return { receiptApiService: mockService };
});
vi.mock('@/core/hooks/useFontSize', () => ({
  useFontSize: () => ({ fontSize: 16 }),
}));
vi.mock('@/core/utils/FontScaleUtils', () => ({
  getScaledChartFonts: () => ({
    xAxisTick: 11,
    yAxisTick: 11,
    legend: 12,
    tooltip: 12,
  }),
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
vi.mock(
  '@/features/budget-tracker/reports/components/charts/d3/D3Tooltip',
  () => ({ default: () => null }),
);
vi.mock('@/core/hooks/useNavigation', () => ({
  useNavigation: () => ({ navigate: mockNavigate }),
}));

import OverviewReport from './OverviewReport';

const REPORT: ReceiptOverviewReport = {
  cur: 'USD',
  window: { receipts: 12, firstDate: '2026-01-10', lastDate: '2026-07-20' },
  months: [
    { month: '2026-06', totalCents: 42000, receipts: 5 },
    { month: '2026-07', totalCents: 21000, receipts: 3 },
  ],
  thisMonth: {
    month: '2026-07',
    totalCents: 21000,
    receipts: 3,
    deltaPct: -12.5,
  },
  priceTrend: {
    state: 'ready',
    pct: 3.1,
    products: 5,
    label: 'your 5 regular products, last 90 days vs the year before',
  },
  potentialSavings: { state: 'ready', centsPerYear: 3100, products: 2 },
  movers: [
    {
      prod: 'milk',
      name: 'Milk',
      pct: 9.4,
      rate: 320,
      displayUnit: 'gal',
      purchases: 9,
    },
  ],
};

describe('OverviewReport', () => {
  beforeEach(() => {
    mockService.getOverviewReport.mockReset().mockResolvedValue(REPORT);
  });

  it('renders honest headline tiles', async () => {
    render(<OverviewReport budgetId="b1" currency="USD" />);
    expect(await screen.findByTestId('overview-this-month')).toHaveTextContent(
      '$210.00',
    );
    expect(screen.getByTestId('overview-this-month')).toHaveTextContent(
      '-12.5% vs this time last month',
    );
    expect(screen.getByTestId('overview-price-trend')).toHaveTextContent(
      '+3.1%',
    );
    expect(screen.getByTestId('overview-savings')).toHaveTextContent(
      '$31.00/yr',
    );
    expect(screen.getByTestId('overview-movers')).toHaveTextContent('Milk');
    expect(screen.getByTestId('overview-movers')).toHaveTextContent(
      '$3.20/gal',
    );
  });

  it('a building price trend never shows a percentage', async () => {
    mockService.getOverviewReport.mockResolvedValue({
      ...REPORT,
      priceTrend: {
        state: 'building',
        pct: null,
        products: 1,
        label: 'Keep scanning to unlock your price trend',
      },
      movers: [],
    });
    render(<OverviewReport budgetId="b1" currency="USD" />);
    expect(await screen.findByTestId('overview-price-trend')).toHaveTextContent(
      'Building',
    );
    expect(screen.getByTestId('overview-price-trend')).not.toHaveTextContent(
      '%',
    );
  });

  it('the recap launcher navigates to the Year in Receipts report', async () => {
    render(<OverviewReport budgetId="b1" currency="USD" />);
    fireEvent.click(await screen.findByTestId('recap-open-report'));
    expect(mockNavigate).toHaveBeenCalledWith(
      '/tracker/budget/b1/reports/charts/receipt-recap',
    );
  });

  it('renders the empty state with no receipts', async () => {
    mockService.getOverviewReport.mockResolvedValue({
      ...REPORT,
      months: [],
      window: { receipts: 0, firstDate: null, lastDate: null },
    });
    render(<OverviewReport budgetId="b1" currency="USD" />);
    expect(await screen.findByTestId('cl-empty')).toBeInTheDocument();
  });
});
