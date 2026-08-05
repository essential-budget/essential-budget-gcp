import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { of } from 'rxjs';
import type { Account, Flow } from '@my-eb-app/shared/types/budget-tracker';

vi.mock('firebase/app', () => ({ initializeApp: vi.fn(() => ({})) }));
vi.mock('firebase/auth', () => ({
  getAuth: vi.fn(() => ({})),
  GoogleAuthProvider: class {
    setCustomParameters = vi.fn();
  },
  connectAuthEmulator: vi.fn(),
}));
vi.mock('firebase/storage', () => ({ getStorage: vi.fn(() => ({})) }));

const mockBudgetTrackerService = {
  flows$: of<Flow[]>([]),
};

vi.mock('@/core/features/app/contexts/AppContext', () => ({
  useApp: () => ({ budgetTrackerService: mockBudgetTrackerService }),
}));

vi.mock('@/core/components/StandardModalLayout', () => ({
  __esModule: true,
  default: ({ children, isOpen, title }: any) =>
    isOpen ? (
      <div data-testid="modal-layout">
        <h1>{title}</h1>
        <div>{children}</div>
      </div>
    ) : null,
}));

vi.mock('@/core/components/Icon', () => ({ Icon: () => <span /> }));

// Render IonButton as a native <button> so getByRole('button') resolves it.
vi.mock('@ionic/react', async () => {
  const actual = await vi.importActual<Record<string, unknown>>('@ionic/react');
  return {
    ...actual,
    IonButton: ({ children, onClick, disabled }: any) => (
      <button onClick={onClick} disabled={disabled}>
        {children}
      </button>
    ),
  };
});

import AccountDeleteConfirmDialog from './AccountDeleteConfirmDialog';

const account: Account = {
  id: 'acc-1',
  bgt: 'budget-1',
  nm: 'Checking',
  bal: 10000,
  typ: 'checking',
  sort: 1,
  upd: '2026-05-01',
} as Account;

function makeFlow(id: string, act: string, xfr?: string): Flow {
  return {
    id,
    bgt: 'budget-1',
    nm: `Flow ${id}`,
    act,
    ...(xfr ? { xfr } : {}),
    cat: 'cat-1',
    auto: false,
    sort: 1,
    upd: '2026-05-01',
    sch: [],
  } as unknown as Flow;
}

describe('AccountDeleteConfirmDialog - impact analysis and copy', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockBudgetTrackerService.flows$ = of([]);
  });

  it('counts the flows attached to the account and pluralizes "budget flows"', async () => {
    mockBudgetTrackerService.flows$ = of([
      makeFlow('f1', 'acc-1'),
      makeFlow('f2', 'acc-1'),
      makeFlow('f3', 'other-account'),
    ]);

    render(
      <AccountDeleteConfirmDialog
        isOpen
        onClose={vi.fn()}
        onConfirm={vi.fn()}
        account={account}
      />,
    );

    expect(
      await screen.findByText(/2 budget flows and schedules/i),
    ).toBeTruthy();
    expect(screen.getByText(/Scheduled events for those flows/i)).toBeTruthy();
    expect(
      screen.getByText(/Transaction history for those flows/i),
    ).toBeTruthy();
  });

  // The backend deletes flows whose transfer DESTINATION is this account as
  // well as flows that pay from it, so both have to be counted or the dialog
  // under-reports what the confirm button destroys.
  it('counts transfer flows whose destination is this account', async () => {
    mockBudgetTrackerService.flows$ = of([
      makeFlow('f1', 'acc-1'),
      makeFlow('f2', 'other-account', 'acc-1'),
      makeFlow('f3', 'other-account', 'third-account'),
    ]);

    render(
      <AccountDeleteConfirmDialog
        isOpen
        onClose={vi.fn()}
        onConfirm={vi.fn()}
        account={account}
      />,
    );

    expect(
      await screen.findByText(/2 budget flows and schedules/i),
    ).toBeTruthy();
  });

  it('counts a flow once when it both pays from and transfers to the account', async () => {
    mockBudgetTrackerService.flows$ = of([makeFlow('f1', 'acc-1', 'acc-1')]);

    render(
      <AccountDeleteConfirmDialog
        isOpen
        onClose={vi.fn()}
        onConfirm={vi.fn()}
        account={account}
      />,
    );

    expect(
      await screen.findByText(/1 budget flow and schedules/i),
    ).toBeTruthy();
  });

  it('uses the singular "budget flow" for a single affected flow', async () => {
    mockBudgetTrackerService.flows$ = of([makeFlow('f1', 'acc-1')]);

    render(
      <AccountDeleteConfirmDialog
        isOpen
        onClose={vi.fn()}
        onConfirm={vi.fn()}
        account={account}
      />,
    );

    expect(
      await screen.findByText(/1 budget flow and schedules/i),
    ).toBeTruthy();
  });

  it('confirms the delete and shows the inline deleting state', async () => {
    const onConfirm = vi.fn();
    render(
      <AccountDeleteConfirmDialog
        isOpen
        onClose={vi.fn()}
        onConfirm={onConfirm}
        account={account}
      />,
    );

    const button = await screen.findByRole('button', {
      name: /Delete Account/i,
    });
    fireEvent.click(button);

    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Deleting...')).toBeTruthy();
  });
});
