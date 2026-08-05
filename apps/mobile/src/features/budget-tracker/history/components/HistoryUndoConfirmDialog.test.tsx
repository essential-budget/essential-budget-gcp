import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import type { HistoryItem } from '@my-eb-app/shared/types/budget-tracker';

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

vi.mock('@/core/components/EBToggle', () => ({
  EBToggle: ({ checked, onIonChange, disabled }: any) => (
    <input
      type="checkbox"
      role="switch"
      data-testid="reverse-toggle"
      checked={!!checked}
      disabled={disabled}
      onChange={(e) => onIonChange?.({ detail: { checked: e.target.checked } })}
    />
  ),
}));

vi.mock('@ionic/react', () => ({
  IonText: ({ children }: any) => <span>{children}</span>,
  IonItem: ({ children }: any) => <div>{children}</div>,
  IonLabel: ({ children }: any) => <div>{children}</div>,
  IonList: ({ children }: any) => <div>{children}</div>,
  IonNote: ({ children }: any) => <span>{children}</span>,
  IonButton: ({ children, onClick, disabled }: any) => (
    <button onClick={onClick} disabled={disabled}>
      {children}
    </button>
  ),
}));

vi.mock('ionicons/icons', () => ({
  arrowUndoOutline: 'arrow-undo-outline',
  folderOpen: 'folder-open',
  walletOutline: 'wallet-outline',
}));

import HistoryUndoConfirmDialog from './HistoryUndoConfirmDialog';

function makeHistoryItem(overrides: Partial<HistoryItem> = {}): HistoryItem {
  return {
    id: 'h1',
    sts: 'R',
    dt: new Date('2026-04-01T12:00:00Z'),
    pos: 0,
    due: new Date('2026-04-01T12:00:00Z'),
    nm: 'Groceries',
    amt: 100,
    catId: 'cat1',
    catTyp: 'E',
    catNm: 'Food',
    upd: '2026-04-01T12:00:00.000Z',
    ...overrides,
  } as HistoryItem;
}

describe('HistoryUndoConfirmDialog — Reverse Balance Change default', () => {
  const onClose = vi.fn();
  const onConfirm = vi.fn().mockResolvedValue(undefined);

  beforeEach(() => {
    onClose.mockReset();
    onConfirm.mockReset();
    onConfirm.mockResolvedValue(undefined);
  });

  it('defaults the toggle ON for non-tracked events', () => {
    render(
      <HistoryUndoConfirmDialog
        isOpen
        onClose={onClose}
        onConfirm={onConfirm}
        historyItem={makeHistoryItem({})}
      />,
    );
    expect(
      (screen.getByTestId('reverse-toggle') as HTMLInputElement).checked,
    ).toBe(true);
    expect(
      screen.getByText(
        /On by default because resolving this event posted its planned amount/i,
      ),
    ).toBeInTheDocument();
  });

  it('defaults the toggle ON for tracked events with no transactions', () => {
    render(
      <HistoryUndoConfirmDialog
        isOpen
        onClose={onClose}
        onConfirm={onConfirm}
        historyItem={makeHistoryItem({})}
      />,
    );
    expect(
      (screen.getByTestId('reverse-toggle') as HTMLInputElement).checked,
    ).toBe(true);
    expect(screen.getByText(/On by default/i)).toBeInTheDocument();
  });

  it('defaults the toggle ON for tracked events whose change has an empty txs array', () => {
    render(
      <HistoryUndoConfirmDialog
        isOpen
        onClose={onClose}
        onConfirm={onConfirm}
        historyItem={makeHistoryItem({
          chg: { id: 'c1', budgetId: 'b1', itemId: 'i1', pos: 0, txs: [] },
        })}
      />,
    );
    expect(
      (screen.getByTestId('reverse-toggle') as HTMLInputElement).checked,
    ).toBe(true);
  });

  it('hides the toggle and shows the tracked-with-txs explanation when at least one transaction exists', () => {
    render(
      <HistoryUndoConfirmDialog
        isOpen
        onClose={onClose}
        onConfirm={onConfirm}
        historyItem={makeHistoryItem({
          chg: {
            id: 'c1',
            budgetId: 'b1',
            itemId: 'i1',
            pos: 0,
            txs: [
              {
                id: 't1',
                amount: 42,
                date: new Date('2026-04-01T12:00:00Z'),
              },
            ],
          },
        })}
      />,
    );
    // Toggle is suppressed — there is no balance-reversal control to
    // present because the backend ignores the flag in this case.
    expect(screen.queryByTestId('reverse-toggle')).toBeNull();
    expect(screen.queryByTestId('reverse-balance-note')).toBeNull();
    // Replacement copy explains why balance won't move.
    expect(
      screen.getByText(
        /transactions on this event already moved the balance when they were added/i,
      ),
    ).toBeInTheDocument();
  });

  it('hides the toggle for archived-txs records even when trk is missing on the fixture', () => {
    // Backend's findById was previously dropping `trk` from the
    // returned HistoryItem; the production flow that opens this dialog
    // (HistoryViewModal -> historyRepo.getById) hit that path, so a
    // real tracked-with-txs record arrived with `trk === undefined`.
    // The gate must rely on `chg.txs.length > 0` alone — exercise that
    // branch explicitly here.
    render(
      <HistoryUndoConfirmDialog
        isOpen
        onClose={onClose}
        onConfirm={onConfirm}
        historyItem={makeHistoryItem({
          chg: {
            id: 'c1',
            budgetId: 'b1',
            itemId: 'i1',
            pos: 0,
            txs: [
              {
                id: 't1',
                amount: 42,
                date: new Date('2026-04-01T12:00:00Z'),
              },
            ],
          },
        })}
      />,
    );
    expect(screen.queryByTestId('reverse-toggle')).toBeNull();
    expect(screen.queryByTestId('reverse-balance-note')).toBeNull();
    expect(
      screen.getByText(
        /transactions on this event already moved the balance when they were added/i,
      ),
    ).toBeInTheDocument();
  });
});

