import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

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

vi.mock('@/core/components/Icon', () => ({
  Icon: () => <span data-testid="trash-icon" />,
}));

vi.mock('@ionic/react', () => ({
  IonContent: ({ children }: any) => <div>{children}</div>,
  IonButton: ({ children, onClick, disabled }: any) => (
    <button onClick={onClick} disabled={disabled}>
      {children}
    </button>
  ),
}));

import ConfirmDeleteDialog from './ConfirmDeleteDialog';

function renderDialog(
  props: Partial<React.ComponentProps<typeof ConfirmDeleteDialog>> = {},
) {
  const defaults = {
    isOpen: true,
    onClose: vi.fn(),
    onConfirm: vi.fn().mockResolvedValue(undefined),
    title: 'Delete Thing',
    confirmLabel: 'Delete Thing',
    children: <p>Are you sure?</p>,
  };
  return render(<ConfirmDeleteDialog {...defaults} {...props} />);
}

describe('ConfirmDeleteDialog', () => {
  it('renders children above the confirm button', () => {
    renderDialog();
    expect(screen.getByText('Are you sure?')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Delete Thing/i })).toBeTruthy();
  });

  it('shows the loading label while onConfirm is in flight and resets on rejection', async () => {
    const onConfirm = vi.fn().mockRejectedValue(new Error('boom'));
    renderDialog({ onConfirm });

    fireEvent.click(screen.getByRole('button', { name: /Delete Thing/i }));
    expect(
      await screen.findByRole('button', { name: /Deleting\.\.\./ }),
    ).toBeTruthy();

    await waitFor(() => {
      expect(screen.queryByText('Deleting...')).toBeNull();
      expect(
        screen.getByRole('button', { name: /Delete Thing/i }),
      ).toBeTruthy();
    });
  });

  it('keeps the loading state on success (parent closes via SSE confirm)', async () => {
    const onConfirm = vi.fn().mockResolvedValue(undefined);
    renderDialog({ onConfirm });

    fireEvent.click(screen.getByRole('button', { name: /Delete Thing/i }));
    expect(
      await screen.findByRole('button', { name: /Deleting\.\.\./ }),
    ).toBeTruthy();
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.getByRole('button', { name: /Deleting\.\.\./ })).toBeTruthy();
  });

  it('resets the loading state when the dialog closes and reopens', async () => {
    // Never-settling confirm keeps the dialog in the loading state until close
    const onConfirm = vi.fn().mockReturnValue(new Promise(() => {}));
    const props = {
      isOpen: true,
      onClose: vi.fn(),
      onConfirm,
      title: 'Delete Thing',
      confirmLabel: 'Delete Thing',
      children: <p>Are you sure?</p>,
    };
    const { rerender } = render(<ConfirmDeleteDialog {...props} />);

    fireEvent.click(screen.getByRole('button', { name: /Delete Thing/i }));
    expect(
      await screen.findByRole('button', { name: /Deleting\.\.\./ }),
    ).toBeTruthy();

    rerender(<ConfirmDeleteDialog {...props} isOpen={false} />);
    expect(screen.queryByTestId('modal-layout')).toBeNull();

    rerender(<ConfirmDeleteDialog {...props} isOpen={true} />);
    expect(screen.getByRole('button', { name: /Delete Thing/i })).toBeTruthy();
    expect(screen.queryByText('Deleting...')).toBeNull();
  });

  it('disables the button when confirmDisabled is set, independent of loading', () => {
    renderDialog({ confirmDisabled: true });
    const button = screen.getByRole('button', {
      name: /Delete Thing/i,
    }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
  });

  it('hides the confirm button when showConfirmButton is false', () => {
    renderDialog({ showConfirmButton: false });
    expect(screen.getByText('Are you sure?')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('renders the trash icon only when showTrashIcon is set', () => {
    const first = renderDialog({ showTrashIcon: true });
    expect(screen.getByTestId('trash-icon')).toBeTruthy();
    first.unmount();

    renderDialog();
    expect(screen.queryByTestId('trash-icon')).toBeNull();
  });
});
