import { describe, it, expect, vi, beforeEach } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { BehaviorSubject } from 'rxjs';
import type {
  Account,
  Category,
  ItemEvent,
} from '@my-eb-app/shared/types/budget-tracker';
import type { IBudgetTrackerService } from '@/features/budget-tracker/services/IBudgetTrackerService';

/**
 * Render-based tests for D3AccountBalanceChart's item-event/item edit wiring
 * (slice 1.2 of the chart-edit-modal-consolidation plan).
 *
 * Before this slice, Account Balances rendered ItemEventEditModal directly with
 * no ItemEditModal and no "Go to parent item" bridge, so the link was a silent
 * no-op. The slice rewires it through the shared useItemEventEditing +
 * ItemEventEditModals unit and adds an items$ -> fullItems subscription so the
 * parent item hydrates with its schedule.
 *
 * These mount the real chart with the REAL editing hook and REAL
 * ItemEventEditModals (only the two leaf modals are stubbed), then assert:
 *  - a legend double-click on an event row opens the shared event modal and
 *    selects the event in the service;
 *  - "Go to parent item" closes the event modal and opens the parent ItemEditModal
 *    populated with the FULL item from this chart's own items$ subscription
 *    (the thin event.item is hydrated to the scheduled item - the bug fix);
 *  - the inline schId guard is preserved (a malformed event is a no-op here);
 *  - the unchanged account branch still opens AccountEditModal.
 */

const selectItemEvent = vi.fn();

const { EVENT_ITEM, ACCOUNT_ITEM, EVENT_ITEM_NO_SCHID } = vi.hoisted(() => {
  const event = {
    id: 'e9',
    schId: 'sch1',
    item: { id: 'item1', nm: 'Rent THIN' },
  };
  return {
    EVENT_ITEM: { id: 'acct1-event-e9', metadata: { entity: event } },
    ACCOUNT_ITEM: { id: 'acct1', metadata: {} },
    EVENT_ITEM_NO_SCHID: {
      id: 'acct1-event-bad',
      // No schId on the entity -> the inline guard must keep this a no-op.
      metadata: { entity: { id: 'bad', item: { id: 'item1', nm: 'x' } } },
    },
  };
});

// ---- chart shell + leaf collaborators ----
vi.mock('./ChartLayout', () => ({
  default: (p: { legend?: React.ReactNode }) => (
    <div data-testid="chart-layout">{p.legend}</div>
  ),
}));

