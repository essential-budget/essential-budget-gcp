/**
 * YouVsAreaChart tests (Plan 2.5 correction): the over-time chart resolves the
 * sharing gate, and when eligible renders the ChartLayout host with the product
 * + geo selectors and a typical-price-band legend; a level with no published
 * series shows the empty state. ChartLayout/D3Tooltip are stubbed and the D3
 * runs for real against jsdom (getTotalLength polyfilled).
 */

import React from 'react';
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import type {
  CommunityDashboard,
  CommunityProductSeries,
  ReceiptProductDetail,
  ReceiptShareSettings,
} from '@my-eb-app/shared/schemas/budget-tracker';

const {
  mockUseSharing,
  mockUseCommunity,
  mockUseSeries,
  mockGetProductDetail,
} = vi.hoisted(() => ({
  mockUseSharing: vi.fn(),
  mockUseCommunity: vi.fn(),
  mockUseSeries: vi.fn(),
  mockGetProductDetail: vi.fn(),
}));

vi.mock('../../useReceiptSharing', () => ({
  useReceiptSharing: mockUseSharing,
}));
vi.mock('../../useCommunityPrices', () => ({
  useCommunityPrices: mockUseCommunity,
}));
vi.mock('../../useCommunitySeries', () => ({
  useCommunitySeries: mockUseSeries,
}));
vi.mock('../../../services/ReceiptApiService', () => ({
  receiptApiService: { getProductDetail: mockGetProductDetail },
}));
vi.mock('../../components/InsightCardShell', () => ({
  money: (c: number) => `$${(c / 100).toFixed(2)}`,
}));
vi.mock('../shareInvite', () => ({ shareInvite: vi.fn() }));
vi.mock('@/core/hooks/useNavigation', () => ({
  useNavigation: () => ({ navigate: vi.fn() }),
}));
vi.mock('@/core/features/app/Routes', () => ({
  ROUTES: { USER_SETTINGS: '/user/settings' },
}));
vi.mock(
  '@/features/budget-tracker/reports/components/charts/ChartLayout',
  () => ({
    default: ({ modeSelector, legend, chart, isEmpty, emptyMessage }: any) => (
      <div data-testid="chart-layout">
        <div>{modeSelector}</div>
        <div>{legend}</div>
        <div>{chart({ width: 600, height: 400 })}</div>
        {isEmpty && <div data-testid="cl-empty">{emptyMessage}</div>}
      </div>
    ),
  }),
);
vi.mock(
  '@/features/budget-tracker/reports/components/charts/d3/D3Tooltip',
  () => ({ default: () => null }),
);
// The options menu (product + geo) lives in the toolbar gear modal (own test).
vi.mock('../CommunitySettingsModal', () => ({
  default: ({ isOpen }: any) =>
    isOpen ? <div data-testid="settings-modal" /> : null,
}));
vi.mock('@ionic/react', () => ({
  IonNote: ({ children }: any) => <span>{children}</span>,
  IonButton: ({ children, onClick }: any) => (
    <button onClick={onClick}>{children}</button>
  ),
  IonLabel: ({ children }: any) => <span>{children}</span>,
}));

import YouVsAreaChart from './YouVsAreaChart';

const settings = (
  over: Partial<ReceiptShareSettings>,
): ReceiptShareSettings => ({
  enabled: true,
  decided: true,
  enabledAt: null,
  consentVersion: 1,
  area: { country: 'US', state: 'ID', city: 'Boise', postal: '83702' },
  ...over,
});

const dash = (over: Partial<CommunityDashboard>): CommunityDashboard => ({
  access: { sharing: true, hasRecentReceipt: true, eligible: true },
  area: { country: 'US', state: 'ID', city: 'Boise', postal: '83702' },
  level: 'P',
  availableLevels: ['N', 'S', 'C', 'P'],
  areaProgressPercent: null,
  comparisons: [
    {
      prod: 'commmilk',
      name: 'Milk',
      unit: 'gal',
      level: 'P',
      communityMedian: 300,
      p25: 285,
      p75: 315,
      yourPrice: 290,
      yourMedian: 290,
      yourCount: 8,
      yourAnnualSpend: 22000,
      deltaPct: -3.3,
      meetsThreshold: true,
    },
  ],
  summary: {
    productsCompared: 1,
    cheaperThanArea: 1,
    pricierThanArea: 0,
    avgDeltaPct: -3.3,
    level: 'P',
  },
  ...over,
});

