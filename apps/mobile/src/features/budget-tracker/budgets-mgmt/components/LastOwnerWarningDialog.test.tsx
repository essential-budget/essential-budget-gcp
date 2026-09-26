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

import {
  BUDGET_DELETION_KEEPS,
  BUDGET_DELETION_REMOVES,
} from '@my-eb-app/shared';
import LastOwnerWarningDialog from './LastOwnerWarningDialog';

const budget = { id: 'b1', nm: 'Family Budget' } as Budget;
const plaidBudget = { ...budget, plaid: true } as Budget;
const bankLine = BUDGET_DELETION_KEEPS[0].label;

function renderDialog(b: Budget) {
  return render(
    <LastOwnerWarningDialog
      isOpen
      onClose={vi.fn()}
      onConfirm={vi.fn()}
      budget={b}
    />,
  );
}

describe('LastOwnerWarningDialog', () => {
  it('lists exactly the groups the delete removes, notifications included', () => {
    renderDialog(budget);

    expect(
      screen.getByText(/You are the last owner of "Family Budget"/i),
    ).toBeTruthy();
    const items = screen.getAllByRole('listitem').map((li) => li.textContent);
    expect(items).toEqual(BUDGET_DELETION_REMOVES.map((g) => g.label));
    expect(items).toContain(
      'Notifications about this budget, for everyone who received one',
    );
    expect(screen.getByText('All transaction history')).toBeTruthy();
    expect(screen.getByText('This action cannot be undone.')).toBeTruthy();
    expect(screen.getByText(/create a backup before proceeding/i)).toBeTruthy();
  });

  it('never lists bank connections among what is removed', () => {
    renderDialog(plaidBudget);

    for (const li of screen.getAllByRole('listitem')) {
      expect(li.textContent).not.toMatch(/bank/i);
    }
  });

  it('says bank connections stay only for a budget with linked accounts', () => {
    const { unmount } = renderDialog(budget);
    expect(screen.queryByText(bankLine)).toBeNull();
    unmount();

    renderDialog(plaidBudget);
    const line = screen.getByText(bankLine);
    expect(line.tagName).toBe('P');
    expect(line.closest('ul')).toBeNull();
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
