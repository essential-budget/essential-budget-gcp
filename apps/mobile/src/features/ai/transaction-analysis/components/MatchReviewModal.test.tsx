import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';

// Mock Firebase (required for any module that triggers initialization).
vi.mock('firebase/app', () => ({ initializeApp: vi.fn(() => ({})) }));
vi.mock('firebase/auth', () => ({
  getAuth: vi.fn(() => ({})),
  GoogleAuthProvider: class {
    setCustomParameters = vi.fn();
  },
  connectAuthEmulator: vi.fn(),
}));
vi.mock('firebase/storage', () => ({ getStorage: vi.fn(() => ({})) }));

vi.mock('@/core/features/app/contexts/AppContext', () => ({
  useApp: () => ({ currency: 'USD' }),
}));

// Not under test here; severs the receipts service import chain (SSE +
// firebase singletons) that this suite's lightweight mocks don't cover.
vi.mock('@/features/receipts/components/ReceiptSettlementCards', () => ({
  __esModule: true,
  default: () => null,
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

// Mock the orphan diagnostic so existing tests don't fire ApiErrorRepository
// network calls. The diagnostic-wiring tests below import the real module
// reference via vi.mocked() and assert call args.
const { mockLogOrphanMatch } = vi.hoisted(() => ({
  mockLogOrphanMatch: vi.fn(),
}));
vi.mock('../utils/orphanMatchDiagnostic', () => ({
  logOrphanMatch: mockLogOrphanMatch,
}));

import { MatchReviewModal, type TransactionMatch } from './MatchReviewModal';
import type { FlowEvent } from '@my-eb-app/shared/types/budget-tracker';

const buildMatch = (
  overrides: Partial<TransactionMatch> = {},
): TransactionMatch => ({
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

const buildEvent = (overrides: Partial<FlowEvent> = {}): FlowEvent =>
  ({
    item: {
      id: 'item-1',
      nm: 'Walmart',
      account: { id: 'acc-1', nm: 'Wells Fargo …7056', bal: 190000 },
      rng: false,
    },
    pos: 1,
    schId: 'sch-1',
    dueOn: '2026-04-20',
    nm: 'Walmart',
    amt: 16572,
    ...overrides,
  }) as unknown as FlowEvent;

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
        rng: true,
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
    } as unknown as FlowEvent;

    render(
      <MatchReviewModal
        isOpen
        matches={[trackingMatch]}
        transactions={[]}
        flowEvents={[trackingEvent]}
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
        rng: false,
        account: { id: 'acc-checking', nm: 'Checking', bal: 190000 },
        category: { id: 'cat-t', typ: 'T' },
        xfr: 'acc-savings', // destination account id
      },
      pos: 1,
      schId: 'sch-xfr',
      dueOn: '2026-04-22',
      nm: 'Move to Savings',
      amt: 5000,
    } as unknown as FlowEvent;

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
        rng: false,
        account: { id: 'acc-savings', nm: 'Savings', bal: 500000 },
        category: { id: 'cat-e', typ: 'E' },
      },
      pos: 1,
      schId: 'sch-savings-fee',
      dueOn: '2026-04-22',
      nm: 'Service Fee',
      amt: 100,
    } as unknown as FlowEvent;

    render(
      <MatchReviewModal
        isOpen
        matches={[transferMatch, savingsMatch]}
        transactions={[]}
        flowEvents={[transferEvent, savingsEvent]}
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
        rng: true,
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
    } as unknown as FlowEvent;

    const incomeEvent = {
      item: {
        id: 'item-paycheck',
        nm: 'Paycheck',
        rng: false,
        account: { id: 'acc-1', nm: 'Checking', bal: 190000 },
        category: { id: 'cat-i', typ: 'I' },
      },
      pos: 1,
      schId: 'sch-paycheck',
      dueOn: '2026-04-23',
      nm: 'Paycheck',
      amt: 10000,
    } as unknown as FlowEvent;

    render(
      <MatchReviewModal
        isOpen
        matches={[trackingExpense, incomeMatch]}
        transactions={[]}
        flowEvents={[trackingExpenseEvent, incomeEvent]}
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
    const match = buildMatch({
      transaction: {
        date: '2026-04-20',
        description: 'Walmart',
        amount: -16572,
        hash: 'h1',
      },
    });
    const eventNoHashes = buildEvent();
    const eventWithHash = buildEvent({
      item: {
        id: 'item-1',
        nm: 'Walmart',
        account: { id: 'acc-1', nm: 'Wells Fargo …7056', bal: 190000 },
        rng: false,
        txHsh: [{ h: 'h1', d: '2026-04-20' }],
      },
    } as any);

    const { rerender } = render(
      <MatchReviewModal
        isOpen
        matches={[match]}
        transactions={[]}
        flowEvents={[eventNoHashes]}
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
        flowEvents={[eventWithHash]}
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
        flowEvents={[buildEvent()]}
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
        flowEvents={[]}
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
        flowEvents={[event]}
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
        flowEvents={[event]}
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

describe('MatchReviewModal — invalid-match filter (no flowEvent)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('drops matches whose flowEvent cannot be found and never renders "Item not found"', () => {
    // Reproduces the production bug: AI returned a match for an event that
    // got resolved by an earlier batch and was filtered out of the planner
    // stream. The lookup `flowEvents.find(... === eventPos)` returns
    // undefined; the modal must drop the row, not render it as a clickable
    // "Unknown Account / Item not found" leaf that fails Zod validation
    // when the user clicks Resolve.
    const validMatch = buildMatch({ itemId: 'item-1', eventPos: 1 });
    const orphanMatch = buildMatch({
      itemId: 'item-gone',
      eventPos: 9,
      transaction: {
        date: '2026-04-20',
        description: 'Walmart',
        amount: -8236,
        hash: 'h-orphan',
      },
    });
    const onlyValidEvent = buildEvent(); // matches item-1 / pos 1 only

    render(
      <MatchReviewModal
        isOpen
        matches={[validMatch, orphanMatch]}
        transactions={[]}
        flowEvents={[onlyValidEvent]}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    );

    // Orphan must not appear in the dialog under any guise.
    expect(screen.queryByText('Item not found')).toBeNull();
    expect(screen.queryByText('Unknown Account')).toBeNull();
    // Sanity: the valid match's account still renders.
    expect(screen.getByText('Wells Fargo …7056')).toBeTruthy();
  });

  it('still keeps the AI count as the denominator after dropping invalid matches', async () => {
    // 2 matches in, 1 has no event. The summary's "Y" should be 2 (the AI's
    // original count), not 1 (post-filter). Otherwise the user wouldn't know
    // any matches were dropped.
    const validMatch = buildMatch({ itemId: 'item-1', eventPos: 1 });
    const orphanMatch = buildMatch({
      itemId: 'item-gone',
      eventPos: 9,
      transaction: {
        date: '2026-04-20',
        description: 'Walmart',
        amount: -8236,
        hash: 'h-orphan',
      },
    });
    const onlyValidEvent = buildEvent();
    const onConfirm = vi.fn().mockResolvedValue({
      transactionsAdded: 1,
      eventsResolved: 1,
      errorCount: 0,
    });

    render(
      <MatchReviewModal
        isOpen
        matches={[validMatch, orphanMatch]}
        transactions={[]}
        flowEvents={[onlyValidEvent]}
        onConfirm={onConfirm}
        onCancel={vi.fn()}
      />,
    );

    // Select the only visible leaf and resolve.
    const checkboxes = screen.getAllByRole('checkbox');
    fireEvent.click(checkboxes[checkboxes.length - 1]);
    fireEvent.click(screen.getByText(/Resolve 1 Selected Match/));

    // Wait for the success state, then assert counts. Both the summary card
    // and the success card render the count text — assert via findAllByText
    // and confirm at least one match (we don't care which).
    await screen.findByText('All Matches Resolved');
    expect(
      screen.getAllByText(/1 of 2 transactions resolved/).length,
    ).toBeGreaterThan(0);
    expect(screen.getAllByText(/1 event resolved/).length).toBeGreaterThan(0);
  });
});

