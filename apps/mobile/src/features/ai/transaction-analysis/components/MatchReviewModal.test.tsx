import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import React from 'react';

// Mock Firebase (required for any module that triggers initialization).
vi.mock('firebase/app', () => ({ initializeApp: vi.fn(() => ({})) }));
vi.mock('firebase/auth', () => ({
  getAuth: vi.fn(() => ({})),
  GoogleAuthProvider: vi.fn().mockImplementation(() => ({ setCustomParameters: vi.fn() })),
  connectAuthEmulator: vi.fn(),
}));
vi.mock('firebase/storage', () => ({ getStorage: vi.fn(() => ({})) }));

vi.mock('@/core/features/app/contexts/AppContext', () => ({
  useApp: () => ({ currency: 'USD' }),
}));

vi.mock('@/core/components/StandardModalLayout', () => ({
  __esModule: true,
  default: ({ children, footer, isOpen, title }: any) =>
    isOpen ? (
      <div data-testid="modal-layout">
        <h1>{title}</h1>
        <div>{children}</div>
        <div>{footer}</div>
      </div>
    ) : null,
}));

vi.mock('@/core/components/EBCheckbox', () => ({
  EBCheckbox: ({ checked, onIonChange }: any) => (
    <input
      type="checkbox"
      checked={!!checked}
      onChange={(e) => onIonChange?.({ detail: { checked: e.target.checked } })}
      readOnly
    />
  ),
}));

vi.mock('@/core/components/Icon', () => ({
  Icon: () => <span />,
}));

vi.mock('@/core/components/ProgressBar', () => ({
  __esModule: true,
  default: () => <div />,
}));

vi.mock('@/core/utils/NumberUtils', () => ({
  NumberUtils: {
    formatCurrency: (amt: number) => `$${(Math.abs(amt) / 100).toFixed(2)}`,
  },
}));

import { MatchReviewModal, type TransactionMatch } from './MatchReviewModal';
import type { ItemEvent } from '@my-eb-app/shared/types/budget-tracker';

const buildMatch = (overrides: Partial<TransactionMatch> = {}): TransactionMatch => ({
  itemId: 'item-1',
  eventPos: 1,
  transactionIndex: 0,
  confidence: 90,
  matchReason: 'exact_name',
  transaction: {
    date: '2026-04-20',
    description: 'Walmart',
    amount: -16572,
    hash: 'h1',
  },
  ...overrides,
});

const buildEvent = (overrides: Partial<ItemEvent> = {}): ItemEvent =>
  ({
    item: {
      id: 'item-1',
      nm: 'Walmart',
      account: { id: 'acc-1', nm: 'Wells Fargo …7056', bal: 190000 },
      trk: false,
    },
    pos: 1,
    schId: 'sch-1',
    dueOn: '2026-04-20',
    nm: 'Walmart',
    amt: 16572,
    ...overrides,
  } as unknown as ItemEvent);

