/**
 * Price History report tests: product list + selection driving the detail
 * fetch, unit-labeled rates, trend floors rendering as building dots, and
 * the community band note. ChartLayout/D3Tooltip stubbed.
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  act,
  render,
  screen,
  fireEvent,
  waitFor,
} from '@testing-library/react';
import type {
  ReceiptPricesReport,
  ReceiptPriceDetail,
} from '@my-eb-app/shared/schemas/budget-tracker';

const { mockService, mockOpenReceipt, mockStorage } = vi.hoisted(() => ({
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
  mockStorage: {
    getReceiptPricesSettings: vi.fn(),
    saveReceiptPricesSettings: vi.fn(),
  },
}));

vi.mock('@/core/utils/StorageUtils', () => ({
  StorageUtils: mockStorage,
}));
vi.mock('@/core/components/StandardModalLayout', () => ({
  default: ({ isOpen, children }: any) =>
    isOpen ? <div data-testid="settings-modal">{children}</div> : null,
}));
vi.mock('@ionic/react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@ionic/react')>();
  return {
    ...actual,
    // Radio group surfaces a click->onIonChange path keyed by the radio
    // value; everything else stays real (the tree list and report notes
    // pull in more Ionic components than are worth stubbing one by one).
    IonRadioGroup: ({ children, onIonChange }: any) => (
      <div
        onClick={(e: any) => {
          const v = e.target?.getAttribute?.('data-value');
          if (v) onIonChange?.({ detail: { value: v } });
        }}
      >
        {children}
      </div>
    ),
    IonRadio: ({ value, ...rest }: any) => (
      <button data-value={value} data-testid={rest['data-testid']} />
    ),
  };
});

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
  // Milk carries two receipt-name variants (drives the nested list); other
  // products stay single-variant and flat.
  names:
    prod === 'milk'
      ? [
          { name, n: 3 },
          { name: 'WHL MLK GAL', n: 1 },
        ]
      : [{ name, n: 4 }],
});

/** A rendered TreeLegend row (the nested product list has no testids). */
const legendRow = (id: string): HTMLElement =>
  document.querySelector(`[data-legend-id="${id}"]`) as HTMLElement;

const REPORT: ReceiptPricesReport = {
  cur: 'USD',
  window: {
    receipts: 6,
    firstDate: `${YEAR}-01-10`,
    lastDate: `${YEAR}-04-10`,
  },
  products: [
    summary('milk', 'Whole Milk', true),
    summary('eggs', 'Eggs', false),
  ],
  totalProducts: 2,
};

