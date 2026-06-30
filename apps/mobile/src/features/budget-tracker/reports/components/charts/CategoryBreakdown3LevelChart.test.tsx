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
import { ItemEventStatus } from '@my-eb-app/shared/types/budget-tracker';
import type {
  Account,
  Category,
  GridItemEvent,
} from '@my-eb-app/shared/types/budget-tracker';
import type { IBudgetTrackerService } from '@/features/budget-tracker/services/IBudgetTrackerService';

/**
 * Render-based tests for CategoryBreakdown3LevelChart's item-event / item edit
 * wiring (slice 1.5 of the chart-edit-modal-consolidation plan).
 *
 * Before this slice the sunburst hand-rendered ItemEventEditModal + ItemEditModal
 * with its own copy of the "Go to parent item" bridge. The slice replaces both
 * with the shared useItemEventEditing + ItemEventEditModals unit and reroutes the
 * two double-click openers (the sunburst segment and the legend row) through the
 * controller, while preserving the chart-local `refreshKey` redraw by forwarding
 * `onSaved` to BOTH inner modals.
 *
 * The two leaf modals are stubbed, but ItemEventEditModals and the editing hook
 * run for real so the bridge + fullItems hydration are genuinely exercised. The
 * D3SunburstChart renderer is mocked to capture the segment / legend double-click
 * handlers (so the openers can be fired without a real D3 sunburst layout) and to
 * record the `data` prop reference on every render (so a `refreshKey` redraw is
 * observable). The data hooks are mocked to feed the chart one expense event.
 *
 * This replaces the previous logic-simulation tests (which re-implemented the
 * handler bodies inline and would have silently encoded the old, pre-unit wiring;
 * see the slice 1.1 caveat in the plan).
 */

const { sunburst, selectItemEvent } = vi.hoisted(() => ({
  sunburst: {
    onSegmentDoubleClick: null as
      | null
      | ((node: Record<string, unknown>) => void),
    onLegendItemDoubleClick: null as
      | null
      | ((item: Record<string, unknown>) => void),
    lastData: null as unknown,
    renderCount: 0,
  },
  selectItemEvent: vi.fn(),
}));

const PERIOD_START = new Date('2026-06-01T12:00:00');
const PERIOD_END = new Date('2026-06-30T12:00:00');

// One scheduled (non-history) expense event. Its thin `item` (no schedule) must
// hydrate to the FULL item from items$ on the item-node and "Go to parent item"
// paths; editItemEvent opens the raw event unchanged.
const EXPENSE_EVENT = {
  id: 'e9',
  header: false,
  schId: 'sch1',
  pos: 0,
  amt: 1000,
  effAmt: 1000,
  sts: ItemEventStatus.Scheduled,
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
    onSegmentDoubleClick?: (node: Record<string, unknown>) => void;
    onLegendItemDoubleClick?: (item: Record<string, unknown>) => void;
  }) => {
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
    events: [EXPENSE_EVENT],
    historyItems: [],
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
  default: (p: { isOpen: boolean; children?: React.ReactNode }) =>
    p.isOpen ? <div>{p.children}</div> : null,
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
    default: () => null,
  }),
);

// Stub the two LEAF edit modals; ItemEventEditModals + the editing hook run for
// real so the bridge + hydration + onSaved-to-both-modals are genuinely tested.
vi.mock(
  '@/features/budget-tracker/items-mgmt/components/ItemEditModal',
  () => ({
    default: (p: {
      isOpen: boolean;
      item?: { nm?: string };
      onSaved?: () => void;
    }) =>
      p.isOpen ? (
        <div data-testid="item-modal">
          <span data-testid="item-name">{p.item?.nm ?? 'none'}</span>
          <button data-testid="save-item" onClick={() => p.onSaved?.()}>
            save-item
          </button>
        </div>
      ) : null,
  }),
);
vi.mock(
  '@/features/budget-tracker/planner/components/ItemEventEditModal',
  () => ({
    default: (p: {
      isOpen: boolean;
      itemEvent?: { id: string; item?: unknown };
      onEditItem?: (item: unknown) => void;
      onSaved?: () => void;
    }) =>
      p.isOpen ? (
        <div data-testid="event-modal">
          <span data-testid="event-id">{p.itemEvent?.id ?? 'none'}</span>
          <button
            data-testid="go-to-parent"
            onClick={() => p.onEditItem?.(p.itemEvent?.item)}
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
    // items$ carries the FULL scheduled item; the thin event.item must hydrate
    // to this on the item-node / "Go to parent item" path.
    items$: new BehaviorSubject<unknown>([
      { id: 'item1', nm: 'Groceries FULL', schId: 'sch1', cat: 'cat1' },
    ]),
    selectItemEvent,
    saveAccount: vi.fn().mockResolvedValue(undefined),
    saveCategory: vi.fn().mockResolvedValue(undefined),
  };
}

let service = makeService();

function renderChart() {
  return render(
    <CategoryBreakdown3LevelChart
      itemEvents={[] as unknown as GridItemEvent[]}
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
    expect(selectItemEvent).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'e9' }),
    );
  });

  it('segment double-click on an item node opens the item editor hydrated from items$', async () => {
    renderChart();
    await waitForHandlers();

    await act(async () => {
      sunburst.onSegmentDoubleClick!(itemNode);
    });

    // editItem hydrates the thin 'Groceries THIN' to the FULL item from items$.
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
    expect(selectItemEvent).toHaveBeenCalledWith(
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

  it('"Go to parent item" closes the event modal and opens the hydrated item editor', async () => {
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

  it('redraws (refreshKey bump) after a save on the item editor opened via "Go to parent item"', async () => {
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