describe('MatchReviewModal — SSE cascade after batch resolve (production scenario)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('drops remaining matches when their event vanishes from flowEvents (resolved tracking item)', async () => {
    // This is the exact production failure observed on 2026-05-02:
    //   1. AI returns N matches all pointing at the same tracking event
    //      (Walmart). Each match is one bank transaction.
    //   2. User resolves a subset whose total crosses the budget. Backend
    //      marks the event resolved (sts='R').
    //   3. SSE arrives. plannerEvents$ filters out resolved events, so the
    //      Walmart event is gone from the flowEvents prop.
    //   4. The remaining matches still reference Walmart's itemId+pos.
    //      Pre-fix they rendered as "Unknown Account / Item not found" and
    //      crashed Zod with "Invalid UUID" on click. Post-fix they must
    //      silently disappear and the modal must show the success card.
    const groceriesEvent = {
      item: {
        id: 'item-walmart',
        nm: 'Groceries',
        rng: true,
        account: { id: 'acc-1', nm: 'Wells Fargo …7056', bal: 100000 },
        category: { id: 'cat-1', typ: 'E' },
      },
      pos: 5,
      schId: 'sch-walmart',
      nm: 'Groceries',
      amt: 30000, // $300 budget
      periodStart: '2026-04-19',
      periodEnd: '2026-04-25',
      change: { txs: [] },
    } as unknown as FlowEvent;

    // 4 transactions all matched to the same Walmart tracking event.
    const buildWalmartMatch = (idx: number, amount: number, hash: string) => ({
      itemId: 'item-walmart',
      eventPos: 5,
      transactionIndex: idx,
      confidence: 90,
      matchReason: 'exact_name' as const,
      transaction: {
        date: '2026-04-20',
        description: `Walmart ${idx}`,
        amount,
        hash,
      },
    });
    const matches = [
      buildWalmartMatch(0, -10000, 'h-a'), // selected
      buildWalmartMatch(1, -12000, 'h-b'), // selected
      buildWalmartMatch(2, -8500, 'h-c'), // NOT selected
      buildWalmartMatch(3, -7300, 'h-d'), // NOT selected
    ];

    // Backend response: 2 transactions added, 1 event resolved
    // (the cumulative spend crossed the $300 budget).
    const onConfirm = vi.fn().mockResolvedValue({
      transactionsAdded: 2,
      eventsResolved: 1,
      errorCount: 0,
    });

    const { rerender } = render(
      <MatchReviewModal
        isOpen
        matches={matches}
        transactions={[]}
        flowEvents={[groceriesEvent]}
        onConfirm={onConfirm}
        onCancel={vi.fn()}
      />,
    );

    // Step 1: Account starts collapsed; account-level checkbox toggles ALL
    // four matches under it. To select only 2, expand and click 2 leaves.
    const accountToggle = screen.getByText('Wells Fargo …7056');
    fireEvent.click(accountToggle); // expand account
    const groupToggle = screen.getByText('Groceries');
    fireEvent.click(groupToggle); // expand tracking group

    // After expansion, leaf checkboxes are at the end of the DOM order.
    // Click the first 2 leaves to select transactions 0 and 1.
    const allCheckboxes = screen.getAllByRole('checkbox');
    // 1 account checkbox + 1 group checkbox + 4 leaf checkboxes
    const leaves = allCheckboxes.slice(2);
    fireEvent.click(leaves[0]);
    fireEvent.click(leaves[1]);

    // Step 2: Confirm — fires onConfirm(matches[0..1])
    fireEvent.click(screen.getByText(/Resolve 2 Selected Matches/));

    // Wait for handleConfirm to flush. After it runs, remainingMatches has
    // matches[2] and matches[3] (the unselected pair).
    await screen.findByText(/2 of 4 transactions resolved/);

    // Step 3: Simulate SSE — the Walmart event is now resolved and filtered
    // out of plannerEvents$. Re-render with an empty flowEvents array.
    rerender(
      <MatchReviewModal
        isOpen
        matches={matches}
        transactions={[]}
        flowEvents={[]} // <-- the event is gone
        onConfirm={onConfirm}
        onCancel={vi.fn()}
      />,
    );

    // Step 4: The remaining 2 matches must NOT render as "Item not found".
    // They should be silently dropped, and the modal should show the
    // success card with truthful counts.
    expect(screen.queryByText('Item not found')).toBeNull();
    expect(screen.queryByText('Unknown Account')).toBeNull();
    await screen.findByText('All Matches Resolved');
    expect(
      screen.getAllByText(/2 of 4 transactions resolved/).length,
    ).toBeGreaterThan(0);
    expect(screen.getAllByText(/1 event resolved/).length).toBeGreaterThan(0);
  });
});