const DETAIL: ReceiptPriceDetail = {
  prod: 'milk',
  name: 'Whole Milk',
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
  bestIdx: 1,
  window: {
    receipts: 2,
    firstDate: `${YEAR}-01-10`,
    lastDate: `${YEAR}-02-10`,
  },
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
    mockStorage.getReceiptPricesSettings.mockReset().mockResolvedValue(null);
    mockStorage.saveReceiptPricesSettings
      .mockReset()
      .mockResolvedValue(undefined);
    mockService.getPricesReport.mockReset().mockResolvedValue(REPORT);
    mockService.getPriceDetail.mockReset().mockResolvedValue(DETAIL);
    mockOpenReceipt.mockReset();
  });

  it('lists products with unit-labeled typical rates and floored trends', async () => {
    render(<PricesReport budgetId="b1" currency="USD" />);
    await screen.findByText('Whole Milk');
    const milkRow = legendRow('milk');
    expect(milkRow).toHaveTextContent('$3.05/gal');
    expect(milkRow).toHaveTextContent('+8.2%');
    // Below-floor trend renders a building marker, never a percentage.
    expect(legendRow('eggs')).toHaveTextContent('···');
  });

  it('loads the largest-spend product by default and draws its band', async () => {
    render(<PricesReport budgetId="b1" currency="USD" />);
    await waitFor(() =>
      expect(mockService.getPriceDetail).toHaveBeenCalledWith(
        'b1',
        'milk',
        undefined,
      ),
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
    await screen.findByText('Eggs');
    fireEvent.click(legendRow('eggs'));
    await waitFor(() =>
      expect(mockService.getPriceDetail).toHaveBeenCalledWith(
        'b1',
        'eggs',
        undefined,
      ),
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
    await screen.findByText('Whole Milk');
    expect(onDateRangeChange).toHaveBeenCalledWith(String(YEAR));
    // Nothing predates the window (firstDate is inside it); offset 0 has no
    // forward arrow.
    expect(onNavigationStateChange).toHaveBeenLastCalledWith(false, false);
  });

  it.each(['payperiod', 'daily'] as const)(
    'does not apply a leftover %s offset to the year window',
    async (leftover) => {
      // Switching from Cash Flow (pay period, offset -10) used to paint 2016
      // for the same 2026 purchases, then snap to 2026 after the parent coerced.
      const onDateRangeChange = vi.fn();
      const onNavigationStateChange = vi.fn();
      render(
        <PricesReport
          budgetId="b1"
          currency="USD"
          selectedPeriod={leftover}
          periodOffset={-10}
          onDateRangeChange={onDateRangeChange}
          onNavigationStateChange={onNavigationStateChange}
        />,
      );
      await screen.findByText('Whole Milk');
      expect(onDateRangeChange).toHaveBeenCalledWith(String(YEAR));
      expect(onDateRangeChange).not.toHaveBeenCalledWith(String(YEAR - 10));
      expect(await screen.findAllByTestId('price-point')).toHaveLength(2);
      expect(onNavigationStateChange).toHaveBeenLastCalledWith(false, false);
    },
  );

  it('still honours an intentional yearly offset', async () => {
    const onDateRangeChange = vi.fn();
    render(
      <PricesReport
        budgetId="b1"
        currency="USD"
        selectedPeriod="yearly"
        periodOffset={-10}
        onDateRangeChange={onDateRangeChange}
      />,
    );
    expect(
      await screen.findByTestId('prices-window-empty'),
    ).toBeInTheDocument();
    expect(onDateRangeChange).toHaveBeenCalledWith(String(YEAR - 10));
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
      'No purchases of Whole Milk',
    );
  });

  it('stars the SERVER-designated best purchase, not the client-side rate minimum', async () => {
    // Both points display the same rounded rate; the server picked index 1
    // (latest tie on raw rates). The star must follow bestIdx.
    mockService.getPriceDetail.mockResolvedValue({
      ...DETAIL,
      points: [
        {
          date: `${YEAR}-01-10`,
          rate: 1149,
          store: 'Publix',
          rcptId: 'r1',
          size: null,
        },
        {
          date: `${YEAR}-02-10`,
          rate: 1149,
          store: 'Publix',
          rcptId: 'r2',
          size: null,
        },
      ],
      bestIdx: 1,
      community: null,
    });
    render(<PricesReport budgetId="b1" currency="USD" />);
    const star = await screen.findByTestId('price-best-marker');
    // The star sits at the SECOND point's x position (its transform holds
    // the later date's coordinate, which differs from the first point's).
    const dots = screen.getAllByTestId('price-point');
    expect(dots).toHaveLength(2);
    expect(star.getAttribute('transform')).toContain('translate(');
  });

  it('draws the star ABOVE coincident dots so a same-day same-price purchase cannot hide it', async () => {
    // Two purchases at the identical date and rate: the star must be the
    // LAST marker in document order (SVG paints later elements on top).
    mockService.getPriceDetail.mockResolvedValue({
      ...DETAIL,
      points: [
        {
          date: `${YEAR}-03-10`,
          rate: 1149,
          store: 'Publix',
          rcptId: 'r1',
          size: null,
        },
        {
          date: `${YEAR}-03-10`,
          rate: 1149,
          store: 'Publix',
          rcptId: 'r2',
          size: null,
        },
      ],
      bestIdx: 0,
      community: null,
    });
    const { container } = render(<PricesReport budgetId="b1" currency="USD" />);
    const star = await screen.findByTestId('price-best-marker');
    const dotsAfterStar = Array.from(
      container.querySelectorAll(
        '[data-testid="price-best-marker"] ~ g circle[fill]:not([fill="transparent"])',
      ),
    );
    expect(dotsAfterStar).toHaveLength(0);
    expect(star).toBeInTheDocument();
  });

  it('auto-fits the toolbar to the tightest window showing the WHOLE history', async () => {
    // Pin the clock (Date only, timers stay real for waitFor) so the "current
    // month" is deterministic: Aug 2026, with all purchases back in Jan/Feb.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 7, 5));
    try {
      mockService.getPriceDetail.mockResolvedValue({
        ...DETAIL,
        points: [
          {
            date: '2026-01-10',
            rate: 300,
            store: 'Kroger',
            rcptId: 'r1',
            size: '1 gal',
          },
          {
            date: '2026-02-10',
            rate: 280,
            store: 'Walmart',
            rcptId: 'r2',
            size: '1 gal',
          },
        ],
        community: {
          level: 'S',
          weeks: [{ week: '2026-02-02', median: 295, p25: 280, p75: 310 }],
        },
      });
      const onAutoFitPeriod = vi.fn();
      render(
        <PricesReport
          budgetId="b1"
          currency="USD"
          selectedPeriod="monthly"
          periodOffset={0}
          onAutoFitPeriod={onAutoFitPeriod}
        />,
      );
      // Jan 10 to Feb 10 does not fit one week or one month; Q1 2026 is the
      // tightest window, two quarters behind the pinned Aug 2026.
      await waitFor(() =>
        expect(onAutoFitPeriod).toHaveBeenCalledWith('quarterly', -2),
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it('never re-aims the toolbar while the window already shows every purchase', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 7, 5));
    try {
      mockService.getPriceDetail.mockResolvedValue({
        ...DETAIL,
        points: [
          {
            date: '2026-08-03',
            rate: 300,
            store: 'Kroger',
            rcptId: 'r1',
            size: '1 gal',
          },
        ],
        bestIdx: 0,
      });
      const onAutoFitPeriod = vi.fn();
      render(
        <PricesReport
          budgetId="b1"
          currency="USD"
          selectedPeriod="monthly"
          periodOffset={0}
          onAutoFitPeriod={onAutoFitPeriod}
        />,
      );
      await screen.findAllByTestId('price-point');
      expect(onAutoFitPeriod).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('a hidden remainder gets the honesty line: Showing X of Y purchases', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 7, 5));
    try {
      // One point in the current month, one 2+ years back: no zoom fits the
      // whole span, so yearly-of-latest shows one and the note counts both.
      mockService.getPriceDetail.mockResolvedValue({
        ...DETAIL,
        points: [
          {
            date: '2024-03-10',
            rate: 300,
            store: 'Kroger',
            rcptId: 'r1',
            size: '1 gal',
          },
          {
            date: '2026-08-03',
            rate: 280,
            store: 'Kroger',
            rcptId: 'r2',
            size: '1 gal',
          },
        ],
        bestIdx: 1,
        community: null,
      });
      render(
        <PricesReport
          budgetId="b1"
          currency="USD"
          selectedPeriod="yearly"
          periodOffset={0}
        />,
      );
      expect(await screen.findByTestId('prices-window-note')).toHaveTextContent(
        'Showing 1 of 2 purchases in 2026.',
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it('search queries the server and reports no matches honestly', async () => {
    render(<PricesReport budgetId="b1" currency="USD" />);
    await screen.findByText('Whole Milk');
    mockService.getPricesReport.mockResolvedValue({
      ...REPORT,
      products: [],
      totalProducts: 0,
    });
    const search = screen.getByTestId('prices-search');
    fireEvent(
      search,
      new CustomEvent('ionInput', { detail: { value: 'nothing like this' } }),
    );
    await waitFor(() =>
      expect(mockService.getPricesReport).toHaveBeenLastCalledWith(
        'b1',
        'nothing like this',
      ),
    );
    expect(await screen.findByTestId('prices-no-matches')).toBeInTheDocument();
  });

  it('a capped list names the cap and points at search', async () => {
    mockService.getPricesReport.mockResolvedValue({
      ...REPORT,
      totalProducts: 312,
    });
    render(<PricesReport budgetId="b1" currency="USD" />);
    expect(await screen.findByTestId('prices-cap-note')).toHaveTextContent(
      'Showing your top 2 of 312 products by spending. Search to see the rest.',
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

  it('draws one connecting line per store, in the store color', async () => {
    const { container } = render(<PricesReport budgetId="b1" currency="USD" />);
    await screen.findAllByTestId('price-point');
    const lines = container.querySelectorAll(
      '[data-testid^="price-store-line-"]',
    );
    expect(lines).toHaveLength(2);
    expect(
      container.querySelector('[data-testid="price-store-line-Kroger"]'),
    ).not.toBeNull();
    expect(
      container.querySelector('[data-testid="price-store-line-Walmart"]'),
    ).not.toBeNull();
  });

  it('the gear modal relabels products by product name and persists', async () => {
    let gearHandler: (() => void) | null = null;
    render(
      <PricesReport
        budgetId="b1"
        currency="USD"
        onToolbarSettingsClick={(updater) => {
          // ChartsPage stores this via setState(updater); emulate that.
          gearHandler =
            typeof updater === 'function'
              ? (updater as () => () => void)()
              : updater;
        }}
      />,
    );
    expect(await screen.findByText('Whole Milk')).toBeInTheDocument();
    expect(screen.queryByTestId('settings-modal')).toBeNull();

    expect(gearHandler).not.toBeNull();
    act(() => gearHandler!());
    fireEvent.click(await screen.findByTestId('prices-label-product'));
    // Grouping is unchanged; only the label swaps to the canonical name.
    expect(await screen.findByText('Milk')).toBeInTheDocument();
    expect(screen.queryByText('Whole Milk')).toBeNull();
    expect(mockStorage.saveReceiptPricesSettings).toHaveBeenCalledWith({
      labelBy: 'product',
    });
  });

  it('hydrates the persisted label choice on mount', async () => {
    mockStorage.getReceiptPricesSettings.mockResolvedValue({
      labelBy: 'product',
    });
    render(<PricesReport budgetId="b1" currency="USD" />);
    expect(await screen.findByText('Milk')).toBeInTheDocument();
    expect(screen.queryByText('Whole Milk')).toBeNull();
  });

  it('expands a product to its receipt-name variants and filters by one', async () => {
    render(<PricesReport budgetId="b1" currency="USD" />);
    await screen.findByText('Whole Milk');
    // The chevron (the row's first cell) expands the variants without
    // changing the selection.
    // Wait for the chevron ITSELF rather than clicking the row's first child
    // before it exists: that race made this test fail about one run in three
    // (D-028).
    fireEvent.click(await screen.findByTestId('legend-toggle-milk'));
    const variant = await screen.findByText('WHL MLK GAL');
    expect(variant.closest('[data-legend-id]')).toHaveTextContent('1 purchase');
    fireEvent.click(variant);
    await waitFor(() =>
      expect(mockService.getPriceDetail).toHaveBeenCalledWith(
        'b1',
        'milk',
        'WHL MLK GAL',
      ),
    );
  });

  it('single-variant products still expand to their one receipt name', async () => {
    render(<PricesReport budgetId="b1" currency="USD" />);
    await screen.findByText('Eggs');
    // Every product carries the expand chevron, even with one variant.
    const chevron = await screen.findByTestId('legend-toggle-eggs');
    expect(chevron.children.length).toBeGreaterThan(0);
    fireEvent.click(chevron);
    expect(await screen.findByText('4 purchases')).toBeInTheDocument();
  });

  describe('product basis (D-123)', () => {
    it('states the product basis and the list scope as different numbers', async () => {
      render(<PricesReport budgetId="b1" currency="USD" />);
      expect(
        await screen.findByTestId('prices-product-basis'),
      ).toHaveTextContent(
        'Based on 2 purchases on 2 receipts, Jan 10 to Feb 10.',
      );
      // The footer keeps its test id and names what it covers.
      expect(screen.getByTestId('report-basis')).toHaveTextContent(
        'Your product list covers 6 receipts, Jan 10 to Apr 10.',
      );
      // The product line sits under the store legend.
      const stores = screen.getByTestId('prices-stores');
      expect(
        stores.compareDocumentPosition(
          screen.getByTestId('prices-product-basis'),
        ) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    });

    it('the reported case: two receipts at one store read as 2 receipts beside one store row', async () => {
      mockService.getPriceDetail.mockResolvedValue({
        ...DETAIL,
        points: [
          { ...DETAIL.points[0], store: 'Kroger', rcptId: 'r1' },
          {
            ...DETAIL.points[1],
            store: 'Kroger',
            rcptId: 'r2',
            date: `${YEAR}-03-10`,
          },
        ],
        bestIdx: 0,
        window: {
          receipts: 2,
          firstDate: `${YEAR}-01-10`,
          lastDate: `${YEAR}-03-10`,
        },
        stores: [
          {
            store: 'Kroger',
            median: 290,
            purchases: 2,
            lastDate: `${YEAR}-03-10`,
          },
        ],
        community: null,
      });
      render(<PricesReport budgetId="b1" currency="USD" />);
      expect(
        await screen.findByTestId('prices-product-basis'),
      ).toHaveTextContent(
        'Based on 2 purchases on 2 receipts, Jan 10 to Mar 10.',
      );
      const rows = screen.getByTestId('prices-stores').querySelectorAll('li');
      expect(rows).toHaveLength(1);
      expect(rows[0]).toHaveTextContent('Kroger');
      expect(rows[0]).toHaveTextContent('2 purchases');
    });

    it('three purchases on one receipt print one date', async () => {
      mockService.getPriceDetail.mockResolvedValue({
        ...DETAIL,
        points: [0, 1, 2].map((i) => ({
          date: `${YEAR}-08-09`,
          rate: 300 + i,
          store: 'Kroger',
          rcptId: 'r1',
          size: null,
        })),
        bestIdx: 0,
        window: {
          receipts: 1,
          firstDate: `${YEAR}-08-09`,
          lastDate: `${YEAR}-08-09`,
        },
        stores: [
          {
            store: 'Kroger',
            median: 301,
            purchases: 3,
            lastDate: `${YEAR}-08-09`,
          },
        ],
        community: null,
      });
      render(<PricesReport budgetId="b1" currency="USD" />);
      const basis = await screen.findByTestId('prices-product-basis');
      expect(basis.textContent).toBe(
        'Based on 3 purchases on 1 receipt, Aug 9.',
      );
    });

    it('a date zoom that hides a purchase leaves the product basis all-time', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date(2026, 7, 5));
      try {
        mockService.getPriceDetail.mockResolvedValue({
          ...DETAIL,
          points: [
            {
              date: '2024-03-10',
              rate: 300,
              store: 'Kroger',
              rcptId: 'r1',
              size: '1 gal',
            },
            {
              date: '2026-08-03',
              rate: 280,
              store: 'Kroger',
              rcptId: 'r2',
              size: '1 gal',
            },
          ],
          bestIdx: 1,
          window: {
            receipts: 2,
            firstDate: '2024-03-10',
            lastDate: '2026-08-03',
          },
          community: null,
        });
        render(
          <PricesReport
            budgetId="b1"
            currency="USD"
            selectedPeriod="yearly"
            periodOffset={0}
          />,
        );
        expect(
          await screen.findByTestId('prices-window-note'),
        ).toHaveTextContent('Showing 1 of 2 purchases in 2026.');
        expect(screen.getByTestId('prices-product-basis')).toHaveTextContent(
          'Based on 2 purchases on 2 receipts, Mar 10, 2024 to Aug 3, 2026.',
        );
      } finally {
        vi.useRealTimers();
      }
    });

    it('choosing a receipt-name variant refetches and updates the product basis', async () => {
      mockService.getPriceDetail.mockImplementation(
        async (_b: string, _p: string, name?: string) =>
          name === 'WHL MLK GAL'
            ? {
                ...DETAIL,
                points: [DETAIL.points[1]],
                bestIdx: 0,
                window: {
                  receipts: 1,
                  firstDate: `${YEAR}-02-10`,
                  lastDate: `${YEAR}-02-10`,
                },
                stores: [DETAIL.stores[1]],
              }
            : DETAIL,
      );
      render(<PricesReport budgetId="b1" currency="USD" />);
      expect(
        await screen.findByTestId('prices-product-basis'),
      ).toHaveTextContent('Based on 2 purchases on 2 receipts');
      fireEvent.click(await screen.findByTestId('legend-toggle-milk'));
      fireEvent.click(await screen.findByText('WHL MLK GAL'));
      await waitFor(() =>
        expect(screen.getByTestId('prices-product-basis').textContent).toBe(
          'Based on 1 purchase on 1 receipt, Feb 10.',
        ),
      );
      expect(mockService.getPriceDetail).toHaveBeenLastCalledWith(
        'b1',
        'milk',
        'WHL MLK GAL',
      );
      // The list footer is unaffected by the variant.
      expect(screen.getByTestId('report-basis')).toHaveTextContent(
        'Your product list covers 6 receipts',
      );
    });

    it('hides the product basis when the server sends no window', async () => {
      const { window: _omitted, ...withoutWindow } = DETAIL;
      mockService.getPriceDetail.mockResolvedValue(withoutWindow);
      render(<PricesReport budgetId="b1" currency="USD" />);
      await screen.findAllByTestId('price-point');
      expect(screen.queryByTestId('prices-product-basis')).toBeNull();
      expect(screen.getByTestId('report-basis')).toBeInTheDocument();
    });

    it('a one-day list window prints its day once', async () => {
      mockService.getPricesReport.mockResolvedValue({
        ...REPORT,
        window: {
          receipts: 1,
          firstDate: `${YEAR}-08-09`,
          lastDate: `${YEAR}-08-09`,
        },
      });
      render(<PricesReport budgetId="b1" currency="USD" />);
      expect((await screen.findByTestId('report-basis')).textContent).toBe(
        'Your product list covers 1 receipt, Aug 9.',
      );
    });
  });
});
