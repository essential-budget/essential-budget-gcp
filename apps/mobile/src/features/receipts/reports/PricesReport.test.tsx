/**
 * Price History report tests: product list + selection driving the detail
 * fetch, unit-labeled rates, trend floors rendering as building dots, and
 * the community band note. ChartLayout/D3Tooltip stubbed.
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import type {
  ReceiptPricesReport,
  ReceiptPriceDetail,
} from '@my-eb-app/shared/schemas/budget-tracker';

const { mockService, mockOpenReceipt } = vi.hoisted(() => ({
  // receiptsChanged$ is attached inside the async module factory below
  // (rxjs cannot be referenced from a hoisted block).
  mockService: {
    getPricesReport: vi.fn(),
    getPriceDetail: vi.fn(),
  } as {
    getPricesReport: ReturnType<typeof vi.fn>;
    getPriceDetail: ReturnType<typeof vi.fn>;
    receiptsChanged$?: unknown;
  },
  mockOpenReceipt: vi.fn(),
}));

vi.mock('../services/ReceiptApiService', async () => {
  const { Subject } = await import('rxjs');
  mockService.receiptsChanged$ = new Subject<string | null>();
  return { receiptApiService: mockService };
});
vi.mock('../hooks/useOpenReceiptDetail', () => ({
  useOpenReceiptDetail: () => mockOpenReceipt,
}));
vi.mock('@/core/features/app/contexts/AppContext', () => ({
  useApp: () => ({ isMobile: false }),
}));
vi.mock('./useThemeSeriesColors', () => ({
  useThemeSeriesColors: () => ({
    colors: ['#111111', '#222222'],
    disabled: '#999999',
  }),
}));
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

import PricesReport from './PricesReport';

// Current-year dates: the default zoom is the current calendar year, so
// the fixture stays inside the window regardless of when the suite runs.
const YEAR = new Date().getFullYear();

const summary = (
  prod: string,
  name: string,
  trendReady: boolean,
): ReceiptPricesReport['products'][number] => ({
  prod,
  name,
  department: 'dairy-eggs',
  basis: {
    kind: 'measure',
    unitClass: 'volume',
    displayUnit: 'gal',
    coveragePct: 100,
  },
  purchases: 4,
  stores: 2,
  latest: 290,
  latestDate: `${YEAR}-04-10`,
  typical: 305,
  best: 280,
  bestStore: 'Walmart',
  bestDate: `${YEAR}-02-10`,
  trend: trendReady
    ? { state: 'ready', pct: 8.2, recentPurchases: 2, baselinePurchases: 4 }
    : {
        state: 'building',
        pct: null,
        recentPurchases: 1,
        baselinePurchases: 0,
      },
  spendCents: 1200,
});

const REPORT: ReceiptPricesReport = {
  cur: 'USD',
  window: {
    receipts: 6,
    firstDate: `${YEAR}-01-10`,
    lastDate: `${YEAR}-04-10`,
  },
  products: [summary('milk', 'Milk', true), summary('eggs', 'Eggs', false)],
};

const DETAIL: ReceiptPriceDetail = {
  prod: 'milk',
  name: 'Milk',
  cur: 'USD',
  basis: {
    kind: 'measure',
    unitClass: 'volume',
    displayUnit: 'gal',
    coveragePct: 100,
  },
  points: [
    {
      date: `${YEAR}-01-10`,
      rate: 300,
      store: 'Kroger',
      rcptId: 'r1',
      size: '1 gal',
    },
    {
      date: `${YEAR}-02-10`,
      rate: 280,
      store: 'Walmart',
      rcptId: 'r2',
      size: '1 gal',
    },
  ],
  stores: [
    { store: 'Kroger', median: 300, purchases: 1, lastDate: `${YEAR}-01-10` },
    { store: 'Walmart', median: 280, purchases: 1, lastDate: `${YEAR}-02-10` },
  ],
  sizes: [],
  community: {
    level: 'S',
    weeks: [
      { week: `${YEAR}-03-02`, median: 295, p25: 280, p75: 310 },
      { week: `${YEAR}-03-09`, median: 296, p25: 281, p75: 311 },
      { week: `${YEAR}-03-16`, median: 297, p25: 282, p75: 312 },
    ],
  },
};

describe('PricesReport', () => {
  beforeEach(() => {
    mockService.getPricesReport.mockReset().mockResolvedValue(REPORT);
    mockService.getPriceDetail.mockReset().mockResolvedValue(DETAIL);
    mockOpenReceipt.mockReset();
  });

  it('lists products with unit-labeled typical rates and floored trends', async () => {
    render(<PricesReport budgetId="b1" currency="USD" />);
    const milkRow = await screen.findByTestId('prices-row-milk');
    expect(milkRow).toHaveTextContent('$3.05/gal');
    expect(milkRow).toHaveTextContent('+8.2%');
    // Below-floor trend renders a building marker, never a percentage.
    expect(screen.getByTestId('prices-row-eggs')).toHaveTextContent('···');
  });

  it('loads the largest-spend product by default and draws its band', async () => {
    render(<PricesReport budgetId="b1" currency="USD" />);
    await waitFor(() =>
      expect(mockService.getPriceDetail).toHaveBeenCalledWith('b1', 'milk'),
    );
    expect(
      await screen.findByTestId('price-community-band'),
    ).toBeInTheDocument();
    expect(screen.getByTestId('prices-community-note')).toBeInTheDocument();
    expect(screen.getAllByTestId('price-point')).toHaveLength(2);
    // The dot and star semantics are named in the panel, never left to guess.
    expect(screen.getByTestId('prices-ring-note')).toHaveTextContent(
      'the star is your best price',
    );
    // The best purchase renders as the star marker, not another dot.
    expect(screen.getByTestId('price-best-marker')).toBeInTheDocument();
  });

  it('selecting another product fetches its detail', async () => {
    render(<PricesReport budgetId="b1" currency="USD" />);
    fireEvent.click(await screen.findByTestId('prices-row-eggs'));
    await waitFor(() =>
      expect(mockService.getPriceDetail).toHaveBeenCalledWith('b1', 'eggs'),
    );
  });

  it('tapping a purchase dot reveals View receipt, which opens the receipt', async () => {
    render(<PricesReport budgetId="b1" currency="USD" />);
    const dots = await screen.findAllByTestId('price-point');
    fireEvent.click(dots[0]);
    fireEvent.click(await screen.findByTestId('detail-view-receipt'));
    expect(mockOpenReceipt).toHaveBeenCalledWith('r1');
  });

  it('empty products render the empty state', async () => {
    mockService.getPricesReport.mockResolvedValue({
      ...REPORT,
      products: [],
    });
    render(<PricesReport budgetId="b1" currency="USD" />);
    expect(await screen.findByTestId('cl-empty')).toBeInTheDocument();
  });

  it('publishes the range label and arrow bounds for the default year zoom', async () => {
    const onDateRangeChange = vi.fn();
    const onNavigationStateChange = vi.fn();
    render(
      <PricesReport
        budgetId="b1"
        currency="USD"
        selectedPeriod="yearly"
        periodOffset={0}
        onDateRangeChange={onDateRangeChange}
        onNavigationStateChange={onNavigationStateChange}
      />,
    );
    await screen.findByTestId('prices-row-milk');
    expect(onDateRangeChange).toHaveBeenCalledWith(String(YEAR));
    // Nothing predates the window (firstDate is inside it); offset 0 has no
    // forward arrow.
    expect(onNavigationStateChange).toHaveBeenLastCalledWith(false, false);
  });

  it('a window with no purchases shows the honest note, never a blank plot', async () => {
    render(
      <PricesReport
        budgetId="b1"
        currency="USD"
        selectedPeriod="monthly"
        periodOffset={-30}
      />,
    );
    expect(await screen.findByTestId('prices-window-empty')).toHaveTextContent(
      'No purchases of Milk',
    );
  });

  it('calls out a shrinking package from the size history', async () => {
    mockService.getPriceDetail.mockResolvedValue({
      ...DETAIL,
      sizes: [
        { date: `${YEAR}-01-10`, qty: 64, unit: 'fl oz' },
        { date: `${YEAR}-04-10`, qty: 59, unit: 'fl oz' },
      ],
    });
    render(<PricesReport budgetId="b1" currency="USD" />);
    const note = await screen.findByTestId('prices-size-change');
    expect(note).toHaveTextContent(
      'Package size shrank: 64 fl oz to 59 fl oz since Apr 10.',
    );
  });

  it('stays quiet for stable or incomparable sizes', async () => {
    mockService.getPriceDetail.mockResolvedValue({
      ...DETAIL,
      sizes: [
        { date: `${YEAR}-01-10`, qty: 1, unit: 'gal' },
        { date: `${YEAR}-04-10`, qty: 1, unit: 'gal' },
      ],
    });
    render(<PricesReport budgetId="b1" currency="USD" />);
    await screen.findAllByTestId('price-point');
    expect(screen.queryByTestId('prices-size-change')).toBeNull();
  });
});
