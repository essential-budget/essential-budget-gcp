/**
 * D12 tax allocation math (receipt plan 1, section 7.9). Deterministic and
 * computed at render time, never persisted, so correcting a receipt's tax
 * retroactively fixes every line's share.
 *
 * - Effective rate = tax_amount / sum(taxable line totals)
 * - A deductible taxable line's full cost = total_price x (1 + rate)
 * - No printed taxability codes (taxable null on every line): allocation
 *   falls back to proportional across all lines and is labeled an estimate
 * - Tax-inclusive (VAT) receipts, detected via store country, deduct the
 *   line total as-is; the tax line is informational
 *
 * All amounts integer cents in, cents out (rounded per line).
 */

import type { ReceiptLineItem } from '../schemas/budget-tracker';

/** Countries whose printed prices are tax-inclusive (VAT). US/CA print
 * tax-exclusive prices; everywhere else VAT-inclusive is the norm. */
const TAX_EXCLUSIVE_COUNTRIES = new Set(['US', 'CA']);

export function isVatInclusiveCountry(
  storeCountry: string | undefined,
): boolean {
  if (!storeCountry) return false; // unknown: assume US-style exclusive
  return !TAX_EXCLUSIVE_COUNTRIES.has(storeCountry.toUpperCase());
}

export interface TaxAllocation {
  /** Effective rate on taxable items (0.081 = 8.1%); null when not computable. */
  effectiveRate: number | null;
  /** True when no line carries a printed taxability code, so the rate and
   * shares are proportional estimates (label them as such). */
  isEstimate: boolean;
  /** True for VAT-inclusive receipts: line totals already include tax. */
  vatInclusive: boolean;
  /** Deducted subtotal across deductible lines, cents. */
  deductibleSubtotal: number;
  /** Allocated tax share across deductible lines, cents. */
  deductibleTax: number;
  /** Per-line allocated tax share (by line id), cents. */
  taxByLineId: Map<string, number>;
}

interface AllocationInput {
  taxAmount: number | undefined;
  storeCountry?: string;
  lines: Array<
    Pick<ReceiptLineItem, 'id' | 'tot' | 'disc' | 'taxable' | 'ded'>
  >;
}

export function computeTaxAllocation(input: AllocationInput): TaxAllocation {
  const tax = input.taxAmount ?? 0;
  const realLines = input.lines.filter((l) => !l.disc);
  const vatInclusive = isVatInclusiveCountry(input.storeCountry);

  const taxByLineId = new Map<string, number>();
  const deductibleLines = realLines.filter((l) => l.ded);
  const deductibleSubtotal = deductibleLines.reduce((sum, l) => sum + l.tot, 0);

  // VAT-inclusive: deduct line totals as-is; tax line is informational.
  if (vatInclusive) {
    for (const line of realLines) taxByLineId.set(line.id, 0);
    return {
      effectiveRate: null,
      isEstimate: false,
      vatInclusive: true,
      deductibleSubtotal,
      deductibleTax: 0,
      taxByLineId,
    };
  }

  const codedLines = realLines.filter(
    (l) => l.taxable !== null && l.taxable !== undefined,
  );
  const hasCodes = codedLines.length > 0;

  // Allocation base: taxable-coded lines when codes are printed, all lines
  // otherwise (proportional estimate).
  const baseLines = hasCodes ? realLines.filter((l) => l.taxable) : realLines;
  const baseTotal = baseLines.reduce((sum, l) => sum + l.tot, 0);

  const effectiveRate = baseTotal > 0 && tax > 0 ? tax / baseTotal : null;

  // Every real line starts at 0; only base lines receive tax. The shares are
  // then reconciled so they sum EXACTLY to the printed tax (the year-end report
  // tallies these and must tie to the receipt's tax line).
  for (const line of realLines) taxByLineId.set(line.id, 0);

  // Degenerate base: tax > 0 but every base line total is 0 (e.g. fully
  // coupon-offset taxable lines). Split the tax equally rather than silently
  // dropping it, and flag the result an estimate.
  const usedEqualSplitFallback =
    tax > 0 && baseLines.length > 0 && baseTotal === 0;

  if (tax > 0 && baseLines.length > 0) {
    let allocated = 0;
    if (baseTotal > 0) {
      for (const line of baseLines) {
        const share = Math.round((tax * line.tot) / baseTotal);
        taxByLineId.set(line.id, share);
        allocated += share;
      }
    } else {
      const each = Math.floor(tax / baseLines.length);
      for (const line of baseLines) taxByLineId.set(line.id, each);
      allocated = each * baseLines.length;
    }
    // Largest-remainder reconciliation: hand the leftover cents to the
    // largest-magnitude base lines so the shares sum to exactly `tax`.
    reconcileTaxRemainder(tax - allocated, baseLines, taxByLineId);
  }

  const deductibleTax = deductibleLines.reduce(
    (sum, l) => sum + (taxByLineId.get(l.id) ?? 0),
    0,
  );

  return {
    effectiveRate,
    isEstimate: !hasCodes || usedEqualSplitFallback,
    vatInclusive: false,
    deductibleSubtotal,
    deductibleTax,
    taxByLineId,
  };
}

/**
 * Distribute leftover cents (signed) one at a time across `lines`, largest
 * total first, so the per-line tax shares sum exactly to the printed tax.
 * |remainder| is always < lines.length (it is rounding drift), so each line is
 * touched at most once and no share is driven negative. Mutates `taxByLineId`.
 */
function reconcileTaxRemainder(
  remainder: number,
  lines: Array<{ id: string; tot: number }>,
  taxByLineId: Map<string, number>,
): void {
  if (remainder === 0 || lines.length === 0) return;
  const order = [...lines].sort((a, b) => b.tot - a.tot);
  const step = remainder > 0 ? 1 : -1;
  let left = Math.abs(remainder);
  let i = 0;
  while (left > 0) {
    const line = order[i % order.length];
    taxByLineId.set(line.id, (taxByLineId.get(line.id) ?? 0) + step);
    left--;
    i++;
  }
}

/** "8.1%" display helper; null-safe. */
export function formatRate(rate: number | null): string {
  if (rate === null) return '-';
  return `${(rate * 100).toFixed(1)}%`;
}
