/**
 * Receipt recap computations - receipt Plan 2, Phase 2.0c (Year + Month in
 * Receipts).
 *
 * Pure, DB-free: the shareable recap stats (headline counters, top store,
 * top products, savings, personal inflation, price movers, delight stats) over
 * the user's OWN eligible line items, scoped to a calendar period. The service
 * (`receipt-insights.service.ts` `buildReceiptRecap`) supplies the same
 * RLS-scoped eligible facts the dashboard uses; this module never touches the
 * database, so every stat is unit-testable against fixtures.
 *
 * It reuses the dashboard's own helpers (`groupBy`, `median`, `displayName`,
 * `dominantCurrency`, `buildBasis`) and computations (`computeInflation`,
 * `computeSavings`, `computeTopProducts`) so the two surfaces never diverge on
 * the math. Eligibility (parse_status='C', not-needs-review, non-discount,
 * non-null product) is the service's job; recaps INCLUDE user-corrected data
 * (it is the user's own).
 *
 * Generation is on demand (the route computes when the recap is opened); there
 * is no per-user scheduled batch and no cache table. The period scoping is the
 * only recap-specific logic; everything else delegates. All amounts are integer
 * cents, unsigned.
 */

import {
  computeInflation,
  computeSavings,
  computeTopProducts,
  groupBy,
  median,
  displayName,
  dominantCurrency,
  buildBasis,
  type InsightFact,
} from './receipt-insights.compute';
import {
  RECAP_MIN_RECEIPTS,
  RECAP_MAX_MOVERS,
  RECAP_MAX_TOP_PRODUCTS,
} from '@my-eb-app/shared/schemas/budget-tracker';
import type {
  ReceiptRecap,
  RecapPeriod,
  RecapMover,
  RecapTopStore,
  RecapDelight,
} from '@my-eb-app/shared/schemas/budget-tracker';

const MONTH_LABELS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/** A repeat product needs at least this many delight purchases to be a "you
 * bought X N times" stat (a single purchase is not a delight). */
const DELIGHT_MIN_COUNT = 2;

const round1 = (n: number): number => Math.round(n * 10) / 10;

/** First ISO date of the period (year -> Jan 1, month -> the 1st). */
function periodStart(period: RecapPeriod, key: string): string {
  return period === 'year' ? `${key}-01-01` : `${key}-01`;
}

/** Whether an ISO date ('YYYY-MM-DD') falls inside the period (prefix match). */
function inPeriod(date: string, period: RecapPeriod, key: string): boolean {
  return period === 'year'
    ? date.slice(0, 4) === key
    : date.slice(0, 7) === key;
}

/** Most-visited store: distinct receipts win, then spend, then name (stable). */
function computeTopStore(
  byStore: Map<string, InsightFact[]>,
): RecapTopStore | null {
  const stores = [...byStore.values()].map((facts) => ({
    store: facts[0].merchantDisplay,
    visits: new Set(facts.map((f) => f.rcptId)).size,
    spend: facts.reduce((s, f) => s + f.total, 0),
  }));
  if (stores.length === 0) return null;
  stores.sort(
    (a, b) =>
      b.visits - a.visits ||
      b.spend - a.spend ||
      a.store.localeCompare(b.store),
  );
  return stores[0];
}

/**
 * Products whose price moved between the user's pre-period history and the
 * period itself: baseline = median of all pre-period purchases, current =
 * median of the period's purchases. Only products bought in BOTH windows, with
 * a positive baseline and a non-zero move, qualify. Sorted by absolute move.
 */
function computeMovers(
  allFacts: InsightFact[],
  windowFacts: InsightFact[],
  start: string,
): RecapMover[] {
  const preByProd = groupBy(
    allFacts.filter((f) => f.effPrice > 0 && f.date < start),
    (f) => f.prod,
  );
  const movers: RecapMover[] = [];
  for (const [prod, wfacts] of groupBy(windowFacts, (f) => f.prod)) {
    const pfacts = preByProd.get(prod);
    if (!pfacts || pfacts.length === 0) continue;
    const baseline = median(pfacts.map((f) => f.effPrice));
    if (baseline <= 0) continue;
    const current = median(wfacts.map((f) => f.effPrice));
    const pct = round1((100 * (current - baseline)) / baseline);
    if (pct === 0) continue; // no movement is not a mover
    movers.push({ prod, name: displayName(wfacts), pct, current, baseline });
  }
  movers.sort(
    (a, b) =>
      Math.abs(b.pct) - Math.abs(a.pct) ||
      b.current - a.current ||
      a.prod.localeCompare(b.prod),
  );
  return movers.slice(0, RECAP_MAX_MOVERS);
}

