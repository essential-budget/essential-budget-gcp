/**
 * The pure AI match-response parser (extracted from usePlannerMode for the
 * Item -> Flow rename, slice 5.1): the model output key is `flowId` (formerly
 * `itmId`), transactions dedupe by date/description/amount, amounts convert
 * to minor units, and unknown/missing hashes are skipped (never invented).
 */

import { describe, it, expect, vi } from 'vitest';
import { processAIMatchResponseData } from './usePlannerMode';

const tx = (over: Record<string, unknown> = {}) => ({
  date: '2026-07-01',
  description: 'NETFLIX',
  amount: -15.99,
  hash: 'hash-1',
  ...over,
});

describe('processAIMatchResponseData', () => {
  it('maps flowId-keyed events onto flat matches with original transaction data', () => {
    const out = processAIMatchResponseData(
      [
        {
          actId: 'acct-1',
          events: [
            {
              flowId: 'flow-1',
              pos: 2,
              trk: false,
              matches: [{ hash: 'hash-1' }],
            },
          ],
        },
      ],
      'USD',
      [tx() as never],
    );

    expect(out.summary).toEqual({
      totalTransactions: 1,
      matchedCount: 1,
      unmatchedCount: 0,
      skippedHashes: 0,
    });
    expect(out.transactions[0]).toMatchObject({
      description: 'NETFLIX',
      amount: 1599, // minor units, absolute
      type: 'debit',
      hash: 'hash-1',
    });
    expect(out.matches[0]).toMatchObject({
      itemId: 'flow-1',
      eventPos: 2,
      transactionIndex: 0,
      isTracking: false,
      matchReason: 'bank_name',
    });
  });

  it('skips matches with missing or unknown hashes and reports them', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const out = processAIMatchResponseData(
        [
          {
            actId: 'acct-1',
            events: [
              {
                flowId: 'flow-1',
                pos: 0,
                trk: true,
                matches: [{ hash: '' }, { hash: 'not-a-known-hash' }],
              },
            ],
          },
        ],
        'USD',
        [tx() as never],
      );
      expect(out.matches).toEqual([]);
      expect(out.summary.skippedHashes).toBe(1); // only the unknown one counts
      expect(warn).toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });

  it('dedupes the same transaction across events and flags tracking matches', () => {
    const out = processAIMatchResponseData(
      [
        {
          actId: 'acct-1',
          events: [
            {
              flowId: 'flow-1',
              pos: 0,
              trk: true,
              matches: [{ hash: 'hash-1' }],
            },
            {
              flowId: 'flow-2',
              pos: 1,
              trk: false,
              matches: [{ hash: 'hash-1' }],
            },
          ],
        },
      ],
      'USD',
      [tx() as never],
    );
    expect(out.transactions).toHaveLength(1);
    expect(out.matches).toHaveLength(2);
    expect(out.matches[0]).toMatchObject({
      itemId: 'flow-1',
      matchReason: 'category_amount',
      isTracking: true,
    });
    expect(out.matches[1]).toMatchObject({ itemId: 'flow-2' });
  });
});
