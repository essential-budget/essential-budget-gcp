/**
 * Receipt recap computations - Year + Month in Receipts (reports rebuild).
 *
 * Pure, DB-free: the shareable recap stats (headline counters, top store,
 * top products, price movers, price trend, delight stats) over the user's
 * OWN eligible receipts, scoped to a calendar period. The service
 * (`receipt-reports.service.ts` `buildReceiptRecap`) supplies the same
 * RLS-scoped, currency-scoped eligible facts the reports use; this module
 * never touches the database.
 *
 * Rebuild changes vs the old engine:
 * - Counters count what was PAID (receipt totals), not the sum of parsed
 *   line items, so "tracked spend" matches the user's bank statement.
 * - Movers compare medians only within a product's dominant price basis
 *   (via `buildPricedProducts`) and only when both windows have enough
 *   purchases: no more "+40%" from a repackaged quantity.
 * - The always-positive "savings found" stat (an artifact of measuring
 *   dispersion below one's own median) is gone.
 * - The year "inflation" headline became `priceTrendPct`: a spend-weighted
 *   mean of qualifying movers, suppressed below a product floor.
 *
 * Generation is on demand; there is no cache table. All money amounts are
 * integer cents; mover rates are fractional cents per their display unit.
 */

import {
  buildPricedProducts,
  median,
  type ReportFacts,
  type PricedProduct,
} from './receipt-reports.compute';
import {
  RECAP_MIN_RECEIPTS,
  RECAP_MAX_MOVERS,
  RECAP_MAX_TOP_PRODUCTS,
  RECAP_MOVER_MIN_PURCHASES,
  RECAP_TREND_MIN_PRODUCTS,
} from '@my-eb-app/shared/schemas/budget-tracker';
import type {
  ReceiptRecap,
  RecapPeriod,
  RecapMover,
  RecapTopStore,
  RecapTopProduct,
  RecapDelight,
  RecapBasis,
  RecapConfidence,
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

/** A repeat product needs at least this many purchases in the period to be a
 * "you bought X N times" delight. */
const DELIGHT_MIN_COUNT = 2;
/** Receipts that make a recap "confident" (drives the scan-more hint). */
const CONFIDENT_RECEIPTS = 8;

const round1 = (n: number): number => Math.round(n * 10) / 10;
const rate3 = (n: number): number => Math.round(n * 1000) / 1000;

/** Whether an ISO date ('YYYY-MM-DD') falls inside the period. */
function inPeriod(date: string, period: RecapPeriod, key: string): boolean {
  return period === 'year'
    ? date.slice(0, 4) === key
    : date.slice(0, 7) === key;
}

function classifyConfidence(products: number, months: number): RecapConfidence {
  if (products >= 8 && months >= 4) return 'high';
  if (products >= 4 && months >= 2) return 'medium';
  return 'low';
}

function buildBasis(
  receipts: number,
  products: number,
  months: number,
): RecapBasis {
  const conf = classifyConfidence(products, months);
  const more = Math.max(0, CONFIDENT_RECEIPTS - receipts);
  const hint =
    conf === 'high' || more === 0
      ? undefined
      : `Based on ${receipts} receipt${receipts === 1 ? '' : 's'}; scan ${more} more for a confident number.`;
  return { receipts, products, months, conf, ...(hint ? { hint } : {}) };
}

/** Most-visited store: distinct receipts win, then spend, then name. */
function computeTopStore(
  receipts: Array<{ merchantDisplay: string; totalCents: number }>,
): RecapTopStore | null {
  const byStore = new Map<string, { visits: number; spend: number }>();
  for (const r of receipts) {
    const store = r.merchantDisplay || 'Unknown store';
    const s = byStore.get(store) ?? { visits: 0, spend: 0 };
    s.visits += 1;
    s.spend += r.totalCents;
    byStore.set(store, s);
  }
  const stores = [...byStore.entries()].map(([store, s]) => ({
    store,
    ...s,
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
 * Movers + the year price trend, both basis-aware: per product, the median
 * conforming rate in the period vs the median of all pre-period conforming
 * purchases; both windows need >= RECAP_MOVER_MIN_PURCHASES purchases.
 */
function computeMoversAndTrend(
  products: Map<string, PricedProduct>,
  period: RecapPeriod,
  key: string,
): { movers: RecapMover[]; priceTrendPct: number | null } {
  interface Qualifying {
    mover: RecapMover;
    weight: number;
  }
  const qualifying: Qualifying[] = [];
  for (const p of products.values()) {
    const inWindow = p.purchases.filter((x) => inPeriod(x.date, period, key));
    const before = p.purchases.filter(
      (x) => x.date < (period === 'year' ? `${key}-01-01` : `${key}-01`),
    );
    if (
      inWindow.length < RECAP_MOVER_MIN_PURCHASES ||
      before.length < RECAP_MOVER_MIN_PURCHASES
    ) {
      continue;
    }
    const baseline = median(before.map((x) => x.rate));
    if (baseline <= 0) continue;
    const current = median(inWindow.map((x) => x.rate));
    const pct = round1((100 * (current - baseline)) / baseline);
    if (pct === 0) continue;
    qualifying.push({
      mover: {
        prod: p.prod,
        name: p.name,
        pct,
        current: rate3(current * p.displayUnit.factor),
        baseline: rate3(baseline * p.displayUnit.factor),
        displayUnit: p.displayUnit.label,
      },
      weight: Math.max(
        inWindow.reduce((s, x) => s + x.totalCents, 0),
        1,
      ),
    });
  }
  const movers = qualifying
    .map((q) => q.mover)
    .sort(
      (a, b) =>
        Math.abs(b.pct) - Math.abs(a.pct) ||
        b.current - a.current ||
        a.prod.localeCompare(b.prod),
    )
    .slice(0, RECAP_MAX_MOVERS);

  let priceTrendPct: number | null = null;
  if (period === 'year' && qualifying.length >= RECAP_TREND_MIN_PRODUCTS) {
    const weightSum = qualifying.reduce((s, q) => s + q.weight, 0);
    priceTrendPct = round1(
      qualifying.reduce((s, q) => s + q.mover.pct * (q.weight / weightSum), 0),
    );
  }
  return { movers, priceTrendPct };
}

function computeDelights(
  windowReceipts: Array<{
    id: string;
    merchant: string;
    totalCents: number;
    date: string;
  }>,
  productCounts: Array<{ name: string; count: number; spend: number }>,
  period: RecapPeriod,
): RecapDelight[] {
  const delights: RecapDelight[] = [];

  const top = [...productCounts].sort(
    (a, b) =>
      b.count - a.count || b.spend - a.spend || a.name.localeCompare(b.name),
  )[0];
  if (top && top.count >= DELIGHT_MIN_COUNT) {
    delights.push({
      kind: 'most-bought',
      name: top.name,
      value: top.count,
      unit: 'times',
    });
  }

  let biggestHaul = 0;
  for (const r of windowReceipts) {
    if (r.totalCents > biggestHaul) biggestHaul = r.totalCents;
  }
  if (biggestHaul > 0) {
    delights.push({ kind: 'biggest-haul', value: biggestHaul, unit: 'money' });
  }

  if (period === 'year') {
    const byMonth = new Map<string, number>();
    for (const r of windowReceipts) {
      const m = r.date.slice(0, 7);
      byMonth.set(m, (byMonth.get(m) ?? 0) + 1);
    }
    const months = [...byMonth.entries()].sort(
      (a, b) => b[1] - a[1] || a[0].localeCompare(b[0]),
    );
    if (months.length > 0) {
      const monthIdx = Number(months[0][0].slice(5, 7)) - 1;
      delights.push({
        kind: 'busiest-month',
        name: MONTH_LABELS[monthIdx],
        value: months[0][1],
        unit: 'receipts',
      });
    }
    const stores = new Set(
      windowReceipts.filter((r) => r.merchant).map((r) => r.merchant),
    ).size;
    if (stores >= 2) {
      delights.push({ kind: 'stores-visited', value: stores, unit: 'stores' });
    }
  }

  return delights;
}

/**
 * Build a recap for one calendar period. `facts` is the full eligible,
 * currency-scoped set (the period is selected here so movers can see
 * pre-period history). Recaps are FREE for everyone; `tier` is telemetry.
 */
export function computeRecap(
  facts: ReportFacts,
  cur: string,
  period: RecapPeriod,
  key: string,
  tier: 'free' | 'premium',
): ReceiptRecap {
  const windowReceipts = facts.receipts.filter((r) =>
    inPeriod(r.date, period, key),
  );
  const windowIds = new Set(windowReceipts.map((r) => r.id));
  const windowLines = facts.lines.filter(
    (l) => windowIds.has(l.rcptId) && !l.isDiscount,
  );

  const receiptsScanned = windowReceipts.length;
  const itemsBought = windowLines.length;
  const totalSpend = windowReceipts.reduce((s, r) => s + r.totalCents, 0);
  const storesVisited = new Set(
    windowReceipts.filter((r) => r.merchant).map((r) => r.merchant),
  ).size;
  const productSet = new Set(
    windowLines.map((l) => l.prod).filter((p): p is string => !!p),
  );
  const monthsSpanned = new Set(windowReceipts.map((r) => r.date.slice(0, 7)))
    .size;

  const state =
    receiptsScanned === 0
      ? 'empty'
      : receiptsScanned < RECAP_MIN_RECEIPTS
        ? 'sparse'
        : 'ready';

  // Top products by spend within the period (all identified lines).
  const byProd = new Map<
    string,
    { name: string; total: number; count: number }
  >();
  for (const l of windowLines) {
    if (!l.prod) continue;
    const g = byProd.get(l.prod) ?? {
      name: l.name ?? l.prod,
      total: 0,
      count: 0,
    };
    g.total += l.totalCents;
    g.count += 1;
    byProd.set(l.prod, g);
  }
  const topProducts: RecapTopProduct[] = [...byProd.entries()]
    .map(([prod, g]) => ({
      prod,
      name: g.name,
      total: g.total,
      count: g.count,
    }))
    .sort((a, b) => b.total - a.total || a.prod.localeCompare(b.prod))
    .slice(0, RECAP_MAX_TOP_PRODUCTS);

  const products = buildPricedProducts(facts);
  const { movers, priceTrendPct } = computeMoversAndTrend(
    products,
    period,
    key,
  );

  const delights = computeDelights(
    windowReceipts,
    [...byProd.values()].map((g) => ({
      name: g.name,
      count: g.count,
      spend: g.total,
    })),
    period,
  );

  return {
    period,
    key,
    tier,
    state,
    cur,
    receiptsScanned,
    itemsBought,
    totalSpend,
    storesVisited,
    topStore: state === 'empty' ? null : computeTopStore(windowReceipts),
    topProducts: topProducts.length > 0 ? topProducts : null,
    priceTrendPct,
    movers: movers.length > 0 ? movers : null,
    delights: delights.length > 0 ? delights : null,
    basis: buildBasis(receiptsScanned, productSet.size, monthsSpanned),
  };
}
