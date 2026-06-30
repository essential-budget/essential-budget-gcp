import { describe, it, expect, vi, beforeEach } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { BehaviorSubject } from 'rxjs';
import type { ItemEvent } from '@my-eb-app/shared/types/budget-tracker';

/**
 * Render-based tests for ChartsPage's item-event/item edit wiring (slice 1.1 of
 * the chart-edit-modal-consolidation plan). They replace the old
 * ChartsPage.sunburst.test.tsx logic-simulation, which re-implemented the
 * handler bodies inline (asserting local variables, never the real handlers) and
 * would have silently encoded the OLD wiring after this refactor.
 *
 * These mount the real ChartsPage with the real useItemEventEditing controller
 * and assert that every opener routes through it: the Unresolved-Transactions
 * double-click, the toolbar Edit on an item and on an event, and the
 * resolve-confirm "Add Transaction" button. The shared ItemEventEditModals is
 * stubbed to surface the controller's open state.
 */

const TEST_EVENT: ItemEvent = {
  id: 'e9',
  pos: 0,
  schId: 'sch1',
  sts: 'S',
  fromHistory: false,
  item: { id: 'item1', nm: 'Rent' },
} as unknown as ItemEvent;

// ---- service + hooks ----
const selectItemEvent = vi.fn();
const needsBalanceConfirmation = vi.fn(() => true);

function makeService() {
  return {
    items$: new BehaviorSubject<unknown>([
      { id: 'item1', nm: 'Rent FULL', schId: 'sch1' },
    ]),
    accounts$: new BehaviorSubject<unknown>([]),
    categories$: new BehaviorSubject<unknown>([]),
    itemEvents$: new BehaviorSubject<unknown>([TEST_EVENT]),
    nonResolvedEvents$: new BehaviorSubject<unknown>([TEST_EVENT]),
    selectedBudget$: new BehaviorSubject<unknown>({ id: 'b1', cur: 'USD' }),
    selectItemEvent,
    selectItem: vi.fn(),
    needsBalanceConfirmation,
    payItemEvent: vi.fn(),
    resolveItemEvent: vi.fn(),
    deleteItem: vi.fn(),
    deleteItemEvent: vi.fn(),
    deleteAccount: vi.fn(),
    deleteCategory: vi.fn(),
    saveAccount: vi.fn(),
    saveCategory: vi.fn(),
  };
}

let mockService = makeService();

vi.mock('@/core/features/app/contexts/AppContext', () => ({
  useApp: () => ({ budgetTrackerService: mockService, isMobile: false }),
}));
let chartNameParam = 'category';
vi.mock('react-router-dom', () => ({
  useParams: () => ({ budgetId: 'b1', chartName: chartNameParam }),
}));
vi.mock('@/core/hooks/useNavigation', () => ({
  useNavigation: () => ({ navigate: vi.fn(), replace: vi.fn() }),
}));
vi.mock('@/core/hooks/useApiRequest', () => ({
  useApiRequest: () => ({ request: vi.fn(), requestOrThrow: vi.fn() }),
}));
vi.mock('@/core/hooks/useVisibilityGate', () => ({
  useVisibilityGate: () => (_name: string, fn: () => void) => fn(),
}));
vi.mock('@/core/components/AppHeader/AppHeaderContext', () => ({
  useAppHeaderConfig: () => ({ setConfig: vi.fn() }),
}));
vi.mock('@/features/budget-tracker/hooks', () => ({
  useBudgetPermission: () => ({ canEditContent: true }),
}));
vi.mock('@/features/plaid', () => ({
  usePlaidAccess: () => ({ canUsePlaid: false }),
}));
vi.mock('@/features/ai/transaction-analysis', () => ({
  ReconciliationDialog: () => null,
  useReconciliationLauncher: () => ({
    isOpen: false,
    open: vi.fn(),
    close: vi.fn(),
    defaultMode: 'compare-budget',
    onConfirm: vi.fn(),
    onLoadingChange: vi.fn(),
    aiLoading: false,
    aiLoadingMessage: '',
  }),
}));
vi.mock('@/core/features/subscription/services/SubscriptionService', () => ({
  subscriptionService: { isPremium: () => true },
}));
vi.mock('@/core/utils/StorageUtils', () => ({
  StorageUtils: {
    getSelectedChart: vi.fn().mockResolvedValue(null),
    saveSelectedChart: vi.fn(),
    getChartsPeriodType: vi.fn().mockResolvedValue(null),
    saveChartsPeriodType: vi.fn(),
  },
}));

