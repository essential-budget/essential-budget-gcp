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

describe('MatchReviewModal — projected balance (P2.8)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('projects from accountBalance + new selected only — no existing-tx double count', () => {
    // Tracking item with one existing tx already on its change record. The
    // bank balance (account.bal) already reflects the existing tx (it came
    // through Plaid sync), so the projection must add only the new selected
    // amount on top — not new + existing.
    const trackingMatch = buildMatch({
      transaction: {
        date: '2026-04-22',
        description: 'Walmart',
        amount: -3500, // new expense
        hash: 'h-new',
      },
    });

    const trackingEvent = {
      item: {
        id: 'item-1',
        nm: 'Groceries',
        trk: true,
        account: { id: 'acc-1', nm: 'Checking', bal: 190000 },
      },
      pos: 1,
      schId: 'sch-1',
      nm: 'Groceries',
      amt: 5000, // weekly budget $50
      periodStart: '2026-04-19',
      periodEnd: '2026-04-25',
      change: {
        txs: [{ amount: -2000 }], // existing tx already in account.bal
      },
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

    // Select the tracking match leaf so willResolve fires (5500 abs >= 5000 budget).
    const checkboxes = screen.getAllByRole('checkbox');
    fireEvent.click(checkboxes[checkboxes.length - 1]);

    // Old buggy math: $1900.00 + (-35.00 + -20.00) = $1845.00
    // New correct math: $1900.00 + (-35.00)         = $1865.00
    expect(screen.getByText('$1865.00')).toBeTruthy();
    expect(screen.queryByText('$1845.00')).toBeNull();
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