describe('HistoryUndoConfirmDialog — note text when user changes the toggle', () => {
  const onClose = vi.fn();
  const onConfirm = vi.fn().mockResolvedValue(undefined);

  beforeEach(() => {
    onClose.mockReset();
    onConfirm.mockReset();
    onConfirm.mockResolvedValue(undefined);
  });

  it('describes no adjustment when user turns the toggle OFF for a non-tracked event', () => {
    render(
      <HistoryUndoConfirmDialog
        isOpen
        onClose={onClose}
        onConfirm={onConfirm}
        historyItem={makeHistoryItem()}
      />,
    );
    const toggle = screen.getByTestId('reverse-toggle') as HTMLInputElement;
    expect(toggle.checked).toBe(true);

    fireEvent.click(toggle);

    expect(
      (screen.getByTestId('reverse-toggle') as HTMLInputElement).checked,
    ).toBe(false);
    expect(
      screen.getByText(
        /Your account balance will not be adjusted\. The original balance change from this event will remain/i,
      ),
    ).toBeInTheDocument();
  });
});

describe('HistoryUndoConfirmDialog — onConfirm payload', () => {
  const onClose = vi.fn();
  const onConfirm = vi.fn().mockResolvedValue(undefined);

  beforeEach(() => {
    onClose.mockReset();
    onConfirm.mockReset();
    onConfirm.mockResolvedValue(undefined);
  });

  it('passes false to onConfirm for archived-txs records (toggle suppressed; trk undefined)', async () => {
    // Reflects the production findById path which drops `trk`; the
    // gate must engage on `chg.txs.length > 0` alone.
    render(
      <HistoryUndoConfirmDialog
        isOpen
        onClose={onClose}
        onConfirm={onConfirm}
        historyItem={makeHistoryItem({
          chg: {
            id: 'c1',
            budgetId: 'b1',
            itemId: 'i1',
            pos: 0,
            txs: [
              {
                id: 't1',
                amount: 42,
                date: new Date('2026-04-01T12:00:00Z'),
              },
            ],
          },
        })}
      />,
    );
    expect(screen.queryByTestId('reverse-toggle')).toBeNull();
    // The explanatory copy contains the substring "you undo", so use a
    // role+name match to target only the action button.
    fireEvent.click(screen.getByRole('button', { name: /^Undo$/i }));
    expect(onConfirm).toHaveBeenCalledWith(false);
  });

  it('passes true to onConfirm when the toggle defaulted on (non-tracked)', async () => {
    render(
      <HistoryUndoConfirmDialog
        isOpen
        onClose={onClose}
        onConfirm={onConfirm}
        historyItem={makeHistoryItem()}
      />,
    );
    fireEvent.click(screen.getByText(/Undo/i));
    expect(onConfirm).toHaveBeenCalledWith(true);
  });

  it('passes false to onConfirm for deleted events regardless of internal state', async () => {
    render(
      <HistoryUndoConfirmDialog
        isOpen
        onClose={onClose}
        onConfirm={onConfirm}
        historyItem={makeHistoryItem({ sts: 'D' })}
      />,
    );
    expect(screen.queryByTestId('reverse-toggle')).toBeNull();
    expect(screen.queryByTestId('reverse-balance-note')).toBeNull();
    fireEvent.click(screen.getByText(/Undo/i));
    expect(onConfirm).toHaveBeenCalledWith(false);
  });
});

