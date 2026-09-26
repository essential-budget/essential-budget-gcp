import { describe, it, expect, vi, beforeEach } from 'vitest';
import React from 'react';
import {
  act,
  render,
  screen,
  fireEvent,
  waitFor,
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
 * Render-based tests for D3CashFlowChart's item-event / item edit wiring
 * (slice 1.3 of the chart-edit-modal-consolidation plan).
 *
 * Before this slice the chart hand-rendered FlowEventEditModal + FlowEditModal
 * with its own copy of the "Go to parent flow" bridge. The slice replaces both
 * with the shared useFlowEventEditing + FlowEventEditModals unit and reroutes
 * the two double-click openers (the bar segment and the legend row) through the
 * controller.
 *
 * The two leaf modals are stubbed, but FlowEventEditModals and the editing hook
 * run for real so the bridge + fullFlows hydration are genuinely exercised. The
 * data hooks are mocked to inject ONE scheduled income event so D3 draws a real,
 * clickable bar segment - that is the only way to fire the real bar-segment
 * double-click handler that this slice changed.
 */

// jsdom does not implement getTotalLength, which the trend-line draw calls on
// the net <path>. jsdom builds svg children off SVGElement, so polyfill there
// (the common ancestor) to let the real D3 draw run end to end under jsdom.
const svgProto = (
  globalThis as unknown as {
    SVGElement?: { prototype: Record<string, unknown> };
  }
).SVGElement?.prototype;
if (svgProto && typeof svgProto.getTotalLength !== 'function') {
  svgProto.getTotalLength = () => 0;
}

const selectFlowEvent = vi.fn();
const presentInfo = vi.fn();
const chartFeed = vi.hoisted(() => ({
  extraEvents: [] as unknown[],
  historyItems: [] as unknown[],
  // When set, replace the default one-event June period (R014 cases).
  events: null as unknown[] | null,
  periods: null as unknown[] | null,
}));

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

const PERIOD_START = new Date('2026-06-01T12:00:00');
const PERIOD_END = new Date('2026-06-30T12:00:00');

// ---- data hooks: feed the chart one deterministic income period ----
vi.mock('../../utils/periodUtils', () => ({
  getEventsForPeriod: () => ({
    dailyData: new Map([
      [
        'd1',
        {
          date: new Date('2026-06-15T12:00:00'),
          events: chartFeed.events ?? [INCOME_EVENT, ...chartFeed.extraEvents],
        },
      ],
    ]),
    periodStart: PERIOD_START,
    periodEnd: PERIOD_END,
  }),
  aggregatePeriodData: () =>
    chartFeed.periods ?? [
      {
        label: 'Jun',
        startDate: PERIOD_START,
        endDate: PERIOD_END,
        income: 1000,
        expense: 0,
        net: 1000,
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
    isLoadingHistory: false,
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

// ---- chart shell: render BOTH the legend and the (real-D3) chart ----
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
    onItemClick?: (item: unknown) => void;
    onItemDoubleClick?: (item: unknown) => void;
  }) => (
    <div data-testid="legend">
      <button
        data-testid="legend-select-a1"
        onClick={() =>
          p.onItemClick?.({
            id: 'acct1__cat1__item__a1__event__a1',
            metadata: { isEvent: true },
          })
        }
      >
        legend-select
      </button>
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
        data-testid="dbl-legend-history-event"
        onClick={() =>
          p.onItemDoubleClick?.({
            id: 'acct1__cat1__item__eh1__event__eh1',
            metadata: { isEvent: true },
          })
        }
      >
        legend-history-event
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
    backgroundColor: '#ffffff',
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
    barLabel: 10,
  }),
}));
vi.mock('@/core/utils/StorageUtils', () => ({
  StorageUtils: {
    getCashFlowBarSettings: vi.fn().mockResolvedValue(null),
    saveCashFlowBarSettings: vi.fn(),
  },
}));
vi.mock('@/core/components/StandardModalLayout', () => ({
  default: (p: {
    isOpen: boolean;
    title?: string;
    children?: React.ReactNode;
  }) =>
    p.isOpen ? (
      <div>
        <h1>{p.title}</h1>
        {p.children}
      </div>
    ) : null,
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
      historyItem?: { id?: string };
      parentItem?: { nm?: string };
    }) =>
      p.isOpen ? (
        <div data-testid="history-view">
          {p.historyItem?.id}:{p.parentItem?.nm ?? 'no-parent'}
        </div>
      ) : null,
  }),
);
vi.mock('./AggregatedPeriodInfoModal', () => ({
  default: (p: { isOpen: boolean }) =>
    p.isOpen ? <div data-testid="aggregated-info" /> : null,
}));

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

