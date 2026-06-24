/**
 * SavingsFinderChart tests (Plan 2.5 correction). The community chart resolves
 * the sharing gate (recruiting state when ineligible), and when eligible renders
 * the ChartLayout host with the geo selector + a legend whose rows drill into
 * the over-time chart. ChartLayout + D3Tooltip are stubbed; the gate + control
 * wiring is the focus.
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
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
// The options menu (geo) lives in the toolbar gear modal; it has its own test.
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

import SavingsFinderChart from './SavingsFinderChart';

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
  comparisons: [],
  summary: null,
  ...over,
});

function setup(opts: {
  settings: ReceiptShareSettings | null;
  community: CommunityDashboard | null;
  onOpenTrend?: (p: string) => void;
  onToolbarSettingsClick?: (h: (() => void) | null) => void;
}) {
  mockUseSharing.mockReturnValue({
    settings: opts.settings,
    isLoading: false,
    setEnabled: vi.fn(),
    setArea: vi.fn(),
    reload: vi.fn(),
  });
  mockUseCommunity.mockReturnValue({
    data: opts.community,
    isLoading: false,
    reload: vi.fn(),
  });
  return render(
    <SavingsFinderChart
      budgetId="b1"
      currency="USD"
      onOpenTrend={opts.onOpenTrend}
      onToolbarSettingsClick={opts.onToolbarSettingsClick}
    />,
  );
}

const ITEMS: CommunityDashboard['comparisons'] = [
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
  {
    prod: 'commbread',
    name: 'Bread',
    unit: 'loaf',
    level: 'P',
    communityMedian: 250,
    p25: 240,
    p75: 262,
    yourPrice: 260,
    yourMedian: 260,
    yourCount: 4,
    yourAnnualSpend: 14000,
    deltaPct: 4.0,
    meetsThreshold: true,
  },
];

beforeEach(() => {
  mockUseSharing.mockReset();
  mockUseCommunity.mockReset();
});

describe('SavingsFinderChart', () => {
  it('shows the opt-in gate when not sharing (no chart)', () => {
    setup({ settings: settings({ enabled: false }), community: dash({}) });
    expect(screen.getByTestId('community-gate-optin')).toBeTruthy();
    expect(screen.queryByTestId('chart-layout')).toBeNull();
  });

  it('eligible: renders the chart + legend rows and registers the gear menu', () => {
    const onToolbarSettingsClick = vi.fn();
    setup({
      settings: settings({}),
      community: dash({ comparisons: ITEMS }),
      onToolbarSettingsClick,
    });
    expect(screen.getByTestId('chart-layout')).toBeTruthy();
    expect(screen.getByTestId('savings-legend-commmilk')).toBeTruthy();
    expect(screen.getByTestId('savings-legend-commbread')).toBeTruthy();
    // The area-level menu is the toolbar gear (not inline segments).
    expect(onToolbarSettingsClick).toHaveBeenCalled();
    const handler = onToolbarSettingsClick.mock.calls.at(-1)?.[0];
    expect(typeof handler).toBe('function');
  });

  it('a legend row drills into the over-time chart', () => {
    const onOpenTrend = vi.fn();
    setup({
      settings: settings({}),
      community: dash({ comparisons: ITEMS }),
      onOpenTrend,
    });
    fireEvent.click(screen.getByTestId('savings-legend-commbread'));
    expect(onOpenTrend).toHaveBeenCalledWith('commbread');
  });

  it('eligible but nothing at this level -> the empty message', () => {
    setup({
      settings: settings({}),
      community: dash({ comparisons: [], availableLevels: ['N'] }),
    });
    expect(screen.getByTestId('cl-empty')).toBeTruthy();
  });

  it('renders one positioned, visible label per bubble in the settled state', () => {
    const { container } = setup({
      settings: settings({}),
      community: dash({ comparisons: ITEMS }),
    });
    // Each bubble carries exactly one label <text> with the product name. In the
    // settled state the labels are fully visible and sit above the bubble (the
    // animation rises them into this position rather than floating them there
    // from the start). This guards the label choreography refactor against a
    // regression in the final, shipped layout.
    const labels = Array.from(
      container.querySelectorAll<SVGTextElement>('g.bubble text'),
    );
    expect(labels.length).toBe(ITEMS.length);
    const names = labels.map((l) => l.textContent);
    expect(names).toContain('Milk');
    expect(names).toContain('Bread');
    labels.forEach((label) => {
      // Visible (not stuck at 0) and given a finite vertical position.
      expect(label.style.opacity === '' || label.style.opacity === '1').toBe(
        true,
      );
      expect(Number.isFinite(Number(label.getAttribute('y')))).toBe(true);
    });
  });
});
