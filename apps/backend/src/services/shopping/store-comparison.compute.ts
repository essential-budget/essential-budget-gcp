/**
 * Pure compute for the list trip plan (shopping-list + recipes plan, section
 * 7.2). Kept separate from the DB-loading service (store-comparison.service.ts)
 * so it is unit-testable without a database and so a route test mocking the
 * service module never shadows this pure function (mirrors
 * receipt-reports.compute vs its service).
 *
 * Answers the question the receipt Stores & Savings report cannot: for THIS
 * basket, is one stop or a split trip cheaper, and under which store does each
 * item belong. The report is per product across all history; this is per
 * basket, at the quantities on the list.
 *
 * REUSE (CLAUDE.md rule 2): the pure fact helpers (`InsightFact`, `median`,
 * `groupBy`, `dominantCurrency`) are the same ones the shopping price memory
 * uses, so the surfaces never disagree on "what is the median price at a
 * store".
 *
 * Three guards keep a recommendation honest, matching the reports engine:
 *   - a store must have bought a product `REPORT_STORE_MIN_PURCHASES` times
 *     before it can price it (one lucky shop is not a price);
 *   - only the trailing `STORE_COMPARISON_WINDOW_DAYS` count (a price from
 *     three years ago is not a price today);
 *   - within a product, only purchases on its dominant unit are compared, so a
 *     per-pound price is never weighed against a per-each one.
 */

import type {
  ListStoreComparison,
  ListStoreOption,
  ListStorePerItem,
} from '@my-eb-app/shared/schemas/budget-tracker';
import { REPORT_STORE_MIN_PURCHASES } from '@my-eb-app/shared/schemas/budget-tracker';
import {
  median,
  groupBy,
  dominantCurrency,
  type InsightFact,
} from '../receipt-facts';
import { minusDays, todayDateOnly } from '../../utils/date-only';

/** Purchases older than this do not price a basket. */
export const STORE_COMPARISON_WINDOW_DAYS = 365;

/** One line of the basket being priced: a canonical product and how many. */
export interface BasketEntry {
  prod: string;
  qty: number;
}

/** Most common non-empty string in a list (representative name/unit for a product). */
function mostCommon(values: Array<string | null>): string | null {
  const counts = new Map<string, number>();
  let best: string | null = null;
  let bestN = 0;
  for (const v of values) {
    if (!v) continue;
    const n = (counts.get(v) ?? 0) + 1;
    counts.set(v, n);
    if (n > bestN) {
      bestN = n;
      best = v;
    }
  }
  return best;
}

/** Comparison key for a purchase unit ('LB' and ' lb ' are one basis). */
function basisOf(unit: string | null): string {
  return (unit ?? '').trim().toLowerCase();
}

export function sparseStoreComparison(
  cur: string,
  basketCount: number,
): ListStoreComparison {
  return {
    state: 'sparse',
    cur,
    basketCount,
    pricedCount: 0,
    cheapestStore: null,
    cheapestStoreTotal: 0,
    cheapestStoreCoverage: 0,
    splitTotal: 0,
    savedBySplitting: 0,
    perItem: [],
    stores: [],
  };
}

/**
 * Compute the basket's store comparison from the holder's eligible line facts.
 * Pure: the service loads the facts and the basket and passes them in.
 * `basket` is deduped by the caller; `today` is injectable for tests.
 */
