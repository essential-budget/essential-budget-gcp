/**
 * Unit tests: pure refund-netting math (Plan 5, R2/R3/R4). No DB.
 * Covers same-year subtract, cross-year split, floor at 0, multiple refunds,
 * currency mismatch, and the non-deductible-original (R6) case.
 */

import { describe, it, expect } from 'bun:test';
import {
  netRefundsAgainstGross,
  type GrossReceipt,
  type ClassifiedRefund,
} from '../receipt-tax-report.netting';

const gross = (
  receiptId: string,
  grossCents: number,
  receiptDate = '2026-03-01',
): GrossReceipt => ({
  receiptId,
  merchant: `M-${receiptId}`,
  receiptDate,
  grossCents,
});

const refund = (
  originalId: string,
  amountCents: number,
  over: Partial<ClassifiedRefund> = {},
): ClassifiedRefund => ({
  refundId: `r-${originalId}-${amountCents}`,
  merchant: 'Refund Co',
  refundDate: '2026-06-01',
  originalId,
  originalMerchant: `M-${originalId}`,
  originalDate: '2026-03-01',
  amountCents,
  originalInReportYear: true,
  sameCurrency: true,
  ...over,
});

describe('netRefundsAgainstGross', () => {
  it('subtracts a same-year, same-currency refund from its original', () => {
    const result = netRefundsAgainstGross(
      [gross('A', 10000)],
      [refund('A', 3000)],
    );
    expect(result.receipts[0]).toMatchObject({
      receiptId: 'A',
      grossCents: 10000,
      refundCents: 3000,
      netCents: 7000,
      overRefunded: false,
    });
    expect(result.refundAdjustmentsCents).toBe(3000);
    expect(result.netDeductibleCents).toBe(7000);
    expect(result.priorYearAdjustments).toHaveLength(0);
  });

  it('sums multiple refunds against one original', () => {
    const result = netRefundsAgainstGross(
      [gross('A', 10000)],
      [refund('A', 3000), refund('A', 2500)],
    );
    expect(result.receipts[0].refundCents).toBe(5500);
    expect(result.receipts[0].netCents).toBe(4500);
    expect(result.refundAdjustmentsCents).toBe(5500);
  });

  it('floors net at 0 and flags an over-refund (never negative)', () => {
    const result = netRefundsAgainstGross(
      [gross('A', 4000)],
      [refund('A', 5000)],
    );
    expect(result.receipts[0].netCents).toBe(0);
    expect(result.receipts[0].overRefunded).toBe(true);
    expect(result.netDeductibleCents).toBe(0);
    expect(result.overRefundedCount).toBe(1);
    // The full refund is still reported (R3: show the basis, do not hide it).
    expect(result.refundAdjustmentsCents).toBe(5000);
  });

  it('splits a prior-year-original refund out, never netting it (R4)', () => {
    const result = netRefundsAgainstGross(
      [gross('A', 10000)],
      [
        refund('A', 2000, {
          originalInReportYear: false,
          originalDate: '2025-11-01',
        }),
      ],
    );
    // The in-year original keeps its full gross; nothing netted.
    expect(result.receipts[0].netCents).toBe(10000);
    expect(result.receipts[0].refundCents).toBe(0);
    expect(result.refundAdjustmentsCents).toBe(0);
    expect(result.priorYearAdjustments).toHaveLength(1);
    expect(result.priorYearAdjustments[0].amountCents).toBe(2000);
    expect(result.priorYearAdjustmentsCents).toBe(2000);
  });

  it('skips a currency mismatch (counts it, never converts) (section 6)', () => {
    const result = netRefundsAgainstGross(
      [gross('A', 10000)],
      [refund('A', 3000, { sameCurrency: false })],
    );
    expect(result.receipts[0].netCents).toBe(10000);
    expect(result.receipts[0].refundCents).toBe(0);
    expect(result.currencyMismatchCount).toBe(1);
    expect(result.refundAdjustmentsCents).toBe(0);
  });

  it('ignores a refund linked to a non-deductible original (R6)', () => {
    // 'B' has no gross deductible (not in the gross list), so its refund is
    // never applied and never appears.
    const result = netRefundsAgainstGross(
      [gross('A', 10000)],
      [refund('B', 4000)],
    );
    expect(result.receipts).toHaveLength(1);
    expect(result.receipts[0]).toMatchObject({
      receiptId: 'A',
      netCents: 10000,
    });
    expect(result.refundAdjustmentsCents).toBe(0);
    expect(result.priorYearAdjustments).toHaveLength(0);
  });

  it('ignores a refund with no deductible amount', () => {
    const result = netRefundsAgainstGross(
      [gross('A', 10000)],
      [refund('A', 0)],
    );
    expect(result.receipts[0].refundCents).toBe(0);
    expect(result.receipts[0].netCents).toBe(10000);
  });

  it('an unrefunded original passes through at full gross', () => {
    const result = netRefundsAgainstGross(
      [gross('A', 8000), gross('B', 2000)],
      [refund('A', 1000)],
    );
    const byId = Object.fromEntries(
      result.receipts.map((r) => [r.receiptId, r]),
    );
    expect(byId.A.netCents).toBe(7000);
    expect(byId.B.netCents).toBe(2000);
    expect(byId.B.refundCents).toBe(0);
    expect(result.netDeductibleCents).toBe(9000);
  });
});