// ---- ionic + leaf components ----
vi.mock('@ionic/react', () => ({
  IonContent: (p: { children?: React.ReactNode; className?: string }) => (
    <div>{p.children}</div>
  ),
  IonText: (p: { children?: React.ReactNode }) => <span>{p.children}</span>,
  IonButton: (p: { children?: React.ReactNode; onClick?: () => void }) => (
    <button onClick={p.onClick}>{p.children}</button>
  ),
}));
vi.mock('@/core/components/Icon', () => ({ Icon: () => null }));
vi.mock('@/core/components/InfoPopover', () => ({ default: () => null }));
vi.mock('@/core/components/DelayedSpinner', () => ({
  default: () => <div>spinner</div>,
}));
vi.mock('@/core/components/StandardModalLayout', () => ({
  default: (p: { isOpen: boolean; children?: React.ReactNode }) =>
    p.isOpen ? <div data-testid="resolve-confirm">{p.children}</div> : null,
}));

// ---- edit modals + reconcile dialog ----
vi.mock('../components/ItemEventEditModals', () => ({
  default: (p: {
    controller: {
      editingItemEvent: { id: string } | null;
      editingItem: { nm: string } | null;
    };
  }) => (
    <div data-testid="edit-modals">
      <span data-testid="open-event">
        {p.controller.editingItemEvent?.id ?? 'none'}
      </span>
      <span data-testid="open-item">
        {p.controller.editingItem?.nm ?? 'none'}
      </span>
    </div>
  ),
}));
vi.mock(
  '@/features/budget-tracker/items-mgmt/components/ItemEditModal',
  () => ({
    default: () => null,
  }),
);
vi.mock(
  '@/features/budget-tracker/accounts-mgmt/components/AccountEditModal',
  () => ({ default: () => null }),
);
vi.mock(
  '@/features/budget-tracker/categories-mgmt/components/CategoryEditModal',
  () => ({ default: () => null }),
);
vi.mock(
  '@/features/budget-tracker/categories-mgmt/components/CategoryDeleteConfirmDialog',
  () => ({ default: () => null }),
);
vi.mock(
  '@/features/budget-tracker/accounts-mgmt/components/AccountDeleteConfirmDialog',
  () => ({ default: () => null }),
);

// ---- toolbar: expose right-item onClicks as buttons ----
vi.mock('../components/ChartToolbar', () => ({
  default: (p: {
    rightItems?: { id: string; label: string; onClick: () => void }[];
  }) => (
    <div data-testid="chart-toolbar">
      {p.rightItems?.map((it) => (
        <button key={it.id} data-testid={`tb-${it.id}`} onClick={it.onClick}>
          {it.label}
        </button>
      ))}
    </div>
  ),
}));

