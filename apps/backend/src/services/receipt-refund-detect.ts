/**
 * Deterministic refund detector (Plan 5 Phase 2, decision R7).
 *
 * "The app does the finding": given a budget's receipts, propose which ones
 * LOOK LIKE a refund/credit for an earlier purchase, so the app can offer a
 * one-tap link and surface refunds the user never linked. Pure + DB-free so
 * the heuristic is unit-testable; the caller supplies the line-derived flags.
 *
 * This NEVER auto-links and never decides tax (R5): it only proposes a
 * candidate the user confirms. To keep proposals trustworthy (a noisy
 * suggestion erodes the trust the feature exists to earn), a candidate must
 * be REFUND-SHAPED, not merely a smaller later purchase at the same merchant:
 *
 * - refund-shaped: a negative printed total, OR every line is a credit
 *   (isDiscount) - the parser tags returns/credits as credits (Phase 0);
 * - same normalized merchant as an earlier, non-refund purchase;
 * - dated on or after that purchase;
 * - magnitude at or below that purchase's total (a refund does not exceed it);
 * - not already linked.
 *
 * The best original for a refund is the closest total at or above the refund
 * (tiebroken by the most recent purchase on or before it).
 */

export interface RefundDetectReceipt {
  id: string;
  merchantNormalized: string;
  /** Purchase date, ISO yyyy-mm-dd, or null when unreadable. */
  date: string | null;
  /** Printed total in cents (may be negative on a refund), or null. */
  totalCents: number | null;
  /** Negative total OR every line item is a credit (caller computes). */
  refundShaped: boolean;
  /** This receipt already adjusts another (adjusts_receipt_id set). */
  isLinkedRefund: boolean;
  /** The receipt carries at least one tax-deductible line (caller computes). */
  hasDeductibleLines: boolean;
}

export interface RefundProposal {
  refundId: string;
  originalId: string;
  merchantNormalized: string;
  /** True when the proposed original has deductible lines (so the link would
   * actually change the tax report). The report's "unlinked refunds" warning
   * is limited to these; the per-receipt suggestion offers all of them. */
  originalIsDeductible: boolean;
}

/** Absolute magnitude of a (possibly negative) total in cents. */
function magnitude(totalCents: number | null): number | null {
  return totalCents === null ? null : Math.abs(totalCents);
}

/**
 * Propose (refund -> original) links across a budget's receipts. At most one
 * proposal per refund candidate (its best original). Deterministic: ordering
 * never depends on input order, only on amount distance then recency.
 */
export function detectRefundProposals(
  receipts: RefundDetectReceipt[],
): RefundProposal[] {
  // Eligible originals: real, completed purchases that are not themselves
  // refunds. Indexed by merchant for the per-candidate scan.
  const originalsByMerchant = new Map<string, RefundDetectReceipt[]>();
  for (const r of receipts) {
    if (r.isLinkedRefund) continue; // a refund is never an original
    if (!r.merchantNormalized) continue;
    if (r.totalCents === null || r.date === null) continue;
    const list = originalsByMerchant.get(r.merchantNormalized) ?? [];
    list.push(r);
    originalsByMerchant.set(r.merchantNormalized, list);
  }

  const proposals: RefundProposal[] = [];
  for (const candidate of receipts) {
    if (!candidate.refundShaped || candidate.isLinkedRefund) continue;
    if (!candidate.merchantNormalized || candidate.date === null) continue;
    const refundMag = magnitude(candidate.totalCents);
    if (refundMag === null) continue;

    const originals =
      originalsByMerchant.get(candidate.merchantNormalized) ?? [];
    let best: RefundDetectReceipt | null = null;
    let bestDistance = Number.POSITIVE_INFINITY;
    for (const original of originals) {
      if (original.id === candidate.id) continue;
      // The original must be dated on or before the refund and large enough to
      // cover it. (date strings are ISO yyyy-mm-dd, so lexical compare works.)
      if (original.date! > candidate.date) continue;
      if (original.totalCents! < refundMag) continue;
      const distance = original.totalCents! - refundMag;
      if (
        distance < bestDistance ||
        (distance === bestDistance &&
          best !== null &&
          original.date! > best.date!)
      ) {
        best = original;
        bestDistance = distance;
      }
    }

    if (best) {
      proposals.push({
        refundId: candidate.id,
        originalId: best.id,
        merchantNormalized: candidate.merchantNormalized,
        originalIsDeductible: best.hasDeductibleLines,
      });
    }
  }
  return proposals;
}

/**
 * The tax report's "N possible refunds not accounted for" surface (R7): the
 * unlinked refund proposals whose original is deductible AND whose refund is
 * dated in the report year. Pure so the count is unit-testable; the service
 * resolves display merchants from the same rows. Limited to deductible
 * originals because only those would change the report (the per-receipt
 * suggestion offers all of them - see `originalIsDeductible`).
 */
export function selectUnlinkedDeductibleRefunds(
  receipts: RefundDetectReceipt[],
  year: number,
): RefundProposal[] {
  const byId = new Map(receipts.map((r) => [r.id, r]));
  return detectRefundProposals(receipts).filter((proposal) => {
    if (!proposal.originalIsDeductible) return false;
    const refund = byId.get(proposal.refundId);
    // refund.date is ISO yyyy-mm-dd (rows only carry parsed receipts).
    return refund?.date != null && Number(refund.date.slice(0, 4)) === year;
  });
}