// A refusal that only the server can detect (a bank transaction matched to
// another event, a row locked by a concurrent write) used to be swallowed by
// the dialog's catch, leaving the user looking at an unchanged screen with no
// explanation. The reason has to reach the screen.
describe('HistoryUndoConfirmDialog - server-side refusals', () => {
  const onClose = vi.fn();
  const onConfirm = vi.fn();

  beforeEach(() => {
    onClose.mockReset();
    onConfirm.mockReset();
  });

  it('shows the reason the server gave for refusing the undo', async () => {
    onConfirm.mockRejectedValue(
      new Error(
        'Cannot undo: Bank transactions have been matched to other events. ' +
          'Please remove those matches before undoing this deletion.',
      ),
    );

    render(
      <HistoryUndoConfirmDialog
        isOpen
        onClose={onClose}
        onConfirm={onConfirm}
        historyItem={makeHistoryItem()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /^Undo$/i }));

    expect(
      await screen.findByText(/Bank transactions have been matched/i),
    ).toBeTruthy();
  });

  it('falls back to a plain message when the failure carries none', async () => {
    onConfirm.mockRejectedValue(new Error(''));

    render(
      <HistoryUndoConfirmDialog
        isOpen
        onClose={onClose}
        onConfirm={onConfirm}
        historyItem={makeHistoryItem()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /^Undo$/i }));

    expect(
      await screen.findByText(/could not be undone. Please try again./i),
    ).toBeTruthy();
  });

  it('re-enables the Undo button after a refusal so the user can retry', async () => {
    onConfirm.mockRejectedValue(
      new Error('Cannot undo: The original account no longer exists.'),
    );

    render(
      <HistoryUndoConfirmDialog
        isOpen
        onClose={onClose}
        onConfirm={onConfirm}
        historyItem={makeHistoryItem()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /^Undo$/i }));

    await screen.findByTestId('undo-error');
    expect(
      screen.getByRole('button', { name: /^Undo$/i }).hasAttribute('disabled'),
    ).toBe(false);
  });

  it('clears a previous refusal when the dialog is reopened', async () => {
    onConfirm.mockRejectedValue(
      new Error('Cannot undo: The original account no longer exists.'),
    );

    const { rerender } = render(
      <HistoryUndoConfirmDialog
        isOpen
        onClose={onClose}
        onConfirm={onConfirm}
        historyItem={makeHistoryItem()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /^Undo$/i }));
    await screen.findByTestId('undo-error');

    rerender(
      <HistoryUndoConfirmDialog
        isOpen={false}
        onClose={onClose}
        onConfirm={onConfirm}
        historyItem={makeHistoryItem()}
      />,
    );
    rerender(
      <HistoryUndoConfirmDialog
        isOpen
        onClose={onClose}
        onConfirm={onConfirm}
        historyItem={makeHistoryItem()}
      />,
    );

    expect(screen.queryByTestId('undo-error')).toBeNull();
  });
});