import D3CashFlowChart from './D3CashFlowChart';

function makeService() {
  return {
    // flows$ carries the FULL scheduled flow; the thin event.item must hydrate
    // to this on the "Go to parent flow" path.
    flows$: new BehaviorSubject<unknown>([
      { id: 'item1', nm: 'Paycheck FULL', schId: 'sch1' },
    ]),
    selectFlowEvent,
    saveAccount: vi.fn().mockResolvedValue(undefined),
    saveCategory: vi.fn().mockResolvedValue(undefined),
  };
}

let service = makeService();

function renderChart(
  props: Partial<React.ComponentProps<typeof D3CashFlowChart>> = {},
) {
  return render(
    <D3CashFlowChart
      itemEvents={[] as unknown as GridFlowEvent[]}
      categories={
        [
          { id: 'cat1', nm: 'Salary', typ: 'I' },
          { id: 'cat2', nm: 'Housing', typ: 'E' },
        ] as unknown as Category[]
      }
      accounts={[{ id: 'acct1', nm: 'Checking' }] as unknown as Account[]}
      currency="USD"
      budgetTrackerService={service as unknown as IBudgetTrackerService}
      selectedPeriod="monthly"
      periodOffset={0}
      {...props}
    />,
  );
}

describe('D3CashFlowChart edit wiring', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    chartFeed.extraEvents = [];
    chartFeed.historyItems = [];
    chartFeed.events = null;
    chartFeed.periods = null;
    service = makeService();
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

  it('legend double-click on a HISTORY event opens the history view with the parent flow matched by flowId (6.1 wire key)', async () => {
    chartFeed.extraEvents = [
      {
        ...INCOME_EVENT,
        id: 'eh1',
        fromHistory: true,
        historyId: 'hist-77',
      },
    ];
    chartFeed.historyItems = [
      { id: 'hist-77', flowId: 'item1', pos: 0, nm: 'Paycheck', amt: 1000 },
    ];
    renderChart();
    await waitFor(() =>
      expect(screen.getByTestId('legend')).toBeInTheDocument(),
    );

    fireEvent.click(screen.getByTestId('dbl-legend-history-event'));

    await waitFor(() =>
      expect(screen.getByTestId('history-view')).toHaveTextContent(
        'hist-77:Paycheck THIN',
      ),
    );
  });

  it('legend double-click on an item row opens the item editor hydrated from items$', async () => {
    renderChart();
    await waitFor(() =>
      expect(screen.getByTestId('legend')).toBeInTheDocument(),
    );

    fireEvent.click(screen.getByTestId('dbl-legend-item'));

    // editFlow hydrates the thin 'Paycheck THIN' to the FULL item from items$.
    await waitFor(() =>
      expect(screen.getByTestId('item-modal')).toHaveTextContent(
        'Paycheck FULL',
      ),
    );
  });

  it('"Go to parent flow" closes the event modal and opens the hydrated item editor', async () => {
    renderChart();
    await waitFor(() =>
      expect(screen.getByTestId('legend')).toBeInTheDocument(),
    );

    fireEvent.click(screen.getByTestId('dbl-legend-event'));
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

  it('bar-segment double-click opens the shared event modal (real D3 render)', async () => {
    const { container } = renderChart();

    // The real D3 draw renders the income segment rect with its data-event-id.
    const rect = await waitFor(() => {
      const node = container.querySelector('rect[data-event-id="e9"]');
      if (!node) throw new Error('income segment not rendered yet');
      return node;
    });

    fireEvent.dblClick(rect);

    await waitFor(() =>
      expect(screen.getByTestId('event-id')).toHaveTextContent('e9'),
    );
    expect(selectFlowEvent).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'e9' }),
    );
  });
});

// ---- R014 (D-125): aggregate bars describe the period, never one event ----

