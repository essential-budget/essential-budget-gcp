/**
 * Pure compute for "where to buy this list" (shopping-list + recipes plan,
 * section 7.2, Phase 3). Kept separate from the DB-loading service
 * (store-comparison.service.ts) so it is unit-testable without a database and so
 * a route test mocking the service module never shadows this pure function
 * (mirrors receipt-insights.compute vs receipt-insights.service).
 *
 * REUSE (CLAUDE.md rule 2): the pure insight helpers (`InsightFact`, `median`,
 * `groupBy`, `dominantCurrency`) are the same ones the receipt Store Showdown
 * uses, so the two surfaces never disagree on "what is the median price at a
 * store". The compute here is list-specific: it prices the LIST's basket (not
 * the user's usual basket) and exposes the per-item cheapest store.
 */

import type {
  ListStoreComparison,
  ListStoreOption,
  ListStorePerItem,
} from '@my-eb-app/shared/schemas/budget-tracker';
import {
  median,
  groupBy,
  dominantCurrency,
  type InsightFact,
} from '../receipt-insights.compute';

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
 * Pure: the service loads the facts + the basket canonicals and passes them in.
 * `basketProds` is the set of canonical keys on the list (deduped by the caller).
 */
export function computeListStoreComparison(
  facts: InsightFact[],
  basketProds: string[],
): ListStoreComparison {
  const cur = dominantCurrency(facts);
  const basketCount = new Set(basketProds).size;
  if (basketCount === 0) return sparseStoreComparison(cur, 0);

  const basket = new Set(basketProds);
  const priced = facts.filter(
    (f) => f.effPrice > 0 && f.merchant && basket.has(f.prod),
  );
  if (priced.length === 0) return sparseStoreComparison(cur, basketCount);

  // store -> prod -> median price; plus a display name per store and a
  // representative name/unit per product. Nested grouping (never a joined key)
  // keeps merchant/product names that contain spaces safe.
  const storePrices = new Map<string, Map<string, number>>();
  const storeDisplay = new Map<string, string>();
  for (const [store, storeFacts] of groupBy(priced, (f) => f.merchant)) {
    const prices = new Map<string, number>();
    for (const [prod, fs] of groupBy(storeFacts, (f) => f.prod)) {
      prices.set(prod, median(fs.map((f) => f.effPrice)));
    }
    storePrices.set(store, prices);
    storeDisplay.set(store, storeFacts[0].merchantDisplay);
  }

  const prodName = new Map<string, string>();
  const prodUnit = new Map<string, string | null>();
  for (const [prod, fs] of groupBy(priced, (f) => f.prod)) {
    prodName.set(prod, mostCommon(fs.map((f) => f.name)) ?? prod);
    prodUnit.set(prod, mostCommon(fs.map((f) => f.unit)));
  }

  // Per-item: the cheapest store for each basket product that has any price.
  const perItem: ListStorePerItem[] = [];
  for (const prod of basket) {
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
        price: bestPrice,
      });
    }
  }
  const pricedCount = perItem.length;

  // Per-store totals over the basket products that store can price.
  const stores: Array<ListStoreOption & { key: string }> = [];
  for (const [store, prices] of storePrices) {
    let total = 0;
    let coverage = 0;
    for (const prod of basket) {
      const p = prices.get(prod);
      if (p != null) {
        total += p;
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

  // Split total = sum of each item's cheapest price (across all stores).
  const splitTotal = perItem.reduce((s, it) => s + it.price, 0);

  // Apples-to-apples saving: over the items the one-stop store carries, what you
  // would save by buying each at its cheapest store instead.
  const onestopPrices = storePrices.get(onestop.key)!;
  let splitOverCovered = 0;
  for (const prod of basket) {
    if (onestopPrices.get(prod) == null) continue;
    const it = perItem.find((p) => p.prod === prod);
    if (it) splitOverCovered += it.price;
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
