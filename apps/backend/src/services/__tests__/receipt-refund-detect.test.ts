/**
 * Unit tests: deterministic refund detector (Plan 5 Phase 2, R7). No DB.
 * The heuristic must propose real refunds and stay quiet on lookalikes (a
 * noisy suggestion erodes trust), so the must-NOT-fire cases matter most.
 */

import { describe, it, expect } from 'bun:test';
import {
  detectRefundProposals,
  selectUnlinkedDeductibleRefunds,
  type RefundDetectReceipt,
} from '../receipt-refund-detect';

const rec = (
  over: Partial<RefundDetectReceipt> & { id: string },
): RefundDetectReceipt => ({
  merchantNormalized: 'STORE',
  date: '2026-03-10',
  totalCents: 1000,
  refundShaped: false,
  isLinkedRefund: false,
  hasDeductibleLines: true,
  ...over,
});

describe('detectRefundProposals', () => {
  it('proposes a refund-shaped receipt against an earlier same-merchant purchase', () => {
    const proposals = detectRefundProposals([
      rec({ id: 'orig', totalCents: 10000, date: '2026-02-01' }),
      rec({
        id: 'refund',
        totalCents: -3000,
        date: '2026-03-01',
        refundShaped: true,
      }),
    ]);
    expect(proposals).toHaveLength(1);
    expect(proposals[0]).toMatchObject({
      refundId: 'refund',
      originalId: 'orig',
      originalIsDeductible: true,
    });
  });

  it('treats an all-credit receipt as refund-shaped even with a positive total', () => {
    // refundShaped is caller-computed (here: all lines are credits).
    const proposals = detectRefundProposals([
      rec({ id: 'orig', totalCents: 5000, date: '2026-01-05' }),
      rec({
        id: 'credit',
        totalCents: 1500,
        date: '2026-01-20',
        refundShaped: true,
      }),
    ]);
    expect(proposals.map((p) => p.refundId)).toEqual(['credit']);
  });

  it('does NOT propose a plain smaller later purchase (not refund-shaped)', () => {
    const proposals = detectRefundProposals([
      rec({ id: 'big', totalCents: 10000, date: '2026-02-01' }),
      // Same merchant, smaller, later, but a normal purchase: must stay quiet.
      rec({ id: 'small', totalCents: 3000, date: '2026-03-01' }),
    ]);
    expect(proposals).toHaveLength(0);
  });

  it('does NOT match across different merchants', () => {
    const proposals = detectRefundProposals([
      rec({ id: 'orig', merchantNormalized: 'STORE A', totalCents: 10000 }),
      rec({
        id: 'refund',
        merchantNormalized: 'STORE B',
        totalCents: -3000,
        date: '2026-04-01',
        refundShaped: true,
      }),
    ]);
    expect(proposals).toHaveLength(0);
  });

  it('does NOT match a refund dated BEFORE the purchase', () => {
    const proposals = detectRefundProposals([
      rec({ id: 'orig', totalCents: 10000, date: '2026-05-01' }),
      rec({
        id: 'refund',
        totalCents: -3000,
        date: '2026-04-01',
        refundShaped: true,
      }),
    ]);
    expect(proposals).toHaveLength(0);
  });

  it('does NOT match when the refund magnitude exceeds the purchase', () => {
    const proposals = detectRefundProposals([
      rec({ id: 'orig', totalCents: 2000, date: '2026-02-01' }),
      rec({
        id: 'refund',
        totalCents: -3000,
        date: '2026-03-01',
        refundShaped: true,
      }),
    ]);
    expect(proposals).toHaveLength(0);
  });

  it('skips an already-linked refund and never treats a refund as an original', () => {
    const proposals = detectRefundProposals([
      rec({ id: 'orig', totalCents: 10000, date: '2026-02-01' }),
      rec({
        id: 'refund',
        totalCents: -3000,
        date: '2026-03-01',
        refundShaped: true,
        isLinkedRefund: true,
      }),
    ]);
    expect(proposals).toHaveLength(0);
  });

  it('picks the closest-at-or-above original, tiebroken by recency', () => {
    const proposals = detectRefundProposals([
      rec({ id: 'far', totalCents: 9000, date: '2026-01-01' }),
      rec({ id: 'closeOld', totalCents: 3000, date: '2026-01-10' }),
      rec({ id: 'closeNew', totalCents: 3000, date: '2026-02-10' }),
      rec({
        id: 'refund',
        totalCents: -3000,
        date: '2026-03-01',
        refundShaped: true,
      }),
    ]);
    // 3000 ties beat 9000 on distance; the more recent 3000 wins the tie.
    expect(proposals[0].originalId).toBe('closeNew');
  });

  it('flags whether the proposed original is deductible (for the report warning)', () => {
    const proposals = detectRefundProposals([
      rec({
        id: 'orig',
        totalCents: 10000,
        date: '2026-02-01',
        hasDeductibleLines: false,
      }),
      rec({
        id: 'refund',
        totalCents: -3000,
        date: '2026-03-01',
        refundShaped: true,
      }),
    ]);
    expect(proposals[0].originalIsDeductible).toBe(false);
  });
});

describe('selectUnlinkedDeductibleRefunds (tax-report "not accounted for")', () => {
  it('keeps an in-year refund whose proposed original is deductible', () => {
    const result = selectUnlinkedDeductibleRefunds(
      [
        rec({ id: 'orig', totalCents: 10000, date: '2026-02-01' }),
        rec({
          id: 'refund',
          totalCents: -3000,
          date: '2026-03-01',
          refundShaped: true,
        }),
      ],
      2026,
    );
    expect(result.map((p) => p.refundId)).toEqual(['refund']);
  });

  it('excludes a refund whose proposed original is NOT deductible', () => {
    const result = selectUnlinkedDeductibleRefunds(
      [
        rec({
          id: 'orig',
          totalCents: 10000,
          date: '2026-02-01',
          hasDeductibleLines: false,
        }),
        rec({
          id: 'refund',
          totalCents: -3000,
          date: '2026-03-01',
          refundShaped: true,
        }),
      ],
      2026,
    );
    // Still a valid proposal for the per-receipt suggestion, but it would not
    // change the report, so the report's count stays quiet.
    expect(result).toHaveLength(0);
  });

  it('excludes a refund dated in a different tax year', () => {
    const receipts = [
      rec({ id: 'orig', totalCents: 10000, date: '2025-11-01' }),
      rec({
        id: 'refund',
        totalCents: -3000,
        date: '2025-12-15',
        refundShaped: true,
      }),
    ];
    expect(selectUnlinkedDeductibleRefunds(receipts, 2026)).toHaveLength(0);
    expect(selectUnlinkedDeductibleRefunds(receipts, 2025)).toHaveLength(1);
  });

  it('does not surface an already-linked refund', () => {
    const result = selectUnlinkedDeductibleRefunds(
      [
        rec({ id: 'orig', totalCents: 10000, date: '2026-02-01' }),
        rec({
          id: 'refund',
          totalCents: -3000,
          date: '2026-03-01',
          refundShaped: true,
          isLinkedRefund: true,
        }),
      ],
      2026,
    );
    expect(result).toHaveLength(0);
  });
});