describe('MatchReviewModal — projected balance', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('subtracts expense amount from balance via category sign — fires below willResolve threshold', () => {
    // Amounts in `transactions` are unsigned magnitudes by design; the sign
    // is derived from the linked event's category type. Selecting an expense
    // must reduce the projected balance even when the tracking group is far
    // under its budget threshold (no willResolve gate on the projection).
    const trackingMatch = buildMatch({
      transaction: {
        date: '2026-04-22',
        description: 'Walmart',
        amount: 3500, // unsigned $35
        hash: 'h-new',
      },
    });

    const trackingEvent = {
      item: {
        id: 'item-1',
        nm: 'Groceries',
        trk: true,
        account: { id: 'acc-1', nm: 'Checking', bal: 190000 },
        category: { id: 'cat-1', typ: 'E' },
      },
      pos: 1,
      schId: 'sch-1',
      nm: 'Groceries',
      amt: 50000, // $500 budget — selected $35 is well below willResolve threshold
      periodStart: '2026-04-19',
      periodEnd: '2026-04-25',
      change: { txs: [] },
    } as unknown as ItemEvent;

    render(
      <MatchReviewModal
        isOpen
        matches={[trackingMatch]}
        transactions={[]}
        itemEvents={[trackingEvent]}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    );

    // Account collapsed by default — only the account-level checkbox is in
    // the DOM, and it toggles every match under the account.
    const checkboxes = screen.getAllByRole('checkbox');
    fireEvent.click(checkboxes[checkboxes.length - 1]);

    // Expense category → sign = -1 → projection = $1900.00 - $35.00 = $1865.00
    expect(screen.getByText('$1865.00')).toBeTruthy();
  });

  it('moves source AND destination on a transfer match', () => {
    // Transfers ('T') affect two accounts: source debit, destination credit.
    // Both legs need to appear in the projection so the user sees the full
    // impact, not just the source side.
    const transferMatch = buildMatch({
      itemId: 'item-xfr',
      eventPos: 1,
      transaction: {
        date: '2026-04-22',
        description: 'Transfer to Savings',
        amount: 5000, // unsigned $50 magnitude
        hash: 'h-transfer',
      },
    });

    const transferEvent = {
      item: {
        id: 'item-xfr',
        nm: 'Move to Savings',
        trk: false,
        account: { id: 'acc-checking', nm: 'Checking', bal: 190000 },
        category: { id: 'cat-t', typ: 'T' },
        xfr: 'acc-savings', // destination account id
      },
      pos: 1,
      schId: 'sch-xfr',
      dueOn: '2026-04-22',
      nm: 'Move to Savings',
      amt: 5000,
    } as unknown as ItemEvent;

    // The destination account also has a regular match so it shows up in
    // the modal's account list (otherwise it wouldn't be rendered at all
    // — accounts are only listed if at least one match is on them).
    const savingsMatch = buildMatch({
      itemId: 'item-savings-fee',
      eventPos: 1,
      transaction: {
        date: '2026-04-22',
        description: 'Service Fee',
        amount: 100, // $1 expense on savings
        hash: 'h-savings-fee',
      },
    });

    const savingsEvent = {
      item: {
        id: 'item-savings-fee',
        nm: 'Service Fee',
        trk: false,
        account: { id: 'acc-savings', nm: 'Savings', bal: 500000 },
        category: { id: 'cat-e', typ: 'E' },
      },
      pos: 1,
      schId: 'sch-savings-fee',
      dueOn: '2026-04-22',
      nm: 'Service Fee',
      amt: 100,
    } as unknown as ItemEvent;

    render(
      <MatchReviewModal
        isOpen
        matches={[transferMatch, savingsMatch]}
        transactions={[]}
        itemEvents={[transferEvent, savingsEvent]}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    );

    // Two account-level checkboxes (one per account, in DOM order). Click
    // each to select all matches under it.
    const checkboxes = screen.getAllByRole('checkbox');
    fireEvent.click(checkboxes[0]); // checking
    fireEvent.click(checkboxes[1]); // savings

    // Checking: -$50 (transfer source) → $1900 - $50 = $1850.00
    expect(screen.getByText('$1850.00')).toBeTruthy();
    // Savings: +$50 (transfer destination) -$1 (fee) = +$49 → $5000 + $49 = $5049.00
    expect(screen.getByText('$5049.00')).toBeTruthy();
  });

  it('adds income amount via category sign and nets against selected expenses', () => {
    // Mixed selection on one account: a tracking expense plus a non-tracking
    // income. Income contributes +abs(amount), expense contributes -abs(amount).
    // Net can flip positive even when expenses are visible, so the projection
    // can legitimately move *up* — and "projection went up on an expense
    // selection" is only a bug if there's no offsetting income.
    const trackingExpense = buildMatch({
      itemId: 'item-grocery',
      eventPos: 1,
      transaction: {
        date: '2026-04-22',
        description: 'Walmart',
        amount: 7000, // unsigned magnitude
        hash: 'h-expense',
      },
    });

    const incomeMatch = buildMatch({
      itemId: 'item-paycheck',
      eventPos: 1,
      transaction: {
        date: '2026-04-23',
        description: 'Paycheck',
        amount: 10000, // unsigned magnitude
        hash: 'h-income',
      },
    });

    const trackingExpenseEvent = {
      item: {
        id: 'item-grocery',
        nm: 'Groceries',
        trk: true,
        account: { id: 'acc-1', nm: 'Checking', bal: 190000 },
        category: { id: 'cat-e', typ: 'E' },
      },
      pos: 1,
      schId: 'sch-grocery',
      nm: 'Groceries',
      amt: 5000,
      periodStart: '2026-04-19',
      periodEnd: '2026-04-25',
      change: { txs: [] },
    } as unknown as ItemEvent;

    const incomeEvent = {
      item: {
        id: 'item-paycheck',
        nm: 'Paycheck',
        trk: false,
        account: { id: 'acc-1', nm: 'Checking', bal: 190000 },
        category: { id: 'cat-i', typ: 'I' },
      },
      pos: 1,
      schId: 'sch-paycheck',
      dueOn: '2026-04-23',
      nm: 'Paycheck',
      amt: 10000,
    } as unknown as ItemEvent;

    render(
      <MatchReviewModal
        isOpen
        matches={[trackingExpense, incomeMatch]}
        transactions={[]}
        itemEvents={[trackingExpenseEvent, incomeEvent]}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    );

    // One account-level checkbox selects every match under the account.
    const checkboxes = screen.getAllByRole('checkbox');
    fireEvent.click(checkboxes[checkboxes.length - 1]);

    // Expense (E) -$70 + Income (I) +$100 = +$30 → $1900.00 + $30 = $1930.00
    expect(screen.getByText('$1930.00')).toBeTruthy();
  });
});

