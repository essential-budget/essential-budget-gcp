/**
 * TabsContainer wiring: the Flows setup page is routed at the legacy
 * /setup/items path (URL stays - deep-link contract), the data tabs
 * (Planner/Reports) enable only when accounts + categories + FLOWS have all
 * loaded non-empty (the flows$ leg of the combineLatest), and the tab bar
 * renders per workflow mode (receipt plan D3): classic budgets keep
 * Setup/Planner/Reports/History/More exactly, receipts-first budgets get
 * Receipts/Setup/Planner/Reports/More with History moved into the More menu.
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { BehaviorSubject } from 'rxjs';

const { mockService, routeState, mockHistoryPush, platformState } = vi.hoisted(
  () => ({
    routeState: { pathname: '/tracker/budget/budget-1/planner' },
    mockHistoryPush: vi.fn(),
    platformState: { isNative: true },
    mockService: {
      selectBudget: vi.fn(async () => undefined),
      selectBudgetContext: vi.fn(async () => undefined),
      getCurrentBudgetId: vi.fn(() => null as string | null),
      hasBudgetContext: vi.fn(() => false),
      hasCoreBudgetData: vi.fn(() => false),
      hasBudgetProfileData: vi.fn(() => false),
      accounts$: null as any,
      categories$: null as any,
      flows$: null as any,
      budgetAccessRevoked$: null as any,
      selectedBudget$: null as any,
    },
  }),
);

vi.mock('react-router-dom', () => ({
  useParams: () => ({ budgetId: 'budget-1' }),
  useHistory: () => ({ push: mockHistoryPush }),
  useLocation: () => routeState,
  Switch: ({ children }: any) => <div>{children}</div>,
  Redirect: () => null,
  // Render every route's component/render so the route wiring executes.
  Route: ({ component: C, render: r, path }: any) => (
    <div data-testid={`route-${path}`}>{C ? <C /> : r ? r() : null}</div>
  ),
}));

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => platformState.isNative },
}));
vi.mock('@eb-app/sse-client', () => ({
  ApiErrorHandler: class {
    sanitize(e: unknown) {
      return { message: String(e) };
    }
  },
  MutationConfirmationTracker: class {},
}));
vi.mock('@/core/features/app/contexts/AppContext', () => ({
  useApp: () => ({ budgetTrackerService: mockService }),
}));
vi.mock('@/core/hooks/useOnlineStatus', () => ({
  useOnlineStatus: () => true,
}));
vi.mock('@/core/components/Popover/Popover', () => ({
  default: ({ isOpen, children }: any) =>
    isOpen ? <div data-testid="more-popover">{children}</div> : null,
}));
vi.mock('@/core/components/Icon', () => ({ Icon: () => <span /> }));
vi.mock('@/core/components/DelayedSpinner', () => ({
  default: () => <div data-testid="spinner" />,
}));
vi.mock('@/core/components/OfflineMessage', () => ({ default: () => null }));
vi.mock('@/services/DataSyncSSEService', () => ({
  dataSyncSSE: { subscribe: () => () => {} },
}));
vi.mock(
  '@/features/budget-tracker/services/BudgetEntryBootstrapService',
  () => ({
    BudgetEntryBootstrapService: {
      resolveIncludesForPath: (path: string) =>
        path.includes('/receipts')
          ? ['permission', 'categories', 'flows']
          : ['permission', 'accounts', 'categories', 'flows', 'changes'],
    },
  }),
);

// Page stubs: the routes' targets are their own tested units.
vi.mock('@/features/budget-tracker/setup/pages/AccountsPage', () => ({
  default: () => <div data-testid="accounts-page" />,
}));
vi.mock('@/features/budget-tracker/setup/pages/CategoriesPage', () => ({
  default: () => <div data-testid="categories-page" />,
}));
vi.mock('@/features/budget-tracker/setup/pages/FlowsPage', () => ({
  default: () => <div data-testid="flows-page" />,
}));
vi.mock('@/features/budget-tracker/more/pages/MorePage', () => ({
  default: () => null,
}));
vi.mock('@/features/budget-tracker/history/pages/HistoryPage', () => ({
  default: () => null,
}));
vi.mock('@/features/budget-tracker/reports/pages/ChartsPage', () => ({
  default: () => null,
}));
vi.mock('@/features/receipts/pages/ReceiptsPage', () => ({
  default: () => null,
}));
vi.mock('@/features/receipts/pages/ReceiptDetailPage', () => ({
  default: () => null,
}));
vi.mock('@/features/budget-tracker/planner/pages/PlannerPage', () => ({
  default: () => <div data-testid="planner-page" />,
}));
vi.mock('@/features/shopping/pages/ShoppingListsPage', () => ({
  default: () => null,
}));
vi.mock('@/features/shopping/pages/ShoppingListDetailPage', () => ({
  default: () => null,
}));

vi.mock('@ionic/react', () => {
  const Pass = ({ children }: any) => <div>{children}</div>;
  return {
    IonTabs: Pass,
    IonRouterOutlet: Pass,
    IonTabBar: Pass,
    IonTabButton: ({ children, tab, disabled, onClick }: any) => (
      <button data-testid={`tab-${tab}`} disabled={disabled} onClick={onClick}>
        {children}
      </button>
    ),
    IonLabel: Pass,
    IonButton: ({ children }: any) => <button>{children}</button>,
    IonList: Pass,
    IonItem: ({ children, onClick }: any) => (
      <div role="button" onClick={onClick}>
        {children}
      </div>
    ),
  };
});

import TabsContainer from './TabsContainer';
import { ROUTES } from '@/core/features/app/Routes';

/** Minimal budget objects for the selectedBudget$ stream. */
const classicBudget = { id: 'budget-1', nm: 'Classic', cur: 'USD', upd: 'now' };
const receiptsFirstBudget = { ...classicBudget, receiptsFirst: true };

