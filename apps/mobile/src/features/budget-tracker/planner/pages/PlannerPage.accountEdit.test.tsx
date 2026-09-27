/**
 * Planner header balance edit (R005a/b): editing an account from the planner's
 * account-balance header must send the account's CURRENT version, and a save
 * that loses a race must keep the editor open with the user's edits.
 *
 * The root cause this locks: DataGrid keeps the FIRST headerComponentParams
 * until the column structure (key, field, headerName) changes, and the header
 * text is the account name plus its balance. A resolve bumps the account's
 * version, and once the balance settles back to the same number, the columns
 * do not change, so a double-click handler that closed over the old `accounts`
 * opened the editor with the old version and every save was rejected.
 *
 * Real PlannerPage, real PlannerGrid column builder and the REAL
 * AccountEditModal (its props are recorded on the way through). The DataGrid
 * stub freezes columns exactly like the real grid's stabilization
 * (DataGrid.tsx), which is the seam that caused the bug.
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  render,
  screen,
  fireEvent,
  waitFor,
  act,
} from '@testing-library/react';
import { BehaviorSubject } from 'rxjs';
import { VersionConflictError } from '@eb-app/sse-client';
import type {
  Account,
  FlowEvent,
  GridFlowEvent,
} from '@my-eb-app/shared/types/budget-tracker';

const { mockService, mockRequestOrThrow, permissionState, modalProps } =
  vi.hoisted(() => ({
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
      getCurrentUserId: vi.fn(() => 'user-1'),
      // Stands in for the PUT: one call is one request.
      saveAccount: vi.fn(async (..._args: unknown[]) => undefined),
      deleteAccount: vi.fn(),
    },
    // Mirrors useApiRequest's throw mode: runs the mutation, rethrows, and
    // always settles.
    mockRequestOrThrow: vi.fn(
      async (fn: (o: object) => unknown, options: any) => {
        try {
          return await fn({ correlationId: 'corr-1' });
        } finally {
          options?.onSettled?.();
        }
      },
    ),
    permissionState: { canEditContent: true },
    modalProps: { current: null as any },
  }));

vi.mock('react-router-dom', () => ({
  useParams: () => ({ budgetId: 'budget-1', viewMode: 'grid' }),
  useHistory: () => ({ push: vi.fn(), replace: vi.fn() }),
  useLocation: () => ({
    pathname: '/tracker/budget/budget-1/planner/grid',
    search: '',
  }),
}));
// One stable context value, like the real provider's memoized one: the
// modal re-subscribes to accounts$ whenever `selectedBudget` changes identity.
const { appContext } = vi.hoisted(() => ({
  appContext: {
    budgetTrackerService: null as any,
    currency: 'USD',
    canAccessPremiumFeatures: true,
    settings: {},
    refreshSettings: () => undefined,
    selectedBudget: { id: 'budget-1' },
  },
}));
vi.mock('@/core/features/app/contexts/AppContext', () => ({
  useApp: () => {
    appContext.budgetTrackerService = mockService;
    return appContext;
  },
}));
vi.mock('@/features/budget-tracker/hooks/useBudgetPermission', () => ({
  useBudgetPermission: () => ({
    permission: permissionState.canEditContent ? 'owner' : 'view',
    canEditContent: permissionState.canEditContent,
    isReadOnly: !permissionState.canEditContent,
  }),
}));
vi.mock('@/features/plaid', () => ({
  usePlaidAccess: () => ({ canUsePlaid: false }),
  AccountPlaidSection: () => null,
}));
vi.mock('@/core/components/AppHeader/AppHeaderContext', () => ({
  useSetAppHeaderConfig: () => vi.fn(),
}));
vi.mock('@/core/hooks/useApiRequest', () => ({
  useApiRequest: () => ({
    request: vi.fn(async (fn: (o: object) => unknown) => fn({})),
    requestOrThrow: mockRequestOrThrow,
  }),
}));
vi.mock('@/core/hooks/useVisibilityGate', () => ({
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
vi.mock('@/features/budget-tracker/planner/components/PlannerToolbar', () => ({
  default: React.forwardRef(() => <div data-testid="planner-toolbar" />),
}));
vi.mock(
  '@/features/budget-tracker/items-mgmt/components/FlowEditModal',
  () => ({ default: () => null }),
);

// The REAL modal, with its props recorded so a test can see what the page
// handed it (the modal itself also reads the live store).
vi.mock(
  '@/features/budget-tracker/accounts-mgmt/components/AccountEditModal',
  async () => {
    const actual = await vi.importActual<{
      default: React.FC<Record<string, unknown>>;
    }>('@/features/budget-tracker/accounts-mgmt/components/AccountEditModal');
    const Real = actual.default;
    return {
      default: (props: Record<string, unknown>) => {
        modalProps.current = props;
        return <Real {...props} />;
      },
    };
  },
);

// ---- the modal's own collaborators (each separately tested) ----
vi.mock('@/core/contexts/DiscardDialogContext', () => ({
  useConfirmDiscard: () => vi.fn().mockResolvedValue(true),
}));
vi.mock('@/core/components/StandardModalLayout', () => ({
  default: ({ children, isOpen, onSave, title, saveDisabled }: any) =>
    isOpen ? (
      <div data-testid="account-modal">
        <h1>{title}</h1>
        <button
          data-testid="save"
          data-disabled={String(!!saveDisabled)}
          onClick={() => Promise.resolve(onSave?.()).catch(() => undefined)}
        >
          Save
        </button>
        {children}
      </div>
    ) : null,
}));
vi.mock('@/core/components/VersionConflictModal', () => ({
  VersionConflictModal: ({ isOpen, serverVersion }: any) =>
    isOpen ? (
      <div data-testid="version-conflict">server v{serverVersion}</div>
    ) : null,
}));
vi.mock(
  '@/features/budget-tracker/accounts-mgmt/components/AccountDeleteConfirmDialog',
  () => ({ default: () => null }),
);
vi.mock('@/core/components/IconPicker', () => ({ default: () => null }));
vi.mock('@/core/components/FieldLabel', () => ({
  default: ({ label }: any) => <label>{label}</label>,
}));
vi.mock('@/core/components/FormError', () => ({ default: () => null }));
vi.mock('@/core/components/Icon', () => ({ Icon: () => <span /> }));
vi.mock('@/core/components/CurrencyInput', () => ({
  default: React.forwardRef(({ onIonChange, value }: any, _ref) => (
    <input
      aria-label="Current Balance"
      value={value ?? ''}
      onChange={(e) => onIonChange?.({ detail: { value: e.target.value } })}
    />
  )),
}));

// AG Grid seam, frozen exactly like DataGrid's column stabilization: the
// first columns object is kept until a key, field or headerName changes.
vi.mock('@/core/components/DataGrid', async () => {
  const actual = await vi.importActual<Record<string, unknown>>(
    '@/core/components/DataGrid',
  );
  return {
    ...actual,
    DataGrid: ({ columns }: any) => {
      const frozen = React.useRef(columns);
      const prev = frozen.current;
      const structureChanged =
        prev.length !== columns.length ||
        columns.some(
          (col: any, i: number) =>
            col.key !== prev[i]?.key ||
            col.field !== prev[i]?.field ||
            col.headerName !== prev[i]?.headerName,
        );
      if (structureChanged) frozen.current = columns;
      return (
        <div data-testid="data-grid">
          {frozen.current
            .filter((c: any) => c.headerComponent === 'AccountBalanceHeader')
            .map((c: any) => (
              <button
                key={c.key}
                data-testid={`balance-${c.headerComponentParams.accountId}`}
                onClick={() =>
                  c.headerComponentParams.onAccountDoubleClick(
                    c.headerComponentParams.accountId,
                  )
                }
              >
                {c.headerName}
              </button>
            ))}
        </div>
      );
    },
  };
});

vi.mock('@ionic/react', () => {
  const Pass = ({ children }: any) => <div>{children}</div>;
  return {
    IonContent: Pass,
    IonList: Pass,
    IonItem: Pass,
    IonLabel: Pass,
    IonNote: Pass,
    IonPopover: ({ isOpen, children }: any) =>
      isOpen ? <div>{children}</div> : null,
    IonSpinner: () => <div />,
    IonText: Pass,
    IonButton: ({ children, onClick }: any) => (
      <button onClick={onClick}>{children}</button>
    ),
    IonInput: React.forwardRef(
      ({ onIonInput, value, placeholder }: any, _ref) => (
        <input
          placeholder={placeholder}
          value={value ?? ''}
          onChange={(e) => onIonInput?.({ detail: { value: e.target.value } })}
        />
      ),
    ),
    IonSelect: ({ children }: any) => <select>{children}</select>,
    IonSelectOption: ({ children, value }: any) => (
      <option value={value}>{children}</option>
    ),
  };
});

import PlannerPage from './PlannerPage';

function checking(overrides: Partial<Account> = {}): Account {
  return {
    id: 'acc-1',
    bgt: 'budget-1',
    nm: 'Checking',
    des: '',
    bal: 500000,
    icn: 'Landmark',
    sort: 1,
    typ: 'checking',
    upd: '2026-09-01T12:00:00.000Z',
    ...overrides,
  } as Account;
}

function event(): FlowEvent {
  return {
    id: 'e1',
    header: false,
    pos: 1,
    nm: 'Rent',
    displayName: 'Rent',
    amt: 100,
    effAmt: 100,
    sts: 'S',
    dueOn: new Date('2026-10-15T12:00:00.000Z'),
    payOn: new Date('2026-10-15T12:00:00.000Z'),
    schId: 'sch-1',
    sort: 1,
    totals: [{ id: 'acc-1', nm: 'Checking', bal: 500000 }],
    item: {
      id: 'flow-1',
      bgt: 'budget-1',
      nm: 'Rent',
      act: 'acc-1',
      cat: 'cat-1',
      auto: false,
      category: { id: 'cat-1', nm: 'Bills', typ: 'E', sort: 1 },
      account: { id: 'acc-1', nm: 'Checking' },
    },
  } as unknown as FlowEvent;
}

function emitAccounts(accounts: Account[]) {
  act(() => mockService.accounts$.next(accounts));
}

async function renderPlanner(initial: Account) {
  const utils = render(<PlannerPage />);
  act(() => {
    mockService.accounts$.next([initial]);
    mockService.categories$.next([{ id: 'cat-1', nm: 'Bills', typ: 'E' }]);
    mockService.flows$.next([]);
    mockService.selectedBudget$.next({ id: 'budget-1', nm: 'Budget' });
    mockService.plannerEvents$.next([event()]);
  });
  await screen.findByTestId('balance-acc-1');
  return utils;
}

async function saveBalance(value: string) {
  fireEvent.change(await screen.findByLabelText('Current Balance'), {
    target: { value },
  });
  const save = screen.getByTestId('save');
  await waitFor(() => expect(save.dataset.disabled).toBe('false'));
  fireEvent.click(save);
}

beforeEach(() => {
  vi.clearAllMocks();
  permissionState.canEditContent = true;
  modalProps.current = null;
  mockService.saveAccount.mockImplementation(async () => undefined);
  mockService.headerType$ = new BehaviorSubject<unknown>('date');
  mockService.selectedFlowEvent$ = new BehaviorSubject<unknown>(null);
  mockService.accounts$ = new BehaviorSubject<unknown>(null);
  mockService.categories$ = new BehaviorSubject<unknown>(null);
  mockService.flows$ = new BehaviorSubject<unknown>(null);
  mockService.selectedBudget$ = new BehaviorSubject<unknown>(null);
  mockService.plannerEvents$ = new BehaviorSubject<GridFlowEvent[]>([]);
});

describe('PlannerPage - account balance header edit', () => {
  it('opens the editor with the newest version after a same-balance version bump', async () => {
    await renderPlanner(checking({ ver: 4 }));
    // The resolve settled: same balance, newer version. The header text (and
    // so the frozen columns) did not change.
    emitAccounts([checking({ ver: 5 })]);

    fireEvent.click(screen.getByTestId('balance-acc-1'));

    await screen.findByTestId('account-modal');
    expect(modalProps.current.account).toMatchObject({ ver: 5 });

    await saveBalance('6000.00');
    await waitFor(() => expect(mockService.saveAccount).toHaveBeenCalled());
    expect(mockService.saveAccount.mock.calls[0][0]).toMatchObject({
      id: 'acc-1',
      bal: 600000,
      ver: 5,
    });
  });

  it('saves through requestOrThrow and closes only after the save succeeded', async () => {
    await renderPlanner(checking({ ver: 4 }));
    fireEvent.click(screen.getByTestId('balance-acc-1'));
    await saveBalance('6000.00');

    await waitFor(() =>
      expect(screen.queryByTestId('account-modal')).toBeNull(),
    );
    expect(mockRequestOrThrow).toHaveBeenCalledTimes(1);
    expect(mockRequestOrThrow.mock.calls[0][1]).toMatchObject({
      context: 'save account',
      showErrorToast: false,
      awaitSSEConfirmation: true,
    });
    // saveAccount(account, select, opts): the correlation id flows through.
    expect(mockService.saveAccount.mock.calls[0][2]).toEqual({
      correlationId: 'corr-1',
    });
    expect(modalProps.current.isSaving).toBe(false);
  });

  it('keeps the editor open with the edit on a 409 and makes exactly one request', async () => {
    mockService.saveAccount.mockImplementation(async () => {
      throw new VersionConflictError(
        'This account changed since you opened it.',
        9,
        checking({ bal: 450000, ver: 9 }),
      );
    });
    await renderPlanner(checking({ ver: 4 }));
    fireEvent.click(screen.getByTestId('balance-acc-1'));

    await saveBalance('6000.00');

    expect(await screen.findByTestId('version-conflict')).toHaveTextContent(
      'server v9',
    );
    expect(screen.getByTestId('account-modal')).toBeInTheDocument();
    expect(screen.getByLabelText('Current Balance')).toHaveValue('6000.00');
    expect(mockService.saveAccount).toHaveBeenCalledTimes(1);
    expect(modalProps.current.isSaving).toBe(false);
  });

  it('reads edit permission at click time, not when the columns froze', async () => {
    const { rerender } = await renderPlanner(checking({ ver: 4 }));
    permissionState.canEditContent = false;
    rerender(<PlannerPage />);

    fireEvent.click(screen.getByTestId('balance-acc-1'));

    expect(screen.queryByTestId('account-modal')).toBeNull();
  });

  it('ignores a header click for an account no longer in the list', async () => {
    await renderPlanner(checking({ ver: 4 }));
    emitAccounts([checking({ id: 'acc-2', ver: 1 })]);

    fireEvent.click(screen.getByTestId('balance-acc-1'));

    expect(screen.queryByTestId('account-modal')).toBeNull();
  });
});
