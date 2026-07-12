import { describe, it, expect, vi, beforeEach } from 'vitest';
import React from 'react';
import {
  render,
  screen,
  fireEvent,
  waitFor,
  act,
} from '@testing-library/react';
import { BehaviorSubject } from 'rxjs';
import { FlowEventStatus } from '@my-eb-app/shared/types/budget-tracker';
import type {
  Account,
  Category,
  GridFlowEvent,
} from '@my-eb-app/shared/types/budget-tracker';
import type { IBudgetTrackerService } from '@/features/budget-tracker/services/IBudgetTrackerService';

/**
 * Render-based tests for D3CashFlowSankeyChart's item-event / item edit wiring
 * (slice 1.4 of the chart-edit-modal-consolidation plan).
 *
 * Before this slice the Sankey hand-rendered FlowEventEditModal + FlowEditModal
 * with its own copy of the "Go to parent flow" bridge. The slice replaces both
 * with the shared useFlowEventEditing + FlowEventEditModals unit and reroutes
 * the two double-click openers (the Sankey node and the legend row) through the
 * controller, including the transfer-node item path.
 *
 * The two leaf modals are stubbed, but FlowEventEditModals and the editing hook
 * run for real so the bridge + fullFlows hydration are genuinely exercised. The
 * Sankey renderer is mocked to capture the node double-click handler so the
 * node-level openers can be fired without a full D3 sankey layout; the data
 * hooks are mocked to inject one income event and one transfer event.
 */

// Capture holder for the node double-click handler the chart hands the renderer.
const { sankeyRenderer, selectFlowEvent, presentInfo, chartFeed } = vi.hoisted(
  () => ({
    sankeyRenderer: {
      onNodeDoubleClick: null as null | ((nodeId: string) => void),
    },
    selectFlowEvent: vi.fn(),
    presentInfo: vi.fn(),
    chartFeed: {
      extraEvents: [] as unknown[],
      historyItems: [] as unknown[],
    },
  }),
);

// One scheduled (non-history) income event. Its thin `item` (no schedule) must
// hydrate to the FULL item from items$ on the "Go to parent flow" path.
const INCOME_EVENT = {
  id: 'e9',
  header: false,
  schId: 'sch1',
  pos: 0,
  amt: 1000,
  effAmt: 1000,
  sts: FlowEventStatus.Scheduled,
  fromHistory: false,
  payOn: new Date('2026-06-15T12:00:00'),
  dueOn: new Date('2026-06-15T12:00:00'),
  item: {
    id: 'item1',
    nm: 'Paycheck THIN',
    cat: 'cat1',
    act: 'acct1',
    category: { id: 'cat1', nm: 'Salary', typ: 'I' },
    account: { id: 'acct1', nm: 'Checking' },
  },
};

// A transfer event (categorized as expense so it lands in allExpenseEvents). The
// transfer node opener resolves it by item.xfr / item.act, then opens its item.
const TRANSFER_EVENT = {
  id: 't7',
  header: false,
  schId: 'sch2',
  pos: 0,
  amt: 500,
  effAmt: 500,
  sts: FlowEventStatus.Scheduled,
  fromHistory: false,
  payOn: new Date('2026-06-16T12:00:00'),
  dueOn: new Date('2026-06-16T12:00:00'),
  item: {
    id: 'item2',
    nm: 'Move Money',
    cat: 'cat2',
    act: 'acct1',
    xfr: 'acct2',
    category: { id: 'cat2', nm: 'Transfer', typ: 'E' },
    account: { id: 'acct1', nm: 'Checking' },
  },
};

const PERIOD_START = new Date('2026-06-01T12:00:00');
const PERIOD_END = new Date('2026-06-30T12:00:00');

// ---- data hooks: feed the chart one deterministic income + transfer period ----
vi.mock('../../utils/periodUtils', () => ({
  getEventsForPeriod: () => ({
    dailyData: new Map([
      [
        'd1',
        {
          date: new Date('2026-06-15T12:00:00'),
          events: [INCOME_EVENT, TRANSFER_EVENT, ...chartFeed.extraEvents],
        },
      ],
    ]),
    periodStart: PERIOD_START,
    periodEnd: PERIOD_END,
  }),
  aggregatePeriodData: () => [
    {
      label: 'Jun',
      startDate: PERIOD_START,
      endDate: PERIOD_END,
      income: 1000,
      expense: 500,
      net: 500,
    },
  ],
  getPeriodDisplayName: () => 'Jun 2026',
}));

vi.mock('../../hooks/useCashFlowPeriod', () => ({
  useCashFlowPeriod: () => ({
    periodDateRange: { startDate: PERIOD_START, endDate: PERIOD_END },
    dateRangeText: 'Jun 2026',
    payPeriodIncomeDates: [],
    showBoundariesUpdated: false,
    dismissBoundariesUpdated: vi.fn(),
  }),
}));