/** The rendered tab bar, in DOM order, as tab ids. */
const renderedTabs = () =>
  screen
    .getAllByTestId(/^tab-/)
    .map((el) => el.getAttribute('data-testid')!.replace(/^tab-/, ''));

beforeEach(() => {
  vi.clearAllMocks();
  routeState.pathname = '/tracker/budget/budget-1/planner';
  platformState.isNative = true;
  mockService.getCurrentBudgetId.mockReturnValue(null);
  mockService.hasBudgetContext.mockReturnValue(false);
  mockService.hasCoreBudgetData.mockReturnValue(false);
  mockService.hasBudgetProfileData.mockReturnValue(false);
  mockService.selectBudget.mockImplementation(async () => {
    mockService.hasBudgetContext.mockReturnValue(true);
    mockService.hasCoreBudgetData.mockReturnValue(true);
    mockService.hasBudgetProfileData.mockReturnValue(true);
  });
  mockService.selectBudgetContext.mockImplementation(async () => {
    mockService.hasBudgetContext.mockReturnValue(true);
    mockService.hasBudgetProfileData.mockReturnValue(true);
  });
  mockService.accounts$ = new BehaviorSubject<unknown>(null);
  mockService.categories$ = new BehaviorSubject<unknown>(null);
  mockService.flows$ = new BehaviorSubject<unknown>(null);
  mockService.budgetAccessRevoked$ = new BehaviorSubject<unknown>(null);
  mockService.selectedBudget$ = new BehaviorSubject<unknown>(classicBudget);
});

