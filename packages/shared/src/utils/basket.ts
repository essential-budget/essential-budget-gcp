import type {
  BasketSummary,
  EstSource,
} from '../schemas/budget-tracker/item-set.schema';

/** The minimum a priced line needs to roll into a basket total. */
export interface BasketLine {
  estSource: EstSource;
  lineTotal?: number;
}

/**
 * Roll priced lines into a basket total + priced/unpriced counts. The SINGLE
 * source of truth shared by the backend read model (`buildBasketSummary`) and
 * the mobile store's live derivation (`deriveBasket`), so the two can never
 * drift (CLAUDE.md rule 2). A line counts toward the total only when it is
 * priced (estSource !== 'none' and a lineTotal exists); everything else is
 * unpriced and never shown as $0.00 (cold-start doc section 2).
 */
export function summarizeBasket(
  lines: BasketLine[],
  cur: string,
): BasketSummary {
  let total = 0;
  let pricedCount = 0;
  let unpricedCount = 0;
  for (const line of lines) {
    if (line.estSource !== 'none' && line.lineTotal !== undefined) {
      total += line.lineTotal;
      pricedCount++;
    } else {
      unpricedCount++;
    }
  }
  return { total, pricedCount, unpricedCount, cur };
}
