/**
 * The replacement-account picker (defect D-016).
 *
 * The backend has always accepted a `replacementAccountId` and behaves very
 * differently with and without it: given one, every flow on the account is
 * re-pointed; given none, every flow on the account, its schedules and its
 * history are DELETED (`account.repository.delete`). No control ever produced
 * the value, so the destructive branch was the only one a user could reach.
 *
 * These tests pin the choice reaching `onConfirm`, because that single
 * argument is the whole difference between keeping and losing the flows.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { of, throwError } from 'rxjs';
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

const mockBudgetTrackerService: {
  flows$: unknown;
  accounts$: unknown;
} = {
  flows$: of<Flow[]>([]),
  accounts$: of<Account[]>([]),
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

vi.mock('@/core/components/FieldLabel', () => ({
  __esModule: true,
  default: ({ label }: any) => <span>{label}</span>,
}));

// IonSelect as a native <select>, so a choice can be made by its option text
// and read back through the accessible name.
vi.mock('@ionic/react', async () => {
  const actual = await vi.importActual<Record<string, unknown>>('@ionic/react');
  return {
    ...actual,
    IonButton: ({ children, onClick, disabled }: any) => (
      <button onClick={onClick} disabled={disabled}>
        {children}
      </button>
    ),
    IonItem: ({ children }: any) => <div>{children}</div>,
    IonSelect: ({
      children,
      value,
      onIonChange,
      disabled,
      'aria-label': ariaLabel,
    }: any) => (
      <select
        aria-label={ariaLabel}
        value={value}
        disabled={disabled}
        onChange={(e) => onIonChange?.({ detail: { value: e.target.value } })}
      >
        {children}
      </select>
    ),
    IonSelectOption: ({ children, value }: any) => (
      <option value={value}>{children}</option>
    ),
  };
});

import AccountDeleteConfirmDialog from './AccountDeleteConfirmDialog';

const doomed = {
  id: 'acc-1',
  bgt: 'budget-1',
  nm: 'Checking',
  bal: 10000,
  typ: 'checking',
  sort: 1,
  upd: '2026-05-01',
} as Account;

const savings = { ...doomed, id: 'acc-2', nm: 'Savings' } as Account;
const spending = { ...doomed, id: 'acc-3', nm: 'Spending' } as Account;

function makeFlow(id: string, act: string): Flow {
  return {
    id,
    bgt: 'budget-1',
    nm: `Flow ${id}`,
    act,
    cat: 'cat-1',
    auto: false,
    upd: '2026-05-01',
  } as Flow;
}

function renderDialog(onConfirm = vi.fn()) {
  render(
    <AccountDeleteConfirmDialog
      isOpen
      onClose={vi.fn()}
      onConfirm={onConfirm}
      account={doomed}
    />,
  );
  return onConfirm;
}

/** The delete button, once the impact analysis has resolved. */
const deleteButton = () =>
  screen.getByRole('button', { name: /Delete Account/ });

/** The "what happens to those flows" select, once the analysis has resolved. */
const choice = () =>
  screen.getByRole('combobox', { name: 'What happens to those flows' });

const findChoice = () =>
  screen.findByRole('combobox', { name: 'What happens to those flows' });

const optionLabels = () =>
  Array.from(choice().querySelectorAll('option')).map((o) => o.textContent);

beforeEach(() => {
  vi.clearAllMocks();
  mockBudgetTrackerService.flows$ = of<Flow[]>([makeFlow('f1', 'acc-1')]);
  mockBudgetTrackerService.accounts$ = of<Account[]>([
    doomed,
    savings,
    spending,
  ]);
});

describe('replacement-account picker (D-016)', () => {
  it('offers every OTHER account, and never the one being deleted', async () => {
    renderDialog();

    await findChoice();
    expect(optionLabels()).toEqual([
      'Move them to Savings',
      'Move them to Spending',
      'Delete them too',
    ]);
    // Never an option to move the flows onto the account being deleted.
    expect(optionLabels()).not.toContain('Move them to Checking');
  });

  it('defaults to MOVING the flows, because that is the recoverable choice', async () => {
    const onConfirm = renderDialog();

    expect(await findChoice()).toHaveValue('acc-2');
    fireEvent.click(deleteButton());
    expect(onConfirm).toHaveBeenCalledWith('acc-2');
  });

  it('passes the account the user picked', async () => {
    const onConfirm = renderDialog();

    fireEvent.change(await findChoice(), { target: { value: 'acc-3' } });
    fireEvent.click(deleteButton());

    expect(onConfirm).toHaveBeenCalledWith('acc-3');
  });

  it('passes undefined when the user chooses to delete the flows', async () => {
    // undefined is what makes the backend take the destructive branch, so the
    // absence of an argument has to be as deliberate as its presence.
    const onConfirm = renderDialog();

    fireEvent.change(await findChoice(), { target: { value: '__delete__' } });
    fireEvent.click(deleteButton());

    expect(onConfirm).toHaveBeenCalledWith(undefined);
  });

  it('warns the delete is permanent only when the flows are being deleted', async () => {
    renderDialog();

    fireEvent.change(await findChoice(), { target: { value: '__delete__' } });
    expect(screen.getByText(/cannot be undone/i)).toBeInTheDocument();

    fireEvent.change(choice(), { target: { value: 'acc-2' } });
    await waitFor(() =>
      expect(screen.queryByText(/cannot be undone/i)).toBeNull(),
    );
    expect(screen.getByText(/are kept/i)).toBeInTheDocument();
  });

  it('does not offer a choice when no flows are affected', async () => {
    mockBudgetTrackerService.flows$ = of<Flow[]>([makeFlow('f1', 'other-acc')]);
    const onConfirm = renderDialog();

    expect(await screen.findByText(/cannot be undone/i)).toBeInTheDocument();
    expect(screen.queryByRole('combobox')).toBeNull();

    fireEvent.click(deleteButton());
    expect(onConfirm).toHaveBeenCalledWith(undefined);
  });

  it('does not offer a choice when this is the only account', async () => {
    // Nowhere to move them to; the flows can only go with the account.
    mockBudgetTrackerService.accounts$ = of<Account[]>([doomed]);
    const onConfirm = renderDialog();

    expect(await screen.findByText(/cannot be undone/i)).toBeInTheDocument();
    expect(screen.queryByRole('combobox')).toBeNull();

    fireEvent.click(deleteButton());
    expect(onConfirm).toHaveBeenCalledWith(undefined);
  });

  it('degrades to the delete-only dialog when the account list fails', async () => {
    // The flow COUNT is safety-critical and fails closed elsewhere. The
    // replacement list is an affordance: losing it must not block the delete.
    mockBudgetTrackerService.accounts$ = throwError(() => new Error('offline'));
    const onConfirm = renderDialog();

    expect(await screen.findByText(/cannot be undone/i)).toBeInTheDocument();
    expect(screen.queryByRole('combobox')).toBeNull();

    fireEvent.click(deleteButton());
    expect(onConfirm).toHaveBeenCalledWith(undefined);
  });
});