describe('TabsContainer', () => {
  it('routes the Flows page at the legacy /setup/items path', async () => {
    render(<TabsContainer />);

    const flowsRoute = await screen.findByTestId(
      `route-${ROUTES.BUDGET_TRACKER_ITEMS}`,
    );
    expect(flowsRoute.querySelector('[data-testid="flows-page"]')).toBeTruthy();
  });

  it('enables the data tabs only once accounts, categories, AND flows are non-empty', async () => {
    render(<TabsContainer />);

    const plannerTab = await screen.findByTestId('tab-planner');
    expect(plannerTab).toBeDisabled();

    // Accounts + categories alone are not enough.
    act(() => {
      mockService.accounts$.next([{ id: 'a1' }]);
      mockService.categories$.next([{ id: 'c1' }]);
      mockService.flows$.next([]);
    });
    await waitFor(() =>
      expect(screen.getByTestId('tab-planner')).toBeDisabled(),
    );

    // Flows arriving flips the tabs on.
    act(() => mockService.flows$.next([{ id: 'f1' }]));
    await waitFor(() =>
      expect(screen.getByTestId('tab-planner')).not.toBeDisabled(),
    );
  });

  it('renders a receipt route immediately when its profile data is already loaded', async () => {
    routeState.pathname = '/tracker/budget/budget-1/receipts';
    mockService.getCurrentBudgetId.mockReturnValue('budget-1');
    mockService.hasBudgetContext.mockReturnValue(true);
    mockService.hasBudgetProfileData.mockReturnValue(true);

    render(<TabsContainer />);

    await screen.findByTestId(`route-${ROUTES.BUDGET_TRACKER_RECEIPTS}`);
    expect(mockService.selectBudget).not.toHaveBeenCalled();
    expect(mockService.selectBudgetContext).not.toHaveBeenCalled();
  });

  it('loads categories + flows through the context path on a direct receipt landing', async () => {
    // Regression: the receipt-route profile must carry the entities the
    // line-item Map pickers render (categories + flows). A permission-only
    // context left the pickers with zero options after a reload landing
    // directly on a receipt page.
    routeState.pathname = '/tracker/budget/budget-1/receipts';

    render(<TabsContainer />);

    await screen.findByTestId(`route-${ROUTES.BUDGET_TRACKER_RECEIPTS}`);
    expect(mockService.selectBudget).not.toHaveBeenCalled();
    expect(mockService.selectBudgetContext).toHaveBeenCalledWith('budget-1', [
      'permission',
      'categories',
      'flows',
    ]);
  });

  it('keeps Planner reachable from a receipt-only context', async () => {
    routeState.pathname = '/tracker/budget/budget-1/receipts';
    mockService.hasBudgetContext.mockReturnValue(true);
    mockService.hasBudgetProfileData.mockReturnValue(true);

    render(<TabsContainer />);

    const plannerTab = await screen.findByTestId('tab-planner');
    expect(plannerTab).not.toBeDisabled();
    expect(screen.getByTestId('tab-reports')).not.toBeDisabled();
    fireEvent.click(plannerTab);
    expect(mockHistoryPush).toHaveBeenCalledWith(
      '/tracker/budget/budget-1/planner',
    );
  });

  it('keeps Reports reachable with an EMPTY budget (receipt reports need no setup)', async () => {
    // Owner, 2026-08-07: someone who scans receipts for the reports, shopping
    // lists, and recipe costs must not be locked out of Reports by a budget
    // they never set up. The budget-dependent reports are disabled inside the
    // reports menu instead (ChartsPage), not by blocking the whole tab.
    routeState.pathname = '/tracker/budget/budget-1/receipts';
    mockService.hasBudgetContext.mockReturnValue(true);
    mockService.hasBudgetProfileData.mockReturnValue(true);
    // Every core stream emits an EMPTY array: loaded, with no structure.
    (mockService.accounts$ as BehaviorSubject<unknown>).next([]);
    (mockService.categories$ as BehaviorSubject<unknown>).next([]);
    (mockService.flows$ as BehaviorSubject<unknown>).next([]);

    render(<TabsContainer />);

    const reportsTab = await screen.findByTestId('tab-reports');
    expect(reportsTab).not.toBeDisabled();
    expect(reportsTab.className).not.toContain('tab-disabled');
    fireEvent.click(reportsTab);
    expect(mockHistoryPush).toHaveBeenCalledWith(
      '/tracker/budget/budget-1/reports',
    );
  });

  it('blocks Planner rendering until full selection recalculates core data', async () => {
    routeState.pathname = '/tracker/budget/budget-1/receipts';
    mockService.hasBudgetContext.mockReturnValue(true);
    mockService.hasBudgetProfileData.mockReturnValue(true);
    const view = render(<TabsContainer />);
    await screen.findByTestId(`route-${ROUTES.BUDGET_TRACKER_RECEIPTS}`);

    let finishCoreLoad: (() => void) | undefined;
    mockService.selectBudget.mockImplementationOnce(
      () =>
        new Promise<undefined>((resolve) => {
          finishCoreLoad = () => {
            mockService.hasCoreBudgetData.mockReturnValue(true);
            resolve(undefined);
          };
        }),
    );
    routeState.pathname = '/tracker/budget/budget-1/planner';
    view.rerender(<TabsContainer />);

    await waitFor(() => expect(mockService.selectBudget).toHaveBeenCalled());
    expect(mockService.selectBudget).toHaveBeenLastCalledWith('budget-1');
    expect(screen.getByTestId('spinner')).toBeInTheDocument();
    expect(screen.queryByTestId('planner-page')).not.toBeInTheDocument();

    await act(async () => finishCoreLoad?.());
    expect(
      (await screen.findAllByTestId('planner-page')).length,
    ).toBeGreaterThan(0);
  });
});

