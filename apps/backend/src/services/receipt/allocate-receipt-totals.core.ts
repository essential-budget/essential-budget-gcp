/**
 * Pure total-allocation core for receipt -> event association (slice 1, D2 + Q-a).
 *
 * When a receipt's product lines are grouped into buckets (one bucket per mapped
 * budget Flow + chosen event), each resulting event transaction must carry its
 * products PLUS its fair share of every non-product charge, and the per-event
 * transactions must sum EXACTLY to the receipt total so the split reconciles to
 * the bank.
 *
 * The model (D2): pool = receipt total minus the sum of all product-line totals.
 * That single pool captures tax + tip + bag fees + deposits + any junk/non-product
 * lines + rounding (Q-a: junk balances here, the user never maps it). The pool is
 * split across buckets PROPORTIONAL to each bucket's product subtotal, and the
 * rounding remainder is reconciled to the largest bucket so the parts sum to the
 * cent. Each bucket gets one synthetic, labeled "Receipt taxes/fees" line; the
 * bucket amount = its product subtotal + that line.
 *
 * Dependency-light and side-effect-free: cents in, cents out, no DB / no IO. The
 * association service groups the lines + reads the receipt header and hands the
 * cents here; this file owns ONLY the arithmetic so it is exhaustively unit-tested.
 *
 * Money convention: all amounts are integer cents, unsigned per the app
 * convention (transactions.amount is unsigned; sign is derived from category
 * type elsewhere). Product line totals are summed as printed; a discount line is
 * expected to arrive already netted into its bucket's product lines by the caller
 * (the posting engine excludes is_discount lines from canonical mapping but their
 * value still lives in the receipt total, so it flows through the pool).
 */

/** The label shown for the single synthetic non-product line in every bucket. */
export const RECEIPT_FEES_LABEL = 'Receipt taxes/fees';

/** One product line as the allocator sees it: a stable key + its cents total. */
export interface AllocationProductLine {
  /** Stable identifier for the source line (e.g. receipt_line_items.id). */
  lineId: string;
  /** The line's printed total in cents (may be negative for a netted discount). */
  totalCents: number;
}

/** A pre-grouped bucket = one mapped Flow + its chosen event target. */
export interface AllocationBucket {
  /** Stable bucket key (e.g. the mapped item id) for caller round-tripping. */
  key: string;
  /** The product lines that landed in this bucket. */
  lines: AllocationProductLine[];
}

/** The receipt-level money the split must reconcile to (all integer cents). */
export interface ReceiptTotals {
  /** Printed subtotal (advisory only; the pool is derived from total). */
  subtotalCents: number | null;
  /** Printed tax (advisory only; folded into the pool via total). */
  taxCents: number | null;
  /** Printed tip (advisory only; folded into the pool via total). */
  tipCents: number | null;
  /**
   * Printed grand total. When present it is AUTHORITATIVE: the pool is
   * total - productSubtotal, so junk/non-product lines and rounding reconcile
   * (Q-a). When null, the pool falls back to tax + tip (best effort).
   */
  totalCents: number | null;
}

/** The synthetic non-product line attributed to a bucket. */
export interface AllocatedFeeLine {
  label: string;
  /** This bucket's share of the non-product pool, in cents (may be 0). */
  amountCents: number;
}

/** One bucket's resolved composition: its products + its fee line + the total. */
export interface AllocatedBucket {
  key: string;
  productLines: AllocationProductLine[];
  /** Sum of the bucket's product line totals, in cents. */
  productSubtotalCents: number;
  /** The single synthetic "Receipt taxes/fees" line for this bucket. */
  feeLine: AllocatedFeeLine;
  /** The event transaction amount = productSubtotal + feeLine.amountCents. */
  amountCents: number;
}

export interface AllocationResult {
  buckets: AllocatedBucket[];
  /** The total non-product pool that was distributed, in cents. */
  poolCents: number;
  /** Sum of every bucket's amount; equals the reconciled receipt total. */
  allocatedTotalCents: number;
}

/** Sum a bucket's product line totals (cents). */
function bucketSubtotal(bucket: AllocationBucket): number {
  return bucket.lines.reduce((sum, line) => sum + line.totalCents, 0);
}

