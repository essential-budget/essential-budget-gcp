import React from 'react';
import { it, expect, vi } from 'vitest';
import {
  render,
  screen,
  fireEvent,
  act,
  waitFor,
} from '@testing-library/react';

vi.mock('@/core/components/StandardModalLayout', () => ({
  default: ({ isOpen, children, title }: any) =>
    isOpen ? (
      <div data-testid="modal">
        <h1>{title}</h1>
        {children}
      </div>
    ) : null,
}));
vi.mock('@ionic/react', () => ({
  IonContent: ({ children }: any) => <div>{children}</div>,
  IonText: ({ children }: any) => <span>{children}</span>,
  IonNote: ({ children }: any) => <span>{children}</span>,
  IonButton: ({ children, onClick, disabled, ...p }: any) => (
    <button
      data-testid={p['data-testid']}
      disabled={disabled}
      onClick={onClick}
    >
      {children}
    </button>
  ),
}));

import ReceiptDeleteDialog from './ReceiptDeleteDialog';

it('not posted: a single confirm deletes with keepTransactions=false', async () => {
  const onConfirm = vi.fn().mockResolvedValue(undefined);
  render(
    <ReceiptDeleteDialog
      isOpen
      posted={false}
      onClose={vi.fn()}
      onConfirm={onConfirm}
    />,
  );
  // No keep/delete choice when the receipt has no posted transactions.
  expect(screen.queryByTestId('delete-with-transactions')).toBeNull();
  await act(async () => {
    fireEvent.click(screen.getByTestId('delete-receipt-confirm'));
  });
  expect(onConfirm).toHaveBeenCalledWith(false);
});

it('posted: "delete receipt and transactions" reverses (keepTransactions=false)', async () => {
  const onConfirm = vi.fn().mockResolvedValue(undefined);
  render(
    <ReceiptDeleteDialog
      isOpen
      posted
      onClose={vi.fn()}
      onConfirm={onConfirm}
    />,
  );
  await act(async () => {
    fireEvent.click(screen.getByTestId('delete-with-transactions'));
  });
  expect(onConfirm).toHaveBeenCalledWith(false);
});

it('posted: "delete receipt only" keeps the transactions (keepTransactions=true)', async () => {
  const onConfirm = vi.fn().mockResolvedValue(undefined);
  render(
    <ReceiptDeleteDialog
      isOpen
      posted
      onClose={vi.fn()}
      onConfirm={onConfirm}
    />,
  );
  await act(async () => {
    fireEvent.click(screen.getByTestId('delete-keep-transactions'));
  });
  expect(onConfirm).toHaveBeenCalledWith(true);
});

it('re-enables the confirm after a failed delete so the user can retry', async () => {
  const onConfirm = vi.fn().mockRejectedValue(new Error('nope'));
  render(
    <ReceiptDeleteDialog
      isOpen
      posted={false}
      onClose={vi.fn()}
      onConfirm={onConfirm}
    />,
  );
  await act(async () => {
    fireEvent.click(screen.getByTestId('delete-receipt-confirm'));
  });
  await waitFor(() =>
    expect(
      (screen.getByTestId('delete-receipt-confirm') as HTMLButtonElement)
        .disabled,
    ).toBe(false),
  );
});

it('Cancel closes without deleting', () => {
  const onClose = vi.fn();
  const onConfirm = vi.fn();
  render(
    <ReceiptDeleteDialog
      isOpen
      posted={false}
      onClose={onClose}
      onConfirm={onConfirm}
    />,
  );
  fireEvent.click(screen.getByText('Cancel'));
  expect(onClose).toHaveBeenCalled();
  expect(onConfirm).not.toHaveBeenCalled();
});
