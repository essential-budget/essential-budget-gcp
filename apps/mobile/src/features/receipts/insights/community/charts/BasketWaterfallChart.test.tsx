/**
 * BasketWaterfallChart tests (Plan 2.5 / P3). The waterfall resolves the sharing
 * gate and, when eligible, renders the ChartLayout host + a Net legend line that
 * states the yearly over/under vs the area (computed from the dashboard
 * comparisons, no extra fetch). ChartLayout/D3Tooltip stubbed; D3 runs for real.
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import type {
  CommunityDashboard,
  ReceiptShareSettings,
} from '@my-eb-app/shared/schemas/budget-tracker';

const { mockUseSharing, mockUseCommunity } = vi.hoisted(() => ({
  mockUseSharing: vi.fn(),
  mockUseCommunity: vi.fn(),
}));

vi.mock('../../useReceiptSharing', () => ({
  useReceiptSharing: mockUseSharing,
}));
vi.mock('../../useCommunityPrices', () => ({
  useCommunityPrices: mockUseCommunity,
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
    default: ({ legend, chart, isEmpty, emptyMessage }: any) => (
      <div data-testid="chart-layout">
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

import BasketWaterfallChart from './BasketWaterfallChart';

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
      communityMedian: 303,
      p25: 285,
      p75: 315,
      yourPrice: 295,
      yourMedian: 295,
      yourCount: 8,
      yourAnnualSpend: 14405,
      deltaPct: -2.6,
      meetsThreshold: true,
    },
  ],
  summary: {
    productsCompared: 1,
    cheaperThanArea: 1,
    pricierThanArea: 0,
    avgDeltaPct: -2.6,
    level: 'P',
  },
  ...over,
});

function setup(
  s: ReceiptShareSettings | null,
  community: CommunityDashboard | null,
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
  render(<BasketWaterfallChart budgetId="b1" currency="USD" />);
}

beforeEach(() => {
  mockUseSharing.mockReset();
  mockUseCommunity.mockReset();
});

describe('BasketWaterfallChart', () => {
  it('shows the opt-in gate when not sharing', () => {
    setup(settings({ enabled: false }), dash({}));
    expect(screen.getByTestId('community-gate-optin')).toBeTruthy();
    expect(screen.queryByTestId('chart-layout')).toBeNull();
  });

  it('eligible: renders the waterfall + a Net "less than your area" line', () => {
    setup(settings({}), dash({}));
    expect(screen.getByTestId('chart-layout')).toBeTruthy();
    // Milk: (295-303) * (14405/295) ~= -390c/yr -> net below the area.
    expect(screen.getByTestId('basket-net').textContent).toMatch(
      /less than your area/i,
    );
  });

  it('eligible but nothing to compare at this level -> empty state', () => {
    setup(settings({}), dash({ comparisons: [] }));
    expect(screen.getByTestId('cl-empty')).toBeTruthy();
  });
});
