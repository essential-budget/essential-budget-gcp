/**
 * StoreGridChart tests (Plan 2.5 / P3). The heatmap resolves the sharing gate
 * and, when eligible, renders the ChartLayout host + legend from the store grid;
 * a viewer with no multi-store repeat products yet sees the empty state.
 * ChartLayout/D3Tooltip stubbed; D3 runs for real against jsdom.
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import type {
  CommunityDashboard,
  ReceiptShareSettings,
  StoreGrid,
} from '@my-eb-app/shared/schemas/budget-tracker';

const { mockUseSharing, mockUseCommunity, mockUseStoreGrid } = vi.hoisted(
  () => ({
    mockUseSharing: vi.fn(),
    mockUseCommunity: vi.fn(),
    mockUseStoreGrid: vi.fn(),
  }),
);

vi.mock('../../useReceiptSharing', () => ({
  useReceiptSharing: mockUseSharing,
}));
vi.mock('../../useCommunityPrices', () => ({
  useCommunityPrices: mockUseCommunity,
}));
vi.mock('../../useStoreGrid', () => ({ useStoreGrid: mockUseStoreGrid }));
vi.mock('../useReceiptChartColors', () => ({
  useReceiptChartColors: () => ({
    down: '#2dd36f',
    up: '#eb445a',
    warning: '#ffc409',
  }),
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
// The geo menu lives in the toolbar gear modal; it has its own test.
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

import StoreGridChart from './StoreGridChart';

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

const dash = (): CommunityDashboard => ({
  access: { sharing: true, hasRecentReceipt: true, eligible: true },
  area: { country: 'US', state: 'ID', city: 'Boise', postal: '83702' },
  level: 'P',
  availableLevels: ['N', 'S', 'C', 'P'],
  areaProgressPercent: null,
  comparisons: [],
  summary: null,
});

const GRID: StoreGrid = {
  eligible: true,
  stores: ['Kroger', 'Safeway', 'Costco'],
  rows: [
    {
      prod: 'commmilk',
      name: 'Milk',
      unit: 'gal',
      byStore: { Kroger: 294, Safeway: 305, Costco: 286 },
      areaMedian: 303,
    },
  ],
};

function setup(opts: {
  settings: ReceiptShareSettings | null;
  grid: StoreGrid | null;
  gridLoading?: boolean;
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
    data: dash(),
    isLoading: false,
    reload: vi.fn(),
  });
  mockUseStoreGrid.mockReturnValue({
    data: opts.grid,
    isLoading: opts.gridLoading ?? false,
  });
  return render(
    <StoreGridChart
      budgetId="b1"
      currency="USD"
      onToolbarSettingsClick={opts.onToolbarSettingsClick}
    />,
  );
}

beforeEach(() => {
  mockUseSharing.mockReset();
  mockUseCommunity.mockReset();
  mockUseStoreGrid.mockReset();
});

describe('StoreGridChart', () => {
  it('shows the opt-in gate when not sharing', () => {
    setup({ settings: settings({ enabled: false }), grid: null });
    expect(screen.getByTestId('community-gate-optin')).toBeTruthy();
    expect(screen.queryByTestId('chart-layout')).toBeNull();
  });

  it('eligible with store data: renders the heatmap host + legend and registers the gear menu', () => {
    const onToolbarSettingsClick = vi.fn();
    setup({ settings: settings({}), grid: GRID, onToolbarSettingsClick });
    expect(screen.getByTestId('chart-layout')).toBeTruthy();
    expect(screen.getByTestId('community-stores-legend')).toBeTruthy();
    // The area-level menu is the toolbar gear (consistent with the other charts).
    expect(onToolbarSettingsClick).toHaveBeenCalled();
    expect(typeof onToolbarSettingsClick.mock.calls.at(-1)?.[0]).toBe(
      'function',
    );
  });

  it('eligible but no multi-store repeat products yet -> empty state', () => {
    setup({
      settings: settings({}),
      grid: { eligible: true, stores: [], rows: [] },
    });
    expect(screen.getByTestId('cl-empty')).toBeTruthy();
  });

  it('picks cell text color for contrast against the heatmap (not hardcoded white)', () => {
    const { container } = setup({ settings: settings({}), grid: GRID });
    // Cell value labels carry the "$" amount (column headers / row labels do not).
    const valueTexts = Array.from(
      container.querySelectorAll<SVGTextElement>('g.cell text'),
    ).filter((t) => t.textContent?.includes('$'));
    expect(valueTexts.length).toBe(4); // Kroger, Safeway, Costco, Area

    const fills = valueTexts.map((t) => t.getAttribute('fill'));
    // No cell uses the old hardcoded white token.
    expect(fills).not.toContain('#fff');
    // The bright mid-heat cell (Kroger, near yellow) gets dark text, while the
    // saturated green/red cells stay light: contrast adapts per cell.
    expect(fills).toContain('#1a1a1a');
    expect(fills).toContain('#ffffff');
  });
});
