/**
 * usePlannerMode.processAIResponse: the copy-paste AI matching path parses the
 * model's `flowId`-keyed output (slice 5.1 wire key) through the shared schema
 * and hands the flat MatchReviewModal payload to config.onSuccess.
 */

import { describe, it, expect, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { usePlannerMode, type PlannerModeConfig } from './usePlannerMode';

const aiResponse = JSON.stringify([
  {
    actId: 'acct-1',
    events: [
      { flowId: 'flow-1', pos: 3, trk: false, matches: [{ hash: 'hash-1' }] },
    ],
  },
]);

function config(onSuccess: PlannerModeConfig['onSuccess']): PlannerModeConfig {
  return {
    fileNames: ['checking.csv'],
    fileContents: { 'checking.csv': 'Date,Description,Amount' },
    accountNames: { 'checking.csv': 'Checking' },
    transactionText: '',
    parsedTransactionsByFile: {
      'checking.csv': [
        {
          date: '2026-07-01',
          description: 'NETFLIX',
          amount: -15.99,
          hash: 'hash-1',
        } as never,
      ],
    },
    budgetAccounts: [],
    plannerItems: [],
    isPremium: false,
    budgetCurrency: 'USD',
    onSuccess,
  };
}

describe('usePlannerMode.processAIResponse (flowId wire key)', () => {
  it('parses the pasted AI output and delivers the flat match payload', async () => {
    const onSuccess = vi.fn();
    const { result } = renderHook(() => usePlannerMode(config(onSuccess)));

    await act(async () => {
      await result.current.processAIResponse(aiResponse);
    });

    expect(onSuccess).toHaveBeenCalledTimes(1);
    const payload = onSuccess.mock.calls[0]![0] as {
      matches: Array<Record<string, unknown>>;
      transactions: Array<Record<string, unknown>>;
      summary: Record<string, unknown>;
    };
    expect(payload.matches[0]).toMatchObject({
      itemId: 'flow-1',
      eventPos: 3,
      transactionIndex: 0,
    });
    expect(payload.transactions[0]).toMatchObject({ hash: 'hash-1' });
    expect(payload.summary).toMatchObject({ matchedCount: 1 });
    expect(result.current.error).toBeNull();
  });

  it('surfaces a schema-validation failure (legacy itmId output no longer parses a match)', async () => {
    const onSuccess = vi.fn();
    const { result } = renderHook(() => usePlannerMode(config(onSuccess)));

    const legacy = JSON.stringify([
      {
        actId: 'acct-1',
        events: [
          {
            itmId: 'flow-1',
            pos: 3,
            trk: false,
            matches: [{ hash: 'hash-1' }],
          },
        ],
      },
    ]);

    await act(async () => {
      await result.current.processAIResponse(legacy);
    });

    expect(onSuccess).not.toHaveBeenCalled();
    expect(result.current.error).not.toBe('');
  });
});

describe('usePlannerMode.processTransactionMatching (non-premium prompt path)', () => {
  it('builds the planner prompt over the account flow events (frequency buffer + account filter)', async () => {
    const onSuccess = vi.fn();
    const cfg = config(onSuccess);
    cfg.accountNames = { 'checking.csv': 'acct-1' };
    cfg.budgetAccounts = [{ id: 'acct-1', nm: 'Checking' }] as never;
    const due = new Date('2026-07-05T12:00:00Z');
    cfg.plannerItems = [
      // Tracking flow event on the target account, monthly schedule.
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
          trk: true,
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
          trk: false,
          account: { id: 'acct-OTHER', nm: 'Savings' },
          sch: [{ weekly: true, evy: 2 }],
        },
      },
    ] as never;

    const { result } = renderHook(() => usePlannerMode(cfg));

    await act(async () => {
      await result.current.processTransactionMatching();
    });

    // Non-premium: the prompt is generated for copy/paste.
    expect(result.current.generatedPrompt).toBeTruthy();
    expect(result.current.generatedPrompt).toContain('Rent');
    // The other account's flow is not part of this file's section.
    expect(result.current.generatedPrompt).not.toContain('Salary');
  });
});
