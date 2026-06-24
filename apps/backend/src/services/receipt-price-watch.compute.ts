/**
 * Lowest-price-seen pure logic (receipt Plan 2, 2.0c). DB-free so it is unit-
 * testable without the db/config singleton; the service
 * (`receipt-price-watch.service.ts`) supplies the candidates + historical minima
 * from SQL and never re-implements this decision. All amounts are integer cents.
 */

export interface NewLowCandidate {
  prod: string;
  name: string;
  price: number; // effective unit price (cents) on the new receipt
}

/**
 * The most notable product on the new receipt that beat its prior minimum
 * (biggest absolute drop wins; product name breaks ties for determinism).
 * Returns null when nothing set a new low. A product with NO prior observation
 * is not a "new low you've seen" (there was nothing to beat), so it is skipped.
 */
export function pickNewLow(
  candidates: NewLowCandidate[],
  historicalMin: Map<string, number>,
): NewLowCandidate | null {
  let best: NewLowCandidate | null = null;
  let bestDrop = 0;
  for (const c of candidates) {
    const prior = historicalMin.get(c.prod);
    if (prior === undefined || prior <= 0) continue;
    if (c.price >= prior) continue;
    const drop = prior - c.price;
    if (
      drop > bestDrop ||
      (drop === bestDrop && (!best || c.prod < best.prod))
    ) {
      best = c;
      bestDrop = drop;
    }
  }
  return best;
}
