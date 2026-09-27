import { describe, it, expect, vi, beforeEach } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { BehaviorSubject } from 'rxjs';
import type { FlowEvent } from '@my-eb-app/shared/types/budget-tracker';

/**
 * Render-based tests for ChartsPage's item-event/item edit wiring (slice 1.1 of
 * the chart-edit-modal-consolidation plan). They replace the old
 * ChartsPage.sunburst.test.tsx logic-simulation, which re-implemented the
 * handler bodies inline (asserting local variables, never the real handlers) and
 * would have silently encoded the OLD wiring after this refactor.
 *
 * These mount the real ChartsPage with the real useFlowEventEditing controller
 * and assert that every opener routes through it: the Unresolved-Transactions
 * double-click, the toolbar Edit on an item and on an event, and the
 * resolve-confirm "Add Transaction" button. The shared FlowEventEditModals is
 * stubbed to surface the controller's open state.
 */

const TEST_EVENT: FlowEvent = {
  id: 'e9',
  pos: 0,
  schId: 'sch1',
  sts: 'S',
  fromHistory: false,
  item: { id: 'item1', nm: 'Rent' },
} as unknown as FlowEvent;

// ---- service + hooks ----
const selectFlowEvent = vi.fn();
const needsBalanceConfirmation = vi.fn(() => true);

