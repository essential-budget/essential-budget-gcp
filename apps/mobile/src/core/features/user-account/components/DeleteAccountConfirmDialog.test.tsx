/**
 * DeleteAccountConfirmDialog copy (flow-terminology slice 2.2).
 *
 * The deletion consequences list names the budget children; the budget parent
 * is "flows", not "items". The dialog body is rendered real; only the modal
 * shell and Ionic primitives are stubbed.
 */

import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

vi.mock('@/core/components/StandardModalLayout', () => ({
  default: ({ children, isOpen, title }: any) =>
    isOpen ? (
      <div>
        <h1>{title}</h1>
        {children}
      </div>
    ) : null,
}));
vi.mock('@ionic/react', () => ({
  IonContent: ({ children }: any) => <div>{children}</div>,
  IonText: ({ children }: any) => <div>{children}</div>,
  IonButton: ({ children, onClick, disabled }: any) => (
    <button onClick={onClick} disabled={disabled}>
      {children}
    </button>
  ),
}));

import DeleteAccountConfirmDialog from './DeleteAccountConfirmDialog';

describe('DeleteAccountConfirmDialog copy', () => {
  it('lists the deleted budget children as "flows", not "items"', () => {
    render(
      <DeleteAccountConfirmDialog
        isOpen
        onClose={vi.fn()}
        onConfirm={vi.fn()}
        isDeleting={false}
      />,
    );

    expect(
      screen.getByText(
        'Budgets where you are the only owner (including all accounts, categories, flows, history, and scanned receipts)',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/categories, items, and history/)).toBeNull();
  });

  it('lists bank disconnection and the retained anonymized statistics (D-009)', () => {
    render(
      <DeleteAccountConfirmDialog
        isOpen
        onClose={vi.fn()}
        onConfirm={vi.fn()}
        isDeleting={false}
      />,
    );

    expect(
      screen.getByText(/Your bank connections \(access is also removed/),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Anonymized Community Prices statistics/),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Audit logs (for legal compliance)'),
    ).toBeInTheDocument();
  });

  it('lists the retained Community Content consent record (D-012)', () => {
    render(
      <DeleteAccountConfirmDialog
        isOpen
        onClose={vi.fn()}
        onConfirm={vi.fn()}
        isDeleting={false}
      />,
    );

    // Consent records survive account deletion (owner decision on D-012):
    // the retained row keeps only the acceptance, its date, and the email.
    expect(
      screen.getByText(
        /The record that you accepted the Community Content notice \(kept with its date and your email address for legal compliance\)/,
      ),
    ).toBeInTheDocument();
  });

  it('names the sole-owned budgets that will be deleted when provided (D-019)', () => {
    render(
      <DeleteAccountConfirmDialog
        isOpen
        onClose={vi.fn()}
        onConfirm={vi.fn()}
        isDeleting={false}
        soleOwnedBudgetNames={['Family Budget', 'Vacation Fund']}
      />,
    );

    expect(screen.getByText('Family Budget')).toBeInTheDocument();
    expect(screen.getByText('Vacation Fund')).toBeInTheDocument();
  });

  it('renders only the generic bullet while the budget list is unknown', () => {
    // null covers both "still loading" and "request failed": the dialog
    // must stay complete and confirmable without the list.
    const { container } = render(
      <DeleteAccountConfirmDialog
        isOpen
        onClose={vi.fn()}
        onConfirm={vi.fn()}
        isDeleting={false}
        soleOwnedBudgetNames={null}
      />,
    );

    expect(
      screen.getByText(/Budgets where you are the only owner/),
    ).toBeInTheDocument();
    expect(container.querySelectorAll('ul ul')).toHaveLength(0);
  });

  it('confirms through the Delete My Account button', () => {
    const onConfirm = vi.fn();
    render(
      <DeleteAccountConfirmDialog
        isOpen
        onClose={vi.fn()}
        onConfirm={onConfirm}
        isDeleting={false}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Delete My Account' }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });
});
