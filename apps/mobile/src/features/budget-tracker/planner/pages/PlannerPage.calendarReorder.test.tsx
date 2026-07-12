/**
 * PlannerPage calendar reorder wiring (separate file: here PlannerCalendar is
 * stubbed so its onReorder callback can be driven directly). A calendar drop
 * first applies the optimistic move synchronously, then persists through
 * reorderFlowEventToDate with the 'reorder flow event' toast context.
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { BehaviorSubject } from 'rxjs';
import type {
  FlowEvent,
  GridFlowEvent,
} from '@my-eb-app/shared/types/budget-tracker';

const { mockService, mockRequest } = vi.hoisted(() => ({
  mockService: {
    headerType$: null as any,
    selectedFlowEvent$: null as any,
    accounts$: null as any,
    categories$: null as any,
    flows$: null as any,
    selectedBudget$: null as any,
    plannerEvents$: null as any,
    selectFlowEvent: vi.fn(),
    selectFlow: vi.fn(),
    setHeaderType: vi.fn(),
    reorderFlowEvent: vi.fn(),
    moveFlowEventOptimistic: vi.fn(),
    reorderFlowEventToDate: vi.fn(async () => undefined),
    getCurrentUserId: vi.fn(() => 'user-1'),
    saveAccount: vi.fn(async () => undefined),
  },
  mockRequest: vi.fn(async (fn: (o: object) => unknown, _opts?: unknown) =>
    fn({}),
  ),
}));

vi.mock('react-router-dom', () => ({
  useParams: () => ({ budgetId: 'budget-1', viewMode: 'calendar' }),
  useHistory: () => ({ push: vi.fn(), replace: vi.fn() }),
  useLocation: () => ({
    pathname: '/tracker/budget/budget-1/planner/calendar',
    search: '',
  }),
}));
vi.mock('@/core/features/app/contexts/AppContext', () => ({
  useApp: () => ({
    budgetTrackerService: mockService,
    currency: 'USD',
    canAccessPremiumFeatures: true,
    settings: {},
    refreshSettings: vi.fn(),
  }),
}));
vi.mock('@/features/budget-tracker/hooks/useBudgetPermission', () => ({
  useBudgetPermission: () => ({ permission: 'owner', canEditContent: true }),
}));
vi.mock('@/features/plaid', () => ({
  usePlaidAccess: () => ({ canUsePlaid: false }),
}));
vi.mock('@/core/components/AppHeader/AppHeaderContext', () => ({
  useSetAppHeaderConfig: () => vi.fn(),
}));
vi.mock('@/core/hooks/useApiRequest', () => ({
  useApiRequest: () => ({ request: mockRequest }),
}));
vi.mock('@/core/hooks/useVisibilityGate', () => ({
  useVisibilityGate: () => (_key: string, apply: () => void) => apply(),
}));
vi.mock('@/core/utils/StorageUtils', () => ({
  StorageUtils: {
    getPlannerViewModeSync: () => 'calendar',
    get: vi.fn(async () => null),
    set: vi.fn(async () => undefined),
  },
}));
vi.mock('@/core/features/subscription/services/SubscriptionService', () => ({
  subscriptionService: { isPremium: () => true },
}));
vi.mock('@/core/features/user-account/repositories/ApiUserRepository', () => ({
  ApiUserRepository: class {},
}));
vi.mock('@/features/ai/transaction-analysis', () => ({
  ReconciliationDialog: () => null,
  useReconciliationLauncher: () => ({
    isOpen: false,
    close: vi.fn(),
    defaultMode: 'auto-resolve',
    open: vi.fn(),
    onConfirm: vi.fn(),
    onLoadingChange: vi.fn(),
    aiLoading: false,
    aiLoadingMessage: '',
  }),
}));
vi.mock('@/features/budget-tracker/planner/components/PlannerToolbar', () => ({
  default: React.forwardRef((_props: any, _ref: any) => null),
}));
vi.mock(
  '@/features/budget-tracker/items-mgmt/components/FlowEditModal',
  () => ({ default: () => null }),
);
vi.mock(
  '@/features/budget-tracker/accounts-mgmt/components/AccountEditModal',
  () => ({ default: () => null }),
);
vi.mock('@/features/budget-tracker/planner/components/PlannerGrid', () => ({
  default: () => null,
  getColumns: () => [],
}));
// The stub drives the page's onReorder exactly as a calendar drop would.
vi.mock('@/features/budget-tracker/planner/components/PlannerCalendar', () => ({
  default: React.forwardRef(({ onReorder }: any, _ref: any) => (
    <button
      data-testid="calendar-drop"
      onClick={() =>
        onReorder?.('e1', new Date('2026-01-22T12:00:00.000Z'), 'e2')
      }
    >
      drop
    </button>
  )),
}));
vi.mock('@/core/components/Icon', () => ({ Icon: () => <span /> }));
vi.mock('@ionic/react', () => {
  const Pass = ({ children }: any) => <div>{children}</div>;
  return {
    IonContent: Pass,
    IonList: Pass,
    IonItem: Pass,
    IonLabel: Pass,
  };
});

import PlannerPage from './PlannerPage';

function makeEvent(id: string): FlowEvent {
  return {
    id,
    header: false,
    pos: 1,
    nm: id,
    amt: 100,
    sts: 'S',
    dueOn: new Date('2026-01-15T12:00:00.000Z'),
    payOn: new Date('2026-01-15T12:00:00.000Z'),
    schId: 'sch-1',
    sort: 1,
    item: { id: 'flow-1', bgt: 'budget-1', nm: id },
  } as unknown as FlowEvent;
}

beforeEach(() => {
  vi.clearAllMocks();
  mockService.headerType$ = new BehaviorSubject<unknown>('date');
  mockService.selectedFlowEvent$ = new BehaviorSubject<unknown>(null);
  mockService.accounts$ = new BehaviorSubject<unknown>([]);
  mockService.categories$ = new BehaviorSubject<unknown>([]);
  mockService.flows$ = new BehaviorSubject<unknown>([]);
  mockService.selectedBudget$ = new BehaviorSubject<unknown>({
    id: 'budget-1',
  });
  mockService.plannerEvents$ = new BehaviorSubject<GridFlowEvent[]>([
    makeEvent('e1'),
    makeEvent('e2'),
  ]);
});

describe('PlannerPage calendar reorder', () => {
  it('applies the optimistic move synchronously, then persists to the new date', async () => {
    render(<PlannerPage />);

    fireEvent.click(await screen.findByTestId('calendar-drop'));

    // Optimistic move applied first (flushSync), then the persist call.
    expect(mockService.moveFlowEventOptimistic).toHaveBeenCalledWith(
      'e1',
      new Date('2026-01-22T12:00:00.000Z'),
      'e2',
    );
    await waitFor(() =>
      expect(mockService.reorderFlowEventToDate).toHaveBeenCalledWith(
        'e1',
        new Date('2026-01-22T12:00:00.000Z'),
        'e2',
        {},
      ),
    );
    expect(mockRequest).toHaveBeenCalledWith(
      expect.any(Function),
      expect.objectContaining({ context: 'reorder flow event' }),
    );
    expect(
      mockService.moveFlowEventOptimistic.mock.invocationCallOrder[0],
    ).toBeLessThan(
      mockService.reorderFlowEventToDate.mock.invocationCallOrder[0],
    );
  });
});