const SERIES: CommunityProductSeries = {
  product: 'commmilk',
  level: 'P',
  unit: 'gal',
  weeks: [
    {
      week: '2026-05-04',
      median: 290,
      p25: 280,
      p75: 300,
      meetsThreshold: true,
    },
    {
      week: '2026-05-11',
      median: 296,
      p25: 286,
      p75: 306,
      meetsThreshold: true,
    },
  ],
  suppressed: false,
};

const DETAIL: ReceiptProductDetail = {
  prod: 'commmilk',
  name: 'Milk',
  unit: 'gal',
  latest: 290,
  best: 280,
  bestStore: 'Kroger',
  bestDate: '2026-05-04',
  points: [
    { date: '2026-05-05', price: 285, store: 'Kroger', rcptId: 'r1' },
    { date: '2026-05-12', price: 298, store: 'Safeway', rcptId: 'r2' },
  ],
  stores: [],
  sizes: [],
  cur: 'USD',
  count: 2,
};

beforeAll(() => {
  (
    SVGElement.prototype as unknown as { getTotalLength: () => number }
  ).getTotalLength = () => 100;
});

beforeEach(() => {
  mockUseSharing.mockReset();
  mockUseCommunity.mockReset();
  mockUseSeries.mockReset().mockReturnValue({ data: SERIES, isLoading: false });
  mockGetProductDetail.mockReset().mockResolvedValue(DETAIL);
});

function setup(
  s: ReceiptShareSettings | null,
  community: CommunityDashboard | null,
  onToolbarSettingsClick?: (h: (() => void) | null) => void,
) {
  mockUseSharing.mockReturnValue({
    settings: s,
    isLoading: false,
    setEnabled: vi.fn(),
    setArea: vi.fn(),
    reload: vi.fn(),
  });
  mockUseCommunity.mockReturnValue({
    data: community,
    isLoading: false,
    reload: vi.fn(),
  });
  return render(
    <YouVsAreaChart
      budgetId="b1"
      currency="USD"
      onToolbarSettingsClick={onToolbarSettingsClick}
    />,
  );
}

describe('YouVsAreaChart', () => {
  it('shows the opt-in gate when not sharing', () => {
    setup(settings({ enabled: false }), dash({}));
    expect(screen.getByTestId('community-gate-optin')).toBeTruthy();
    expect(screen.queryByTestId('chart-layout')).toBeNull();
  });

  it('eligible: renders the chart + legend and registers the gear menu', async () => {
    const onToolbarSettingsClick = vi.fn();
    setup(settings({}), dash({}), onToolbarSettingsClick);
    expect(await screen.findByTestId('chart-layout')).toBeTruthy();
    expect(screen.getByTestId('community-trend-legend')).toBeTruthy();
    // Product + area level are in the toolbar gear menu, not inline above the chart.
    expect(onToolbarSettingsClick).toHaveBeenCalled();
    expect(typeof onToolbarSettingsClick.mock.calls.at(-1)?.[0]).toBe(
      'function',
    );
  });

  it('eligible but the level has no published series -> empty state', () => {
    mockUseSeries.mockReturnValue({
      data: { ...SERIES, weeks: [], suppressed: true },
      isLoading: false,
    });
    setup(settings({}), dash({}));
    expect(screen.getByTestId('cl-empty')).toBeTruthy();
  });

  it('filters a malformed week date so it does not NaN-poison the domain', async () => {
    mockUseSeries.mockReturnValue({
      data: {
        ...SERIES,
        weeks: [
          {
            week: 'not-a-date',
            median: 290,
            p25: 280,
            p75: 300,
            meetsThreshold: true,
          },
          {
            week: '2026-05-11',
            median: 296,
            p25: 286,
            p75: 306,
            meetsThreshold: true,
          },
        ],
      },
      isLoading: false,
    });
    const { container } = setup(settings({}), dash({}));
    await screen.findByTestId('chart-layout');
    // With one good week the chart still renders, and no path geometry contains
    // NaN (the bad date was dropped before computing the x extents).
    const paths = Array.from(container.querySelectorAll('path'));
    expect(paths.length).toBeGreaterThan(0);
    for (const p of paths) {
      expect(p.getAttribute('d') ?? '').not.toContain('NaN');
    }
  });

  it('shows the empty state when every week date is malformed', () => {
    mockUseSeries.mockReturnValue({
      data: {
        ...SERIES,
        weeks: [
          {
            week: 'nope',
            median: 290,
            p25: 280,
            p75: 300,
            meetsThreshold: true,
          },
        ],
      },
      isLoading: false,
    });
    setup(settings({}), dash({}));
    expect(screen.getByTestId('cl-empty')).toBeTruthy();
  });
});
