/**
 * usePlannerMode.processTransactionMatching builds the per-account sections
 * the matcher endpoint receives: each uploaded file becomes one section with
 * its budget account's flow events (filtered to that account and to the
 * transactions' date range, widened by a frequency buffer) and the parsed
 * transactions with their hashes. The backend builds the prompt from these,
 * so this is the client's whole contribution to the request.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';

const { fetchWithAuth } = vi.hoisted(() => ({ fetchWithAuth: vi.fn() }));
vi.mock('@/services/api/fetchWithAuth', () => ({ fetchWithAuth }));
vi.mock('@/config/api', () => ({ buildApiUrl: (p: string) => p }));

import { usePlannerMode, type PlannerModeConfig } from './usePlannerMode';

const due = new Date('2026-07-05T12:00:00Z');
const parsedTx = {
  date: '2026-07-01',
  description: 'RENT PAYMENT',
  amount: -1200,
  hash: 'hash-1',
  index: 0,
};

function config(onSuccess: PlannerModeConfig['onSuccess']): PlannerModeConfig {
  return {
    fileNames: ['checking.csv'],
    fileContents: { 'checking.csv': 'Date,Description,Amount' },
    accountNames: { 'checking.csv': 'acct-1' },
    transactionText: 'Date,Description,Amount\n2026-07-01,RENT PAYMENT,-1200',
    parsedTransactionsByFile: { 'checking.csv': [parsedTx] },
    budgetAccounts: [{ id: 'acct-1', nm: 'Checking' }] as never,
    plannerItems: [
      // Range flow event on the target account, monthly schedule.
      {
        id: 'flow-1-1',
        pos: 1,
        schId: 'sch-1',
        nm: 'Rent',
        amt: -120000,
        dueOn: due,
        payOn: due,
        sts: 'S',
        item: {
          id: 'flow-1',
          nm: 'Rent',
          rng: true,
          account: { id: 'acct-1', nm: 'Checking' },
          sch: [{ evy: 1, dts: [1] }],
        },
      },
      // A different account: must be filtered OUT of this file's section.
      {
        id: 'flow-2-1',
        pos: 1,
        schId: 'sch-2',
        nm: 'Salary',
        amt: 500000,
        dueOn: due,
        payOn: due,
        sts: 'S',
        item: {
          id: 'flow-2',
          nm: 'Salary',
          rng: false,
          account: { id: 'acct-OTHER', nm: 'Savings' },
          sch: [{ weekly: true, evy: 2 }],
        },
      },
    ] as never,
    budgetId: 'budget-1',
    budgetCurrency: 'USD',
    onSuccess,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  fetchWithAuth.mockResolvedValue({
    ok: true,
    json: async () => ({ success: true, data: [] }),
  });
});

describe('usePlannerMode.processTransactionMatching (account sections)', () => {
  it("sends one section per file with that account's flow events and hashed transactions", async () => {
    const onSuccess = vi.fn();
    const { result } = renderHook(() => usePlannerMode(config(onSuccess)));

    await act(async () => {
      await result.current.processTransactionMatching({
        preParsedTransactions: [parsedTx],
      });
    });

    expect(fetchWithAuth).toHaveBeenCalledTimes(1);
    const [url, init] = fetchWithAuth.mock.calls[0];
    expect(url).toBe('/api/budgets/match-transactions');
    const body = JSON.parse(init.body);
    expect(body.budgetId).toBe('budget-1');
    expect(body.budgetCurrency).toBe('USD');
    expect(body.accountSections).toHaveLength(1);

    const [section] = body.accountSections;
    expect(section.accountId).toBe('acct-1');
    expect(section.accountName).toBe('Checking');
    // The parsed transaction rides along with its hash.
    expect(section.content).toContain('Date,Description,Amount,Hash');
    expect(section.content).toContain('"RENT PAYMENT",-1200,"hash-1"');
    // Only this account's events, in the matcher's wire shape.
    const names = section.scheduledItemEvents.map((e: any) => e.nm);
    expect(names).toContain('Rent');
    expect(names).not.toContain('Salary');
    expect(section.scheduledItemEvents[0]).toMatchObject({
      itemId: 'flow-1',
      pos: 1,
      rng: true,
      frequency: 'monthly',
    });
    // An empty match list is still a success for the caller.
    expect(onSuccess).toHaveBeenCalledTimes(1);
  });

  it('skips transactions the budget has already matched, and reports it', async () => {
    const onSuccess = vi.fn();
    const cfg = config(onSuccess);
    // The Rent flow already holds this transaction's hash.
    (cfg.plannerItems[0] as any).item.txHsh = [{ h: 'hash-1' }];
    const { result } = renderHook(() => usePlannerMode(cfg));

    await act(async () => {
      await result.current.processTransactionMatching({
        preParsedTransactions: [parsedTx],
      });
    });

    // Nothing new to match: no request, and the caller hears why.
    expect(fetchWithAuth).not.toHaveBeenCalled();
    expect(onSuccess).toHaveBeenCalledWith(
      expect.objectContaining({
        matches: [],
        message: expect.stringContaining('already been processed'),
      }),
    );
  });
});
