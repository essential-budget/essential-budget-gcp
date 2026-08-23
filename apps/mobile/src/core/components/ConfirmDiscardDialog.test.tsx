/**
 * ConfirmDiscardDialog: the one discard dialog, on StandardModalLayout, with a
 * confirm label that mirrors its title (house rule).
 */
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

vi.mock('@/core/components/StandardModalLayout', () => ({
  default: ({
    isOpen,
    onClose,
    title,
    children,
  }: {
    isOpen: boolean;
    onClose: () => void;
    title: string;
    children: React.ReactNode;
  }) =>
    isOpen ? (
      <div data-testid="modal">
        <h1>{title}</h1>
        <button onClick={onClose}>Close</button>
        {children}
      </div>
    ) : null,
}));
import ConfirmDiscardDialog from './ConfirmDiscardDialog';

describe('ConfirmDiscardDialog', () => {
  it('titles the question and mirrors it on the confirm button', () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    render(
      <ConfirmDiscardDialog isOpen onConfirm={onConfirm} onCancel={onCancel} />,
    );
    expect(
      screen.getByRole('heading', { name: 'Discard changes?' }),
    ).toBeInTheDocument();
    expect(screen.getByText(/unsaved changes/)).toBeInTheDocument();
    fireEvent.click(screen.getByText('Discard changes'));
    expect(onConfirm).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onCancel).toHaveBeenCalledOnce();
  });

  it('renders nothing while closed', () => {
    const { container } = render(
      <ConfirmDiscardDialog
        isOpen={false}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(container.querySelector('[data-testid="modal"]')).toBeNull();
  });
});
