import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import type { FlowEvent } from '@my-eb-app/shared/types/budget-tracker';

vi.mock('@/core/components/Icon', () => ({
  Icon: ({ ionIcon }: any) => (
    <span data-testid="icon" data-ionicon={String(ionIcon)} />
  ),
}));

vi.mock('@/core/components/StandardModalLayout', () => ({
  __esModule: true,
  default: ({ children, isOpen, title }: any) =>
    isOpen ? (
      <div role="dialog" aria-label={title}>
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
}));

vi.mock('ionicons/icons', () => ({
  walletOutline: 'wallet-outline',
}));

import FlowEventDeleteConfirmDialog from './FlowEventDeleteConfirmDialog';

function makeEvent(overrides: Partial<FlowEvent> = {}): FlowEvent {
  return {
    header: false,
    id: 'evt1',
    index: 0,
    schId: '00000000-0000-0000-0000-000000000001',
    pos: 1,
    nm: 'Groceries',
    displayName: 'Groceries (1)',
    sort: 0,
    amt: 30000,
    effAmt: 30000,
    remAmt: 30000,
    actAmt: 30000,
    txTotal: 0,
    sts: 'S',
    dueOn: new Date('2026-05-01T12:00:00Z'),
    payOn: new Date('2026-05-01T12:00:00Z'),
    adj: 0,
    totals: [],
    item: {
      id: 'item-1',
      nm: 'Groceries',
      trk: false,
      act: 'a1',
      cat: 'c1',
      account: { id: 'a1', nm: 'Checking', bal: 0 },
      category: { id: 'c1', nm: 'Food', typ: 'E' },
    } as any,
    schedule: { id: 's1', amt: 30000, rep: true } as any,
    ...overrides,
  } as FlowEvent;
}

describe('FlowEventDeleteConfirmDialog — manual-balance-fixup warning', () => {
  it('omits the warning for non-tracked events', () => {
    render(
      <FlowEventDeleteConfirmDialog
        isOpen
        onClose={vi.fn()}
        onConfirm={vi.fn()}
        flowEvent={makeEvent()}
      />,
    );
    expect(screen.queryByTestId('delete-with-txs-warning')).toBeNull();
  });

  it('omits the warning for tracked events with no transactions', () => {
    render(
      <FlowEventDeleteConfirmDialog
        isOpen
        onClose={vi.fn()}
        onConfirm={vi.fn()}
        flowEvent={makeEvent({
          item: {
            id: 'item-1',
            nm: 'Groceries',
            trk: true,
            act: 'a1',
            cat: 'c1',
            account: { id: 'a1', nm: 'Checking', bal: 0 },
            category: { id: 'c1', nm: 'Food', typ: 'E' },
          } as any,
          change: undefined,
        })}
      />,
    );
    expect(screen.queryByTestId('delete-with-txs-warning')).toBeNull();
  });

  it('shows the warning for tracked events with at least one transaction', () => {
    render(
      <FlowEventDeleteConfirmDialog
        isOpen
        onClose={vi.fn()}
        onConfirm={vi.fn()}
        flowEvent={makeEvent({
          item: {
            id: 'item-1',
            nm: 'Groceries',
            trk: true,
            act: 'a1',
            cat: 'c1',
            account: { id: 'a1', nm: 'Checking', bal: 0 },
            category: { id: 'c1', nm: 'Food', typ: 'E' },
          } as any,
          change: {
            id: 'c1',
            budgetId: 'b1',
            itemId: 'item-1',
            pos: 1,
            txs: [
              {
                id: 't1',
                amount: 4000,
                date: new Date('2026-05-01T12:00:00Z'),
              },
            ],
          },
        })}
      />,
    );
    expect(screen.getByTestId('delete-with-txs-warning')).toBeInTheDocument();
    expect(
      screen.getByText(/Account balance won't be adjusted/i),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/update your account balance manually after deleting/i),
    ).toBeInTheDocument();
  });
});

describe('FlowEventDeleteConfirmDialog — loading state', () => {
  it('resets the inline "Deleting..." state when onConfirm rejects so the user can retry', async () => {
    const onConfirm = vi.fn().mockRejectedValue(new Error('delete failed'));

    render(
      <FlowEventDeleteConfirmDialog
        isOpen
        onClose={vi.fn()}
        onConfirm={onConfirm}
        flowEvent={makeEvent()}
      />,
    );

    const button = screen.getByRole('button', { name: /Confirm Delete/i });
    fireEvent.click(button);

    expect(
      await screen.findByRole('button', { name: /Deleting\.\.\./ }),
    ).toBeTruthy();

    await waitFor(() => {
      expect(screen.queryByText('Deleting...')).toBeNull();
      expect(
        screen.getByRole('button', { name: /Confirm Delete/i }),
      ).toBeTruthy();
    });
  });

  it('keeps the loading state when onConfirm resolves (parent closes the dialog on SSE confirm)', async () => {
    const onConfirm = vi.fn().mockResolvedValue(undefined);

    render(
      <FlowEventDeleteConfirmDialog
        isOpen
        onClose={vi.fn()}
        onConfirm={onConfirm}
        flowEvent={makeEvent()}
      />,
    );

    const button = screen.getByRole('button', { name: /Confirm Delete/i });
    fireEvent.click(button);

    expect(
      await screen.findByRole('button', { name: /Deleting\.\.\./ }),
    ).toBeTruthy();
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.getByRole('button', { name: /Deleting\.\.\./ })).toBeTruthy();
  });
});