vi.mock('../../hooks/useCashFlowNavigation', () => ({
  useCashFlowNavigation: () => undefined,
}));

vi.mock('../../hooks/useChartDataWithHistory', () => ({
  useChartDataWithHistory: () => ({
    events: [],
    historyItems: chartFeed.historyItems,
    error: null,
    isLoadingYears: false,
    loadingYearsMessage: '',
  }),
}));

vi.mock('../../hooks/useHistoryDateRange', () => ({
  useHistoryDateRange: () => ({ earliestHistoryDate: null }),
}));

vi.mock('../../hooks/useChartZoom', () => ({
  useChartZoom: () => ({
    zoomLevel: 1,
    resetZoom: vi.fn(),
    zoomIn: vi.fn(),
    zoomOut: vi.fn(),
    canZoomIn: true,
    canZoomOut: true,
    isDefaultZoom: true,
    containerRef: vi.fn(),
  }),
}));

// Mock the sankey renderer: capture onNodeDoubleClick, render nothing.
vi.mock('./d3/D3SankeyRenderer', () => ({
  renderSankeyChart: (opts: {
    onNodeDoubleClick?: (nodeId: string) => void;
  }) => {
    sankeyRenderer.onNodeDoubleClick = opts.onNodeDoubleClick ?? null;
    return { effectiveWidth: 800, effectiveHeight: 600 };
  },
}));

// Keep the real SANKEY_DEFAULTS (so display levels enable the chart); stub the
// settings modal component.
vi.mock('./SankeySettingsModal', () => ({
  SankeySettingsModal: () => null,
  SANKEY_DEFAULTS: {
    NODE_PADDING_EM: 1.21875,
    NODE_WIDTH_EM: 1.8125,
    COLUMN_SPACING_EM_DESKTOP: 13.75,
    COLUMN_SPACING_EM_MOBILE: 10,
    DISPLAY_LEVELS: {
      incomeCategories: false,
      incomeSubcategories: false,
      incomeItems: true,
      accounts: true,
      expenseCategories: true,
      expenseSubcategories: true,
      expenseItems: true,
    },
  },
}));

// ---- chart shell: render BOTH the legend and the chart prop ----
vi.mock('./ChartLayout', () => ({
  default: (p: {
    legend?: React.ReactNode;
    chart?: (d: { width: number; height: number }) => React.ReactNode;
  }) => (
    <div data-testid="chart-layout">
      <div data-testid="legend-host">{p.legend}</div>
      <div data-testid="chart-host">
        {p.chart?.({ width: 800, height: 600 })}
      </div>
    </div>
  ),
}));

// TreeLegend stub exposing double-click buttons for the event row and the item row.
vi.mock('./d3/TreeLegend', () => ({
  default: (p: {
    onItemDoubleClick?: (item: unknown) => void;
    onItemClick?: (item: unknown) => void;
  }) => (
    <div data-testid="legend">
      <button
        data-testid="dbl-legend-event"
        onClick={() =>
          p.onItemDoubleClick?.({
            id: 'acct1__cat1__item__e9__event__e9',
            metadata: { isEvent: true },
          })
        }
      >
        legend-event
      </button>
      <button
        data-testid="dbl-legend-item"
        onClick={() => p.onItemDoubleClick?.({ id: 'acct1__cat1__item__e9' })}
      >
        legend-item
      </button>
      <button
        data-testid="click-legend-event"
        onClick={() =>
          p.onItemClick?.({
            id: 'acct1__cat1__item__e9__event__e9',
            metadata: { isEvent: true },
          })
        }
      >
        legend-event-select
      </button>
    </div>
  ),
}));

vi.mock('@/core/features/app/contexts/AppContext', () => ({
  useApp: () => ({ isMobile: false }),
}));
vi.mock('@/core/contexts/ThemeContext', () => ({
  useTheme: () => ({
    palette: { pal: ['#111', '#222', '#333', '#444'], dis: '#999' },
    customTheme: { themeData: { light: { colors: {} }, dark: { colors: {} } } },
    isDark: false,
  }),
}));
vi.mock('@/core/hooks/useFontSize', () => ({
  useFontSize: () => ({ fontSize: 16 }),
}));
vi.mock('@/core/hooks/useAppToast', () => ({
  useAppToast: () => ({ presentInfo }),
}));
vi.mock('@/core/utils/FontScaleUtils', () => ({
  getScaledChartFonts: () => ({
    xAxisTick: 10,
    yAxisTick: 10,
    tooltip: 12,
    label: 12,
    summaryValue: 12,
    emptyStateSubtext: 12,
  }),
  getFontScale: () => 1,
}));
vi.mock('@/core/utils/StorageUtils', () => ({
  StorageUtils: {
    getSankeySettings: vi.fn().mockResolvedValue(null),
    saveSankeySettings: vi.fn(),
  },
}));
vi.mock('@/core/components/StandardModalLayout', () => ({
  default: (p: { isOpen: boolean; children?: React.ReactNode }) =>
    p.isOpen ? <div>{p.children}</div> : null,
}));