const R014_DAY = new Date('2026-06-15T12:00:00');

function r014Event(
  id: string,
  name: string,
  cents: number,
  typ: 'I' | 'E',
): unknown {
  const category =
    typ === 'I'
      ? { id: 'cat1', nm: 'Salary', typ: 'I' }
      : { id: 'cat2', nm: 'Housing', typ: 'E' };
  return {
    id,
    header: false,
    schId: `sch-${id}`,
    pos: 0,
    amt: cents,
    effAmt: cents,
    sts: FlowEventStatus.Scheduled,
    fromHistory: false,
    payOn: R014_DAY,
    dueOn: R014_DAY,
    item: {
      id: `item-${id}`,
      nm: name,
      cat: category.id,
      act: 'acct1',
      category,
      account: { id: 'acct1', nm: 'Checking' },
    },
  };
}

// Two events on each side, so an aggregate stands for more than one event
// (a one-event aggregate would pass even if it described that event).
const R014_EVENTS = [
  r014Event('a1', 'Paycheck A', 120000, 'I'),
  r014Event('a2', 'Bonus B', 30000, 'I'),
  r014Event('x1', 'Rent C', 90000, 'E'),
  r014Event('x2', 'Power D', 10000, 'E'),
];
const CONSTITUENT_NAMES = ['Paycheck A', 'Bonus B', 'Rent C', 'Power D'];

function feedR014Period(label: string) {
  chartFeed.events = R014_EVENTS;
  chartFeed.periods = [
    {
      label,
      startDate: PERIOD_START,
      endDate: PERIOD_END,
      income: 1500,
      expense: 1000,
      net: 500,
    },
  ];
}

async function findSegments(
  container: HTMLElement,
  bar: 'income' | 'expense',
): Promise<Element[]> {
  return waitFor(() => {
    const nodes = Array.from(container.querySelectorAll(`rect.segment-${bar}`));
    if (nodes.length === 0) throw new Error(`${bar} bar not rendered yet`);
    return nodes;
  });
}

