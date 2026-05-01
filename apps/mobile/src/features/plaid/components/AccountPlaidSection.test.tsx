import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const {
  mockFetchWithAuth,
  mockUsePlaidBalances,
  mockUsePlaidAccounts,
  mockToastPresent,
} = vi.hoisted(() => ({
  mockFetchWithAuth: vi.fn(),
  mockUsePlaidBalances: vi.fn(),
  mockUsePlaidAccounts: vi.fn(),
  mockToastPresent: vi.fn(),
}));

vi.mock('@/services/api/fetchWithAuth', () => ({
  fetchWithAuth: mockFetchWithAuth,
}));

vi.mock('../hooks', () => ({
  usePlaidBalances: () => mockUsePlaidBalances(),
  usePlaidAccounts: () => mockUsePlaidAccounts(),
}));

vi.mock('@/core/hooks/useAppToast', () => ({
  useAppToast: () => ({ present: mockToastPresent }),
}));

vi.mock('@/core/components/FieldLabel', () => ({
  default: ({ label }: any) => <span>{label}</span>,
}));

vi.mock('@/core/components/Icon', () => ({
  Icon: ({ ionIcon }: any) => (
    <span data-testid="icon" data-ionicon={String(ionIcon)} />
  ),
}));

vi.mock('@/core/components/StandardModalLayout', () => ({
  default: ({ children, isOpen, title }: any) =>
    isOpen ? (
      <div role="dialog" aria-label={title}>
        {children}
      </div>
    ) : null,
}));

vi.mock('@ionic/react', () => ({
  IonButton: ({ children, onClick, disabled }: any) => (
    <button onClick={onClick} disabled={disabled}>
      {children}
    </button>
  ),
  IonContent: ({ children }: any) => <div>{children}</div>,
  IonText: ({ children }: any) => <span>{children}</span>,
  IonSpinner: () => <span data-testid="spinner" />,
  IonIcon: () => <span data-testid="ion-icon" />,
  IonItem: ({ children }: any) => <div>{children}</div>,
}));

vi.mock('ionicons/icons', () => ({
  unlinkOutline: 'unlink-outline',
}));

import { AccountPlaidSection } from './AccountPlaidSection';

const buildBalances = (linked: boolean) => {
  const balancesByBudgetAccount = new Map();
  if (linked) {
    balancesByBudgetAccount.set('budget-acct-1', {
      accountId: 'plaid-acct-99',
      current: 100000,
      lastUpdated: '2026-04-30T00:00:00Z',
    });
  }
  return {
    balancesByBudgetAccount,
    refresh: vi.fn(),
  };
};

describe('AccountPlaidSection — unlink confirmation flow', () => {
  beforeEach(() => {
    mockFetchWithAuth.mockReset();
    mockUsePlaidBalances.mockReset();
    mockUsePlaidAccounts.mockReset();
    mockToastPresent.mockReset();
    mockUsePlaidAccounts.mockReturnValue({ refresh: vi.fn() });
  });

  it('does not call the unlink API immediately when the Unlink button is clicked', () => {
    mockUsePlaidBalances.mockReturnValue(buildBalances(true));

    render(
      <AccountPlaidSection
        accountId="budget-acct-1"
        accountName="Checking"
        reconciledBalance={0}
        currency="USD"
        onBalanceUpdate={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByText('Unlink'));

    expect(mockFetchWithAuth).not.toHaveBeenCalled();
  });

  it('opens the confirmation dialog when the Unlink button is clicked', () => {
    mockUsePlaidBalances.mockReturnValue(buildBalances(true));

    render(
      <AccountPlaidSection
        accountId="budget-acct-1"
        accountName="Checking"
        reconciledBalance={0}
        currency="USD"
        onBalanceUpdate={vi.fn()}
      />,
    );

    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(screen.getByText('Unlink'));
    expect(
      screen.getByRole('dialog', { name: 'Unlink Bank Connection' }),
    ).toBeInTheDocument();
  });

  it('calls the unlink API only after the user confirms in the dialog', () => {
    mockUsePlaidBalances.mockReturnValue(buildBalances(true));
    // Pending forever so no post-resolution state updates leak after the assertion.
    mockFetchWithAuth.mockReturnValue(new Promise(() => {}));

    render(
      <AccountPlaidSection
        accountId="budget-acct-1"
        accountName="Checking"
        reconciledBalance={0}
        currency="USD"
        onBalanceUpdate={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByText('Unlink'));
    fireEvent.click(screen.getByText('Unlink Account'));

    expect(mockFetchWithAuth).toHaveBeenCalledTimes(1);
    expect(mockFetchWithAuth).toHaveBeenCalledWith(
      '/api/plaid/accounts/plaid-acct-99/link',
      expect.objectContaining({ method: 'DELETE' }),
    );
  });

  it('renders nothing when the account is not linked', () => {
    mockUsePlaidBalances.mockReturnValue(buildBalances(false));

    const { container } = render(
      <AccountPlaidSection
        accountId="budget-acct-1"
        accountName="Checking"
        reconciledBalance={0}
        currency="USD"
        onBalanceUpdate={vi.fn()}
      />,
    );

    expect(container.firstChild).toBeNull();
  });

  it('closes the confirmation dialog and shows a success toast after a successful unlink', async () => {
    mockUsePlaidBalances.mockReturnValue(buildBalances(true));
    mockFetchWithAuth.mockResolvedValue({
      ok: true,
      json: async () => ({}),
    });

    render(
      <AccountPlaidSection
        accountId="budget-acct-1"
        accountName="Checking"
        reconciledBalance={0}
        currency="USD"
        onBalanceUpdate={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByText('Unlink'));
    expect(
      screen.queryByRole('dialog', { name: 'Unlink Bank Connection' }),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByText('Unlink Account'));

    await waitFor(() => {
      expect(
        screen.queryByRole('dialog', { name: 'Unlink Bank Connection' }),
      ).toBeNull();
    });
    expect(mockToastPresent).toHaveBeenCalledWith(
      expect.objectContaining({ color: 'success' }),
    );
  });

  it('keeps the confirmation dialog open and shows a danger toast when the unlink API fails', async () => {
    // Suppress the expected console.error from the catch branch — failure is what we're asserting.
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    mockUsePlaidBalances.mockReturnValue(buildBalances(true));
    mockFetchWithAuth.mockResolvedValue({
      ok: false,
      json: async () => ({ message: 'Bank connection error' }),
    });

    render(
      <AccountPlaidSection
        accountId="budget-acct-1"
        accountName="Checking"
        reconciledBalance={0}
        currency="USD"
        onBalanceUpdate={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByText('Unlink'));
    fireEvent.click(screen.getByText('Unlink Account'));

    await waitFor(() => {
      expect(mockToastPresent).toHaveBeenCalledWith(
        expect.objectContaining({
          color: 'danger',
          message: 'Bank connection error',
        }),
      );
    });
    expect(
      screen.queryByRole('dialog', { name: 'Unlink Bank Connection' }),
    ).toBeInTheDocument();

    errorSpy.mockRestore();
  });
});
