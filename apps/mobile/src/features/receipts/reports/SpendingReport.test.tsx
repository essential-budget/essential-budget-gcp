/**
 * Spending report tests: legend series from the payload, the grouping choice
 * behind the standard toolbar-gear settings modal (persisted via
 * StorageUtils), empty state, and the error + retry path. ChartLayout,
 * StandardModalLayout, the Ionic radio group, and D3Tooltip are stubbed.
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  render,
  screen,
  fireEvent,
  act,
  waitFor,
} from '@testing-library/react';
import type { ReceiptSpendingReport } from '@my-eb-app/shared/schemas/budget-tracker';

const { mockService, mockStorage } = vi.hoisted(() => ({
  // receiptsChanged$ is attached inside the async module factory below
  // (rxjs cannot be referenced from a hoisted block).
  mockService: {
    getSpendingReport: vi.fn(),
  } as {
    getSpendingReport: ReturnType<typeof vi.fn>;
    receiptsChanged$?: unknown;
  },
  mockStorage: {
    getReceiptSpendingSettings: vi.fn(),
    saveReceiptSpendingSettings: vi.fn(),
  },
}));

vi.mock('../services/ReceiptApiService', async () => {
  const { Subject } = await import('rxjs');
  mockService.receiptsChanged$ = new Subject<string | null>();
  return { receiptApiService: mockService };
});
vi.mock('@/core/utils/StorageUtils', () => ({
  StorageUtils: mockStorage,
}));
vi.mock('@/core/components/StandardModalLayout', () => ({
  default: ({ isOpen, children }: any) =>
    isOpen ? <div data-testid="settings-modal">{children}</div> : null,
}));
vi.mock('@ionic/react', () => ({
  IonList: ({ children }: any) => <div>{children}</div>,
  IonListHeader: ({ children }: any) => <h2>{children}</h2>,
  IonLabel: ({ children }: any) => <span>{children}</span>,
  IonItem: ({ children }: any) => <div>{children}</div>,
  // Radio group surfaces a click->onIonChange path keyed by the radio value.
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
}));
vi.mock('@/core/features/app/contexts/AppContext', () => ({
  useApp: () => ({ isMobile: false }),
}));
vi.mock('./useThemeSeriesColors', () => ({
  useThemeSeriesColors: () => ({
    colors: ['#111111', '#222222', '#333333'],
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
    default: ({ modeSelector, legend, chart, isEmpty, emptyMessage }: any) => (
      <div data-testid="chart-layout">
        <div>{modeSelector}</div>
        <div>{legend}</div>
        <div data-testid="chart-area">{chart({ width: 600, height: 400 })}</div>
        {isEmpty && <div data-testid="cl-empty">{emptyMessage}</div>}
      </div>
    ),
  }),
);
vi.mock(
  '@/features/budget-tracker/reports/components/charts/d3/D3Tooltip',
  () => ({
    default: ({ visible, children }: any) =>
      visible ? <div data-testid="tooltip">{children}</div> : null,
  }),
);
vi.mock(
  '@/features/budget-tracker/reports/components/charts/d3/TreeLegend',
  () => ({
    default: ({ items, onItemClick, selectedItemId }: any) => (
      <ul data-testid="legend">
        {items.map((i: any) => (
          <li key={i.id}>
            <button
              data-testid={`legend-item-${i.id}`}
              data-selected={selectedItemId === i.id ? 'true' : 'false'}
              onClick={() => onItemClick?.(i)}
            >
              {i.name}
            </button>
          </li>
        ))}
      </ul>
    ),
  }),
);

import SpendingReport from './SpendingReport';
import { monthKeyAtOffset } from '../recap/recapPeriods';
import { spendingWindow } from './reportPeriodWindow';

// Clock-relative month keys so the default trailing window always contains
// the fixture regardless of when the suite runs.
const MONTH_A = monthKeyAtOffset(new Date(), -1);
const MONTH_B = monthKeyAtOffset(new Date(), 0);

const REPORT: ReceiptSpendingReport = {
  cur: 'USD',
  window: { receipts: 4, firstDate: '2026-01-10', lastDate: '2026-04-10' },
  months: [
    {
      month: MONTH_A,
      totalCents: 6800,
      receipts: 2,
      byDepartment: { 'dairy-eggs': 5000, produce: 1800 },
      byStore: { Kroger: 6800 },
    },
    {
      month: MONTH_B,
      totalCents: 2900,
      receipts: 1,
      byDepartment: { 'dairy-eggs': 2900 },
      byStore: { Walmart: 2900 },
    },
  ],
  departments: [
    { key: 'dairy-eggs', label: 'Dairy & eggs', totalCents: 7900 },
    { key: 'produce', label: 'Produce', totalCents: 1800 },
  ],
  stores: [
    { key: 'Kroger', label: 'Kroger', totalCents: 6800 },
    { key: 'Walmart', label: 'Walmart', totalCents: 2900 },
  ],
};

describe('SpendingReport', () => {
  beforeEach(() => {
    mockService.getSpendingReport.mockReset().mockResolvedValue(REPORT);
    mockStorage.getReceiptSpendingSettings.mockReset().mockResolvedValue(null);
    mockStorage.saveReceiptSpendingSettings
      .mockReset()
      .mockResolvedValue(undefined);
  });

  it('renders department series by default; the gear modal switches to stores and persists', async () => {
    let gearHandler: (() => void) | null = null;
    render(
      <SpendingReport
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
    expect(await screen.findByText('Dairy & eggs')).toBeInTheDocument();
    expect(screen.getByText('Produce')).toBeInTheDocument();
    // No settings modal until the toolbar gear fires its registered handler.
    expect(screen.queryByTestId('settings-modal')).toBeNull();

    expect(gearHandler).not.toBeNull();
    act(() => gearHandler!());
    fireEvent.click(await screen.findByTestId('spending-mode-stores'));
    expect(await screen.findByText('Kroger')).toBeInTheDocument();
    expect(screen.getByText('Walmart')).toBeInTheDocument();
    expect(mockStorage.saveReceiptSpendingSettings).toHaveBeenCalledWith({
      groupBy: 'stores',
    });
  });

  it('hydrates the persisted grouping on mount', async () => {
    mockStorage.getReceiptSpendingSettings.mockResolvedValue({
      groupBy: 'stores',
    });
    render(<SpendingReport budgetId="b1" currency="USD" />);
    expect(await screen.findByText('Kroger')).toBeInTheDocument();
    expect(screen.queryByText('Dairy & eggs')).toBeNull();
  });

  it('renders the basis disclosure and bars for each month', async () => {
    render(<SpendingReport budgetId="b1" currency="USD" />);
    expect(await screen.findByTestId('report-basis')).toHaveTextContent(
      'Based on 4 receipts, Jan 10 to Apr 10.',
    );
    expect(screen.getByLabelText('Receipt spending')).toBeInTheDocument();
  });

  it('shows the empty state when there are no months', async () => {
    mockService.getSpendingReport.mockResolvedValue({
      ...REPORT,
      months: [],
      window: { receipts: 0, firstDate: null, lastDate: null },
    });
    render(<SpendingReport budgetId="b1" currency="USD" />);
    expect(await screen.findByTestId('cl-empty')).toBeInTheDocument();
  });

  it('quarterly granularity aggregates buckets and publishes the range', async () => {
    const onDateRangeChange = vi.fn();
    const onNavigationStateChange = vi.fn();
    render(
      <SpendingReport
        budgetId="b1"
        currency="USD"
        selectedPeriod="quarterly"
        periodOffset={0}
        onDateRangeChange={onDateRangeChange}
        onNavigationStateChange={onNavigationStateChange}
      />,
    );
    expect(
      await screen.findByLabelText('Receipt spending'),
    ).toBeInTheDocument();
    await waitFor(() => {
      expect(onDateRangeChange).toHaveBeenCalledWith(
        expect.stringMatching(/^Q\d \d{4} to Q\d \d{4}$/),
      );
    });
    // The whole fixture sits inside the window: no older data, no forward.
    expect(onNavigationStateChange).toHaveBeenLastCalledWith(false, false);
  });

  it.each(['payperiod', 'daily', 'weekly'] as const)(
    'does not apply a leftover %s offset as months',
    async (leftover) => {
      const onDateRangeChange = vi.fn();
      const now = new Date();
      const current = spendingWindow(
        REPORT.months,
        'monthly',
        0,
        now,
      ).rangeLabel;
      const shifted = spendingWindow(
        REPORT.months,
        'monthly',
        -10,
        now,
      ).rangeLabel;
      expect(shifted).not.toBe(current);

      render(
        <SpendingReport
          budgetId="b1"
          currency="USD"
          selectedPeriod={leftover}
          periodOffset={-10}
          onDateRangeChange={onDateRangeChange}
        />,
      );
      await waitFor(() => {
        expect(onDateRangeChange).toHaveBeenCalledWith(current);
      });
      expect(onDateRangeChange).not.toHaveBeenCalledWith(shifted);
    },
  );

  it('a window with no receipts shows the honest note, never a blank plot', async () => {
    render(
      <SpendingReport
        budgetId="b1"
        currency="USD"
        selectedPeriod="monthly"
        periodOffset={-48}
      />,
    );
    expect(
      await screen.findByTestId('spending-window-empty'),
    ).toBeInTheDocument();
  });

  it('tapping a bar segment selects that series in the chart AND the legend; tapping again clears', async () => {
    render(<SpendingReport budgetId="b1" currency="USD" />);
    const dairySegment = await screen.findByTestId(
      `spending-segment-${MONTH_A}-dairy-eggs`,
    );
    const produceSegment = screen.getByTestId(
      `spending-segment-${MONTH_A}-produce`,
    );

    fireEvent.click(dairySegment);
    // Chart side: the other series dims, the selected one stays full.
    expect(produceSegment.getAttribute('opacity')).toBe('0.25');
    expect(dairySegment.getAttribute('opacity')).toBe('1');
    // Legend side: the same series is marked selected.
    expect(screen.getByTestId('legend-item-dairy-eggs')).toHaveAttribute(
      'data-selected',
      'true',
    );

    fireEvent.click(dairySegment);
    expect(produceSegment.getAttribute('opacity')).toBe('1');
    expect(screen.getByTestId('legend-item-dairy-eggs')).toHaveAttribute(
      'data-selected',
      'false',
    );
  });

  it('a legend click highlights the chart, and switching grouping clears a stale selection', async () => {
    let gearHandler: (() => void) | null = null;
    render(
      <SpendingReport
        budgetId="b1"
        currency="USD"
        onToolbarSettingsClick={(updater) => {
          gearHandler =
            typeof updater === 'function'
              ? (updater as () => () => void)()
              : updater;
        }}
      />,
    );
    fireEvent.click(await screen.findByTestId('legend-item-produce'));
    expect(
      screen
        .getByTestId(`spending-segment-${MONTH_A}-dairy-eggs`)
        .getAttribute('opacity'),
    ).toBe('0.25');
    expect(screen.getByTestId('legend-item-produce')).toHaveAttribute(
      'data-selected',
      'true',
    );

    // Departments -> Stores rebuilds the series; the selection cannot linger.
    act(() => gearHandler!());
    fireEvent.click(await screen.findByTestId('spending-mode-stores'));
    expect(await screen.findByTestId('legend-item-Kroger')).toHaveAttribute(
      'data-selected',
      'false',
    );
    expect(
      screen
        .getByTestId(`spending-segment-${MONTH_A}-Kroger`)
        .getAttribute('opacity'),
    ).toBe('1');
  });

  it('a segment tap scopes the tooltip to that series and keeps the bar total', async () => {
    render(<SpendingReport budgetId="b1" currency="USD" />);
    const dairySegment = await screen.findByTestId(
      `spending-segment-${MONTH_A}-dairy-eggs`,
    );
    fireEvent.click(dairySegment);
    const tip = await screen.findByTestId('tooltip');
    expect(tip).toHaveTextContent('Dairy & eggs $50.00');
    expect(tip).toHaveTextContent('of $68.00 total (2 receipts)');

    // Empty-space tap clears BOTH the selection and the tooltip (the old
    // hover tooltip had no dismiss path on touch).
    fireEvent.click(screen.getByLabelText('Receipt spending'));
    expect(screen.queryByTestId('tooltip')).toBeNull();
    expect(screen.getByTestId('legend-item-dairy-eggs')).toHaveAttribute(
      'data-selected',
      'false',
    );
  });

  it('a tap on the bar background shows the whole-bar tooltip without selecting', async () => {
    render(<SpendingReport budgetId="b1" currency="USD" />);
    fireEvent.click(await screen.findByTestId(`spending-bar-${MONTH_A}`));
    const tip = await screen.findByTestId('tooltip');
    expect(tip).toHaveTextContent('$68.00');
    expect(tip).toHaveTextContent('2 receipts');
    expect(screen.getByTestId('legend-item-dairy-eggs')).toHaveAttribute(
      'data-selected',
      'false',
    );
  });

  it('stacks segments at true positions: the bar top equals the real total', async () => {
    render(<SpendingReport budgetId="b1" currency="USD" />);
    const topSegment = await screen.findByTestId(
      `spending-segment-${MONTH_A}-produce`,
    );
    // Mock chart area is 600x400; margins 12/28 leave innerH 360. MONTH_A
    // totals 6800 of the niced 8000 domain: y(6800) = 360 * 0.15 = 54. The
    // old 2px-per-segment stacking drifted this upward (D-050).
    expect(topSegment.getAttribute('y')).toBe('54');
  });

  it('shows an inline error with a working retry', async () => {
    mockService.getSpendingReport.mockRejectedValueOnce(new Error('nope'));
    render(<SpendingReport budgetId="b1" currency="USD" />);
    expect(await screen.findByTestId('spending-error')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Try again'));
    expect(await screen.findByText('Dairy & eggs')).toBeInTheDocument();
  });
});