vi.mock('./d3/TreeLegend', () => ({
  default: (p: { onItemDoubleClick?: (item: unknown) => void }) => (
    <div data-testid="legend">
      <button
        data-testid="dbl-event"
        onClick={() => p.onItemDoubleClick?.(EVENT_ITEM)}
      >
        event
      </button>
      <button
        data-testid="dbl-event-noschid"
        onClick={() => p.onItemDoubleClick?.(EVENT_ITEM_NO_SCHID)}
      >
        event-noschid
      </button>
      <button
        data-testid="dbl-account"
        onClick={() => p.onItemDoubleClick?.(ACCOUNT_ITEM)}
      >
        account
      </button>
    </div>
  ),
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

vi.mock('@/core/features/app/contexts/AppContext', () => ({
  useApp: () => ({ isMobile: false, currency: 'USD' }),
}));
vi.mock('@/core/contexts/ThemeContext', () => ({
  useTheme: () => ({ palette: { pal: [] } }),
}));
vi.mock('@/core/hooks/useFontSize', () => ({
  useFontSize: () => ({ fontSize: 16 }),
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
}));
vi.mock('@/core/utils/StorageUtils', () => ({
  StorageUtils: {
    getAccountBalanceSettings: vi.fn().mockResolvedValue(null),
    saveAccountBalanceSettings: vi.fn(),
  },
}));
vi.mock('@/core/components/StandardModalLayout', () => ({
  default: (p: { isOpen: boolean; children?: React.ReactNode }) =>
    p.isOpen ? <div>{p.children}</div> : null,
}));

// ---- edit modals: stub only the two LEAF modals; ItemEventEditModals + the
// editing hook run for real so the bridge + hydration are genuinely exercised.
vi.mock(
  '@/features/budget-tracker/accounts-mgmt/components/AccountEditModal',
  () => ({
    default: (p: { isOpen: boolean; account?: { nm?: string } }) =>
      p.isOpen ? (
        <div data-testid="account-modal">{p.account?.nm ?? 'none'}</div>
      ) : null,
  }),
);
vi.mock(
  '@/features/budget-tracker/items-mgmt/components/ItemEditModal',
  () => ({
    default: (p: { isOpen: boolean; item?: { nm?: string } }) =>
      p.isOpen ? (
        <div data-testid="item-modal">{p.item?.nm ?? 'none'}</div>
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
        </div>
      ) : null,
  }),
);

import D3AccountBalanceChart from './D3AccountBalanceChart';

function makeService() {
  return {
    // items$ carries the FULL scheduled item; the thin event.item must hydrate
    // to this on the "Go to parent item" path.
    items$: new BehaviorSubject<unknown>([
      { id: 'item1', nm: 'Rent FULL', schId: 'sch1' },
    ]),
    forecastYears$: new BehaviorSubject<number>(1),
    selectItemEvent,
    saveAccount: vi.fn().mockResolvedValue(undefined),
  };
}

let service = makeService();

function renderChart() {
  return render(
    <D3AccountBalanceChart
      itemEvents={[] as unknown as ItemEvent[]}
      accounts={
        [{ id: 'acct1', nm: 'Checking', bal: 0 }] as unknown as Account[]
      }
      categories={[] as unknown as Category[]}
      budgetTrackerService={service as unknown as IBudgetTrackerService}
      selectedPeriod="weekly"
      periodOffset={0}
    />,
  );
}

describe('D3AccountBalanceChart edit wiring', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    service = makeService();
  });

  it('legend double-click on an event row opens the shared event modal', async () => {
    renderChart();
    await waitFor(() =>
      expect(screen.getByTestId('legend')).toBeInTheDocument(),
    );

    fireEvent.click(screen.getByTestId('dbl-event'));

    await waitFor(() =>
      expect(screen.getByTestId('event-id')).toHaveTextContent('e9'),
    );
    expect(selectItemEvent).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'e9' }),
    );
  });

  it('"Go to parent item" opens the parent editor hydrated from items$', async () => {
    renderChart();
    await waitFor(() =>
      expect(screen.getByTestId('legend')).toBeInTheDocument(),
    );

    fireEvent.click(screen.getByTestId('dbl-event'));
    await waitFor(() =>
      expect(screen.getByTestId('event-modal')).toBeInTheDocument(),
    );

    fireEvent.click(screen.getByTestId('go-to-parent'));

    // The bridge closes the event modal and opens the item editor; editItem
    // hydrates the thin 'Rent THIN' to the FULL item from this chart's items$.
    await waitFor(() =>
      expect(screen.getByTestId('item-modal')).toHaveTextContent('Rent FULL'),
    );
    expect(screen.queryByTestId('event-modal')).not.toBeInTheDocument();
  });

  it('preserves the inline schId guard (malformed event is a no-op)', async () => {
    renderChart();
    await waitFor(() =>
      expect(screen.getByTestId('legend')).toBeInTheDocument(),
    );

    fireEvent.click(screen.getByTestId('dbl-event-noschid'));

    // No schId -> guard blocks the open; no modal, no service selection.
    await waitFor(() => expect(selectItemEvent).not.toHaveBeenCalled());
    expect(screen.queryByTestId('event-modal')).not.toBeInTheDocument();
  });

  it('legend double-click on an account row opens AccountEditModal', async () => {
    renderChart();
    await waitFor(() =>
      expect(screen.getByTestId('legend')).toBeInTheDocument(),
    );

    fireEvent.click(screen.getByTestId('dbl-account'));

    await waitFor(() =>
      expect(screen.getByTestId('account-modal')).toHaveTextContent('Checking'),
    );
  });
});