function makeService() {
  return {
    flows$: new BehaviorSubject<unknown>([
      { id: 'item1', nm: 'Rent FULL', schId: 'sch1' },
    ]),
    accounts$: new BehaviorSubject<unknown>([]),
    categories$: new BehaviorSubject<unknown>([]),
    flowEvents$: new BehaviorSubject<unknown>([TEST_EVENT]),
    nonResolvedEvents$: new BehaviorSubject<unknown>([TEST_EVENT]),
    selectedBudget$: new BehaviorSubject<unknown>({ id: 'b1', cur: 'USD' }),
    selectFlowEvent,
    selectFlow: vi.fn(),
    needsBalanceConfirmation,
    payFlowEvent: vi.fn(),
    resolveFlowEvent: vi.fn(),
    deleteFlow: vi.fn(),
    deleteFlowEvent: vi.fn(),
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
const { mockRequestOrThrow } = vi.hoisted(() => ({
  // Mirrors throw mode: runs the mutation, rethrows, always settles.
  mockRequestOrThrow: vi.fn(
    async (
      fn: (o?: unknown) => unknown,
      options?: { onSettled?: () => void },
    ) => {
      try {
        return await fn({});
      } finally {
        options?.onSettled?.();
      }
    },
  ),
}));
vi.mock('@/core/hooks/useApiRequest', () => ({
  // Executes the passed mutation so the (opts) => service.xyz(opts) arrows
  // genuinely run (the toolbar action tests depend on it).
  useApiRequest: () => ({
    request: vi.fn(async (fn: (o?: unknown) => unknown) => fn({})),
    requestOrThrow: mockRequestOrThrow,
  }),
}));
vi.mock('@/core/hooks/useVisibilityGate', () => ({
  useVisibilityGate: () => (_name: string, fn: () => void) => fn(),
}));
vi.mock('@/core/components/AppHeader/AppHeaderContext', () => ({
  useAppHeaderConfig: () => ({ setConfig: vi.fn() }),
}));
let canEditContent = true;
vi.mock('@/features/budget-tracker/hooks', () => ({
  useBudgetPermission: () => ({ canEditContent }),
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
vi.mock('../components/FlowEventEditModals', () => ({
  default: (p: {
    controller: {
      editingFlowEvent: { id: string } | null;
      editingFlowEventIntent?: string;
      editingFlow: { nm: string } | null;
    };
  }) => (
    <div data-testid="edit-modals">
      <span data-testid="open-event">
        {p.controller.editingFlowEvent?.id ?? 'none'}
      </span>
      <span data-testid="open-event-intent">
        {p.controller.editingFlowEventIntent ?? 'none'}
      </span>
      <span data-testid="open-item">
        {p.controller.editingFlow?.nm ?? 'none'}
      </span>
    </div>
  ),
}));
vi.mock(
  '@/features/budget-tracker/items-mgmt/components/FlowEditModal',
  () => ({
    default: ({ isOpen, onClose }: any) =>
      isOpen ? (
        <button data-testid="close-add-flow" onClick={onClose}>
          close
        </button>
      ) : null,
  }),
);
vi.mock(
  '@/features/budget-tracker/accounts-mgmt/components/AccountEditModal',
  () => ({
    // Surfaces what the modal needs from the page: open state, the account,
    // and whether onSave rejected (the modal keeps itself open on a throw).
    default: function MockAccountEditModal({ isOpen, account, onSave }: any) {
      const [failed, setFailed] = React.useState(false);
      return isOpen ? (
        <div data-testid="account-modal">
          {account?.id}
          <button
            data-testid="account-save"
            onClick={() =>
              Promise.resolve(onSave({ ...account, bal: 1234 })).catch(() =>
                setFailed(true),
              )
            }
          >
            save
          </button>
          {failed && <span data-testid="account-save-failed" />}
        </div>
      ) : null;
    },
  }),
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
    rightItems?: {
      id: string;
      label: string;
      onClick: () => void;
      disabled?: boolean;
    }[];
    onReconcile?: () => void;
  }) => (
    <div data-testid="chart-toolbar">
      {/* The real toolbar pushes Match Transactions only when onReconcile is
          supplied, and applies no gate of its own, so the page's gate is what
          decides whether it exists at all. */}
      {p.onReconcile && (
        <button data-testid="tb-reconcile" onClick={p.onReconcile}>
          Match Transactions
        </button>
      )}
      {p.rightItems?.map((it) => (
        <button
          key={it.id}
          data-testid={`tb-${it.id}`}
          disabled={it.disabled}
          onClick={it.onClick}
        >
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
        <button
          data-testid="sun-select-category"
          onClick={() =>
            p.onSelectionChange?.({
              type: 'category',
              id: 'cat1',
              nodeId: 'c1',
              entity: { id: 'cat1', nm: 'Housing' },
            })
          }
        >
          sel-category
        </button>
        <button
          data-testid="sun-select-subcategory"
          onClick={() =>
            p.onSelectionChange?.({
              type: 'subcategory',
              id: 'cat2',
              nodeId: 'c2',
              entity: { id: 'cat2', nm: 'Utilities' },
            })
          }
        >
          sel-subcategory
        </button>
        <button
          data-testid="sun-select-resolved"
          onClick={() =>
            p.onSelectionChange?.({
              type: 'event',
              id: 'e10',
              nodeId: 'e10',
              entity: { ...TEST_EVENT, id: 'e10', fromHistory: true },
              fromHistory: true,
            })
          }
        >
          sel-resolved
        </button>
      </div>
    ),
  ),
}));
vi.mock('../components/charts/D3UpcomingBillsChart', () => ({
  default: React.forwardRef(
    (
      p: {
        onEventDoubleClick?: (e: FlowEvent) => void;
        onAccountDoubleClick?: (a: unknown) => void;
      },
      _ref: React.Ref<unknown>,
    ) => (
      <div data-testid="unresolved">
        <button
          data-testid="ub-dblclick"
          onClick={() => p.onEventDoubleClick?.(TEST_EVENT)}
        >
          dbl
        </button>
        <button
          data-testid="ub-account-dblclick"
          onClick={() =>
            p.onAccountDoubleClick?.({ id: 'acc1', nm: 'Checking', ver: 3 })
          }
        >
          account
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
vi.mock('@/features/receipts/reports/OverviewReport', () => ({
  default: () => null,
}));
vi.mock('@/features/receipts/reports/SpendingReport', () => ({
  default: () => null,
}));
vi.mock('@/features/receipts/reports/PricesReport', () => ({
  default: () => null,
}));
vi.mock('@/features/receipts/reports/StoresReport', () => ({
  default: () => null,
}));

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

  it('saves an account through requestOrThrow and closes only on success', async () => {
    mockService.saveAccount.mockResolvedValue(undefined);
    await renderPage('unresolved-expenses');

    fireEvent.click(screen.getByTestId('ub-account-dblclick'));
    expect(await screen.findByTestId('account-modal')).toHaveTextContent(
      'acc1',
    );
    fireEvent.click(screen.getByTestId('account-save'));

    await waitFor(() =>
      expect(screen.queryByTestId('account-modal')).toBeNull(),
    );
    expect(mockService.saveAccount).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'acc1', bal: 1234, ver: 3 }),
      false,
      {},
    );
    expect(mockRequestOrThrow.mock.calls[0][1]).toMatchObject({
      context: 'save account',
      showErrorToast: false,
      awaitSSEConfirmation: true,
    });
  });

  it('keeps the account modal open when the save throws (a conflict reaches the modal)', async () => {
    mockService.saveAccount.mockRejectedValue(new Error('409'));
    await renderPage('unresolved-expenses');

    fireEvent.click(screen.getByTestId('ub-account-dblclick'));
    fireEvent.click(await screen.findByTestId('account-save'));

    await screen.findByTestId('account-save-failed');
    expect(screen.getByTestId('account-modal')).toBeInTheDocument();
  });

  it('Unresolved-Transactions double-click opens the shared event modal', async () => {
    await renderPage('unresolved-expenses');

    fireEvent.click(screen.getByTestId('ub-dblclick'));

    await waitFor(() =>
      expect(screen.getByTestId('open-event')).toHaveTextContent('e9'),
    );
    expect(selectFlowEvent).toHaveBeenCalledWith(TEST_EVENT);
  });

  it('toolbar Edit on an item selection opens the hydrated parent item', async () => {
    await renderPage('category');

    fireEvent.click(screen.getByTestId('sun-select-item'));
    await waitFor(() =>
      expect(screen.getByTestId('tb-edit')).toBeInTheDocument(),
    );
    // The toolbar copy maps the chart-internal discriminator ('item') to the
    // user-facing noun (slice 5.1): never "Edit item".
    expect(screen.getByTestId('tb-edit')).toHaveTextContent('Edit Flow');
    expect(screen.getByTestId('tb-delete')).toHaveTextContent('Delete Flow');
    fireEvent.click(screen.getByTestId('tb-edit'));

    // editFlow hydrates the thin selection from fullFlows (items$ payload),
    // so the FULL item (with schedule) is opened, not the thin 'Rent THIN'.
    await waitFor(() =>
      expect(screen.getByTestId('open-item')).toHaveTextContent('Rent FULL'),
    );
  });

  it('toolbar Edit on an event selection opens the shared event modal', async () => {
    await renderPage('category');

    fireEvent.click(screen.getByTestId('sun-select-event'));
    // 'event' maps to the plain display label, not the raw discriminator.
    expect(screen.getByTestId('tb-edit')).toHaveTextContent('Edit Event');
    fireEvent.click(screen.getByTestId('tb-edit'));

    await waitFor(() =>
      expect(screen.getByTestId('open-event')).toHaveTextContent('e9'),
    );
    expect(selectFlowEvent).toHaveBeenCalledWith(TEST_EVENT);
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
    expect(selectFlowEvent).toHaveBeenCalledWith(TEST_EVENT);
    // The editor opens with the transaction form (the intent), and nothing
    // is resolved or sent on the way there.
    expect(screen.getByTestId('open-event-intent')).toHaveTextContent(
      'addTransaction',
    );
    expect(screen.queryByTestId('resolve-confirm')).toBeNull();
    expect(mockService.resolveFlowEvent).not.toHaveBeenCalled();
    expect(mockRequestOrThrow).not.toHaveBeenCalled();
  });

  it('toolbar Edit after the Add Transaction path opens a plain editor', async () => {
    await renderPage('category');

    fireEvent.click(screen.getByTestId('sun-select-event'));
    fireEvent.click(screen.getByTestId('tb-resolve'));
    await waitFor(() =>
      expect(screen.getByTestId('resolve-confirm')).toBeInTheDocument(),
    );
    fireEvent.click(screen.getByText('Add Transaction'));
    await waitFor(() =>
      expect(screen.getByTestId('open-event-intent')).toHaveTextContent(
        'addTransaction',
      ),
    );

    fireEvent.click(screen.getByTestId('tb-edit'));

    await waitFor(() =>
      expect(screen.getByTestId('open-event-intent')).toHaveTextContent('none'),
    );
    expect(screen.getByTestId('open-event')).toHaveTextContent('e9');
  });
});

describe('ChartsPage toolbar flow actions (slice 2.1 Flow-named facade calls)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    needsBalanceConfirmation.mockReturnValue(true);
    mockService = makeService();
  });

  it('Add Flow deselects the flow, opens the add modal, and closes it again', async () => {
    await renderPage('category');
    fireEvent.click(screen.getByTestId('tb-add-item'));
    await waitFor(() =>
      expect(mockService.selectFlow).toHaveBeenCalledWith(null),
    );

    // The add editor is open; closing it unmounts it.
    fireEvent.click(await screen.findByTestId('close-add-flow'));
    await waitFor(() =>
      expect(screen.queryByTestId('close-add-flow')).toBeNull(),
    );
  });

  it('Pay on an event selection toggles paid through payFlowEvent', async () => {
    await renderPage('category');
    fireEvent.click(screen.getByTestId('sun-select-event'));
    fireEvent.click(screen.getByTestId('tb-pay'));
    await waitFor(() => expect(mockService.payFlowEvent).toHaveBeenCalled());
    expect(selectFlowEvent).toHaveBeenCalledWith(TEST_EVENT);
  });

  it('Resolve resolves directly when no balance confirmation is needed', async () => {
    needsBalanceConfirmation.mockReturnValue(false);
    await renderPage('category');
    fireEvent.click(screen.getByTestId('sun-select-event'));
    fireEvent.click(screen.getByTestId('tb-resolve'));
    await waitFor(() =>
      expect(mockService.resolveFlowEvent).toHaveBeenCalled(),
    );
    expect(selectFlowEvent).toHaveBeenCalledWith(TEST_EVENT);
    expect(screen.queryByTestId('resolve-confirm')).toBeNull();
  });

  it('resolve-confirm "Resolve Anyway" resolves the selected event', async () => {
    await renderPage('category');
    fireEvent.click(screen.getByTestId('sun-select-event'));
    fireEvent.click(screen.getByTestId('tb-resolve'));
    await waitFor(() =>
      expect(screen.getByTestId('resolve-confirm')).toBeInTheDocument(),
    );
    // Copy comes from the shared ResolveConfirmDialog, identical on the
    // planner and Reports.
    expect(screen.getByTestId('resolve-confirm')).toHaveTextContent(
      'This flow is due over a date range',
    );
    fireEvent.click(screen.getByText('Resolve Anyway'));
    await waitFor(() =>
      expect(mockService.resolveFlowEvent).toHaveBeenCalled(),
    );
    expect(selectFlowEvent).toHaveBeenCalledWith(TEST_EVENT);
  });

  it('Delete on an item selection deletes the flow', async () => {
    await renderPage('category');
    fireEvent.click(screen.getByTestId('sun-select-item'));
    fireEvent.click(screen.getByTestId('tb-delete'));
    await waitFor(() =>
      expect(mockService.deleteFlow).toHaveBeenCalledWith('item1', {}),
    );
  });

  it('Delete on an event selection deletes the flow event', async () => {
    await renderPage('category');
    fireEvent.click(screen.getByTestId('sun-select-event'));
    fireEvent.click(screen.getByTestId('tb-delete'));
    await waitFor(() =>
      expect(mockService.deleteFlowEvent).toHaveBeenCalledWith(TEST_EVENT, {}),
    );
  });
});

