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
 * Render-based tests for CategoryBreakdown3LevelChart's item-event / item edit
 * wiring (slice 1.5 of the chart-edit-modal-consolidation plan).
 *
 * Before this slice the sunburst hand-rendered FlowEventEditModal + FlowEditModal
 * with its own copy of the "Go to parent flow" bridge. The slice replaces both
 * with the shared useFlowEventEditing + FlowEventEditModals unit and reroutes the
 * two double-click openers (the sunburst segment and the legend row) through the
 * controller, while preserving the chart-local `refreshKey` redraw by forwarding
 * `onSaved` to BOTH inner modals.
 *
 * The two leaf modals are stubbed, but FlowEventEditModals and the editing hook
 * run for real so the bridge + fullFlows hydration are genuinely exercised. The
 * D3SunburstChart renderer is mocked to capture the segment / legend double-click
 * handlers (so the openers can be fired without a real D3 sunburst layout) and to
 * record the `data` prop reference on every render (so a `refreshKey` redraw is
 * observable). The data hooks are mocked to feed the chart one expense event.
 *
 * This replaces the previous logic-simulation tests (which re-implemented the
 * handler bodies inline and would have silently encoded the old, pre-unit wiring;
 * see the slice 1.1 caveat in the plan).
 */

const { sunburst, selectFlowEvent, chartData } = vi.hoisted(() => ({
  chartData: {
    events: [] as unknown[],
    historyItems: [] as unknown[],
  },
  sunburst: {
    onSegmentClick: null as null | ((node: Record<string, unknown>) => void),
    onSegmentDoubleClick: null as
      | null
      | ((node: Record<string, unknown>) => void),
    onLegendItemDoubleClick: null as
      | null
      | ((item: Record<string, unknown>) => void),
    lastData: null as unknown,
    renderCount: 0,
  },
  selectFlowEvent: vi.fn(),
}));

const PERIOD_START = new Date('2026-06-01T12:00:00');
const PERIOD_END = new Date('2026-06-30T12:00:00');

// One scheduled (non-history) expense event. Its thin `item` (no schedule) must
// hydrate to the FULL item from items$ on the item-node and "Go to parent flow"
// paths; editFlowEvent opens the raw event unchanged.
const EXPENSE_EVENT = {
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
  displayName: 'Groceries THIN',
  item: {
    id: 'item1',
    nm: 'Groceries THIN',
    cat: 'cat1',
    act: 'acct1',
    category: { id: 'cat1', nm: 'Food', typ: 'E' },
    account: { id: 'acct1', nm: 'Checking' },
  },
};

// ---- D3 renderer: capture the double-click handlers, record data renders ----
vi.mock('./D3SunburstChart', () => ({
  default: (p: {
    data: unknown;
    onSegmentClick?: (node: Record<string, unknown>) => void;
    onSegmentDoubleClick?: (node: Record<string, unknown>) => void;
    onLegendItemDoubleClick?: (item: Record<string, unknown>) => void;
  }) => {
    sunburst.onSegmentClick = p.onSegmentClick ?? null;
    sunburst.onSegmentDoubleClick = p.onSegmentDoubleClick ?? null;
    sunburst.onLegendItemDoubleClick = p.onLegendItemDoubleClick ?? null;
    sunburst.lastData = p.data;
    sunburst.renderCount += 1;
    return <div data-testid="sunburst" />;
  },
}));

