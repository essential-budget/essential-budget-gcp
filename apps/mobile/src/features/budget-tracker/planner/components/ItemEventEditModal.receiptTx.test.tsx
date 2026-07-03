/**
 * ItemEventEditModal - receipt-linked transactions are READ-ONLY.
 *
 * A transaction posted from a receipt (`tx.rcptId`) gets its amount from the
 * receipt's lines: editing or deleting it here would silently diverge from the
 * receipt (the server-side updateTransactions refuses to touch such rows).
 * The row therefore offers a single "View receipt" action that deep-links to
 * the receipt detail page (via the host's dismiss-then-navigate path), while
 * plain rows keep their Edit / Delete actions.
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, fireEvent } from '@testing-library/react';
import { ItemEventStatus } from '@my-eb-app/shared/types/budget-tracker';
import type { ItemEvent } from '@my-eb-app/shared/types/budget-tracker';

const { mockNavigate, mockPresentAlert } = vi.hoisted(() => ({
  mockNavigate: vi.fn(),
  mockPresentAlert: vi.fn(),
}));

vi.mock('@/core/hooks/useNavigation', () => ({
  useNavigation: () => ({ navigate: mockNavigate }),
}));
vi.mock('@/core/features/app/contexts/AppContext', () => ({
  useApp: () => ({ budgetTrackerService: {}, currency: 'USD' }),
}));
vi.mock('@/features/budget-tracker/hooks/useBudgetPermission', () => ({
  useBudgetPermission: () => ({ isReadOnly: false }),
}));
vi.mock('@/core/hooks/useAppToast', () => ({
  useAppToast: () => ({ presentApiError: vi.fn() }),
}));
vi.mock('@/core/hooks/useApiRequest', () => ({
  useApiRequest: () => ({ request: vi.fn(), requestOrThrow: vi.fn() }),
}));

// StandardModalLayout: render its body so the transaction list mounts.
vi.mock('@/core/components/StandardModalLayout', () => ({
  default: ({ children, isOpen }: any) =>
    isOpen ? <div>{children}</div> : null,
}));

vi.mock('@/features/receipts/components/EventReceiptsStrip', () => ({
  default: () => null,
}));

// Light stubs for the form children so the body renders without their internals.
vi.mock('@/core/components/CurrencyInput', () => ({ default: () => <div /> }));
vi.mock('@/core/components/DatePicker/DatePicker', () => ({
  default: () => <div />,
}));
vi.mock('@/core/components/FieldLabel', () => ({ default: () => <div /> }));
vi.mock('@/core/components/FormError', () => ({ default: () => <div /> }));
vi.mock('@/core/components/ProgressBar', () => ({ default: () => <div /> }));
vi.mock('@/core/components/IconButton', () => ({
  IconButton: () => <button />,
}));
vi.mock('@/core/components/Icon', () => ({ Icon: () => <span /> }));
vi.mock('./InlineTransactionForm', () => ({
  default: () => <div data-testid="inline-tx-form" />,
}));
vi.mock('./ItemEventDeleteConfirmDialog', () => ({ default: () => null }));

vi.mock('@ionic/react', () => {
  const Pass = ({ children }: any) => <div>{children}</div>;
  return {
    IonContent: Pass,
    IonList: Pass,
    IonItem: Pass,
    IonText: ({ children }: any) => <span>{children}</span>,
    IonInput: ({ onIonInput, value, placeholder }: any) => (
      <input
        placeholder={placeholder}
        value={value ?? ''}
        onChange={(e) => onIonInput?.({ detail: { value: e.target.value } })}
      />
    ),
    IonTextarea: () => <textarea />,
    IonSelect: Pass,
    IonSelectOption: Pass,
    IonButton: ({ children, onClick }: any) => (
      <button onClick={onClick}>{children}</button>
    ),
    useIonAlert: () => [mockPresentAlert],
  };
});

import ItemEventEditModal from './ItemEventEditModal';

/** A tracking item event whose change carries one receipt-linked tx + one plain tx. */
function makeTrackingItemEvent(): ItemEvent {
  return {
    pos: 2,
    nm: 'Groceries',
    amt: 10000,
    payOn: new Date('2026-06-15T12:00:00.000Z'),
    sts: ItemEventStatus.Scheduled,
    schId: 'sch-1',
    change: {
      id: 'chg-1',
      budgetId: 'budget-1',
      itemId: 'item-1',
      schId: 'sch-1',
      pos: 2,
      upd: '2026-06-15T12:00:00.000Z',
      txs: [
        {
          id: 'tx-receipt',
          amount: 1900,
          date: new Date('2026-06-15T12:00:00.000Z'),
          description: 'Test Mart',
          rcptId: 'rc-9',
        },
        {
          id: 'tx-manual',
          amount: 500,
          date: new Date('2026-06-16T12:00:00.000Z'),
          description: 'Cash top-up',
        },
      ],
    },
    item: {
      bgt: 'budget-1',
      id: 'item-1',
      act: 'act-1',
      cat: 'cat-1',
      des: '',
      trk: true,
      category: { typ: 'E' },
    },
  } as unknown as ItemEvent;
}

const accounts = [{ id: 'act-1', nm: 'Checking' }] as any;
const categories = [
  { id: 'cat-1', typ: 'E', nm: 'Food', sort: 0, par: null },
] as any;

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function renderModal() {
  const onClose = vi.fn();
  const utils = render(
    <ItemEventEditModal
      isOpen
      onClose={onClose}
      itemEvent={makeTrackingItemEvent()}
      accounts={accounts}
      categories={categories}
    />,
  );
  return { onClose, ...utils };
}

beforeEach(() => {
  mockNavigate.mockReset();
  mockPresentAlert.mockReset();
});

describe('ItemEventEditModal receipt-linked transactions', () => {
  it('renders a View-receipt action for the receipt-linked row and Edit/Delete for the plain row', () => {
    const { getAllByLabelText, getByLabelText } = renderModal();

    // Exactly one of each: the receipt row swaps Edit/Delete for View receipt.
    expect(getByLabelText('View receipt')).toBeTruthy();
    expect(getAllByLabelText('Edit transaction')).toHaveLength(1);
    expect(getAllByLabelText('Delete transaction')).toHaveLength(1);
  });

  it('View receipt dismisses the modal and deep-links to the receipt detail page', async () => {
    const { onClose, getByLabelText } = renderModal();

    fireEvent.click(getByLabelText('View receipt'));
    await flush();

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(mockNavigate).toHaveBeenCalledWith(
      '/tracker/budget/budget-1/receipts/rc-9',
    );
  });

  it('double-tapping a receipt-linked row opens the receipt instead of the inline editor', async () => {
    const { getByText, queryByTestId } = renderModal();

    const row = getByText('Test Mart');
    fireEvent.click(row);
    fireEvent.click(row);
    await flush();

    expect(queryByTestId('inline-tx-form')).toBeNull();
    expect(mockNavigate).toHaveBeenCalledWith(
      '/tracker/budget/budget-1/receipts/rc-9',
    );
  });

  it('double-tapping a plain row still opens the inline editor (no navigation)', async () => {
    const { getByText, queryByTestId } = renderModal();

    const row = getByText('Cash top-up');
    fireEvent.click(row);
    fireEvent.click(row);
    await flush();

    expect(queryByTestId('inline-tx-form')).toBeTruthy();
    expect(mockNavigate).not.toHaveBeenCalled();
  });
});
