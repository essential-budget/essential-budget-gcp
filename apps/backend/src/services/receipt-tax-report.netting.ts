/**
 * Pure refund-netting math for the year-end tax report (Plan 5, R2/R3/R4).
 *
 * No DB, no I/O. The SQL + D12 allocation live in
 * receipt-tax-report.service.ts; this nets the resulting per-receipt gross
 * against the classified refunds so the rules are unit-testable as a pure
 * function (mirrors receipt-insights.compute.ts):
 *
 * - same-tax-year refunds in the same currency subtract from their original;
 * - net is floored at 0 (over-refund is flagged, never negative, R3);
 * - refunds for a prior-year original are split out, never netted here (R4);
 * - currency mismatches are counted and skipped, never converted (section 6);
 * - a refund linked to an original with no gross deductible is ignored (R6:
 *   nothing to net), because only gross receipts are iterated.
 */

/** Per-receipt gross / refund / net (decision R3). */
export interface TaxReportReceipt {
  receiptId: string;
  merchant: string | null;
  receiptDate: string | null;
  grossCents: number; // deductible subtotal + allocated tax, before refunds
  refundCents: number; // same-year, same-currency linked refund deductible
  netCents: number; // max(0, gross - refund)
  overRefunded: boolean; // refunds exceeded gross; net floored at 0
}

/** A linked refund/credit receipt surfaced on the report. */
export interface TaxReportRefund {
  refundId: string;
  merchant: string | null;
  refundDate: string | null;
  originalId: string;
  originalMerchant: string | null;
  originalDate: string | null;
  amountCents: number; // the refund's own deductible subtotal + allocated tax
}

/** Gross deductible (subtotal + allocated tax) for one original receipt. */
export interface GrossReceipt {
  receiptId: string;
  merchant: string | null;
  receiptDate: string | null;
  grossCents: number;
}

/** A refund, already allocated, with the two classification flags the netting
 * rules turn on. */
export interface ClassifiedRefund extends TaxReportRefund {
  /** The original it adjusts is dated in the report year (R4). */
  originalInReportYear: boolean;
  /** The refund and its original share a currency (section 6). */
  sameCurrency: boolean;
}

export interface NettingResult {
  receipts: TaxReportReceipt[];
  refundAdjustmentsCents: number;
  netDeductibleCents: number;
  overRefundedCount: number;
  currencyMismatchCount: number;
  priorYearAdjustments: TaxReportRefund[];
  priorYearAdjustmentsCents: number;
}

export function netRefundsAgainstGross(
  grossReceipts: GrossReceipt[],
  refunds: ClassifiedRefund[],
): NettingResult {
  const refundByOriginal = new Map<string, number>();
  const priorYearAdjustments: TaxReportRefund[] = [];
  let currencyMismatchCount = 0;

  for (const refund of refunds) {
    if (refund.amountCents <= 0) continue; // nothing deductible to apply
    if (refund.originalInReportYear) {
      if (!refund.sameCurrency) {
        currencyMismatchCount += 1; // flag, never convert (section 6)
        continue;
      }
      refundByOriginal.set(
        refund.originalId,
        (refundByOriginal.get(refund.originalId) ?? 0) + refund.amountCents,
      );
    } else {
      // R4: a refund this year for a prior-year deduction is surfaced
      // separately, never silently netted into this year.
      priorYearAdjustments.push({
        refundId: refund.refundId,
        merchant: refund.merchant,
        refundDate: refund.refundDate,
        originalId: refund.originalId,
        originalMerchant: refund.originalMerchant,
        originalDate: refund.originalDate,
        amountCents: refund.amountCents,
      });
    }
  }

  const receipts: TaxReportReceipt[] = [];
  let refundAdjustmentsCents = 0;
  let netDeductibleCents = 0;
  let overRefundedCount = 0;
  for (const g of grossReceipts) {
    // A refund whose original is not among the gross receipts (R6:
    // non-deductible original) is never read here, so it is ignored.
    const refundCents = refundByOriginal.get(g.receiptId) ?? 0;
    const netCents = Math.max(0, g.grossCents - refundCents);
    const overRefunded = refundCents > g.grossCents;
    refundAdjustmentsCents += refundCents;
    netDeductibleCents += netCents;
    if (overRefunded) overRefundedCount += 1;
    receipts.push({
      receiptId: g.receiptId,
      merchant: g.merchant,
      receiptDate: g.receiptDate,
      grossCents: g.grossCents,
      refundCents,
      netCents,
      overRefunded,
    });
  }

  receipts.sort((a, b) =>
    (a.receiptDate ?? '').localeCompare(b.receiptDate ?? ''),
  );
  priorYearAdjustments.sort((a, b) =>
    (a.refundDate ?? '').localeCompare(b.refundDate ?? ''),
  );

  return {
    receipts,
    refundAdjustmentsCents,
    netDeductibleCents,
    overRefundedCount,
    currencyMismatchCount,
    priorYearAdjustments,
    priorYearAdjustmentsCents: priorYearAdjustments.reduce(
      (sum, a) => sum + a.amountCents,
      0,
    ),
  };
}