// Stub the side modals + the two LEAF edit modals; FlowEventEditModals + the
// editing hook run for real so the bridge + hydration are genuinely exercised.
vi.mock(
  '@/features/budget-tracker/accounts-mgmt/components/AccountEditModal',
  () => ({ default: () => null }),
);
vi.mock(
  '@/features/budget-tracker/categories-mgmt/components/CategoryEditModal',
  () => ({ default: () => null }),
);
vi.mock(
  '@/features/budget-tracker/history/components/HistoryViewModal',
  () => ({
    default: (p: {
      isOpen: boolean;
      historyItemId?: string;
      parentItem?: { nm?: string };
    }) =>
      p.isOpen ? (
        <div data-testid="history-view">
          {p.historyItemId}:{p.parentItem?.nm ?? 'no-parent'}
        </div>
      ) : null,
  }),
);

vi.mock(
  '@/features/budget-tracker/items-mgmt/components/FlowEditModal',
  () => ({
    default: (p: { isOpen: boolean; flow?: { nm?: string } }) =>
      p.isOpen ? (
        <div data-testid="item-modal">{p.flow?.nm ?? 'none'}</div>
      ) : null,
  }),
);
vi.mock(
  '@/features/budget-tracker/planner/components/FlowEventEditModal',
  () => ({
    default: (p: {
      isOpen: boolean;
      flowEvent?: { id: string; item?: unknown };
      onEditFlow?: (item: unknown) => void;
    }) =>
      p.isOpen ? (
        <div data-testid="event-modal">
          <span data-testid="event-id">{p.flowEvent?.id ?? 'none'}</span>
          <button
            data-testid="go-to-parent"
            onClick={() => p.onEditFlow?.(p.flowEvent?.item)}
          >
            parent
          </button>
        </div>
      ) : null,
  }),
);

import D3CashFlowSankeyChart from './D3CashFlowSankeyChart';

function makeService() {
  return {
    // flows$ carries the FULL scheduled flow; the thin event.item must hydrate
    // to this on the "Go to parent flow" / item-node path.
    flows$: new BehaviorSubject<unknown>([
      { id: 'item1', nm: 'Paycheck FULL', schId: 'sch1' },
    ]),
    selectFlowEvent,
    saveAccount: vi.fn().mockResolvedValue(undefined),
    saveCategory: vi.fn().mockResolvedValue(undefined),
  };
}

let service = makeService();

function renderChart() {
  return render(
    <D3CashFlowSankeyChart
      itemEvents={[] as unknown as GridFlowEvent[]}
      categories={
        [
          { id: 'cat1', nm: 'Salary', typ: 'I' },
          { id: 'cat2', nm: 'Transfer', typ: 'E' },
        ] as unknown as Category[]
      }
      accounts={
        [
          { id: 'acct1', nm: 'Checking' },
          { id: 'acct2', nm: 'Savings' },
        ] as unknown as Account[]
      }
      currency="USD"
      budgetTrackerService={service as unknown as IBudgetTrackerService}
      selectedPeriod="monthly"
      periodOffset={0}
    />,
  );
}

async function waitForNodeHandler() {
  await waitFor(() =>
    expect(sankeyRenderer.onNodeDoubleClick).toBeInstanceOf(Function),
  );
}

