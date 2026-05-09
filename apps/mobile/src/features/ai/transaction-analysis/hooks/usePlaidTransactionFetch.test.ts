/**
 * Unit tests for the usePlaidTransactionFetch wrapper.
 *
 * Pinning: when the inner Plaid fetch returns ITEM_LOGIN_REQUIRED, the
 * wrapper must surface the typed error to its caller so the Match flow
 * can render reconnect guidance, instead of collapsing every failure to
 * a "no transactions found" empty state.
 *
 * This regression is documented in
 * docs/code-reviews/2026-05-07-plaid-pending-changes-review.md (P1) and
 * docs/production-incidents/2026-05-07-plaid-sync-gate-shadowed-by-env.md.
 * Before this change, the wrapper destructured only `fetchTransactions`
 * from the inner hook and discarded its `error` state, then returned
 * `null` for both empty and failed responses. The caller in
 * useReconciliationHandlers treated that `null` as "no transactions" and
 * the Reconnect prompt was never rendered.
 *
 * Strategy: mock the inner `usePlaidTransactions` hook directly. That
 * keeps the test focused on the wrapper's branching logic without
 * pulling in the full firebase + SSE + ApiClient transitive import
 * chain that the real hook brings along.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';

const { mockFetchTransactions, mockFetchWithAuth } = vi.hoisted(() => ({
  mockFetchTransactions: vi.fn(),
  mockFetchWithAuth: vi.fn(),
}));

vi.mock('@/features/plaid', () => ({
  usePlaidTransactions: () => ({ fetchTransactions: mockFetchTransactions }),
  convertPlaidTransactions: (txs: unknown) => txs,
  buildPlaidFileHandlingState: (_txs: unknown, accountId: string) => ({
    fileNames: [`plaid-${accountId}.csv`],
    fileContents: { [`plaid-${accountId}.csv`]: 'date,description,amount\n' },
    fileSizes: { [`plaid-${accountId}.csv`]: 100 },
    parsedTransactionsByFile: { [`plaid-${accountId}.csv`]: [] },
    accountNames: { [`plaid-${accountId}.csv`]: accountId },
    transactionText: 'date,description,amount\n',
    parsedTransactions: [],
  }),
}));

vi.mock('@/services/api/fetchWithAuth', () => ({
  fetchWithAuth: mockFetchWithAuth,
}));

vi.mock('@/config/api', () => ({
  buildApiUrl: (path: string) => path,
}));

import { usePlaidTransactionFetch } from './usePlaidTransactionFetch';

describe('usePlaidTransactionFetch.fetchAndConvert', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('surfaces ITEM_LOGIN_REQUIRED so the Match flow can render reconnect guidance', async () => {
    // Inner hook reports the typed error from a 409 ITEM_LOGIN_REQUIRED
    // response. The wrapper must propagate this so the caller (Match
    // handler in useReconciliationHandlers) can render the Reconnect
    // prompt instead of the generic "No transactions found" empty-state
    // message.
    mockFetchTransactions.mockResolvedValueOnce({
      kind: 'error',
      error: {
        type: 'ITEM_LOGIN_REQUIRED',
        message: 'Your Chase connection needs to be updated',
        itemId: 'item-uuid',
        institutionName: 'Chase',
      },
    });

    const { result } = renderHook(() => usePlaidTransactionFetch());

    let outcome: any;
    await act(async () => {
      outcome = await result.current.fetchAndConvert(
        ['plaid-account-uuid'],
        [{ id: 'budget-account', plaidAccountId: 'plaid-account-uuid' }],
      );
    });

    expect(outcome.kind).toBe('plaid_error');
    expect(outcome.error.type).toBe('ITEM_LOGIN_REQUIRED');
    expect(outcome.error.message).toContain('Chase');
    expect(outcome.error.message).toMatch(/needs to be updated/i);
    expect(outcome.error.itemId).toBe('item-uuid');
    expect(outcome.error.institutionName).toBe('Chase');
  });

  it('surfaces a generic Plaid error so the Match flow can show the actual cause', async () => {
    // Non-reauth typed errors (RATE_LIMIT, GENERIC) also propagate as
    // plaid_error so callers do not silently mislabel a real failure as
    // "no transactions".
    mockFetchTransactions.mockResolvedValueOnce({
      kind: 'error',
      error: {
        type: 'GENERIC',
        message: 'Backend exploded',
      },
    });

    const { result } = renderHook(() => usePlaidTransactionFetch());

    let outcome: any;
    await act(async () => {
      outcome = await result.current.fetchAndConvert(
        ['plaid-account-uuid'],
        [{ id: 'budget-account', plaidAccountId: 'plaid-account-uuid' }],
      );
    });

    expect(outcome.kind).toBe('plaid_error');
    expect(outcome.error.type).toBe('GENERIC');
    expect(outcome.error.message).toContain('Backend exploded');
  });

  it('returns kind=empty when the Plaid fetch succeeds but no transactions are produced', async () => {
    // Sync call succeeds with an empty list; stored-transactions returns
    // nothing for the requested accounts. The wrapper must report this
    // distinctly from the error case so the caller can keep its existing
    // empty-state copy.
    mockFetchTransactions.mockResolvedValueOnce({
      kind: 'ok',
      data: {
        accounts: [],
        transactions: [],
        summary: { totalFetched: 0, newCount: 0, duplicateCount: 0 },
      },
    });
    mockFetchWithAuth.mockResolvedValueOnce({
      ok: true,
      json: () => Promise.resolve({ accounts: [], transactions: [], total: 0 }),
    });

    const { result } = renderHook(() => usePlaidTransactionFetch());

    let outcome: any;
    await act(async () => {
      outcome = await result.current.fetchAndConvert(
        ['plaid-account-uuid'],
        [{ id: 'budget-account', plaidAccountId: 'plaid-account-uuid' }],
      );
    });

    expect(outcome.kind).toBe('empty');
  });
});
