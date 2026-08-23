/**
 * DiscardDialogProvider + useConfirmDiscard: the promise the editors await.
 */
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import {
  DiscardDialogProvider,
  useConfirmDiscard,
} from './DiscardDialogContext';
import { DISCARD_CHANGES_MESSAGE } from '@/core/components/ConfirmDiscardDialog';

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

let pending: Promise<boolean> | null = null;
const Asker: React.FC = () => {
  const confirmDiscard = useConfirmDiscard();
  return (
    <button
      onClick={() => {
        pending = confirmDiscard();
      }}
    >
      ask
    </button>
  );
};

describe('useConfirmDiscard', () => {
  it('resolves true when the person discards', async () => {
    render(
      <DiscardDialogProvider>
        <Asker />
      </DiscardDialogProvider>,
    );
    fireEvent.click(screen.getByText('ask'));
    expect(
      await screen.findByRole('heading', { name: 'Discard changes?' }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByText('Discard changes'));
    await expect(pending).resolves.toBe(true);
    await waitFor(() => expect(screen.queryByTestId('modal')).toBeNull());
  });

  it('resolves false when the person keeps editing (Close)', async () => {
    render(
      <DiscardDialogProvider>
        <Asker />
      </DiscardDialogProvider>,
    );
    fireEvent.click(screen.getByText('ask'));
    fireEvent.click(await screen.findByRole('button', { name: 'Close' }));
    await expect(pending).resolves.toBe(false);
  });

  it('falls back to the native confirm outside the provider, so the question is still asked', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(<Asker />);
    fireEvent.click(screen.getByText('ask'));
    await expect(pending).resolves.toBe(false);
    expect(confirm).toHaveBeenCalledWith(DISCARD_CHANGES_MESSAGE);
    confirm.mockReturnValue(true);
    fireEvent.click(screen.getByText('ask'));
    await expect(pending).resolves.toBe(true);
    confirm.mockRestore();
  });
});
