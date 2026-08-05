/**
 * Deleting a bank-linked account is owner-only, because it detaches the bank
 * link and unlinking is owner-only. The backend enforces it; this keeps a
 * collaborator from being offered a control that can only end in a 403.
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { Account } from '@my-eb-app/shared/types/budget-tracker';

const { mockService, perm } = vi.hoisted(() => {
  // One stable array: emitting a fresh literal each subscribe makes
  // setAccounts change state on every render, and useApp's object identity
  // re-runs the effect, so the component never settles.
  const accounts: unknown[] = [];
  return {
    mockService: {
      accounts$: {
        subscribe: (cb: (v: unknown) => void) => {
          cb(accounts);
          return { unsubscribe() {} };
        },
      },
      deleteAccount: vi.fn(async (..._args: unknown[]) => undefined),
    },
    perm: { value: 'owner' as string },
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
  useBudgetPermission: () => ({
    isReadOnly: perm.value === 'view',
    permission: perm.value,
  }),
}));
vi.mock('@/core/hooks/useApiRequest', () => ({
  useApiRequest: () => ({ request: vi.fn() }),
}));
vi.mock('@/core/contexts/ThemeContext', () => ({
  useTheme: () => ({
    palette: { pal: ['#111111'] },
    backgroundColor: '#ffffff',
  }),
}));
vi.mock('@/features/plaid', () => ({
  AccountPlaidSection: () => null,
  usePlaidAccess: () => ({ canUsePlaid: false }),
}));
vi.mock('@/core/components/StandardModalLayout', () => ({
  default: ({ children, isOpen }: any) =>
    isOpen ? <div>{children}</div> : null,
}));
vi.mock('@/core/components/VersionConflictModal', () => ({
  VersionConflictModal: () => null,
}));
vi.mock('./AccountDeleteConfirmDialog', () => ({ default: () => null }));
vi.mock('@/core/components/IconPicker', () => ({
  default: ({ label }: any) => <span>{label}</span>,
}));
vi.mock('@/core/components/FieldLabel', () => ({
  default: ({ label }: any) => <label>{label}</label>,
}));
vi.mock('@/core/components/FormError', () => ({ default: () => null }));
vi.mock('@/core/components/Icon', () => ({ Icon: () => <span /> }));
vi.mock('@/core/components/CurrencyInput', () => ({
  default: ({ value }: any) => (
    <input aria-label="Current Balance" value={value ?? ''} readOnly />
  ),
}));
vi.mock('@ionic/react', () => {
  const Pass = ({ children }: any) => <div>{children}</div>;
  return {
    IonList: Pass,
    IonItem: Pass,
    IonButton: ({ children, onClick }: any) => (
      <button onClick={onClick}>{children}</button>
    ),
    IonInput: ({ value, placeholder }: any) => (
      <input placeholder={placeholder} value={value ?? ''} readOnly />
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

function makeAccount(over: Partial<Account> = {}): Account {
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
    ...over,
  } as unknown as Account;
}

function renderEdit(account: Account) {
  render(
    <AccountEditModal
      isOpen
      onClose={vi.fn()}
      onSave={vi.fn()}
      isEditing
      account={account}
      isSaving={false}
    />,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  perm.value = 'owner';
});

describe('AccountEditModal - delete guard on bank-linked accounts', () => {
  it('offers Delete Account to the owner of a bank-linked account', () => {
    perm.value = 'owner';
    renderEdit(makeAccount({ plaidAccountId: 'plaid-1' } as Partial<Account>));

    expect(
      screen.getByRole('button', { name: /delete account/i }),
    ).toBeInTheDocument();
  });

  it('withholds Delete Account from an editor on a bank-linked account', () => {
    perm.value = 'edit';
    renderEdit(makeAccount({ plaidAccountId: 'plaid-1' } as Partial<Account>));

    expect(
      screen.queryByRole('button', { name: /delete account/i }),
    ).toBeNull();
  });

  it('still offers Delete Account to an editor when the account has no bank link', () => {
    perm.value = 'edit';
    renderEdit(makeAccount());

    expect(
      screen.getByRole('button', { name: /delete account/i }),
    ).toBeInTheDocument();
  });

  it('withholds Delete Account from a viewer either way', () => {
    perm.value = 'view';
    renderEdit(makeAccount());

    expect(
      screen.queryByRole('button', { name: /delete account/i }),
    ).toBeNull();
  });
});