describe('D3CashFlowSankeyChart edit wiring', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sankeyRenderer.onNodeDoubleClick = null;
    chartFeed.extraEvents = [];
    chartFeed.historyItems = [];
    service = makeService();
  });

  it('node double-click on a HISTORY event opens the history view with the parent flow matched by flowId (6.1 wire key)', async () => {
    chartFeed.extraEvents = [
      {
        ...INCOME_EVENT,
        id: 'eh1',
        fromHistory: true,
        historyId: 'hist-55',
      },
    ];
    chartFeed.historyItems = [
      { id: 'hist-55', flowId: 'item1', pos: 0, nm: 'Paycheck', amt: 1000 },
    ];
    renderChart();
    await waitForNodeHandler();

    await act(async () => {
      sankeyRenderer.onNodeDoubleClick!('income-event-eh1');
    });

    await waitFor(() =>
      expect(screen.getByTestId('history-view')).toHaveTextContent(
        'hist-55:Paycheck THIN',
      ),
    );
  });

  it('node double-click on an event node opens the shared event modal', async () => {
    renderChart();
    await waitForNodeHandler();

    await act(async () => {
      sankeyRenderer.onNodeDoubleClick!('income-event-e9');
    });

    await waitFor(() =>
      expect(screen.getByTestId('event-id')).toHaveTextContent('e9'),
    );
    expect(selectFlowEvent).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'e9' }),
    );
  });

  it('node double-click on an item node opens the item editor hydrated from items$', async () => {
    renderChart();
    await waitForNodeHandler();

    await act(async () => {
      sankeyRenderer.onNodeDoubleClick!(
        'income-item__acct1__cat1__Paycheck THIN',
      );
    });

    // editFlow hydrates the thin 'Paycheck THIN' to the FULL item from items$.
    await waitFor(() =>
      expect(screen.getByTestId('item-modal')).toHaveTextContent(
        'Paycheck FULL',
      ),
    );
  });

  it('node double-click on a transfer node opens the transfer item editor', async () => {
    renderChart();
    await waitForNodeHandler();

    await act(async () => {
      sankeyRenderer.onNodeDoubleClick!('transfer__acct1__acct2');
    });

    // item2 is not in items$, so editFlow falls back to the raw transfer item.
    await waitFor(() =>
      expect(screen.getByTestId('item-modal')).toHaveTextContent('Move Money'),
    );
  });

  it('legend double-click on an event row opens the shared event modal', async () => {
    renderChart();
    await waitFor(() =>
      expect(screen.getByTestId('legend')).toBeInTheDocument(),
    );

    fireEvent.click(screen.getByTestId('dbl-legend-event'));

    await waitFor(() =>
      expect(screen.getByTestId('event-id')).toHaveTextContent('e9'),
    );
    expect(selectFlowEvent).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'e9' }),
    );
  });

  it('legend double-click on an item row opens the item editor hydrated from items$', async () => {
    renderChart();
    await waitFor(() =>
      expect(screen.getByTestId('legend')).toBeInTheDocument(),
    );

    fireEvent.click(screen.getByTestId('dbl-legend-item'));

    await waitFor(() =>
      expect(screen.getByTestId('item-modal')).toHaveTextContent(
        'Paycheck FULL',
      ),
    );
  });

  it('"Go to parent flow" closes the event modal and opens the hydrated item editor', async () => {
    renderChart();
    await waitForNodeHandler();

    await act(async () => {
      sankeyRenderer.onNodeDoubleClick!('income-event-e9');
    });
    await waitFor(() =>
      expect(screen.getByTestId('event-modal')).toBeInTheDocument(),
    );

    fireEvent.click(screen.getByTestId('go-to-parent'));

    await waitFor(() =>
      expect(screen.getByTestId('item-modal')).toHaveTextContent(
        'Paycheck FULL',
      ),
    );
    expect(screen.queryByTestId('event-modal')).not.toBeInTheDocument();
  });
});

describe('D3CashFlowSankeyChart legend single-click selection (event -> item fallback)', () => {
  it('falls back to selecting the parent item/category when the event node is not drawn', async () => {
    const onSelectionChange = vi.fn();
    const dueOn = new Date('2026-07-05T12:00:00Z');
    const incomeEvent = {
      header: false,
      id: 'e9',
      index: 0,
      schId: 'sch1',
      pos: 1,
      nm: 'Paycheck',
      displayName: 'Paycheck',
      sort: 0,
      amt: 250000,
      effAmt: 250000,
      remAmt: 250000,
      actAmt: 250000,
      txTotal: 0,
      sts: 'S',
      dueOn,
      payOn: dueOn,
      adj: 0,
      totals: [],
      schedule: {},
      item: {
        id: 'item1',
        nm: 'Paycheck',
        act: 'acct1',
        cat: 'cat1',
        bgt: 'b1',
        account: { id: 'acct1', nm: 'Checking' },
        category: { id: 'cat1', nm: 'Salary', typ: 'I' },
      },
    };

    render(
      <D3CashFlowSankeyChart
        itemEvents={[incomeEvent] as unknown as GridFlowEvent[]}
        categories={
          [{ id: 'cat1', nm: 'Salary', typ: 'I' }] as unknown as Category[]
        }
        accounts={[{ id: 'acct1', nm: 'Checking' }] as unknown as Account[]}
        currency="USD"
        budgetTrackerService={service as unknown as IBudgetTrackerService}
        selectedPeriod="monthly"
        periodOffset={0}
        onSelectionChange={onSelectionChange}
      />,
    );

    await waitFor(() =>
      expect(screen.getByTestId('click-legend-event')).toBeInTheDocument(),
    );
    fireEvent.click(screen.getByTestId('click-legend-event'));

    // The event node is not in the (mocked) SVG, so the click resolves to the
    // parent item / category selection instead of an event selection.
    await waitFor(() => expect(onSelectionChange).toHaveBeenCalled());
    const selection = onSelectionChange.mock.calls.at(-1)![0];
    expect(selection).not.toBeNull();
    expect(['item', 'category']).toContain(selection.type);
  });
});
