/**
 * Unit tests: triage grouping (Plan 3 section 5). The categorization is the
 * triage screen's core logic; the modal just renders these buckets.
 */

import { describe, it, expect } from 'vitest';
import type { Receipt } from '@my-eb-app/shared/schemas/budget-tracker';
import { defaultSelectedMatchIds, groupBatchReceipts } from './batchTriage';
import type { ReceiptMatchCandidate } from '../services/ReceiptApiService';

function r(overrides: Partial<Receipt> & { id: string }): Receipt {
  return {
    bgt: 'b-1',
    ver: 1,
    pst: 'C',
    lineCount: 0,
    review: false,
    dismissed: [],
    cur: 'USD',
    corrected: false,
    cre: new Date(),
    upd: new Date(),
    ...overrides,
  } as Receipt;
}

describe('groupBatchReceipts', () => {
  it('buckets each status into its worklist', () => {
    const groups = groupBatchReceipts([
      r({ id: 'saved', pst: 'C', review: false }),
      r({ id: 'review', pst: 'C', review: true }),
      r({ id: 'failed', pst: 'F' }),
      r({ id: 'pending', pst: 'P' }),
      r({ id: 'held', pst: 'H', dupeOf: 'orig' }),
    ]);
    expect(groups.saved.map((x) => x.id)).toEqual(['saved']);
    expect(groups.needsReview.map((x) => x.id)).toEqual(['review']);
    expect(groups.failed.map((x) => x.id)).toEqual(['failed']);
    expect(groups.pending.map((x) => x.id)).toEqual(['pending']);
    expect(groups.duplicates.map((x) => x.id)).toEqual(['held']);
  });

  it('a fingerprint-flagged C row goes to Duplicates, not Needs review', () => {
    // dupeOf set + review true: the side-by-side decision wins, so it is
    // never also asked about in the review queue.
    const groups = groupBatchReceipts([
      r({ id: 'fp-dupe', pst: 'C', review: true, dupeOf: 'orig' }),
    ]);
    expect(groups.duplicates.map((x) => x.id)).toEqual(['fp-dupe']);
    expect(groups.needsReview).toHaveLength(0);
  });

  it('a held row without an explicit dupeOf still lands in Duplicates', () => {
    const groups = groupBatchReceipts([r({ id: 'held', pst: 'H' })]);
    expect(groups.duplicates.map((x) => x.id)).toEqual(['held']);
  });

  it('empty input yields empty groups', () => {
    const groups = groupBatchReceipts([]);
    expect(groups).toEqual({
      saved: [],
      needsReview: [],
      duplicates: [],
      failed: [],
      pending: [],
    });
  });
});

function candidate(
  receiptId: string,
  confidence: 'high' | 'medium',
): ReceiptMatchCandidate {
  return {
    receiptId,
    merchant: 'Store',
    total: 5000,
    date: '2026-06-08',
    suggestion: {
      stage: confidence === 'high' ? 'transaction' : 'matcher',
      confidence,
      schId: 's-1',
      pos: 1,
      flowId: 'i-1',
      flowName: 'Groceries',
    },
  };
}

describe('defaultSelectedMatchIds', () => {
  it('pre-selects only high-confidence matches', () => {
    const selected = defaultSelectedMatchIds([
      candidate('hi', 'high'),
      candidate('med', 'medium'),
      candidate('hi2', 'high'),
    ]);
    expect([...selected].sort()).toEqual(['hi', 'hi2']);
  });

  it('empty candidate list yields an empty selection', () => {
    expect(defaultSelectedMatchIds([]).size).toBe(0);
  });
});