// ---- chart components ----
vi.mock('../components/charts/CategoryBreakdown3LevelChart', () => ({
  default: React.forwardRef(
    (
      p: {
        onSelectionChange?: (s: unknown) => void;
      },
      _ref: React.Ref<unknown>,
    ) => (
      <div data-testid="sunburst">
        <button
          data-testid="sun-select-item"
          onClick={() =>
            p.onSelectionChange?.({
              type: 'item',
              id: 'item1',
              nodeId: 'i1',
              entity: { id: 'item1', nm: 'Rent THIN' },
            })
          }
        >
          sel-item
        </button>
        <button
          data-testid="sun-select-event"
          onClick={() =>
            p.onSelectionChange?.({
              type: 'event',
              id: 'e9',
              nodeId: 'e9',
              entity: TEST_EVENT,
              fromHistory: false,
            })
          }
        >
          sel-event
        </button>
      </div>
    ),
  ),
}));
vi.mock('../components/charts/D3UpcomingBillsChart', () => ({
  default: React.forwardRef(
    (
      p: { onEventDoubleClick?: (e: ItemEvent) => void },
      _ref: React.Ref<unknown>,
    ) => (
      <div data-testid="unresolved">
        <button
          data-testid="ub-dblclick"
          onClick={() => p.onEventDoubleClick?.(TEST_EVENT)}
        >
          dbl
        </button>
      </div>
    ),
  ),
}));
vi.mock('../components/charts/D3CashFlowChart', () => ({
  default: () => null,
}));
vi.mock('../components/charts/D3CashFlowSankeyChart', () => ({
  default: React.forwardRef(() => null),
}));
vi.mock('../components/charts/D3AccountBalanceChart', () => ({
  default: () => null,
}));
vi.mock('../components/charts/SubscriptionsList', () => ({
  default: () => null,
}));
vi.mock('@/features/receipts/insights/ReceiptInsightsDashboard', () => ({
  default: () => null,
}));
vi.mock('@/features/receipts/insights/community/charts/YouVsAreaChart', () => ({
  default: () => null,
}));
vi.mock(
  '@/features/receipts/insights/community/charts/SavingsFinderChart',
  () => ({ default: () => null }),
);
vi.mock('@/features/receipts/insights/community/charts/StoreGridChart', () => ({
  default: () => null,
}));
vi.mock(
  '@/features/receipts/insights/community/charts/BasketWaterfallChart',
  () => ({ default: () => null }),
);

import ChartsPage from './ChartsPage';

async function renderPage(chart: string) {
  chartNameParam = chart;
  const utils = render(<ChartsPage />);
  await waitFor(() =>
    expect(screen.getByTestId('chart-toolbar')).toBeInTheDocument(),
  );
  return utils;
}

describe('ChartsPage item-event edit wiring', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    needsBalanceConfirmation.mockReturnValue(true);
    mockService = makeService();
  });

  it('Unresolved-Transactions double-click opens the shared event modal', async () => {
    await renderPage('unresolved-expenses');

    fireEvent.click(screen.getByTestId('ub-dblclick'));

    await waitFor(() =>
      expect(screen.getByTestId('open-event')).toHaveTextContent('e9'),
    );
    expect(selectItemEvent).toHaveBeenCalledWith(TEST_EVENT);
  });

  it('toolbar Edit on an item selection opens the hydrated parent item', async () => {
    await renderPage('category');

    fireEvent.click(screen.getByTestId('sun-select-item'));
    await waitFor(() =>
      expect(screen.getByTestId('tb-edit')).toBeInTheDocument(),
    );
    fireEvent.click(screen.getByTestId('tb-edit'));

    // editItem hydrates the thin selection from fullItems (items$ payload),
    // so the FULL item (with schedule) is opened, not the thin 'Rent THIN'.
    await waitFor(() =>
      expect(screen.getByTestId('open-item')).toHaveTextContent('Rent FULL'),
    );
  });

  it('toolbar Edit on an event selection opens the shared event modal', async () => {
    await renderPage('category');

    fireEvent.click(screen.getByTestId('sun-select-event'));
    fireEvent.click(screen.getByTestId('tb-edit'));

    await waitFor(() =>
      expect(screen.getByTestId('open-event')).toHaveTextContent('e9'),
    );
    expect(selectItemEvent).toHaveBeenCalledWith(TEST_EVENT);
  });

  it('resolve-confirm "Add Transaction" routes through the controller', async () => {
    await renderPage('category');

    fireEvent.click(screen.getByTestId('sun-select-event'));
    fireEvent.click(screen.getByTestId('tb-resolve'));

    // needsBalanceConfirmation -> true opens the resolve-confirm modal
    await waitFor(() =>
      expect(screen.getByTestId('resolve-confirm')).toBeInTheDocument(),
    );
    fireEvent.click(screen.getByText('Add Transaction'));

    await waitFor(() =>
      expect(screen.getByTestId('open-event')).toHaveTextContent('e9'),
    );
    expect(selectItemEvent).toHaveBeenCalledWith(TEST_EVENT);
  });
});
