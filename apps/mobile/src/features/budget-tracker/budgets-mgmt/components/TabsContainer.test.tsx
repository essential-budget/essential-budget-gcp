/**
 * TabsContainer wiring: the Flows setup page is routed at the legacy
 * /setup/items path (URL stays - deep-link contract), and the data tabs
 * (Planner/Reports) enable only when accounts + categories + FLOWS have all
 * loaded non-empty (the flows$ leg of the combineLatest).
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

const { mockService, routeState, mockHistoryPush } = vi.hoisted(() => ({
  routeState: { pathname: '/tracker/budget/budget-1/planner' },
  mockHistoryPush: vi.fn(),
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
  },
}));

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
  Capacitor: { isNativePlatform: () => true },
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
  default: () => null,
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
    IonItem: Pass,
  };
});

import TabsContainer from './TabsContainer';
import { ROUTES } from '@/core/features/app/Routes';

beforeEach(() => {
  vi.clearAllMocks();
  routeState.pathname = '/tracker/budget/budget-1/planner';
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
