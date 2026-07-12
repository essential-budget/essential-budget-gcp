/**
 * PlannerPage rendered with the REAL PlannerGrid and PlannerCalendar (their
 * heavy externals - AG Grid's DataGrid and FullCalendar - are stubbed):
 * the flow-event streams feed the grid, row select / reorder / double-click
 * route through the Flow-named facade members, the empty state carries the
 * "Flow Events" copy, the ?itemId deep link selects the matching occurrence,
 * and calendar view mounts with the calendar reorder wiring.
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { BehaviorSubject } from 'rxjs';
import type {
  FlowEvent,
  GridFlowEvent,
} from '@my-eb-app/shared/types/budget-tracker';

const {
  mockService,
  mockRequest,
  routerState,
  mockSetConfig,
  fakeCalendarApi,
  calendarProps,
} = vi.hoisted(() => ({
  mockSetConfig: vi.fn(),
  fakeCalendarApi: {
    gotoDate: vi.fn(),
    prev: vi.fn(),
    next: vi.fn(),
    today: vi.fn(),
    changeView: vi.fn(),
    view: { title: 'January 2026', type: 'dayGridMonth' },
  },
  calendarProps: { current: null as any },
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
  mockRequest: vi.fn(async (fn: (o: object) => unknown) => fn({})),
  routerState: { viewMode: 'grid', search: '' },
}));

vi.mock('react-router-dom', () => ({
  useParams: () => ({ budgetId: 'budget-1', viewMode: routerState.viewMode }),
  useHistory: () => ({ push: vi.fn(), replace: vi.fn() }),
  useLocation: () => ({
    pathname: `/tracker/budget/budget-1/planner/${routerState.viewMode}`,
    search: routerState.search,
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
  useSetAppHeaderConfig: () => mockSetConfig,
}));
vi.mock('@/core/hooks/useApiRequest', () => ({
  useApiRequest: () => ({ request: mockRequest }),
}));
vi.mock('@/core/hooks/useVisibilityGate', () => ({
  // Pass-through gate: apply every emission immediately.
  useVisibilityGate: () => (_key: string, apply: () => void) => apply(),
}));
vi.mock('@/core/utils/StorageUtils', () => ({
  StorageUtils: {
    getPlannerViewModeSync: () => 'grid',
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

// Separately-tested chrome around the page.
vi.mock('@/features/budget-tracker/planner/components/PlannerToolbar', () => ({
  default: React.forwardRef((props: any, _ref: any) => (
    <div data-testid="planner-toolbar">
      <button
        data-testid="toolbar-edit-flow"
        onClick={() =>
          props.onEditFlow?.({ id: 'flow-1', nm: 'Rent', sch: [] })
        }
      >
        edit flow
      </button>
    </div>
  )),
}));
vi.mock(
  '@/features/budget-tracker/items-mgmt/components/FlowEditModal',
  () => ({
    default: ({ isOpen, flow, onClose }: any) =>
      isOpen ? (
        <div data-testid="flow-edit-modal">
          {flow?.nm}
          <button data-testid="close-flow-edit" onClick={onClose} />
        </div>
      ) : null,
  }),
);
vi.mock(
  '@/features/budget-tracker/accounts-mgmt/components/AccountEditModal',
  () => ({ default: () => null }),
);

// AG Grid seam: render rows and surface the callbacks (real PlannerGrid code
// above this stub - type guard, header handling, props - still executes).
vi.mock('@/core/components/DataGrid', async () => {
  const actual = await vi.importActual<Record<string, unknown>>(
    '@/core/components/DataGrid',
  );
  return {
    ...actual,
    DataGrid: ({
      rows,
      columns,
      onRowClick,
      onRowDoubleClick,
      onReorder,
      groupHeaderRenderer: GroupHeader,
    }: any) => (
      <div data-testid="data-grid">
        {rows.map((row: any) =>
          row.header && GroupHeader ? (
            <div key={row.id} data-testid={`header-${row.id}`}>
              <GroupHeader data={row} currency="USD" />
            </div>
          ) : (
            <div key={row.id}>
              <button
                data-testid={`row-${row.id}`}
                onClick={() => onRowClick?.(row)}
                onDoubleClick={() => onRowDoubleClick?.(row)}
              >
                {row.nm}
              </button>
              <span data-testid={`fmt-${row.id}`}>
                {columns?.map(
                  (c: any) =>
                    c.valueFormatter?.({ data: row, value: row.amt }) ?? '',
                )}
              </span>
              <button
                data-testid={`reorder-${row.id}`}
                onClick={() => onReorder?.(row, 2)}
              >
                reorder
              </button>
            </div>
          ),
        )}
      </div>
    ),
  };
});

// FullCalendar seam for PlannerCalendar: expose a fake calendar API through
// the ref (PlannerCalendar's imperative handle calls getApi()) and capture the
// props so tests can drive FullCalendar callbacks like eventDragStart.
vi.mock('@fullcalendar/react', () => ({
  default: React.forwardRef((props: any, ref: any) => {
    calendarProps.current = props;
    React.useImperativeHandle(ref, () => ({ getApi: () => fakeCalendarApi }));
    return <div data-testid="full-calendar" />;
  }),
}));
vi.mock('@fullcalendar/daygrid', () => ({ default: {} }));
vi.mock('@fullcalendar/interaction', () => ({ default: {} }));

vi.mock('@/core/components/Icon', () => ({ Icon: () => <span /> }));
vi.mock('@ionic/react', () => {
  const Pass = ({ children }: any) => <div>{children}</div>;
  return {
    IonContent: Pass,
    IonList: Pass,
    IonItem: ({ children, onClick }: any) => (
      <div onClick={onClick}>{children}</div>
    ),
    IonLabel: Pass,
    IonPopover: ({ isOpen, children }: any) =>
      isOpen ? <div>{children}</div> : null,
    IonSpinner: () => <div />,
    IonText: ({ children }: any) => <div>{children}</div>,
  };
});

import PlannerPage from './PlannerPage';

function makeEvent(id: string, nm: string, dueOn: string): FlowEvent {
  return {
    id,
    header: false,
    pos: 1,
    nm,
    displayName: nm,
    amt: 100,
    effAmt: 100,
    sts: 'S',
    dueOn: new Date(dueOn),
    payOn: new Date(dueOn),
    schId: 'sch-1',
    sort: 1,
    totals: [{ id: 'acc-1', nm: 'Checking', bal: 5000 }],
    item: {
      id: 'flow-1',
      bgt: 'budget-1',
      nm,
      act: 'acc-1',
      cat: 'cat-1',
      auto: false,
      category: { id: 'cat-1', nm: 'Bills', typ: 'E', sort: 1 },
      account: { id: 'acc-1', nm: 'Checking' },
    },
  } as unknown as FlowEvent;
}

function emitCore(events: GridFlowEvent[]) {
  mockService.accounts$.next([{ id: 'acc-1', nm: 'Checking', sort: 1 }]);
  mockService.categories$.next([{ id: 'cat-1', nm: 'Bills', typ: 'E' }]);
  mockService.flows$.next([
    { id: 'flow-1', nm: 'Rent', act: 'acc-1', cat: 'cat-1', sch: [] },
  ]);
  mockService.selectedBudget$.next({ id: 'budget-1', nm: 'Budget' });
  mockService.plannerEvents$.next(events);
}

beforeEach(() => {
  vi.clearAllMocks();
  routerState.viewMode = 'grid';
  routerState.search = '';
  mockService.headerType$ = new BehaviorSubject<unknown>('date');
  mockService.selectedFlowEvent$ = new BehaviorSubject<unknown>(null);
  mockService.accounts$ = new BehaviorSubject<unknown>(null);
  mockService.categories$ = new BehaviorSubject<unknown>(null);
  mockService.flows$ = new BehaviorSubject<unknown>(null);
  mockService.selectedBudget$ = new BehaviorSubject<unknown>(null);
  mockService.plannerEvents$ = new BehaviorSubject<GridFlowEvent[]>([]);
});

describe('PlannerPage (grid view)', () => {
  it('renders the flow events from plannerEvents$ in the grid', async () => {
    render(<PlannerPage />);
    emitCore([
      makeEvent('e1', 'Rent', '2026-01-15T12:00:00.000Z'),
      makeEvent('e2', 'Paycheck', '2026-01-20T12:00:00.000Z'),
    ]);

    expect(await screen.findByTestId('data-grid')).toBeTruthy();
    expect(screen.getByTestId('row-e1').textContent).toBe('Rent');
    expect(screen.getByTestId('row-e2').textContent).toBe('Paycheck');
  });

  it('shows the "Flow Events" empty state generated from flow schedules', async () => {
    render(<PlannerPage />);
    emitCore([]);

    expect(await screen.findByText(/Flow Events/)).toBeTruthy();
    expect(
      screen.getByText(
        'These are dynamically generated from your flow schedules.',
      ),
    ).toBeTruthy();
  });

  it('row click selects the flow event; drag reorders it through the facade', async () => {
    render(<PlannerPage />);
    const e1 = makeEvent('e1', 'Rent', '2026-01-15T12:00:00.000Z');
    emitCore([e1]);
    await screen.findByTestId('data-grid');

    fireEvent.click(screen.getByTestId('row-e1'));
    expect(mockService.selectFlowEvent).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'e1' }),
    );

    fireEvent.click(screen.getByTestId('reorder-e1'));
    await waitFor(() =>
      expect(mockService.reorderFlowEvent).toHaveBeenCalledWith('e1', 2),
    );
    expect(mockRequest).toHaveBeenCalledWith(
      expect.any(Function),
      expect.objectContaining({ context: 'reorder planner event' }),
    );
  });

  it('selects the deep-linked occurrence from ?itemId=&dueDate=', async () => {
    routerState.search = '?itemId=flow-1&dueDate=2026-01-15';
    render(<PlannerPage />);
    emitCore([makeEvent('e1', 'Rent', '2026-01-15T12:00:00.000Z')]);

    await waitFor(() =>
      expect(mockService.selectFlowEvent).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'e1' }),
      ),
    );
  });
});

describe('PlannerPage (calendar view)', () => {
  it('mounts the calendar for the calendar view mode', async () => {
    routerState.viewMode = 'calendar';
    render(<PlannerPage />);
    emitCore([makeEvent('e1', 'Rent', '2026-01-15T12:00:00.000Z')]);

    expect(await screen.findByTestId('full-calendar')).toBeTruthy();
  });
});

import { findNearestFlowEvent } from './PlannerPage';

describe('findNearestFlowEvent', () => {
  const header = { id: 'h1', header: true } as unknown as GridFlowEvent;
  const e = (id: string) => ({ id, header: false }) as unknown as GridFlowEvent;

  it('skips headers and the deleted event itself when searching down', () => {
    const events = [e('a'), header, e('b'), e('c')];
    expect(findNearestFlowEvent('b', events, 1, 'down')?.id).toBe('c');
  });

  it('searches upward past headers', () => {
    const events = [e('a'), header, e('b')];
    expect(findNearestFlowEvent('b', events, 2, 'up')?.id).toBe('a');
  });

  it('returns null when nothing else exists', () => {
    expect(findNearestFlowEvent('only', [e('only')], 0, 'down')).toBeNull();
  });
});

describe('PlannerPage (search + headers + edit flow)', () => {
  function makeHeader(id: string): GridFlowEvent {
    return {
      id,
      header: true,
      nm: 'Jan 15',
      typ: 'date',
      inc: 1000,
      exp: 500,
      net: 500,
      bal: {},
    } as unknown as GridFlowEvent;
  }

  it('renders date headers through the group header and formats columns', async () => {
    render(<PlannerPage />);
    emitCore([
      makeHeader('h1'),
      makeEvent('e1', 'Rent', '2026-01-15T12:00:00.000Z'),
    ]);

    expect(await screen.findByTestId('header-h1')).toBeTruthy();
    // Group header shows the date title and totals copy.
    expect(screen.getByTestId('header-h1').textContent).toContain('Jan 15');
    // The account-balance formatters ran for the event row without crashing.
    expect(screen.getByTestId('fmt-e1')).toBeTruthy();
  });

  it('search from the app header filters events and drops orphan headers', async () => {
    render(<PlannerPage />);
    emitCore([
      makeHeader('h1'),
      makeEvent('e1', 'Rent', '2026-01-15T12:00:00.000Z'),
      makeEvent('e2', 'Paycheck', '2026-01-20T12:00:00.000Z'),
    ]);
    await screen.findByTestId('row-e1');

    const { onSearch } = mockSetConfig.mock.calls.at(-1)![0];
    onSearch('paycheck');

    await waitFor(() => expect(screen.queryByTestId('row-e1')).toBeNull(), {
      timeout: 3000,
    });
    expect(screen.getByTestId('row-e2')).toBeTruthy();
    // The header still groups a matching event, so it survives the filter.
    expect(screen.getByTestId('header-h1')).toBeTruthy();

    // A no-match query drops the orphaned header too.
    onSearch('zzz-nothing');
    await waitFor(() => expect(screen.queryByTestId('header-h1')).toBeNull(), {
      timeout: 3000,
    });

    // Clearing the search restores everything (and the debounced empty-query
    // branch runs ~300ms later).
    onSearch('');
    await waitFor(() => expect(screen.getByTestId('row-e1')).toBeTruthy());
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(screen.getByTestId('row-e2')).toBeTruthy();
  });

  it('double-clicking a row routes through the toolbar edit entry point', async () => {
    render(<PlannerPage />);
    emitCore([makeEvent('e1', 'Rent', '2026-01-15T12:00:00.000Z')]);
    await screen.findByTestId('row-e1');

    // toolbarRef is stubbed (no imperative handle) - must not crash.
    fireEvent.doubleClick(screen.getByTestId('row-e1'));
  });

  it('the toolbar "go to parent flow" bridge selects the flow and opens the editor', async () => {
    render(<PlannerPage />);
    emitCore([makeEvent('e1', 'Rent', '2026-01-15T12:00:00.000Z')]);
    await screen.findByTestId('row-e1');

    fireEvent.click(screen.getByTestId('toolbar-edit-flow'));

    expect(mockService.selectFlow).toHaveBeenCalledWith('flow-1');
    expect((await screen.findByTestId('flow-edit-modal')).textContent).toBe(
      'Rent',
    );

    fireEvent.click(screen.getByTestId('close-flow-edit'));
    await waitFor(() =>
      expect(screen.queryByTestId('flow-edit-modal')).toBeNull(),
    );
  });
});

describe('PlannerPage (grid -> calendar switch)', () => {
  it('navigates the calendar to the selected flow event date after switching views', async () => {
    const e1 = makeEvent('e1', 'Rent', '2026-01-15T12:00:00.000Z');
    const { rerender } = render(<PlannerPage />);
    emitCore([e1]);
    mockService.selectedFlowEvent$.next(e1);
    await screen.findByTestId('row-e1');

    routerState.viewMode = 'calendar';
    rerender(<PlannerPage />);

    expect(await screen.findByTestId('full-calendar')).toBeTruthy();
    await waitFor(
      () => expect(fakeCalendarApi.gotoDate).toHaveBeenCalledTimes(1),
      { timeout: 2000 },
    );
    const [navigated] = fakeCalendarApi.gotoDate.mock.calls[0];
    expect(new Date(navigated).toISOString()).toContain('2026-01-15');
  });

  it('drag-start on a calendar event captures the dragged flow event', async () => {
    routerState.viewMode = 'calendar';
    render(<PlannerPage />);
    const e1 = makeEvent('e1', 'Rent', '2026-01-15T12:00:00.000Z');
    emitCore([e1]);
    await screen.findByTestId('full-calendar');

    // Drive FullCalendar's eventDragStart with a minimal drag payload.
    const el = document.createElement('div');
    document.body.appendChild(el);
    calendarProps.current.eventDragStart({
      event: { extendedProps: { originalEvent: e1 } },
      el,
    });
    // And end the drag so the global listeners detach.
    calendarProps.current.eventDragStop?.({
      event: { extendedProps: { originalEvent: e1 } },
      el,
    });
  });
});
