/**
 * Tests for useBalanceChangeToast (D9 / slice 7b-2).
 *
 * The hook listens for the server-authoritative balance signal on composite
 * SSE events and surfaces ONE consolidated before/after toast per burst, for
 * the user's own action only. These tests drive the captured composite handler
 * directly and advance fake timers to settle the 500ms debounce.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { renderHook } from '@testing-library/react';

const { presentMock, sseHandlers, storeMock } = vi.hoisted(() => ({
  presentMock: vi.fn(),
  sseHandlers: new Map<string, (event: unknown) => void>(),
  storeMock: {
    currentSelectedBudget: { cur: 'USD' } as { cur: string } | null,
    currentAccounts: [] as Array<{ id: string; nm: string }> | null,
    budgetId: 'b1' as string | null,
  },
}));

vi.mock('@/core/hooks/useAppToast', () => ({
  useAppToast: () => ({ present: presentMock }),
}));

vi.mock('@/services/DataSyncSSEService', () => ({
  dataSyncSSE: {
    subscribe: (name: string, handler: (event: unknown) => void) => {
      sseHandlers.set(name, handler);
      return () => sseHandlers.delete(name);
    },
  },
}));

vi.mock('@/services/api/EntityStateStore', () => ({
  EntityStateStore: { getInstance: () => storeMock },
}));

import { useBalanceChangeToast } from './useBalanceChangeToast';
import {
  recordOwnAction,
  _resetOwnActionsForTesting,
} from '@/services/sse/ownActionCorrelations';

interface BalanceChange {
  accountId: string;
  before: number;
  after: number;
}

function fireComposite(event: {
  correlationId?: string;
  budgetId?: string;
  data?: { balanceChanges?: BalanceChange[] };
}): void {
  const handler = sseHandlers.get('composite');
  if (!handler) throw new Error('composite handler not registered');
  handler(event);
}

function fireAccount(event: {
  entityId?: string;
  correlationId?: string;
  budgetId?: string;
  balanceChange?: { before: number; after: number };
}): void {
  const handler = sseHandlers.get('account');
  if (!handler) throw new Error('account handler not registered');
  handler(event);
}

describe('useBalanceChangeToast', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    presentMock.mockReset();
    sseHandlers.clear();
    _resetOwnActionsForTesting();
    storeMock.currentSelectedBudget = { cur: 'USD' };
    storeMock.budgetId = 'b1';
    storeMock.currentAccounts = [
      { id: 'acc-1', nm: 'Checking' },
      { id: 'acc-2', nm: 'Savings' },
    ];
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows one before/after toast for the user's own single-account change", () => {
    renderHook(() => useBalanceChangeToast());
    recordOwnAction('cid-own');

    fireComposite({
      correlationId: 'cid-own',
      budgetId: 'b1',
      data: {
        balanceChanges: [{ accountId: 'acc-1', before: 123456, after: 118026 }],
      },
    });
    expect(presentMock).not.toHaveBeenCalled(); // debounced

    vi.advanceTimersByTime(500);

    expect(presentMock).toHaveBeenCalledTimes(1);
    const { message, color } = presentMock.mock.calls[0][0];
    expect(message).toContain('Checking: $1,234.56 to $1,180.26');
    expect(color).toBe('medium');
  });

  it('consolidates a multi-account change into one toast', () => {
    renderHook(() => useBalanceChangeToast());
    recordOwnAction('cid-multi');

    fireComposite({
      correlationId: 'cid-multi',
      budgetId: 'b1',
      data: {
        balanceChanges: [
          { accountId: 'acc-1', before: 100000, after: 90000 },
          { accountId: 'acc-2', before: 50000, after: 55000 },
        ],
      },
    });
    vi.advanceTimersByTime(500);

    expect(presentMock).toHaveBeenCalledTimes(1);
    const { message } = presentMock.mock.calls[0][0];
    expect(message).toContain('Checking: $1,000.00 to $900.00');
    expect(message).toContain('Savings: $500.00 to $550.00');
  });

  it('coalesces a burst within the debounce window, reporting the net per account', () => {
    renderHook(() => useBalanceChangeToast());
    recordOwnAction('cid-a');
    recordOwnAction('cid-b');

    fireComposite({
      correlationId: 'cid-a',
      budgetId: 'b1',
      data: {
        balanceChanges: [{ accountId: 'acc-1', before: 100000, after: 90000 }],
      },
    });
    vi.advanceTimersByTime(200); // still within the burst
    fireComposite({
      correlationId: 'cid-b',
      budgetId: 'b1',
      data: {
        balanceChanges: [{ accountId: 'acc-1', before: 90000, after: 80000 }],
      },
    });
    vi.advanceTimersByTime(500);

    expect(presentMock).toHaveBeenCalledTimes(1);
    // before from the first event, after from the last: 1000.00 -> 800.00.
    expect(presentMock.mock.calls[0][0].message).toContain(
      'Checking: $1,000.00 to $800.00',
    );
  });

  it("does not toast for a co-editor's change (foreign correlation id)", () => {
    renderHook(() => useBalanceChangeToast());
    // No recordOwnAction for this id -> not ours.
    fireComposite({
      correlationId: 'cid-someone-else',
      budgetId: 'b1',
      data: {
        balanceChanges: [{ accountId: 'acc-1', before: 100000, after: 90000 }],
      },
    });
    vi.advanceTimersByTime(500);
    expect(presentMock).not.toHaveBeenCalled();
  });

  it('shows nothing when no balance moved (empty balanceChanges)', () => {
    renderHook(() => useBalanceChangeToast());
    recordOwnAction('cid-empty');
    fireComposite({
      correlationId: 'cid-empty',
      budgetId: 'b1',
      data: { balanceChanges: [] },
    });
    vi.advanceTimersByTime(500);
    expect(presentMock).not.toHaveBeenCalled();
  });

  it('shows nothing for a net-zero change', () => {
    renderHook(() => useBalanceChangeToast());
    recordOwnAction('cid-zero');
    fireComposite({
      correlationId: 'cid-zero',
      budgetId: 'b1',
      data: {
        balanceChanges: [{ accountId: 'acc-1', before: 5000, after: 5000 }],
      },
    });
    vi.advanceTimersByTime(500);
    expect(presentMock).not.toHaveBeenCalled();
  });

  it('ignores a change on a different budget than the active one', () => {
    renderHook(() => useBalanceChangeToast());
    recordOwnAction('cid-other-budget');
    fireComposite({
      correlationId: 'cid-other-budget',
      budgetId: 'b2',
      data: {
        balanceChanges: [{ accountId: 'acc-1', before: 100000, after: 90000 }],
      },
    });
    vi.advanceTimersByTime(500);
    expect(presentMock).not.toHaveBeenCalled();
  });

  it('falls back to a generic account label when the account is unknown', () => {
    renderHook(() => useBalanceChangeToast());
    recordOwnAction('cid-unknown-acct');
    fireComposite({
      correlationId: 'cid-unknown-acct',
      budgetId: 'b1',
      data: {
        balanceChanges: [
          { accountId: 'acc-gone', before: 100000, after: 90000 },
        ],
      },
    });
    vi.advanceTimersByTime(500);
    expect(presentMock).toHaveBeenCalledTimes(1);
    expect(presentMock.mock.calls[0][0].message).toContain(
      'Account: $1,000.00 to $900.00',
    );
  });

  it('clears the pending toast and unsubscribes on unmount', () => {
    const { unmount } = renderHook(() => useBalanceChangeToast());
    recordOwnAction('cid-unmount');
    fireComposite({
      correlationId: 'cid-unmount',
      budgetId: 'b1',
      data: {
        balanceChanges: [{ accountId: 'acc-1', before: 100000, after: 90000 }],
      },
    });

    unmount();
    expect(sseHandlers.has('composite')).toBe(false); // unsubscribed
    expect(sseHandlers.has('account')).toBe(false); // both unsubscribed
    vi.advanceTimersByTime(500);
    expect(presentMock).not.toHaveBeenCalled(); // timer was cleared
  });

  // --- slice 7b-3: single-account events (manual edit, receipt delete/detach) ---

  it("shows a before/after toast for the user's own single-account event", () => {
    renderHook(() => useBalanceChangeToast());
    recordOwnAction('cid-acct');

    fireAccount({
      entityId: 'acc-1',
      correlationId: 'cid-acct',
      budgetId: 'b1',
      balanceChange: { before: -190000, after: 0 },
    });
    expect(presentMock).not.toHaveBeenCalled(); // debounced

    vi.advanceTimersByTime(500);
    expect(presentMock).toHaveBeenCalledTimes(1);
    expect(presentMock.mock.calls[0][0].message).toContain(
      'Checking: -$1,900.00 to $0.00',
    );
  });

  it('ignores an account event with no balanceChange (a field-only edit)', () => {
    renderHook(() => useBalanceChangeToast());
    recordOwnAction('cid-field-edit');
    fireAccount({
      entityId: 'acc-1',
      correlationId: 'cid-field-edit',
      budgetId: 'b1',
      // no balanceChange -> nothing moved.
    });
    vi.advanceTimersByTime(500);
    expect(presentMock).not.toHaveBeenCalled();
  });

  it("ignores a co-editor's account event (foreign correlation id)", () => {
    renderHook(() => useBalanceChangeToast());
    fireAccount({
      entityId: 'acc-1',
      correlationId: 'cid-not-mine',
      budgetId: 'b1',
      balanceChange: { before: 100000, after: 90000 },
    });
    vi.advanceTimersByTime(500);
    expect(presentMock).not.toHaveBeenCalled();
  });

  it('coalesces an account event and a composite event in the same burst into ONE toast', () => {
    renderHook(() => useBalanceChangeToast());
    recordOwnAction('cid-reverse'); // phase 1 reverse (vacated account)
    recordOwnAction('cid-repost'); // phase 2 composite (new account)

    // Cross-account re-confirm: the vacated account comes back via an account event,
    // the new account moves via the composite event - one consolidated toast.
    fireAccount({
      entityId: 'acc-1',
      correlationId: 'cid-reverse',
      budgetId: 'b1',
      balanceChange: { before: -190000, after: 0 },
    });
    vi.advanceTimersByTime(200);
    fireComposite({
      correlationId: 'cid-repost',
      budgetId: 'b1',
      data: {
        balanceChanges: [{ accountId: 'acc-2', before: 0, after: -190000 }],
      },
    });
    vi.advanceTimersByTime(500);

    expect(presentMock).toHaveBeenCalledTimes(1);
    const { message } = presentMock.mock.calls[0][0];
    expect(message).toContain('Checking: -$1,900.00 to $0.00');
    expect(message).toContain('Savings: $0.00 to -$1,900.00');
  });
});