describe('TabsContainer tab bar per workflow mode (receipt plan D3)', () => {
  it('classic budgets keep the exact pre-existing tab set and order', async () => {
    render(<TabsContainer />);

    await screen.findByTestId('tab-setup');
    expect(renderedTabs()).toEqual([
      'setup',
      'planner',
      'reports',
      'history',
      'more',
    ]);

    fireEvent.click(screen.getByTestId('tab-history'));
    expect(mockHistoryPush).toHaveBeenCalledWith(
      '/tracker/budget/budget-1/history',
    );
  });

  it('receipts-first budgets render Receipts first and drop the History tab', async () => {
    mockService.selectedBudget$ = new BehaviorSubject<unknown>(
      receiptsFirstBudget,
    );
    render(<TabsContainer />);

    await screen.findByTestId('tab-receipts');
    expect(renderedTabs()).toEqual([
      'receipts',
      'setup',
      'planner',
      'reports',
      'more',
    ]);
    expect(screen.queryByTestId('tab-history')).not.toBeInTheDocument();
  });

  it('the Receipts tab navigates to the receipts page and is highlighted there', async () => {
    routeState.pathname = '/tracker/budget/budget-1/receipts';
    mockService.hasBudgetContext.mockReturnValue(true);
    mockService.hasBudgetProfileData.mockReturnValue(true);
    mockService.selectedBudget$ = new BehaviorSubject<unknown>(
      receiptsFirstBudget,
    );
    render(<TabsContainer />);

    const receiptsTab = await screen.findByTestId('tab-receipts');
    expect(receiptsTab).not.toBeDisabled();
    fireEvent.click(receiptsTab);
    expect(mockHistoryPush).toHaveBeenCalledWith(
      '/tracker/budget/budget-1/receipts',
    );
  });

  it('ignores the receipts-first flag of a stale, different budget', async () => {
    // Budget switch in flight: selectedBudget$ still holds the PREVIOUS
    // (receipts-first) budget while this route's budget is classic. The mode
    // must not leak across; the classic tab set renders.
    mockService.selectedBudget$ = new BehaviorSubject<unknown>({
      ...receiptsFirstBudget,
      id: 'other-budget',
    });
    render(<TabsContainer />);

    await screen.findByTestId('tab-setup');
    expect(screen.queryByTestId('tab-receipts')).not.toBeInTheDocument();
    expect(screen.getByTestId('tab-history')).toBeInTheDocument();
  });

  it('web More popover lists History for receipts-first budgets (Receipts has its own tab)', async () => {
    platformState.isNative = false;
    mockService.selectedBudget$ = new BehaviorSubject<unknown>(
      receiptsFirstBudget,
    );
    render(<TabsContainer />);

    fireEvent.click(await screen.findByTestId('tab-more'));
    const popover = await screen.findByTestId('more-popover');
    expect(popover).toHaveTextContent('History');
    expect(popover).toHaveTextContent('Shopping Lists');
    expect(popover).toHaveTextContent('Recipes');
    expect(popover).not.toHaveTextContent('Receipts');

    fireEvent.click(screen.getByText('History'));
    expect(mockHistoryPush).toHaveBeenCalledWith(
      '/tracker/budget/budget-1/history',
    );
  });

  it('web More popover lists Receipts for classic budgets (unchanged)', async () => {
    platformState.isNative = false;
    render(<TabsContainer />);

    fireEvent.click(await screen.findByTestId('tab-more'));
    const popover = await screen.findByTestId('more-popover');
    expect(popover).toHaveTextContent('Receipts');
    expect(popover).toHaveTextContent('Shopping Lists');
    expect(popover).toHaveTextContent('Recipes');
    expect(popover).not.toHaveTextContent('History');
  });
});