/**
 * Allocate a receipt's non-product charges across its product buckets (D2).
 *
 * Pool = receipt total - sum(all product line totals). It is split proportional
 * to each bucket's product subtotal using the largest-remainder method (floor
 * each share, then hand the leftover cents out by descending fractional part,
 * tie-broken by the larger subtotal then input order) so the integer shares sum
 * to the pool exactly. The result's bucket amounts then sum to the receipt total
 * exactly (subtotals + pool = total).
 *
 * Edge behavior:
 * - No buckets -> empty result, pool 0 (nothing to attribute to).
 * - Zero or negative product subtotal across all buckets (e.g. a fee-only or
 *   all-discount receipt) -> the pool is split by EQUAL shares so it still
 *   reconciles, since proportional weighting is undefined.
 * - total null -> pool falls back to tax + tip (subtotal is advisory).
 * - Negative pool (total < product subtotal, e.g. an un-netted discount) is
 *   allocated the same way; shares may be negative but still reconcile.
 */
export function allocateReceiptTotals(
  buckets: AllocationBucket[],
  totals: ReceiptTotals,
): AllocationResult {
  if (buckets.length === 0) {
    return { buckets: [], poolCents: 0, allocatedTotalCents: 0 };
  }

  const subtotals = buckets.map(bucketSubtotal);
  const productSubtotal = subtotals.reduce((sum, s) => sum + s, 0);

  // Pool = total - productSubtotal when total is printed (authoritative, so junk
  // lines + rounding reconcile, Q-a); otherwise best-effort tax + tip.
  const pool =
    totals.totalCents != null
      ? totals.totalCents - productSubtotal
      : (totals.taxCents ?? 0) + (totals.tipCents ?? 0);

  const shares = allocateProportional(pool, subtotals);

  const allocatedBuckets: AllocatedBucket[] = buckets.map((bucket, i) => {
    const feeAmount = shares[i];
    const productSubtotalCents = subtotals[i];
    return {
      key: bucket.key,
      productLines: bucket.lines,
      productSubtotalCents,
      feeLine: { label: RECEIPT_FEES_LABEL, amountCents: feeAmount },
      amountCents: productSubtotalCents + feeAmount,
    };
  });

  const allocatedTotalCents = allocatedBuckets.reduce(
    (sum, b) => sum + b.amountCents,
    0,
  );

  return { buckets: allocatedBuckets, poolCents: pool, allocatedTotalCents };
}

/**
 * Split an integer-cent `pool` across `weights` so the parts are proportional to
 * the weights AND sum to `pool` exactly (largest-remainder / Hare quota).
 *
 * Each ideal share is `pool * weight / totalWeight`. We floor each share, then
 * distribute the leftover cents (pool - sum of floors) one at a time to the
 * buckets with the largest fractional remainders. Ties break by larger weight
 * then earlier index, which puts the reconciliation remainder on the largest
 * bucket as the plan specifies. When totalWeight <= 0 (no positive product
 * value), shares are split equally so the pool still reconciles.
 */
function allocateProportional(pool: number, weights: number[]): number[] {
  const n = weights.length;
  if (n === 0) return [];
  if (pool === 0) return new Array(n).fill(0);

  const totalWeight = weights.reduce((sum, w) => sum + w, 0);

  // Undefined proportion (no positive product value) -> equal split.
  const effectiveWeights = totalWeight > 0 ? weights : new Array(n).fill(1);
  const effectiveTotal = totalWeight > 0 ? totalWeight : n;

  // Ideal (fractional) shares, then floor toward -inf so remainders are >= 0
  // and the leftover count is always non-negative regardless of pool sign.
  const ideal = effectiveWeights.map((w) => (pool * w) / effectiveTotal);
  const floors = ideal.map((x) => Math.floor(x));
  const remainders = ideal.map((x, i) => x - floors[i]);

  // For integer pools each floor loses < 1 cent, so leftover is in [0, n):
  // exactly the count of single cents to hand back. Clamp to [0, n] purely so a
  // float-rounding fluke can never index past the order array.
  const rawLeftover = pool - floors.reduce((sum, f) => sum + f, 0);
  const leftover = Math.max(0, Math.min(n, Math.round(rawLeftover)));

  // Hand out the leftover cents to the largest fractional remainders. Tie-break:
  // larger weight first (reconciles onto the largest bucket), then earlier index.
  const order = effectiveWeights
    .map((w, i) => ({ i, w, rem: remainders[i] }))
    .sort((a, b) => b.rem - a.rem || b.w - a.w || a.i - b.i);

  const shares = floors.slice();
  for (let k = 0; k < leftover; k++) {
    shares[order[k].i] += 1;
  }

  return shares;
}