export function computeListStoreComparison(
  facts: InsightFact[],
  basket: BasketEntry[],
  today: string = todayDateOnly(),
): ListStoreComparison {
  const cur = dominantCurrency(facts);
  const qtyOf = new Map<string, number>();
  for (const entry of basket) {
    if (!entry.prod) continue;
    qtyOf.set(entry.prod, (qtyOf.get(entry.prod) ?? 0) + (entry.qty || 1));
  }
  const basketCount = qtyOf.size;
  if (basketCount === 0) return sparseStoreComparison(cur, 0);

  const from = minusDays(today, STORE_COMPARISON_WINDOW_DAYS);
  const eligible = facts.filter(
    (f) => f.effPrice > 0 && f.merchant && qtyOf.has(f.prod) && f.date >= from,
  );
  if (eligible.length === 0) return sparseStoreComparison(cur, basketCount);

  // Guard 3: pin each product to its dominant purchase unit, then drop the
  // purchases on any other basis. Comparing a per-pound price against a
  // per-each one across stores would invent a saving that does not exist.
  const prodBasis = new Map<string, string>();
  const prodName = new Map<string, string>();
  const prodUnit = new Map<string, string | null>();
  for (const [prod, fs] of groupBy(eligible, (f) => f.prod)) {
    const dominant = mostCommon(fs.map((f) => basisOf(f.unit))) ?? '';
    prodBasis.set(prod, dominant);
    const onBasis = fs.filter((f) => basisOf(f.unit) === dominant);
    prodName.set(prod, mostCommon(onBasis.map((f) => f.name)) ?? prod);
    prodUnit.set(prod, mostCommon(onBasis.map((f) => f.unit)));
  }
  const conforming = eligible.filter(
    (f) => basisOf(f.unit) === prodBasis.get(f.prod),
  );

  // store -> prod -> median unit price. Guard 1: a store prices a product only
  // once it has bought it enough times. Nested grouping (never a joined key)
  // keeps merchant/product names that contain spaces safe.
  const storePrices = new Map<string, Map<string, number>>();
  const storeDisplay = new Map<string, string>();
  for (const [store, storeFacts] of groupBy(conforming, (f) => f.merchant)) {
    const prices = new Map<string, number>();
    for (const [prod, fs] of groupBy(storeFacts, (f) => f.prod)) {
      if (fs.length < REPORT_STORE_MIN_PURCHASES) continue;
      prices.set(prod, median(fs.map((f) => f.effPrice)));
    }
    if (prices.size === 0) continue;
    storePrices.set(store, prices);
    storeDisplay.set(store, storeFacts[0].merchantDisplay);
  }
  if (storePrices.size === 0) return sparseStoreComparison(cur, basketCount);

  const lineTotal = (unitPrice: number, qty: number) =>
    Math.round(unitPrice * qty);

  // Per-item: the cheapest store for each basket product any store can price.
  const perItem: ListStorePerItem[] = [];
  for (const [prod, qty] of qtyOf) {
    let bestStore: string | null = null;
    let bestPrice = Infinity;
    for (const [store, prices] of storePrices) {
      const p = prices.get(prod);
      if (p != null && p < bestPrice) {
        bestPrice = p;
        bestStore = store;
      }
    }
    if (bestStore != null) {
      perItem.push({
        prod,
        name: prodName.get(prod) ?? prod,
        unit: prodUnit.get(prod) ?? null,
        store: storeDisplay.get(bestStore) ?? bestStore,
        qty,
        price: bestPrice,
        lineTotal: lineTotal(bestPrice, qty),
        onestopPrice: null, // filled once the one-stop store is chosen
      });
    }
  }
  const pricedCount = perItem.length;
  if (pricedCount === 0) return sparseStoreComparison(cur, basketCount);

  // Per-store totals over the basket products that store can price, at the
  // quantities on the list (so the plan total matches the basket bar).
  const stores: Array<ListStoreOption & { key: string }> = [];
  for (const [store, prices] of storePrices) {
    let total = 0;
    let coverage = 0;
    for (const [prod, qty] of qtyOf) {
      const p = prices.get(prod);
      if (p != null) {
        total += lineTotal(p, qty);
        coverage++;
      }
    }
    if (coverage > 0) {
      stores.push({
        key: store,
        store: storeDisplay.get(store) ?? store,
        total,
        coverage,
      });
    }
  }

  // Cheapest single store = best basket coverage, tie-broken by lowest total
  // (covering more of your list matters more than being cheapest on a sliver).
  const onestop = [...stores].sort(
    (a, b) => b.coverage - a.coverage || a.total - b.total,
  )[0];

  // Split total = each item bought where it is cheapest, at list quantities.
  const splitTotal = perItem.reduce((s, it) => s + it.lineTotal, 0);

  // Apples-to-apples saving: over the items the one-stop store carries, what
  // you would save by buying each at its cheapest store instead. The same pass
  // stamps each row with that store's own price, so a row, its section subtotal
  // and the plan total are always made of the same numbers.
  const onestopPrices = storePrices.get(onestop.key)!;
  let splitOverCovered = 0;
  for (const it of perItem) {
    it.onestopPrice = onestopPrices.get(it.prod) ?? null;
    if (it.onestopPrice != null) splitOverCovered += it.lineTotal;
  }
  const savedBySplitting = Math.max(0, onestop.total - splitOverCovered);

  return {
    // "ready" needs at least two stores to compare; otherwise the per-item view
    // is still useful but there is nothing to choose between, so stay sparse.
    state: storePrices.size >= 2 ? 'ready' : 'sparse',
    cur,
    basketCount,
    pricedCount,
    cheapestStore: onestop.store,
    cheapestStoreTotal: onestop.total,
    cheapestStoreCoverage: onestop.coverage,
    splitTotal,
    savedBySplitting,
    perItem: perItem.sort((a, b) => a.name.localeCompare(b.name)),
    stores: stores
      .map(({ store, total, coverage }) => ({ store, total, coverage }))
      .sort((a, b) => a.total - b.total),
  };
}
