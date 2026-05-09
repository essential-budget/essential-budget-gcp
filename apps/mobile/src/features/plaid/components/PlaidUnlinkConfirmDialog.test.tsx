import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

vi.mock('@/core/components/Icon', () => ({
  Icon: ({ ionIcon }: any) => (
    <span data-testid="icon" data-ionicon={String(ionIcon)} />
  ),
}));

vi.mock('@/core/components/StandardModalLayout', () => ({
  default: ({ children, isOpen, title, onClose }: any) =>
    isOpen ? (
      <div role="dialog" aria-label={title}>
        <button data-testid="modal-close" onClick={onClose} />
        {children}
      </div>
    ) : null,
}));

vi.mock('@ionic/react', () => ({
  IonContent: ({ children }: any) => <div>{children}</div>,
  IonText: ({ children }: any) => <span>{children}</span>,
  IonButton: ({ children, onClick, disabled }: any) => (
    <button onClick={onClick} disabled={disabled}>
      {children}
    </button>
  ),
  IonSpinner: () => <span data-testid="spinner" />,
}));

vi.mock('ionicons/icons', () => ({
  unlinkOutline: 'unlink-outline',
}));

import PlaidUnlinkConfirmDialog from './PlaidUnlinkConfirmDialog';

describe('PlaidUnlinkConfirmDialog', () => {
  const onClose = vi.fn();
  const onConfirm = vi.fn();

  beforeEach(() => {
    onClose.mockReset();
    onConfirm.mockReset();
  });

  it('does not render when closed', () => {
    render(
      <PlaidUnlinkConfirmDialog
        isOpen={false}
        onClose={onClose}
        onConfirm={onConfirm}
        accountName="Checking"
        isUnlinking={false}
      />,
    );
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('renders the account name and the impact list when open', () => {
    render(
      <PlaidUnlinkConfirmDialog
        isOpen={true}
        onClose={onClose}
        onConfirm={onConfirm}
        accountName="First Platypus Checking"
        isUnlinking={false}
      />,
    );
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByText(/First Platypus Checking/)).toBeInTheDocument();
    expect(
      screen.getByText(/New transactions will stop syncing/),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Match Transactions will not be able to pull/),
    ).toBeInTheDocument();
    // The user-facing vocabulary must not leak the legacy "Reconciliation"
    // term that the parent CLAUDE.md vocabulary table forbids.
    expect(screen.queryByText(/Reconciliation/i)).toBeNull();
  });

  it('calls onConfirm when the unlink button is clicked', () => {
    render(
      <PlaidUnlinkConfirmDialog
        isOpen={true}
        onClose={onClose}
        onConfirm={onConfirm}
        accountName="Checking"
        isUnlinking={false}
      />,
    );
    fireEvent.click(screen.getByText('Unlink Account'));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('disables the confirm button and shows spinner while unlinking', () => {
    render(
      <PlaidUnlinkConfirmDialog
        isOpen={true}
        onClose={onClose}
        onConfirm={onConfirm}
        accountName="Checking"
        isUnlinking={true}
      />,
    );
    const button = screen.getByText('Unlinking...').closest('button');
    expect(button).toBeDisabled();
    expect(screen.getByTestId('spinner')).toBeInTheDocument();
  });

  it('blocks onClose while in flight (after confirm click)', () => {
    render(
      <PlaidUnlinkConfirmDialog
        isOpen={true}
        onClose={onClose}
        onConfirm={onConfirm}
        accountName="Checking"
        isUnlinking={false}
      />,
    );
    fireEvent.click(screen.getByText('Unlink Account'));
    fireEvent.click(screen.getByTestId('modal-close'));
    expect(onClose).not.toHaveBeenCalled();
  });

  it('allows close before confirm is clicked', () => {
    render(
      <PlaidUnlinkConfirmDialog
        isOpen={true}
        onClose={onClose}
        onConfirm={onConfirm}
        accountName="Checking"
        isUnlinking={false}
      />,
    );
    fireEvent.click(screen.getByTestId('modal-close'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
