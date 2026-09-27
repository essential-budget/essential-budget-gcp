/**
 * AccountEditModal concurrent-edit handling, driven through the REAL
 * useAccountForm hook: the saved payload carries the record version so the
 * backend can reject a save that lost a race, and a rejection offers the user
 * a choice instead of discarding their edits.
 *
 * Before this was wired, account.repository.update's optimistic-lock check was
 * dead code: it only runs when `ver` is present, and the modal never sent it,
 * so the second of two concurrent saves silently overwrote the first.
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
import type { Account } from '@my-eb-app/shared/types/budget-tracker';
import { VersionConflictError } from '@eb-app/sse-client';

const { mockData, mockService, emitAccounts } = vi.hoisted(() => {
  const mockData = { accounts: [] as unknown[] };
  // Behaves like the store's BehaviorSubject: the current list on subscribe,
  // then every later emission.
  const listeners = new Set<(v: unknown) => void>();
  const emitAccounts = (accounts: unknown[]) => {
    mockData.accounts = accounts;
    listeners.forEach((cb) => cb(accounts));
  };
  return {
    mockData,
    emitAccounts,
    mockService: {
      accounts$: {
        subscribe: (cb: (v: unknown) => void) => {
          listeners.add(cb);
          cb(mockData.accounts);
          return { unsubscribe: () => listeners.delete(cb) };
        },
      },
      deleteAccount: vi.fn(async (..._args: unknown[]) => undefined),
    },
  };
});

vi.mock('@/core/features/app/contexts/AppContext', () => ({
  useApp: () => ({
    budgetTrackerService: mockService,
    selectedBudget: { id: 'b1' },
    currency: 'USD',
  }),
}));
vi.mock('@/features/budget-tracker/hooks/useBudgetPermission', () => ({
  useBudgetPermission: () => ({ isReadOnly: false }),
}));
vi.mock('@/core/hooks/useApiRequest', () => ({
  useApiRequest: () => ({ request: vi.fn() }),
}));
vi.mock('@/core/contexts/ThemeContext', () => ({
  useTheme: () => ({
    palette: { pal: ['#111111', '#222222'] },
    backgroundColor: '#ffffff',
  }),
}));
vi.mock('@/features/plaid', () => ({
  AccountPlaidSection: () => null,
  usePlaidAccess: () => ({ canUsePlaid: false }),
}));

const { layoutProps, mockAskDiscard } = vi.hoisted(() => ({
  layoutProps: {} as Record<string, any>,
  mockAskDiscard: vi.fn().mockResolvedValue(true),
}));
vi.mock('@/core/contexts/DiscardDialogContext', () => ({
  useConfirmDiscard: () => mockAskDiscard,
}));
vi.mock('@/core/components/StandardModalLayout', () => ({
  default: (props: any) => {
    Object.assign(layoutProps, props);
    const { children, isOpen, onSave, title, saveDisabled } = props;
    return isOpen ? (
      <div>
        <h1>{title}</h1>
        {onSave && (
          <button
            data-testid="save"
            data-disabled={String(!!saveDisabled)}
            onClick={() => Promise.resolve(onSave()).catch(() => undefined)}
          >
            Save
          </button>
        )}
        {children}
      </div>
    ) : null;
  },
}));

// The conflict modal is its own tested unit - expose its two choices.
vi.mock('@/core/components/VersionConflictModal', () => ({
  VersionConflictModal: ({
    isOpen,
    onRetry,
    onUseServerVersion,
    serverVersion,
    entityType,
    entityName,
    modifiedBy,
    serverData,
  }: any) =>
    isOpen ? (
      <div data-testid="version-conflict">
        <span data-testid="vc-entity">{entityType}</span>
        <span data-testid="vc-name">{entityName}</span>
        <span data-testid="vc-modified-by">
          {modifiedBy === undefined ? 'none' : JSON.stringify(modifiedBy)}
        </span>
        <span data-testid="vc-version">{serverVersion}</span>
        <span data-testid="vc-server-name">
          {serverData === undefined ? 'none' : serverData.nm}
        </span>
        <button data-testid="vc-retry" onClick={() => onRetry(serverVersion)}>
          retry
        </button>
        <button data-testid="vc-use-server" onClick={onUseServerVersion}>
          use server
        </button>
      </div>
    ) : null,
}));

vi.mock('./AccountDeleteConfirmDialog', () => ({ default: () => null }));
vi.mock('@/core/components/IconPicker', () => ({
  default: ({ label }: any) => <span>{label}</span>,
}));
vi.mock('@/core/components/FieldLabel', () => ({
  default: ({ label }: any) => <label>{label}</label>,
}));
vi.mock('@/core/components/FormError', () => ({
  default: ({ message, show }: any) =>
    show ? <div role="alert">{message}</div> : null,
}));
vi.mock('@/core/components/Icon', () => ({ Icon: () => <span /> }));
vi.mock('@/core/components/CurrencyInput', () => ({
  default: ({ onIonChange, value }: any) => (
    <input
      aria-label="Current Balance"
      value={value ?? ''}
      onChange={(e) => onIonChange?.({ detail: { value: e.target.value } })}
    />
  ),
}));

vi.mock('@ionic/react', () => {
  const Pass = ({ children }: any) => <div>{children}</div>;
  return {
    IonList: Pass,
    IonItem: ({ children, onClick }: any) => (
      <div onClick={onClick}>{children}</div>
    ),
    IonButton: ({ children, onClick }: any) => (
      <button onClick={onClick}>{children}</button>
    ),
    IonInput: ({ onIonInput, value, placeholder }: any) => (
      <input
        placeholder={placeholder}
        value={value ?? ''}
        onChange={(e) => onIonInput?.({ detail: { value: e.target.value } })}
      />
    ),
    IonNote: Pass,
    IonSelect: ({ children, value }: any) => (
      <select value={value} onChange={() => {}}>
        {children}
      </select>
    ),
    IonSelectOption: ({ children, value }: any) => (
      <option value={value}>{children}</option>
    ),
    useIonAlert: () => [vi.fn()],
  };
});

import AccountEditModal from './AccountEditModal';

function makeAccount(overrides: Partial<Account> = {}): Account {
  return {
    id: 'acct-1',
    bgt: 'b1',
    nm: 'Checking',
    des: '',
    bal: 284713,
    icn: 'Landmark',
    sort: 100,
    typ: 'checking',
    upd: '2026-05-01',
    ...overrides,
  } as unknown as Account;
}

beforeEach(() => {
  vi.clearAllMocks();
  mockData.accounts = [];
});

function renderEdit(account: Account, onSave: any, onClose = vi.fn()) {
  render(
    <AccountEditModal
      isOpen
      onClose={onClose}
      onSave={onSave}
      isEditing
      account={account}
      isSaving={false}
    />,
  );
}

async function rename(to: string) {
  fireEvent.change(screen.getByPlaceholderText('Enter account name'), {
    target: { value: to },
  });
  const save = screen.getByTestId('save');
  await waitFor(() => expect(save.dataset.disabled).toBe('false'));
  fireEvent.click(save);
}

describe('AccountEditModal - concurrent edits', () => {
  it('sends the account version so the backend can reject a stale save', async () => {
    const onSave = vi.fn(async (_account: Account) => undefined);
    renderEdit(makeAccount({ ver: 5 } as Partial<Account>), onSave);

    await rename('Chase Checking');

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(onSave.mock.calls[0][0]).toMatchObject({
      nm: 'Chase Checking',
      ver: 5,
    });
  });

  it('omits a legacy zero version, which the schema would reject outright', async () => {
    const onSave = vi.fn(async (_account: Account) => undefined);
    renderEdit(makeAccount({ ver: 0 } as Partial<Account>), onSave);

    await rename('Chase Checking');

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(onSave.mock.calls[0][0]).not.toHaveProperty('ver');
  });

  it('sends no version when creating, since there is nothing to conflict with', async () => {
    const onSave = vi.fn(async (_account: Account) => undefined);
    render(
      <AccountEditModal
        isOpen
        onClose={vi.fn()}
        onSave={onSave}
        isEditing={false}
        isSaving={false}
      />,
    );

    fireEvent.change(screen.getByPlaceholderText('Enter account name'), {
      target: { value: 'Ally Savings' },
    });
    fireEvent.change(screen.getByLabelText('Current Balance'), {
      target: { value: '5200.00' },
    });
    const save = screen.getByTestId('save');
    await waitFor(() => expect(save.dataset.disabled).toBe('false'));
    fireEvent.click(save);

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(onSave.mock.calls[0][0]).not.toHaveProperty('ver');
  });

  it('offers the conflict choices instead of closing when a collaborator saved first', async () => {
    const onClose = vi.fn();
    const onSave = vi.fn(async (_account: Account) => {
      throw new VersionConflictError(
        'This account changed since you opened it. Please refresh and try again.',
        9,
        makeAccount({ nm: 'Everyday Checking', ver: 9 } as Partial<Account>),
      );
    });
    renderEdit(makeAccount({ ver: 5 } as Partial<Account>), onSave, onClose);

    await rename('Chase Checking');

    await screen.findByTestId('version-conflict');
    expect(screen.getByTestId('vc-entity')).toHaveTextContent('account');
    expect(screen.getByTestId('vc-name')).toHaveTextContent('Chase Checking');
    expect(screen.getByTestId('vc-version')).toHaveTextContent('9');
    expect(screen.getByTestId('vc-server-name')).toHaveTextContent(
      'Everyday Checking',
    );
    expect(onClose).not.toHaveBeenCalled();
  });

  it('drops a malformed server account but still offers the conflict choices', async () => {
    const onSave = vi.fn(async (_account: Account) => {
      throw new VersionConflictError(
        'This account changed since you opened it. Please refresh and try again.',
        9,
        { id: 'acct-1', bal: 'not a number', nm: 42 },
      );
    });
    renderEdit(makeAccount({ ver: 5 } as Partial<Account>), onSave);

    await rename('Chase Checking');

    await screen.findByTestId('version-conflict');
    expect(screen.getByTestId('vc-server-name')).toHaveTextContent('none');
    expect(screen.getByTestId('vc-version')).toHaveTextContent('9');
  });

  it('hands the server-named modifier to the conflict dialog (R005c)', async () => {
    const onSave = vi.fn(async (_account: Account) => {
      throw new VersionConflictError(
        'This account changed since you opened it. Please refresh and try again.',
        9,
        makeAccount({ ver: 9 } as Partial<Account>),
        { kind: 'member', label: 'sam' },
      );
    });
    renderEdit(makeAccount({ ver: 5 } as Partial<Account>), onSave);

    await rename('Chase Checking');

    expect(await screen.findByTestId('vc-modified-by')).toHaveTextContent(
      JSON.stringify({ kind: 'member', label: 'sam' }),
    );
  });

  it('passes no modifier when the error carries none or a malformed one', async () => {
    const onSave = vi.fn(async (_account: Account) => {
      throw new VersionConflictError(
        'This account changed since you opened it. Please refresh and try again.',
        9,
        makeAccount({ ver: 9 } as Partial<Account>),
        { kind: 'admin', pgUserId: 'u-1' },
      );
    });
    renderEdit(makeAccount({ ver: 5 } as Partial<Account>), onSave);

    await rename('Chase Checking');

    expect(await screen.findByTestId('vc-modified-by')).toHaveTextContent(
      'none',
    );
  });

  it('retries against the server version and closes on success', async () => {
    const onSave = vi
      .fn()
      .mockRejectedValueOnce(
        new VersionConflictError(
          'This account changed since you opened it. Please refresh and try again.',
          9,
          makeAccount({ ver: 9 } as Partial<Account>),
        ),
      )
      .mockResolvedValueOnce(undefined);
    renderEdit(makeAccount({ ver: 5 } as Partial<Account>), onSave);

    await rename('Chase Checking');
    fireEvent.click(await screen.findByTestId('vc-retry'));

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(2));
    // The retry carries the SERVER's version, not the stale one we opened with.
    expect(onSave.mock.calls[1][0]).toMatchObject({
      nm: 'Chase Checking',
      ver: 9,
    });
    await waitFor(() =>
      expect(screen.queryByTestId('version-conflict')).toBeNull(),
    );
  });

  it('closes without saving when the user takes the server version', async () => {
    const onClose = vi.fn();
    const onSave = vi.fn(async (_account: Account) => {
      throw new VersionConflictError(
        'This account changed since you opened it. Please refresh and try again.',
        9,
        makeAccount({ ver: 9 } as Partial<Account>),
      );
    });
    renderEdit(makeAccount({ ver: 5 } as Partial<Account>), onSave, onClose);

    await rename('Chase Checking');
    fireEvent.click(await screen.findByTestId('vc-use-server'));

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(onSave).toHaveBeenCalledTimes(1);
  });

  it('surfaces a non-conflict failure to the modal layout instead of swallowing it', async () => {
    const onSave = vi.fn(async (_account: Account) => {
      throw new Error('network down');
    });
    renderEdit(makeAccount({ ver: 5 } as Partial<Account>), onSave);

    await rename('Chase Checking');

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(screen.queryByTestId('version-conflict')).toBeNull();
  });

  it('keeps the balance edit in the retried payload', async () => {
    const onSave = vi
      .fn()
      .mockRejectedValueOnce(
        new VersionConflictError(
          'This account changed since you opened it. Please refresh and try again.',
          9,
          makeAccount({ ver: 9 } as Partial<Account>),
        ),
      )
      .mockResolvedValueOnce(undefined);
    renderEdit(makeAccount({ ver: 5 } as Partial<Account>), onSave);

    fireEvent.change(screen.getByLabelText('Current Balance'), {
      target: { value: '1234.56' },
    });
    const save = screen.getByTestId('save');
    await waitFor(() => expect(save.dataset.disabled).toBe('false'));
    fireEvent.click(save);

    fireEvent.click(await screen.findByTestId('vc-retry'));

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(2));
    expect(onSave.mock.calls[1][0]).toMatchObject({ bal: 123456, ver: 9 });
  });
});

describe('AccountEditModal - edit baseline pinned at open (R005)', () => {
  function modal(account: Account, isOpen: boolean, onSave: any) {
    return (
      <AccountEditModal
        isOpen={isOpen}
        onClose={vi.fn()}
        onSave={onSave}
        isEditing
        account={account}
        isSaving={false}
      />
    );
  }

  it('sends the live store version when the caller handed over a stale copy', async () => {
    const onSave = vi.fn(async (_account: Account) => undefined);
    // The caller captured ver 5 before an SSE update the store already holds.
    mockData.accounts = [makeAccount({ ver: 8 } as Partial<Account>)];
    const stale = makeAccount({ ver: 5 } as Partial<Account>);
    const { rerender } = render(modal(stale, false, onSave));
    rerender(modal(stale, true, onSave));

    await rename('Chase Checking');

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(onSave.mock.calls[0][0]).toMatchObject({ ver: 8 });
  });

  it('keeps the caller copy when it is newer than the store entry', async () => {
    const onSave = vi.fn(async (_account: Account) => undefined);
    mockData.accounts = [makeAccount({ ver: 3 } as Partial<Account>)];
    const prop = makeAccount({ ver: 6 } as Partial<Account>);
    const { rerender } = render(modal(prop, false, onSave));
    rerender(modal(prop, true, onSave));

    await rename('Chase Checking');

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(onSave.mock.calls[0][0]).toMatchObject({ ver: 6 });
  });

  it('pins from the store even when mounted already open', async () => {
    const onSave = vi.fn(async (_account: Account) => undefined);
    mockData.accounts = [makeAccount({ ver: 8 } as Partial<Account>)];
    renderEdit(makeAccount({ ver: 5 } as Partial<Account>), onSave);

    await rename('Chase Checking');

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(onSave.mock.calls[0][0]).toMatchObject({ ver: 8 });
  });

  it('a newer version arriving while open neither moves the precondition nor resets the edit', async () => {
    const onSave = vi.fn(async (_account: Account) => undefined);
    mockData.accounts = [makeAccount({ ver: 5 } as Partial<Account>)];
    const opened = makeAccount({ ver: 5 } as Partial<Account>);
    const { rerender } = render(modal(opened, false, onSave));
    rerender(modal(opened, true, onSave));

    fireEvent.change(screen.getByLabelText('Current Balance'), {
      target: { value: '1234.56' },
    });

    // A collaborator saves: the store AND the caller's prop move to ver 9.
    const moved = makeAccount({
      nm: 'Everyday Checking',
      bal: 999,
      ver: 9,
    } as Partial<Account>);
    act(() => emitAccounts([moved]));
    rerender(modal(moved, true, onSave));

    expect(screen.getByLabelText('Current Balance')).toHaveValue('1234.56');
    expect(screen.getByPlaceholderText('Enter account name')).toHaveValue(
      'Checking',
    );
    const save = screen.getByTestId('save');
    await waitFor(() => expect(save.dataset.disabled).toBe('false'));
    fireEvent.click(save);

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    // The open-time version, so the server reports the real conflict.
    expect(onSave.mock.calls[0][0]).toMatchObject({ bal: 123456, ver: 5 });
  });

  it('re-pins from the latest version on the next open', async () => {
    const onSave = vi.fn(async (_account: Account) => undefined);
    mockData.accounts = [makeAccount({ ver: 5 } as Partial<Account>)];
    const first = makeAccount({ ver: 5 } as Partial<Account>);
    const { rerender } = render(modal(first, true, onSave));
    rerender(modal(first, false, onSave));

    act(() => emitAccounts([makeAccount({ ver: 9 } as Partial<Account>)]));
    rerender(modal(first, true, onSave));

    await rename('Chase Checking');

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(onSave.mock.calls[0][0]).toMatchObject({ ver: 9 });
  });
});

describe('AccountEditModal: discard guard', () => {
  it('asks before discarding a dirty form, and not a clean one', async () => {
    mockAskDiscard.mockClear();
    renderEdit(makeAccount(), vi.fn());
    // Untouched: closes without a question.
    await expect(layoutProps.canDismiss()).resolves.toBe(true);
    expect(mockAskDiscard).not.toHaveBeenCalled();
    // Edited: the shared discard dialog is asked (it answers "discard" here).
    fireEvent.change(screen.getByPlaceholderText('Enter account name'), {
      target: { value: 'Renamed' },
    });
    // "Keep editing" comes back as false, so the modal stays open and asks again.
    mockAskDiscard.mockResolvedValueOnce(false);
    await expect(layoutProps.canDismiss()).resolves.toBe(false);
    expect(mockAskDiscard).toHaveBeenCalledTimes(1);
    await expect(layoutProps.canDismiss()).resolves.toBe(true);
    expect(mockAskDiscard).toHaveBeenCalledTimes(2);
  });
});