describe('D3CashFlowChart aggregate and detail segments (R014)', () => {
  const onSelectionChange = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    chartFeed.extraEvents = [];
    chartFeed.historyItems = [];
    service = makeService();
  });

  describe.each([
    ['yearly', 'Jan'],
    ['quarterly', 'Jun 1'],
  ] as const)('%s aggregate bars', (period, label) => {
    describe.each([
      ['income', 'Income', '$1,500.00'],
      ['expense', 'Expenses', '$1,000.00'],
    ] as const)('the %s bar', (bar, heading, total) => {
      it('draws one aggregate block that carries no event id', async () => {
        feedR014Period(label);
        const { container } = renderChart({ selectedPeriod: period });

        const segments = await findSegments(container, bar);
        expect(segments).toHaveLength(1);
        expect(segments[0].getAttribute('data-segment-kind')).toBe('aggregate');
        expect(segments[0].hasAttribute('data-event-id')).toBe(false);
      });

      it('hover shows the period, the total and the event count, never an event', async () => {
        feedR014Period(label);
        const { container } = renderChart({ selectedPeriod: period });
        const [block] = await findSegments(container, bar);

        fireEvent.mouseEnter(block);

        const info = await screen.findByTestId('cash-flow-segment-info');
        expect(info).toHaveAttribute('data-segment-kind', 'aggregate');
        expect(info).toHaveTextContent(`${heading}, ${label}`);
        expect(info).toHaveTextContent(total);
        expect(info).toHaveTextContent('2 events');
        for (const name of CONSTITUENT_NAMES) {
          expect(info).not.toHaveTextContent(name);
        }
        expect(info.textContent).not.toMatch(/%/);
        expect(info.querySelector('img, ion-icon')).toBeNull();

        fireEvent.mouseLeave(block);
        expect(
          screen.queryByTestId('cash-flow-segment-info'),
        ).not.toBeInTheDocument();
      });

      it('a single click clears the selection and never selects an entity', async () => {
        feedR014Period(label);
        const { container } = renderChart({
          selectedPeriod: period,
          onSelectionChange,
        });
        const [block] = await findSegments(container, bar);

        // Select an event first (through the legend), so the click has
        // something to clear.
        fireEvent.click(screen.getByTestId('legend-select-a1'));
        expect(onSelectionChange).toHaveBeenLastCalledWith(
          expect.objectContaining({ type: 'itemEvent', id: 'a1' }),
        );
        const callsBefore = onSelectionChange.mock.calls.length;

        fireEvent.click(block);

        const callsAfter = onSelectionChange.mock.calls.slice(callsBefore);
        expect(callsAfter).toEqual([[null]]);
      });

      it('a double click opens the Aggregated View dialog and never an event', async () => {
        feedR014Period(label);
        const { container } = renderChart({
          selectedPeriod: period,
          onSelectionChange,
        });
        const [block] = await findSegments(container, bar);

        fireEvent.dblClick(block);

        await waitFor(() =>
          expect(screen.getByTestId('aggregated-info')).toBeInTheDocument(),
        );
        expect(selectFlowEvent).not.toHaveBeenCalled();
        expect(screen.queryByTestId('event-modal')).not.toBeInTheDocument();
        expect(screen.queryByTestId('history-view')).not.toBeInTheDocument();
        for (const [selection] of onSelectionChange.mock.calls) {
          expect(selection).toBeNull();
        }
      });
    });
  });

  describe('monthly detail segments', () => {
    it.each([
      ['income', 'a1', 'Paycheck A', '$1,200.00', '80.0%'],
      ['income', 'a2', 'Bonus B', '$300.00', '20.0%'],
      ['expense', 'x1', 'Rent C', '$900.00', '90.0%'],
      ['expense', 'x2', 'Power D', '$100.00', '10.0%'],
    ] as const)(
      'hovering the %s segment %s shows that event: its name, amount and share',
      async (bar, id, name, amount, share) => {
        feedR014Period('Jun');
        const { container } = renderChart({ selectedPeriod: 'monthly' });
        const segments = await findSegments(container, bar);
        expect(segments).toHaveLength(2);
        const segment = container.querySelector(
          `rect.segment-${bar}[data-event-id="${id}"]`,
        )!;
        expect(segment.getAttribute('data-segment-kind')).toBe('event');

        fireEvent.mouseEnter(segment);

        const info = await screen.findByTestId('cash-flow-segment-info');
        expect(info).toHaveAttribute('data-segment-kind', 'event');
        expect(info).toHaveTextContent(name);
        expect(info).toHaveTextContent(amount);
        expect(info).toHaveTextContent(share);
        expect(info).not.toHaveTextContent('events');
      },
    );

    it('a single click selects that event', async () => {
      feedR014Period('Jun');
      const { container } = renderChart({
        selectedPeriod: 'monthly',
        onSelectionChange,
      });
      await findSegments(container, 'income');

      fireEvent.click(container.querySelector('rect[data-event-id="a2"]')!);

      expect(onSelectionChange).toHaveBeenLastCalledWith({
        type: 'itemEvent',
        id: 'a2',
        nodeId: 'a2',
        entity: expect.objectContaining({ id: 'a2' }),
      });
    });

    it('a double click opens that event in the event editor', async () => {
      feedR014Period('Jun');
      const { container } = renderChart({ selectedPeriod: 'monthly' });
      await findSegments(container, 'expense');

      fireEvent.dblClick(container.querySelector('rect[data-event-id="x1"]')!);

      await waitFor(() =>
        expect(screen.getByTestId('event-id')).toHaveTextContent('x1'),
      );
      expect(selectFlowEvent).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'x1' }),
      );
      expect(screen.queryByTestId('aggregated-info')).not.toBeInTheDocument();
    });
  });

  it('titles its settings dialog "Chart Settings - Cash Flow Bar Chart"', async () => {
    const onToolbarSettingsClick = vi.fn();
    renderChart({ onToolbarSettingsClick });
    await waitFor(() => expect(onToolbarSettingsClick).toHaveBeenCalled());

    // The chart registers a factory that returns its opener.
    const factory = onToolbarSettingsClick.mock.calls[0][0] as () => () => void;
    act(() => factory()());

    expect(
      await screen.findByRole('heading', {
        name: 'Chart Settings - Cash Flow Bar Chart',
      }),
    ).toBeInTheDocument();
  });
});