// ---- data + util hooks: one deterministic expense event in a fixed period ----
vi.mock('../../hooks/useChartDataWithHistory', () => ({
  useChartDataWithHistory: () => ({
    events: chartData.events,
    historyItems: chartData.historyItems,
    error: null,
    isLoadingYears: false,
    loadingYearsMessage: '',
    loadingYearsError: null,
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

vi.mock('../../utils/chartUtils', () => ({
  getDateRangeForPeriod: () => ({
    startDate: PERIOD_START,
    endDate: PERIOD_END,
  }),
  formatDateRange: () => 'Jun 2026',
  canNavigateToPreviousPeriod: () => false,
  canNavigateToNextPeriod: () => false,
}));

vi.mock('../../utils/periodUtils', () => ({
  getPeriodDisplayName: () => 'Jun 2026',
}));

// ---- contexts + shared utils ----
vi.mock('@/core/features/app/contexts/AppContext', () => ({
  useApp: () => ({ isMobile: false }),
}));
vi.mock('@/core/contexts/ThemeContext', () => ({
  useTheme: () => ({
    palette: { pal: ['#111', '#222', '#333', '#444'] },
    isDark: false,
  }),
}));
vi.mock('@/core/hooks/useFontSize', () => ({
  useFontSize: () => ({ fontSize: 16 }),
}));
vi.mock('@/core/utils/FontScaleUtils', () => ({
  getScaledChartFonts: () => ({
    legend: 14,
    label: 12,
    emptyStateSubtext: 16,
  }),
  getFontScale: () => 1,
}));
vi.mock('@/core/utils/StorageUtils', () => ({
  StorageUtils: {
    getSunburstSettings: vi.fn().mockResolvedValue(null),
    saveSunburstSettings: vi.fn(),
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
        <span data-testid="modal-title">{p.title}</span>
        {p.children}
      </div>
    ) : null,
}));

// Side modals that are out of scope for this slice render to nothing.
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

// Stub the two LEAF edit modals; FlowEventEditModals + the editing hook run for
// real so the bridge + hydration + onSaved-to-both-modals are genuinely tested.
vi.mock(
  '@/features/budget-tracker/items-mgmt/components/FlowEditModal',
  () => ({
    default: (p: {
      isOpen: boolean;
      flow?: { nm?: string };
      onSaved?: () => void;
    }) =>
      p.isOpen ? (
        <div data-testid="item-modal">
          <span data-testid="item-name">{p.flow?.nm ?? 'none'}</span>
          <button data-testid="save-item" onClick={() => p.onSaved?.()}>
            save-item
          </button>
        </div>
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
      onSaved?: () => void;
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
          <button data-testid="save-event" onClick={() => p.onSaved?.()}>
            save-event
          </button>
        </div>
      ) : null,
  }),
);

import CategoryBreakdown3LevelChart from './CategoryBreakdown3LevelChart';

function makeService() {
  return {
    // flows$ carries the FULL scheduled flow; the thin event.item must hydrate
    // to this on the item-node / "Go to parent flow" path.
    flows$: new BehaviorSubject<unknown>([
      { id: 'item1', nm: 'Groceries FULL', schId: 'sch1', cat: 'cat1' },
    ]),
    selectFlowEvent,
    saveAccount: vi.fn().mockResolvedValue(undefined),
    saveCategory: vi.fn().mockResolvedValue(undefined),
  };
}

let service = makeService();

function renderChart() {
  return render(
    <CategoryBreakdown3LevelChart
      itemEvents={[] as unknown as GridFlowEvent[]}
      categories={[{ id: 'cat1', nm: 'Food', typ: 'E' }] as Category[]}
      accounts={[{ id: 'acct1', nm: 'Checking' }] as unknown as Account[]}
      currency="USD"
      budgetTrackerService={service as unknown as IBudgetTrackerService}
      selectedPeriod="monthly"
      periodOffset={0}
    />,
  );
}

async function waitForHandlers() {
  await waitFor(() =>
    expect(sunburst.onSegmentDoubleClick).toBeInstanceOf(Function),
  );
}

const eventNode = {
  id: 'node-evt',
  entityType: 'event',
  entity: EXPENSE_EVENT,
  fromHistory: false,
};
const itemNode = {
  id: 'node-item',
  entityType: 'item',
  entity: { id: 'item1', nm: 'Groceries THIN' },
};

describe('CategoryBreakdown3LevelChart edit wiring', () => {
  beforeEach(() => {
    chartData.events = [EXPENSE_EVENT];
    chartData.historyItems = [];
    vi.clearAllMocks();
    sunburst.onSegmentDoubleClick = null;
    sunburst.onLegendItemDoubleClick = null;
    sunburst.lastData = null;
    sunburst.renderCount = 0;
    service = makeService();
  });

  it('segment double-click on an event node opens the shared event modal', async () => {
    renderChart();
    await waitForHandlers();

    await act(async () => {
      sunburst.onSegmentDoubleClick!(eventNode);
    });

    await waitFor(() =>
      expect(screen.getByTestId('event-id')).toHaveTextContent('e9'),
    );
    expect(selectFlowEvent).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'e9' }),
    );
  });

  it('segment double-click on a HISTORY event opens the history view with the parent flow matched by flowId (6.1 wire key)', async () => {
    const historyEvent = {
      ...EXPENSE_EVENT,
      id: 'he1',
      fromHistory: true,
      pos: 3,
    };
    chartData.events = [historyEvent];
    chartData.historyItems = [
      { id: 'hist-9', flowId: 'item1', pos: 3, nm: 'Groceries', amt: 1000 },
    ];
    renderChart();
    await waitForHandlers();

    await act(async () => {
      sunburst.onSegmentDoubleClick!({
        id: 'node-hist',
        entityType: 'event',
        entity: historyEvent,
        fromHistory: true,
      });
    });

    await waitFor(() =>
      expect(screen.getByTestId('history-view')).toHaveTextContent(
        'hist-9:Groceries FULL',
      ),
    );
  });

  it('legend double-click on a HISTORY event row opens the history view via the flowId lookup', async () => {
    const historyEvent = {
      ...EXPENSE_EVENT,
      id: 'he2',
      fromHistory: true,
      pos: 4,
    };
    chartData.events = [historyEvent];
    chartData.historyItems = [
      { id: 'hist-10', flowId: 'item1', pos: 4, nm: 'Groceries', amt: 1000 },
    ];
    renderChart();
    await waitForHandlers();

    await act(async () => {
      sunburst.onLegendItemDoubleClick!({
        id: 'legend-hist',
        metadata: {
          entityType: 'event',
          entity: historyEvent,
          fromHistory: true,
        },
      });
    });

    await waitFor(() =>
      expect(screen.getByTestId('history-view')).toHaveTextContent(
        'hist-10:Groceries FULL',
      ),
    );
  });

  it('segment double-click on an item node opens the item editor hydrated from items$', async () => {
    renderChart();
    await waitForHandlers();

    await act(async () => {
      sunburst.onSegmentDoubleClick!(itemNode);
    });

    // editFlow hydrates the thin 'Groceries THIN' to the FULL item from items$.
    await waitFor(() =>
      expect(screen.getByTestId('item-name')).toHaveTextContent(
        'Groceries FULL',
      ),
    );
  });

  it('legend double-click on an event row opens the shared event modal', async () => {
    renderChart();
    await waitFor(() =>
      expect(sunburst.onLegendItemDoubleClick).toBeInstanceOf(Function),
    );

    await act(async () => {
      sunburst.onLegendItemDoubleClick!({
        id: 'leg-evt',
        metadata: {
          entityType: 'event',
          entity: EXPENSE_EVENT,
          fromHistory: false,
        },
      });
    });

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
      expect(sunburst.onLegendItemDoubleClick).toBeInstanceOf(Function),
    );

    await act(async () => {
      sunburst.onLegendItemDoubleClick!({
        id: 'leg-item',
        metadata: {
          entityType: 'item',
          entity: { id: 'item1', nm: 'Groceries THIN' },
        },
      });
    });

    await waitFor(() =>
      expect(screen.getByTestId('item-name')).toHaveTextContent(
        'Groceries FULL',
      ),
    );
  });

  it('"Go to parent flow" closes the event modal and opens the hydrated item editor', async () => {
    renderChart();
    await waitForHandlers();

    await act(async () => {
      sunburst.onSegmentDoubleClick!(eventNode);
    });
    await waitFor(() =>
      expect(screen.getByTestId('event-modal')).toBeInTheDocument(),
    );

    fireEvent.click(screen.getByTestId('go-to-parent'));

    await waitFor(() =>
      expect(screen.getByTestId('item-name')).toHaveTextContent(
        'Groceries FULL',
      ),
    );
    expect(screen.queryByTestId('event-modal')).not.toBeInTheDocument();
  });

  it('redraws (refreshKey bump) after a save on the event modal', async () => {
    renderChart();
    await waitForHandlers();

    await act(async () => {
      sunburst.onSegmentDoubleClick!(eventNode);
    });
    await waitFor(() =>
      expect(screen.getByTestId('event-modal')).toBeInTheDocument(),
    );

    const before = sunburst.lastData;
    fireEvent.click(screen.getByTestId('save-event'));

    // onSaved -> setRefreshKey -> sunburstData recomputes -> new data reference.
    await waitFor(() => expect(sunburst.lastData).not.toBe(before));
  });

  it('redraws (refreshKey bump) after a save on the item editor opened via "Go to parent flow"', async () => {
    renderChart();
    await waitForHandlers();

    await act(async () => {
      sunburst.onSegmentDoubleClick!(eventNode);
    });
    await waitFor(() =>
      expect(screen.getByTestId('event-modal')).toBeInTheDocument(),
    );

    fireEvent.click(screen.getByTestId('go-to-parent'));
    await waitFor(() =>
      expect(screen.getByTestId('item-modal')).toBeInTheDocument(),
    );

    // Saving on the ITEM modal must also redraw - this proves onSaved reaches
    // BOTH inner modals (the highest-risk regression for this slice).
    const before = sunburst.lastData;
    fireEvent.click(screen.getByTestId('save-item'));

    await waitFor(() => expect(sunburst.lastData).not.toBe(before));
  });
});

/**
 * Subcategory grouping path (slice 2.1 coverage): a spend event whose
 * category has a parent must build the account -> category -> subcategory ->
 * item -> event chain, hydrating item entities through the single
 * findFullFlow owner.
 */
describe('CategoryBreakdown3LevelChart subcategory grouping', () => {
  beforeEach(() => {
    chartData.events = [
      {
        ...EXPENSE_EVENT,
        id: 'e-sub',
        item: {
          ...EXPENSE_EVENT.item,
          cat: 'sub1',
          category: { id: 'sub1', nm: 'Fast Food', typ: 'E', par: 'cat1' },
        },
      },
    ];
    sunburst.lastData = null;
    sunburst.renderCount = 0;
  });

  it('nests the item and its individual events under the subcategory node', async () => {
    render(
      <CategoryBreakdown3LevelChart
        itemEvents={[] as unknown as GridFlowEvent[]}
        categories={
          [
            { id: 'cat1', nm: 'Food', typ: 'E' },
            { id: 'sub1', nm: 'Fast Food', typ: 'E', par: 'cat1' },
          ] as Category[]
        }
        accounts={[{ id: 'acct1', nm: 'Checking' }] as unknown as Account[]}
        currency="USD"
        budgetTrackerService={service as unknown as IBudgetTrackerService}
        selectedPeriod="monthly"
        periodOffset={0}
      />,
    );
    await waitForHandlers();

    interface TestNode {
      name: string;
      entityType?: string;
      entity?: { id: string; item?: { nm: string } };
      children?: TestNode[];
    }
    const data = sunburst.lastData as { children: TestNode[] };

    // account -> parent category -> subcategory -> item -> event
    const accountNode = data.children[0];
    expect(accountNode.name).toBe('Checking');
    const categoryNode = accountNode.children![0];
    expect(categoryNode.name).toBe('Food');
    const subcatNode = categoryNode.children![0];
    expect(subcatNode.name).toBe('Fast Food');
    const itemNode = subcatNode.children![0];
    expect(itemNode.entityType).toBe('item');
    // showIndividualEvents defaults on: the event child is hydrated with the
    // FULL parent from flows$ (findFullFlow), not the thin event item.
    expect(itemNode.children).toHaveLength(1);
    expect(itemNode.children![0].entityType).toBe('event');
    expect(itemNode.children![0].entity!.item!.nm).toBe('Groceries FULL');
  });
});

/**
 * Flow-terminology slice 2.2 copy: the chart's name fallback for an
 * unresolvable budget parent is "Unknown Flow", and the settings modal's
 * deepest depth toggle is labeled "Show flows".
 */
describe('CategoryBreakdown3LevelChart Flow copy', () => {
  beforeEach(() => {
    chartData.events = [EXPENSE_EVENT];
    chartData.historyItems = [];
    vi.clearAllMocks();
    sunburst.onSegmentDoubleClick = null;
    sunburst.onLegendItemDoubleClick = null;
    sunburst.lastData = null;
    sunburst.renderCount = 0;
    service = makeService();
  });

  it('falls back to "Unknown Flow" when the event has no resolvable flow name', async () => {
    chartData.events = [
      {
        ...EXPENSE_EVENT,
        id: 'e-anon',
        displayName: undefined,
        item: {
          ...EXPENSE_EVENT.item,
          id: 'item-unknown', // not in flows$, so findFullFlow misses
          nm: undefined,
        },
      },
    ];
    renderChart();
    await waitForHandlers();

    const data = JSON.stringify(sunburst.lastData);
    expect(data).toContain('Unknown Flow');
    expect(data).not.toContain('Unknown Item');
  });

  it('labels the deepest depth toggle "Show flows" in the chart settings', async () => {
    let registered: ((() => void) | null) | (() => (() => void) | null) = null;
    render(
      <CategoryBreakdown3LevelChart
        itemEvents={[] as unknown as GridFlowEvent[]}
        categories={[{ id: 'cat1', nm: 'Food', typ: 'E' }] as Category[]}
        accounts={[{ id: 'acct1', nm: 'Checking' }] as unknown as Account[]}
        currency="USD"
        budgetTrackerService={service as unknown as IBudgetTrackerService}
        selectedPeriod="monthly"
        periodOffset={0}
        onToolbarSettingsClick={(handler) => {
          registered = handler;
        }}
      />,
    );
    await waitForHandlers();

    // The chart registers a factory that yields the opener.
    await act(async () => {
      const factory = registered as unknown as () => (() => void) | null;
      const opener = typeof factory === 'function' ? factory() : null;
      if (typeof opener === 'function') opener();
    });

    expect(await screen.findByText('Show flows')).toBeInTheDocument();
    expect(screen.queryByText('Show items')).toBeNull();
    expect(screen.getByText('Show categories')).toBeInTheDocument();
    expect(screen.getByText('Show subcategories')).toBeInTheDocument();
    // The dialog names the report as the Select Report picker spells it.
    // "Category Breakdown" is a name the picker has not used since the
    // reports rebuild.
    expect(screen.getByTestId('modal-title')).toHaveTextContent(
      'Chart Settings - All Expenses by Category',
    );
  });
});

describe('CategoryBreakdown3LevelChart selection entity sync', () => {
  beforeEach(() => {
    chartData.events = [EXPENSE_EVENT];
    chartData.historyItems = [];
    vi.clearAllMocks();
    sunburst.onSegmentClick = null;
    sunburst.onSegmentDoubleClick = null;
    sunburst.onLegendItemDoubleClick = null;
    sunburst.lastData = null;
    sunburst.renderCount = 0;
    service = makeService();
  });

  // Walk the built sunburst tree for the node holding the expense event.
  const findEventNode = (node: any): any => {
    if (node?.entityType === 'event' && node?.entity?.id === 'e9') return node;
    for (const child of node?.children ?? []) {
      const found = findEventNode(child);
      if (found) return found;
    }
    return null;
  };

  it('re-syncs a stale selected entity from the rebuilt sunburst data', async () => {
    const onSelectionChange = vi.fn();
    render(
      <CategoryBreakdown3LevelChart
        itemEvents={[] as unknown as GridFlowEvent[]}
        categories={[{ id: 'cat1', nm: 'Food', typ: 'E' }] as Category[]}
        accounts={[{ id: 'acct1', nm: 'Checking' }] as unknown as Account[]}
        currency="USD"
        budgetTrackerService={service as unknown as IBudgetTrackerService}
        selectedPeriod="monthly"
        periodOffset={0}
        onSelectionChange={onSelectionChange}
      />,
    );
    await waitFor(() =>
      expect(sunburst.onSegmentClick).toBeInstanceOf(Function),
    );

    const treeNode = findEventNode(sunburst.lastData);
    expect(treeNode).not.toBeNull();

    // Select the node but with a STALE entity snapshot (paid) - as if the
    // event's status changed between the click and the data rebuild.
    await act(async () => {
      sunburst.onSegmentClick!({
        ...treeNode,
        entity: { ...treeNode.entity, sts: FlowEventStatus.Paid },
      });
    });

    // The sync effect replaces the stale entity with the tree's current one
    // and notifies the parent with the synced selection.
    await waitFor(() => {
      const last = onSelectionChange.mock.calls.at(-1)![0];
      expect(last.entity.sts).toBe(FlowEventStatus.Scheduled);
    });
  });
});
