/**
 * Stores & Savings report tests: comparison rows with honest savings copy,
 * the community status banner ladder, and the summary panel.
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { ReceiptStoresReport } from '@my-eb-app/shared/schemas/budget-tracker';

const { mockService, mockNavigate } = vi.hoisted(() => ({
  // receiptsChanged$ is attached inside the async module factory below
  // (rxjs cannot be referenced from a hoisted block).
  mockService: {
    getStoresReport: vi.fn(),
  } as {
    getStoresReport: ReturnType<typeof vi.fn>;
    receiptsChanged$?: unknown;
  },
  mockNavigate: vi.fn(),
}));

vi.mock('../services/ReceiptApiService', async () => {
  const { Subject } = await import('rxjs');
  mockService.receiptsChanged$ = new Subject<string | null>();
  return { receiptApiService: mockService };
});
vi.mock('@/core/hooks/useNavigation', () => ({
  useNavigation: () => ({ navigate: mockNavigate }),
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

import StoresReport from './StoresReport';

const REPORT: ReceiptStoresReport = {
  cur: 'USD',
  window: { receipts: 6, firstDate: '2026-01-10', lastDate: '2026-06-10' },
  communityStatus: 'on',
  communityProgressPct: null,
  communityLevel: 'C',
  summary: {
    state: 'ready',
    potentialCentsPerYear: 2400,
    productsCompared: 2,
    monthsObserved: 5,
    mostShopped: 'Kroger',
  },
  // Four stores so the full shape cycle (circle, square, triangle, ring)
  // renders on the dense row.
  stores: ['Kroger', 'Walmart', 'Aldi', 'Costco'],
  rows: [
    {
      prod: 'milk',
      name: 'Milk',
      basis: {
        kind: 'measure',
        unitClass: 'volume',
        displayUnit: 'gal',
        coveragePct: 100,
      },
      yourTypical: 320,
      byStore: [
        { store: 'Kroger', median: 340, purchases: 3 },
        { store: 'Walmart', median: 300, purchases: 2 },
        { store: 'Aldi', median: 310, purchases: 2 },
        { store: 'Costco', median: 330, purchases: 2 },
      ],
      areaMedian: 290,
      best: { source: 'area', rate: 290 },
      potentialCentsPerYear: 2400,
      quantityLabel: 'about 48 gal/year',
    },
    {
      prod: 'eggs',
      name: 'Eggs',
      basis: {
        kind: 'measure',
        unitClass: 'count',
        displayUnit: 'each',
        coveragePct: 100,
      },
      yourTypical: 21,
      byStore: [{ store: 'Kroger', median: 21, purchases: 4 }],
      areaMedian: 22,
      best: { source: 'Kroger', rate: 21 },
      potentialCentsPerYear: 0,
      quantityLabel: 'about 300 each/year',
    },
  ],
};

describe('StoresReport', () => {
  beforeEach(() => {
    mockService.getStoresReport.mockReset().mockResolvedValue(REPORT);
  });

  it('renders comparison rows with area markers and honest savings copy', async () => {
    render(<StoresReport budgetId="b1" currency="USD" />);
    const milk = await screen.findByTestId('stores-row-milk');
    expect(milk).toHaveTextContent('you typically pay $3.20/gal');
    expect(milk).toHaveTextContent('$24.00/yr');
    expect(milk).toHaveTextContent('buying at the area price');
    expect(milk).toHaveTextContent('about 48 gal/year');
    // A product already at its best price says so instead of inventing one.
    expect(screen.getByTestId('stores-row-eggs')).toHaveTextContent(
      'best price already',
    );
    expect(screen.getAllByTestId('stores-area-marker')).toHaveLength(2);
  });

  it('names every strip glyph in the marker key', async () => {
    render(<StoresReport budgetId="b1" currency="USD" />);
    const key = await screen.findByTestId('stores-marker-key');
    expect(key).toHaveTextContent("a store's typical price");
    expect(key).toHaveTextContent('each store keeps its shape and color');
    expect(key).toHaveTextContent('cheapest reliable source');
    expect(key).toHaveTextContent('what you typically pay');
    expect(key).toHaveTextContent("your area's median");
  });

  it('gives different stores different marker shapes, matched in the labels', async () => {
    render(<StoresReport budgetId="b1" currency="USD" />);
    await screen.findByTestId('stores-marker-key');
    // Two non-best stores on a row must not share a glyph: shape carries
    // identity alongside color (the stock theme's primary and secondary are
    // both mid blues and indistinguishable at marker size).
    const markers = screen.getAllByTestId('stores-store-marker');
    expect(markers.length).toBeGreaterThan(1);
    const shapes = new Set(markers.map((m) => m.getAttribute('data-shape')));
    // The four-store fixture exercises the whole cycle.
    expect(shapes).toEqual(new Set(['circle', 'square', 'triangle', 'ring']));
  });

  it('draws a visible track and labels every marker with its price', async () => {
    render(<StoresReport budgetId="b1" currency="USD" />);
    const milk = await screen.findByTestId('stores-row-milk');
    // The strip is a real price line, not floating symbols: a track, a tick
    // for what you typically pay, and each marker labeled name + price.
    expect(
      milk.querySelector('[data-testid="stores-strip-track"]'),
    ).not.toBeNull();
    expect(
      milk.querySelector('[data-testid="stores-your-tick"]'),
    ).not.toBeNull();
    expect(milk).toHaveTextContent('Kroger $3.40/gal');
    expect(milk).toHaveTextContent('Walmart $3.00/gal');
    expect(milk).toHaveTextContent('Your area $2.90/gal');
  });

  it('omits the area glyph from the key when area prices are not on', async () => {
    mockService.getStoresReport.mockResolvedValue({
      ...REPORT,
      communityStatus: 'off',
      communityLevel: null,
      rows: REPORT.rows.map((r) => ({ ...r, areaMedian: null })),
    });
    render(<StoresReport budgetId="b1" currency="USD" />);
    const key = await screen.findByTestId('stores-marker-key');
    expect(key).toHaveTextContent('cheapest reliable source');
    expect(key).not.toHaveTextContent("your area's median");
  });

  it('summarizes potential savings and the community note when on', async () => {
    render(<StoresReport budgetId="b1" currency="USD" />);
    expect(await screen.findByTestId('stores-potential')).toHaveTextContent(
      '$24.00/yr',
    );
    expect(screen.getByTestId('stores-community-note')).toBeInTheDocument();
    // No banner when comparisons are live.
    expect(screen.queryByTestId('community-banner-off')).toBeNull();
  });

  it('shows the opt-in banner (with settings link) when not sharing', async () => {
    mockService.getStoresReport.mockResolvedValue({
      ...REPORT,
      communityStatus: 'off',
      communityLevel: null,
      rows: REPORT.rows.map((r) => ({ ...r, areaMedian: null })),
    });
    render(<StoresReport budgetId="b1" currency="USD" />);
    expect(
      await screen.findByTestId('community-banner-off'),
    ).toBeInTheDocument();
    expect(screen.getByTestId('shared-settings-link')).toBeInTheDocument();
  });

  it('shows building progress from the coarse percentage', async () => {
    mockService.getStoresReport.mockResolvedValue({
      ...REPORT,
      communityStatus: 'building',
      communityProgressPct: 50,
      communityLevel: null,
      rows: REPORT.rows.map((r) => ({ ...r, areaMedian: null })),
    });
    render(<StoresReport budgetId="b1" currency="USD" />);
    expect(
      await screen.findByTestId('community-banner-building'),
    ).toHaveTextContent('About 50% of the way there.');
  });

  it('renders the empty state without rows', async () => {
    mockService.getStoresReport.mockResolvedValue({
      ...REPORT,
      rows: [],
      summary: { ...REPORT.summary, state: 'building' },
    });
    render(<StoresReport budgetId="b1" currency="USD" />);
    expect(await screen.findByTestId('cl-empty')).toBeInTheDocument();
  });
});