/** The couple of screenshot-worthy "delight" stats for the period. */
function computeDelights(
  windowFacts: InsightFact[],
  period: RecapPeriod,
): RecapDelight[] {
  const delights: RecapDelight[] = [];

  // "You bought bananas 47 times" - the most-purchased product by occurrence.
  const byProduct = [...groupBy(windowFacts, (f) => f.prod).entries()]
    .map(([, g]) => ({
      name: displayName(g),
      count: g.length,
      spend: g.reduce((s, f) => s + f.total, 0),
    }))
    .sort(
      (a, b) =>
        b.count - a.count || b.spend - a.spend || a.name.localeCompare(b.name),
    );
  if (byProduct.length > 0 && byProduct[0].count >= DELIGHT_MIN_COUNT) {
    delights.push({
      kind: 'most-bought',
      name: byProduct[0].name,
      value: byProduct[0].count,
      unit: 'times',
    });
  }

  // "Your biggest haul was $142" - the single receipt with the largest total.
  let biggestHaul = 0;
  for (const g of groupBy(windowFacts, (f) => f.rcptId).values()) {
    const total = g.reduce((s, f) => s + f.total, 0);
    if (total > biggestHaul) biggestHaul = total;
  }
  if (biggestHaul > 0) {
    delights.push({ kind: 'biggest-haul', value: biggestHaul, unit: 'money' });
  }

  // Year-only flourishes: the busiest month and how many distinct stores.
  if (period === 'year') {
    const months = [
      ...groupBy(windowFacts, (f) => f.date.slice(0, 7)).entries(),
    ]
      .map(([m, g]) => ({ m, receipts: new Set(g.map((f) => f.rcptId)).size }))
      .sort((a, b) => b.receipts - a.receipts || a.m.localeCompare(b.m));
    if (months.length > 0) {
      const monthIdx = Number(months[0].m.slice(5, 7)) - 1;
      delights.push({
        kind: 'busiest-month',
        name: MONTH_LABELS[monthIdx],
        value: months[0].receipts,
        unit: 'receipts',
      });
    }
    const stores = new Set(
      windowFacts.filter((f) => f.merchant).map((f) => f.merchant),
    ).size;
    if (stores >= 2) {
      delights.push({ kind: 'stores-visited', value: stores, unit: 'stores' });
    }
  }

  return delights;
}

/**
 * Build a recap for one calendar period. `allFacts` is the user's full eligible
 * set (newest-first, RLS-scoped by the service); the period is selected here so
 * movers can see pre-period history. Plan 2 decision 10: recaps are FREE for
 * everyone (they are the shareable, viral acquisition artifact), so the full
 * payload is always computed; `tier` is retained only as a telemetry signal.
 */
export function computeRecap(
  allFacts: InsightFact[],
  period: RecapPeriod,
  key: string,
  tier: 'free' | 'premium',
): ReceiptRecap {
  const start = periodStart(period, key);
  const windowFacts = allFacts.filter(
    (f) => f.effPrice > 0 && inPeriod(f.date, period, key),
  );
  const cur = dominantCurrency(windowFacts.length ? windowFacts : allFacts);

  const receiptsScanned = new Set(windowFacts.map((f) => f.rcptId)).size;
  const itemsBought = windowFacts.length;
  const totalSpend = windowFacts.reduce((s, f) => s + f.total, 0);
  const byStore = groupBy(
    windowFacts.filter((f) => f.merchant),
    (f) => f.merchant,
  );
  const storesVisited = byStore.size;
  const products = new Set(windowFacts.map((f) => f.prod)).size;
  const months = new Set(windowFacts.map((f) => f.date.slice(0, 7))).size;

  const state =
    receiptsScanned === 0
      ? 'empty'
      : receiptsScanned < RECAP_MIN_RECEIPTS
        ? 'sparse'
        : 'ready';
  const basis = buildBasis(receiptsScanned, products, months);

  const counters = {
    period,
    key,
    state,
    cur,
    receiptsScanned,
    itemsBought,
    totalSpend,
    storesVisited,
    basis,
  } as const;

  return {
    ...counters,
    tier,
    topStore: computeTopStore(byStore),
    topProducts: computeTopProducts(windowFacts, RECAP_MAX_TOP_PRODUCTS),
    savings: computeSavings(windowFacts),
    // A single month has no baseline to move from, so an index is meaningless;
    // the month recap leans on movers instead.
    inflationPct:
      period === 'year' ? computeInflation(windowFacts).headlinePct : null,
    movers: computeMovers(allFacts, windowFacts, start),
    delights: computeDelights(windowFacts, period),
  };
}