describe('MatchReviewModal — selection counter (P2.6)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('shows the visible-selected count (not Set.size) once a leaf is filtered', () => {
    // Render with one match selected, then re-render with the match's tx hash now
    // present in item.txHsh — the existingHashes filter at MatchReviewModal:202
    // drops the leaf from enhancedMatches, but its id may still be in
    // selectedMatchIds. The displayed count should follow the visible set.
    const match = buildMatch({ transaction: { date: '2026-04-20', description: 'Walmart', amount: -16572, hash: 'h1' } });
    const eventNoHashes = buildEvent();
    const eventWithHash = buildEvent({
      item: {
        id: 'item-1',
        nm: 'Walmart',
        account: { id: 'acc-1', nm: 'Wells Fargo …7056', bal: 190000 },
        trk: false,
        txHsh: [{ h: 'h1', d: '2026-04-20' }],
      },
    } as any);

    const { rerender } = render(
      <MatchReviewModal
        isOpen
        matches={[match]}
        transactions={[]}
        itemEvents={[eventNoHashes]}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    );

    // Pick the leaf checkbox (last in DOM order; account/group come first).
    const checkboxes = screen.getAllByRole('checkbox');
    fireEvent.click(checkboxes[checkboxes.length - 1]);

    expect(screen.getByText('1 selected')).toBeTruthy();

    // SSE arrives: the tx hash now lives on the item, filtering its leaf out.
    rerender(
      <MatchReviewModal
        isOpen
        matches={[match]}
        transactions={[]}
        itemEvents={[eventWithHash]}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    );

    // Count must reflect the visible set, not the stale Set entries.
    expect(screen.getByText('0 selected')).toBeTruthy();
  });

  it('renders the resolve button with the visible-selected count in the label', () => {
    render(
      <MatchReviewModal
        isOpen
        matches={[buildMatch()]}
        transactions={[]}
        itemEvents={[buildEvent()]}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    );

    expect(screen.getByText(/Resolve 0 Selected Matches/)).toBeTruthy();
  });
});

describe('MatchReviewModal — ALL/NONE visibility (P2.5)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('hides ALL/NONE controls when there are no matches to resolve', () => {
    render(
      <MatchReviewModal
        isOpen
        matches={[]}
        transactions={[]}
        itemEvents={[]}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    );

    expect(screen.getByText('Match Summary')).toBeTruthy();
    expect(screen.queryByText('All')).toBeNull();
    expect(screen.queryByText('None')).toBeNull();
  });

  it('shows ALL/NONE controls while there are matches remaining', () => {
    const match = buildMatch();
    const event = buildEvent();

    render(
      <MatchReviewModal
        isOpen
        matches={[match]}
        transactions={[]}
        itemEvents={[event]}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    );

    expect(screen.getByText('All')).toBeTruthy();
    expect(screen.getByText('None')).toBeTruthy();
  });

  it('hides ALL/NONE after every match is resolved', async () => {
    const match = buildMatch();
    const event = buildEvent();
    const onConfirm = vi.fn().mockResolvedValue(undefined);

    render(
      <MatchReviewModal
        isOpen
        matches={[match]}
        transactions={[]}
        itemEvents={[event]}
        onConfirm={onConfirm}
        onCancel={vi.fn()}
      />,
    );

    // Select the leaf, then resolve. handleConfirm clears remainingMatches when
    // every selected leaf is removed, which moves the modal into the success state.
    const checkboxes = screen.getAllByRole('checkbox');
    fireEvent.click(checkboxes[checkboxes.length - 1]); // leaf checkbox

    const resolveButton = screen.getByText(/Resolve 1 Selected Match/);
    fireEvent.click(resolveButton);

    // Wait for handleConfirm's await + state updates to flush.
    await screen.findByText('All Matches Resolved');

    expect(screen.queryByText('All')).toBeNull();
    expect(screen.queryByText('None')).toBeNull();
  });
});
