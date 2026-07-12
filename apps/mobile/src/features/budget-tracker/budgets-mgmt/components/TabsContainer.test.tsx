/**
 * TabsContainer wiring: the Flows setup page is routed at the legacy
 * /setup/items path (URL stays - deep-link contract), and the data tabs
 * (Planner/Reports) enable only when accounts + categories + FLOWS have all
 * loaded non-empty (the flows$ leg of the combineLatest).
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { BehaviorSubject } from 'rxjs';

const { mockService } = vi.hoisted(() => ({
  mockService: {
    selectBudget: vi.fn(async () => undefined),
    accounts$: null as any,
    categories$: null as any,
    flows$: null as any,
    budgetAccessRevoked$: null as any,
  },
}));

vi.mock('react-router-dom', () => ({
  useParams: () => ({ budgetId: 'budget-1' }),
  useHistory: () => ({ push: vi.fn() }),
  useLocation: () => ({ pathname: '/tracker/budget/budget-1/planner' }),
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
  default: () => null,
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
    IonTabButton: ({ children, tab, disabled }: any) => (
      <button data-testid={`tab-${tab}`} disabled={disabled}>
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
    mockService.accounts$.next([{ id: 'a1' }]);
    mockService.categories$.next([{ id: 'c1' }]);
    mockService.flows$.next([]);
    await waitFor(() =>
      expect(screen.getByTestId('tab-planner')).toBeDisabled(),
    );

    // Flows arriving flips the tabs on.
    mockService.flows$.next([{ id: 'f1' }]);
    await waitFor(() =>
      expect(screen.getByTestId('tab-planner')).not.toBeDisabled(),
    );
  });
});
