import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import type { Budget } from '@my-eb-app/shared/types/budget-tracker';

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

vi.mock('@/core/components/Icon', () => ({ Icon: () => <span /> }));

vi.mock('@ionic/react', async () => {
  const actual = await vi.importActual<Record<string, unknown>>('@ionic/react');
  return {
    ...actual,
    IonButton: ({ children, onClick, disabled }: any) => (
      <button onClick={onClick} disabled={disabled}>
        {children}
      </button>
    ),
  };
});

import LastOwnerWarningDialog from './LastOwnerWarningDialog';

const budget = { id: 'b1', nm: 'Family Budget' } as Budget;

describe('LastOwnerWarningDialog', () => {
  it('lists the data that a last-owner delete removes, in Flow vocabulary', () => {
    render(
      <LastOwnerWarningDialog
        isOpen
        onClose={vi.fn()}
        onConfirm={vi.fn()}
        budget={budget}
      />,
    );

    expect(
      screen.getByText(/You are the last owner of "Family Budget"/i),
    ).toBeTruthy();
    expect(screen.getByText('All budget flows and schedules')).toBeTruthy();
    expect(screen.getByText('All transaction history')).toBeTruthy();
  });

  it('confirms the delete via the danger button', () => {
    const onConfirm = vi.fn();
    render(
      <LastOwnerWarningDialog
        isOpen
        onClose={vi.fn()}
        onConfirm={onConfirm}
        budget={budget}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Delete Budget/i }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });
});