/**
 * The strings the Reports toolbar shows, and who gets the Match Transactions
 * button. Both are documented on docs/user-documentation/reports.md, and both
 * had drifted: 'subcategory' was missing from the label map, so selecting a
 * sub-category ring printed the raw internal discriminator ("Edit
 * subcategory"), and the Match Transactions gate lost its premium and Plaid
 * clauses (fix/matching branch) without anything pinning the new rule.
 */
describe('ChartsPage toolbar labels and access', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    canEditContent = true;
    needsBalanceConfirmation.mockReturnValue(true);
    mockService = makeService();
  });

  it('names a category selection in the user vocabulary', async () => {
    await renderPage('category');
    fireEvent.click(screen.getByTestId('sun-select-category'));
    expect(screen.getByTestId('tb-edit')).toHaveTextContent('Edit Category');
    expect(screen.getByTestId('tb-delete')).toHaveTextContent(
      'Delete Category',
    );
  });

  it('names a sub-category selection without leaking the internal word', async () => {
    await renderPage('category');
    fireEvent.click(screen.getByTestId('sun-select-subcategory'));
    expect(screen.getByTestId('tb-edit')).toHaveTextContent('Edit Subcategory');
    expect(screen.getByTestId('tb-delete')).toHaveTextContent(
      'Delete Subcategory',
    );
  });

  it('labels all four event actions "Cannot modify resolved event" on a resolved event', async () => {
    await renderPage('category');
    fireEvent.click(screen.getByTestId('sun-select-resolved'));
    for (const id of ['tb-pay', 'tb-resolve', 'tb-edit', 'tb-delete']) {
      expect(screen.getByTestId(id)).toHaveTextContent(
        'Cannot modify resolved event',
      );
      expect(screen.getByTestId(id)).toBeDisabled();
    }
    // Add Flow is not a selection action and keeps its own label.
    expect(screen.getByTestId('tb-add-item')).toHaveTextContent('Add Flow');
    expect(screen.getByTestId('tb-add-item')).not.toBeDisabled();
  });

  it('offers Add Flow with nothing selected', async () => {
    await renderPage('category');
    expect(screen.getByTestId('tb-add-item')).not.toBeDisabled();
    expect(screen.getByTestId('tb-edit')).toBeDisabled();
  });

  it('gives Match Transactions to anyone with edit access, on any plan', async () => {
    await renderPage('category');
    expect(screen.getByTestId('tb-reconcile')).toBeInTheDocument();
  });

  it('withholds Match Transactions from view-only access rather than disabling it', async () => {
    canEditContent = false;
    await renderPage('category');
    expect(screen.queryByTestId('tb-reconcile')).toBeNull();
  });

  it('disables every selection action without edit access', async () => {
    canEditContent = false;
    await renderPage('category');
    fireEvent.click(screen.getByTestId('sun-select-event'));
    for (const id of [
      'tb-add-item',
      'tb-pay',
      'tb-resolve',
      'tb-edit',
      'tb-delete',
    ]) {
      expect(screen.getByTestId(id)).toBeDisabled();
    }
  });
});