describe('MatchReviewModal — orphan diagnostic wiring', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('calls logOrphanMatch with source/batches context when an orphan is filtered', async () => {
    const validMatch = buildMatch({ itemId: 'item-1', eventPos: 1 });
    const orphanMatch = buildMatch({
      itemId: 'item-gone',
      eventPos: 9,
      transaction: {
        date: '2026-04-20',
        description: 'Walmart',
        amount: -8236,
        hash: 'orphan-hash-x',
      },
    });

    render(
      <MatchReviewModal
        isOpen
        matches={[validMatch, orphanMatch]}
        transactions={[]}
        flowEvents={[buildEvent()]}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    );

    // The diagnostic effect runs after the render commits.
    await new Promise((r) => setTimeout(r, 0));

    expect(mockLogOrphanMatch).toHaveBeenCalledTimes(1);
    const [match, events, ctx] = mockLogOrphanMatch.mock.calls[0];
    expect(match.itemId).toBe('item-gone');
    expect(match.eventPos).toBe(9);
    expect(events.length).toBe(1); // current flowEvents snapshot
    expect(ctx.source).toBe('enhance-matches');
    expect(ctx.batchesResolved).toBe(0); // no batches resolved at modal open
  });

  it('does not re-log the same orphan on a re-render', async () => {
    const orphanMatch = buildMatch({
      itemId: 'item-gone',
      eventPos: 9,
      transaction: {
        date: '2026-04-20',
        description: 'Walmart',
        amount: -8236,
        hash: 'orphan-hash-y',
      },
    });

    const { rerender } = render(
      <MatchReviewModal
        isOpen
        matches={[orphanMatch]}
        transactions={[]}
        flowEvents={[]}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    await new Promise((r) => setTimeout(r, 0));
    expect(mockLogOrphanMatch).toHaveBeenCalledTimes(1);

    // Re-render with the same orphan still present (e.g., another SSE tick).
    rerender(
      <MatchReviewModal
        isOpen
        matches={[orphanMatch]}
        transactions={[]}
        flowEvents={[]}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    await new Promise((r) => setTimeout(r, 0));
    expect(mockLogOrphanMatch).toHaveBeenCalledTimes(1); // dedup held
  });

  it('does not log when every match has a valid flowEvent', async () => {
    render(
      <MatchReviewModal
        isOpen
        matches={[buildMatch()]}
        transactions={[]}
        flowEvents={[buildEvent()]}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    await new Promise((r) => setTimeout(r, 0));
    expect(mockLogOrphanMatch).not.toHaveBeenCalled();
  });
});

describe('MatchReviewModal — counts use API result, not selection length', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('shows API-driven transactions/events counts after a batch confirm', async () => {
    // Simulates the tracking-item case: user selects 3 transactions for one
    // event; backend adds all 3 transactions but only 1 event resolves
    // (the cumulative total crossed the budget). The summary must say
    // "3 ... transactions resolved • 1 event resolved" — never "3 events".
    const m1 = buildMatch({
      transactionIndex: 0,
      transaction: {
        date: '2026-04-20',
        description: 'Walmart 1',
        amount: -1000,
        hash: 'h-a',
      },
    });
    const m2 = buildMatch({
      transactionIndex: 1,
      transaction: {
        date: '2026-04-20',
        description: 'Walmart 2',
        amount: -2000,
        hash: 'h-b',
      },
    });
    const m3 = buildMatch({
      transactionIndex: 2,
      transaction: {
        date: '2026-04-20',
        description: 'Walmart 3',
        amount: -3000,
        hash: 'h-c',
      },
    });
    const trackingEvent = {
      item: {
        id: 'item-1',
        nm: 'Groceries',
        rng: true,
        account: { id: 'acc-1', nm: 'Checking', bal: 100000 },
        category: { id: 'cat-1', typ: 'E' },
      },
      pos: 1,
      schId: 'sch-1',
      nm: 'Groceries',
      amt: 5000,
      periodStart: '2026-04-19',
      periodEnd: '2026-04-25',
      change: { txs: [] },
    } as unknown as FlowEvent;
    const onConfirm = vi.fn().mockResolvedValue({
      transactionsAdded: 3,
      eventsResolved: 1,
      errorCount: 0,
    });

    render(
      <MatchReviewModal
        isOpen
        matches={[m1, m2, m3]}
        transactions={[]}
        flowEvents={[trackingEvent]}
        onConfirm={onConfirm}
        onCancel={vi.fn()}
      />,
    );

    // Account collapsed by default; the account-level checkbox toggles all.
    const checkboxes = screen.getAllByRole('checkbox');
    fireEvent.click(checkboxes[checkboxes.length - 1]);

    fireEvent.click(screen.getByText(/Resolve 3 Selected Matches/));

    // Wait for the success card, then assert counts via getAllByText (the
    // count text appears in both the summary card and the success card).
    await screen.findByText('All Matches Resolved');
    expect(
      screen.getAllByText(/3 of 3 transactions resolved/).length,
    ).toBeGreaterThan(0);
    expect(screen.getAllByText(/1 event resolved/).length).toBeGreaterThan(0);
    // Singular "event", not "events", when count is 1.
    expect(screen.queryByText(/1 events resolved/)).toBeNull();
  });
});

describe('MatchReviewModal — recorded match edge', () => {
  const recordedEvent = (tx: Record<string, unknown>) =>
    buildEvent({
      change: { txs: [{ amount: -16572, date: '2026-04-20', ...tx }] },
    } as any);

  function openReview(event: FlowEvent) {
    const onConfirm = vi.fn().mockResolvedValue({
      transactionsAdded: 0,
      eventsResolved: 0,
      errorCount: 0,
    });
    render(
      <MatchReviewModal
        isOpen
        matches={[buildMatch()]}
        transactions={[]}
        flowEvents={[event]}
        onConfirm={onConfirm}
        onCancel={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByText('Wells Fargo …7056'));
    return onConfirm;
  }

  it('names a receipt and toggles the edge without saving or clearing the box', () => {
    const onConfirm = openReview(recordedEvent({ rcptId: 'receipt-1' }));
    expect(
      screen.getByText('Receipt for $165.72 already on this event'),
    ).toBeTruthy();
    expect(screen.queryByText('Possible duplicate')).toBeNull();
    expect(screen.queryByText("It's the Same Purchase")).toBeNull();
    expect(screen.queryByText('Keep Both')).toBeNull();
    const edge = screen.getByTestId('recorded-edge');
    expect(edge.textContent).toBe("Don't add again");
    expect(screen.getByText(/Resolve 1 Selected Match/)).toBeTruthy();
    fireEvent.click(edge);
    expect(screen.getByTestId('recorded-edge').textContent).toBe(
      'Add this too',
    );
    expect(screen.getByText(/Resolve 1 Selected Match/)).toBeTruthy();
    expect(onConfirm).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('recorded-edge'));
    expect(screen.getByTestId('recorded-edge').textContent).toBe(
      "Don't add again",
    );
  });

  it('names a typed transaction and sends keep on resolve', async () => {
    const onConfirm = openReview(recordedEvent({}));
    expect(screen.getByText('You entered $165.72 on this event')).toBeTruthy();
    fireEvent.click(screen.getByText(/Resolve 1 Selected Match/));
    await waitFor(() =>
      expect(onConfirm).toHaveBeenCalledWith([
        expect.objectContaining({ recorded: 'keep' }),
      ]),
    );
    expect(onConfirm.mock.calls[0][0][0].existingReceiptId).toBeUndefined();
  });

  it('omits the edge on an ordinary match', () => {
    render(
      <MatchReviewModal
        isOpen
        matches={[buildMatch()]}
        transactions={[]}
        flowEvents={[buildEvent()]}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByText('Wells Fargo …7056'));
    expect(screen.queryByTestId('recorded-edge')).toBeNull();
    expect(screen.getByText(/Resolve 0 Selected Matches/)).toBeTruthy();
  });
});

describe('MatchReviewModal — recorded keep projection', () => {
  const accountEvent = (tx: Record<string, unknown>) =>
    buildEvent({
      change: { txs: [{ amount: -10000, date: '2026-04-20', ...tx }] },
    } as any);

  function renderKeep(event: FlowEvent, bankAmount: number) {
    render(
      <MatchReviewModal
        isOpen
        matches={[
          buildMatch({
            transaction: {
              date: '2026-04-20',
              description: 'Walmart',
              amount: bankAmount,
              hash: 'h-keep',
            },
          }),
        ]}
        transactions={[]}
        flowEvents={[event]}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
  }

  it("projects no movement for a typed row left on Don't add again", async () => {
    renderKeep(
      buildEvent({
        change: { txs: [{ amount: -16572, date: '2026-04-20' }] },
      } as any),
      16572,
    );
    await screen.findByText(/Resolve 1 Selected Match/);
    expect(screen.queryByText('Projected Balance:')).toBeNull();
  });

  it('projects the deferred receipt amount, then the bank amount after Add this too', async () => {
    renderKeep(
      accountEvent({ rcptId: 'receipt-1', def: true, amount: -10000 }),
      10400,
    );
    await screen.findByText(/Resolve 1 Selected Match/);
    expect(screen.getByText('$1800.00')).toBeTruthy();
    expect(screen.queryByText('$1796.00')).toBeNull();

    fireEvent.click(screen.getByText('Wells Fargo …7056'));
    fireEvent.click(screen.getByTestId('recorded-edge'));
    expect(screen.getByText('$1796.00')).toBeTruthy();
  });

  it('projects no movement when the receipt was already applied', async () => {
    renderKeep(accountEvent({ rcptId: 'receipt-1', amount: -10000 }), 10400);
    await screen.findByText(/Resolve 1 Selected Match/);
    expect(screen.queryByText('Projected Balance:')).toBeNull();
  });
});
