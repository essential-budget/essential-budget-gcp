/**
 * The delete-impact count is computed on the device from the flow stream, with
 * a 2 second timeout. It used to fall back to zero, so a slow or errored load
 * rendered "0 budget flows and schedules" immediately before an irreversible
 * delete that still removed every flow on the account.
 *
 * An unknown impact must read as unknown, and must not offer the delete.
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { NEVER, of, throwError } from 'rxjs';
import type { Account } from '@my-eb-app/shared/types/budget-tracker';

// vi.hoisted runs before imports, so the observable is assigned in beforeEach.
const { mockService } = vi.hoisted(() => ({
  mockService: { flows$: null as unknown },
}));

vi.mock('@/core/features/app/contexts/AppContext', () => ({
  useApp: () => ({ budgetTrackerService: mockService }),
}));
vi.mock('@/core/components/StandardModalLayout', () => ({
  default: ({ children, isOpen, title }: any) =>
    isOpen ? (
      <div>
        <h1>{title}</h1>
        {children}
      </div>
    ) : null,
}));
vi.mock('@/core/components/Icon', () => ({ Icon: () => <span /> }));
vi.mock('@ionic/react', () => {
  const Pass = ({ children }: any) => <div>{children}</div>;
  return {
    IonContent: Pass,
    IonText: Pass,
    IonSpinner: () => <span data-testid="spinner" />,
    IonButton: ({ children, onClick, disabled }: any) => (
      <button onClick={onClick} disabled={disabled}>
        {children}
      </button>
    ),
  };
});

import AccountDeleteConfirmDialog from './AccountDeleteConfirmDialog';

const account = {
  id: 'acct-1',
  bgt: 'b1',
  nm: 'Checking',
  bal: 0,
  sort: 100,
  typ: 'checking',
  upd: '2026-05-01',
} as unknown as Account;

function renderDialog(onConfirm = vi.fn()) {
  render(
    <AccountDeleteConfirmDialog
      isOpen
      onClose={vi.fn()}
      onConfirm={onConfirm}
      account={account}
    />,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.useRealTimers();
  mockService.flows$ = NEVER;
});

describe('AccountDeleteConfirmDialog - impact analysis failure', () => {
  it('reports the impact as unknown rather than zero when the flow list errors', async () => {
    mockService.flows$ = throwError(() => new Error('offline'));
    renderDialog();

    expect(
      await screen.findByText(/could not check what deleting/i),
    ).toBeInTheDocument();
    expect(screen.queryByText(/budget flows and schedules/i)).toBeNull();
  });

  it('does not offer the delete while the impact is unknown', async () => {
    mockService.flows$ = throwError(() => new Error('offline'));
    const onConfirm = vi.fn();
    renderDialog(onConfirm);

    await screen.findByText(/could not check what deleting/i);
    expect(
      screen.queryByRole('button', { name: /delete account/i }),
    ).toBeNull();
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('recovers through Try Again once the flow list arrives', async () => {
    mockService.flows$ = throwError(() => new Error('offline'));
    renderDialog();
    await screen.findByText(/could not check what deleting/i);

    mockService.flows$ = of([
      { id: 'f1', act: 'acct-1' },
      { id: 'f2', xfr: 'acct-1' },
      { id: 'f3', act: 'other' },
    ]);
    fireEvent.click(screen.getByRole('button', { name: /try again/i }));

    // Both the paying flow and the transfer flow pointing at it are counted.
    expect(await screen.findByText(/2 budget flows/i)).toBeInTheDocument();
    expect(screen.queryByText(/could not check what deleting/i)).toBeNull();
  });

  it('still counts a healthy flow list without the failure state', async () => {
    mockService.flows$ = of([{ id: 'f1', act: 'acct-1' }]);
    renderDialog();

    expect(await screen.findByText(/1 budget flow/i)).toBeInTheDocument();
    expect(screen.queryByText(/could not check what deleting/i)).toBeNull();
  });
});
