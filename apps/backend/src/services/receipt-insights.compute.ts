/**
 * Receipt insight computations - receipt Plan 2, Phase 2.0a.
 *
 * Pure, DB-free functions over normalized line-item facts: every grocery
 * insight (inflation index, price watch, shrinkflation, store showdown,
 * savings, top products, product detail) lives here so the math is unit-
 * testable against fixtures with known answers. The service
 * (`receipt-insights.service.ts`) builds the facts from RLS-scoped SQL and
 * never re-implements any of this; this module never touches the database.
 *
 * Eligibility is the service's job: it passes only completed
 * (`parse_status='C'`), NOT-needs-review receipt lines (B-3 hard rule).
 * Two exclusions ARE applied here because they are per-computation:
 *   - shrinkflation drops user-corrected rows (a correction is exactly where
 *     an inconsistent size could enter; accuracy beats coverage, Plan 2 §3.3);
 *   - every computation ignores discount lines and zero/!positive prices.
 *
 * All amounts are integer cents, unsigned.
 */

import {
  INSIGHT_MIN_PURCHASES,
  INSIGHT_BASKET_MAX,
  INSIGHT_SPARKLINE_MONTHS,
  SHRINKFLATION_MIN_SHRINK,
} from '@my-eb-app/shared/schemas/budget-tracker';
import type {
  InflationInsight,
  InflationPoint,
  InsightBasis,
  InsightConfidence,
  PriceWatchItem,
  ShrinkflationAlert,
  StoreShowdown,
  StoreShowdownStore,
  SavingsInsight,
  SavingsProduct,
  TopProduct,
  ReceiptProductDetail,
  ProductPricePoint,
  ProductStoreAvg,
  ProductSizePoint,
  ReceiptInsightsDashboard,
} from '@my-eb-app/shared/schemas/budget-tracker';

/**
 * One eligible line-item purchase, decoupled from the row shape. `effPrice`
 * is the effective per-unit price (see {@link effectivePrice}); `merchant` is
 * the matching key (normalized), `merchantDisplay` is what the UI shows.
 */
export interface InsightFact {
  prod: string; // product_canonical (non-null, guaranteed by the service)
  name: string; // name_normalized ?? prod
  merchant: string; // merchant_normalized ?? merchant_raw ?? ''
  merchantDisplay: string; // merchant_raw ?? merchant_normalized ?? 'Unknown store'
  date: string; // 'YYYY-MM-DD'
  effPrice: number; // effective per-unit price, cents
  total: number; // total_price, cents
  qty: number | null;
  unit: string | null;
  cur: string; // 3-letter currency
  corrected: boolean; // owning receipt's user_corrected flag
  rcptId: string;
}

/** Receipts that make an insight "confident" (drives the scan-more hint). */
const CONFIDENT_RECEIPTS = 8;

/**
 * Effective per-unit price precedence: the parsed unit price when present,
 * else total/quantity, else the line total (treated as one unit). The service
 * stamps this onto every fact; exported so the precedence is tested directly.
 */
export function effectivePrice(opts: {
  unitPrice?: number | null;
  total: number;
  qty?: number | null;
}): number {
  if (opts.unitPrice != null && opts.unitPrice > 0) return opts.unitPrice;
  if (opts.qty != null && opts.qty > 0)
    return Math.round(opts.total / opts.qty);
  return opts.total;
}

// --- small helpers ----------------------------------------------------------
// A handful are exported (median, groupBy, displayName, dominantCurrency,
// buildBasis): the recap engine (`receipt-recap.compute.ts`) reuses them so
// the two surfaces never diverge on "what is the median / display name / basis".

export function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 0 ? Math.round((s[mid - 1] + s[mid]) / 2) : s[mid];
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function monthOf(date: string): string {
  return date.slice(0, 7); // 'YYYY-MM'
}

export function groupBy<T>(
  items: T[],
  key: (t: T) => string,
): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const it of items) {
    const k = key(it);
    const arr = m.get(k);
    if (arr) arr.push(it);
    else m.set(k, [it]);
  }
  return m;
}

function mostCommon<T>(values: T[]): T | undefined {
  const counts = new Map<T, number>();
  let best: T | undefined;
  let bestN = 0;
  for (const v of values) {
    const n = (counts.get(v) ?? 0) + 1;
    counts.set(v, n);
    if (n > bestN) {
      bestN = n;
      best = v;
    }
  }
  return best;
}

export function displayName(facts: InsightFact[]): string {
  return (
    mostCommon(facts.map((f) => f.name).filter(Boolean)) ?? facts[0]?.prod ?? ''
  );
}

function commonUnit(facts: InsightFact[]): string | undefined {
  return (
    mostCommon(facts.map((f) => f.unit).filter((u): u is string => !!u)) ??
    undefined
  );
}

export function dominantCurrency(facts: InsightFact[]): string {
  return mostCommon(facts.map((f) => f.cur).filter(Boolean)) ?? 'USD';
}

function classifyConfidence(
  products: number,
  months: number,
): InsightConfidence {
  if (products >= 8 && months >= 4) return 'high';
  if (products >= 4 && months >= 2) return 'medium';
  return 'low';
}

export function buildBasis(
  receipts: number,
  products: number,
  months: number,
): InsightBasis {
  const conf = classifyConfidence(products, months);
  const more = Math.max(0, CONFIDENT_RECEIPTS - receipts);
  const hint =
    conf === 'high' || more === 0
      ? undefined
      : `Based on ${receipts} receipt${receipts === 1 ? '' : 's'}; scan ${more} more for a confident number.`;
  return { receipts, products, months, conf, ...(hint ? { hint } : {}) };
}

/**
 * Size-unit normalization for shrinkflation and the size timeline. Only known
 * units pass; anything else returns null so the computation skips it (accuracy
 * over coverage). Distinct semantics are kept separate (a pack is not an each),
 * so two purchases only compare when their normalized unit matches exactly.
 */
const UNIT_ALIASES: Record<string, string> = {
  oz: 'oz',
  ounce: 'oz',
  ounces: 'oz',
  'fl oz': 'floz',
  floz: 'floz',
  'fluid ounce': 'floz',
  'fluid ounces': 'floz',
  ml: 'ml',
  milliliter: 'ml',
  millilitre: 'ml',
  l: 'l',
  liter: 'l',
  litre: 'l',
  g: 'g',
  gram: 'g',
  grams: 'g',
  kg: 'kg',
  kilogram: 'kg',
  lb: 'lb',
  lbs: 'lb',
  pound: 'lb',
  pounds: 'lb',
  ct: 'ct',
  count: 'ct',
  cnt: 'ct',
  pk: 'pk',
  pack: 'pk',
  ea: 'ea',
  each: 'ea',
};

function normUnit(unit: string | null): string | null {
  if (!unit) return null;
  const k = unit.trim().toLowerCase().replace(/\.$/, '');
  return UNIT_ALIASES[k] ?? null;
}

// --- 1. Your Grocery Inflation (hero) ---------------------------------------

function emptyInflation(cur: string): InflationInsight {
  return {
    state: 'empty',
    headlinePct: null,
    baselineLabel: 'vs your earliest prices',
    series: [],
    comparisonPct: null,
    cur,
    basis: { receipts: 0, products: 0, months: 0, conf: 'low' },
  };
}

/**
 * Spend-weighted personal price index. For each repeatedly-bought product we
 * take the median effective unit price per month and normalize it to that
 * product's own earliest month (its baseline = 100). The monthly index is the
 * spend-weighted average of those relatives across the products present that
 * month (weights renormalized over the available products, so a product
 * missing in a month does not distort it). The headline is the latest month's
 * index minus 100 ("your groceries are up X% vs your earliest prices").
 */
export function computeInflation(facts: InsightFact[]): InflationInsight {
  const cur = dominantCurrency(facts);
  const priced = facts.filter((f) => f.effPrice > 0);
  if (priced.length === 0) return emptyInflation(cur);

  const receiptCount = new Set(priced.map((f) => f.rcptId)).size;
  const allMonths = [...new Set(priced.map((f) => monthOf(f.date)))].sort();

  // product -> { baseline price, month -> median price }
  interface Series {
    baselineMonth: string;
    baselinePrice: number;
    medians: Map<string, number>;
  }
  const series = new Map<string, Series>();
  const spend = new Map<string, number>();
  for (const [prod, group] of groupBy(priced, (f) => f.prod)) {
    spend.set(
      prod,
      group.reduce((s, f) => s + f.total, 0),
    );
    const medians = new Map<string, number>();
    for (const [m, fs] of groupBy(group, (f) => monthOf(f.date))) {
      medians.set(m, median(fs.map((f) => f.effPrice)));
    }
    const months = [...medians.keys()].sort();
    if (months.length < 2) continue; // needs a baseline AND a later point
    series.set(prod, {
      baselineMonth: months[0],
      baselinePrice: medians.get(months[0])!,
      medians,
    });
  }

  const basket = [...series.keys()];
  if (basket.length === 0) {
    return {
      state: 'sparse',
      headlinePct: null,
      baselineLabel: 'vs your earliest prices',
      series: [],
      comparisonPct: null,
      cur,
      basis: buildBasis(receiptCount, 0, allMonths.length),
    };
  }

  const points: InflationPoint[] = [];
  for (const month of allMonths) {
    let weightSum = 0;
    let acc = 0;
    for (const prod of basket) {
      const s = series.get(prod)!;
      const price = s.medians.get(month);
      if (price === undefined || month < s.baselineMonth) continue;
      const w = spend.get(prod) ?? 0;
      weightSum += w;
      acc += w * (price / s.baselinePrice);
    }
    if (weightSum === 0) continue;
    points.push({ month, value: round1(100 * (acc / weightSum)) });
  }

  if (points.length === 0) {
    return {
      state: 'sparse',
      headlinePct: null,
      baselineLabel: 'vs your earliest prices',
      series: [],
      comparisonPct: null,
      cur,
      basis: buildBasis(receiptCount, basket.length, allMonths.length),
    };
  }

  return {
    state: 'ready',
    headlinePct: round1(points[points.length - 1].value - 100),
    baselineLabel: 'vs your earliest prices',
    series: points,
    comparisonPct: null,
    cur,
    basis: buildBasis(receiptCount, basket.length, allMonths.length),
  };
}

// --- 2. Price Watch ---------------------------------------------------------

/** Repeat products with current price, baseline-to-now %, a trailing sparkline,
 * and best-price memory. Sorted biggest mover first. */
export function computePriceWatch(facts: InsightFact[]): PriceWatchItem[] {
  const priced = facts.filter((f) => f.effPrice > 0);
  const items: PriceWatchItem[] = [];
  for (const [prod, group] of groupBy(priced, (f) => f.prod)) {
    if (group.length < INSIGHT_MIN_PURCHASES) continue;
    const monthMedians = [...groupBy(group, (f) => monthOf(f.date)).entries()]
      .map(([month, fs]) => ({
        month,
        price: median(fs.map((f) => f.effPrice)),
      }))
      .sort((a, b) => a.month.localeCompare(b.month));
    const baseline = monthMedians[0].price;
    const current = monthMedians[monthMedians.length - 1].price;
    const pct =
      baseline > 0 ? round1((100 * (current - baseline)) / baseline) : 0;
    let best = group[0];
    for (const f of group) {
      if (
        f.effPrice < best.effPrice ||
        (f.effPrice === best.effPrice && f.date > best.date)
      ) {
        best = f;
      }
    }
    const unit = commonUnit(group);
    items.push({
      prod,
      name: displayName(group),
      ...(unit ? { unit } : {}),
      current,
      pct,
      spark: monthMedians.slice(-INSIGHT_SPARKLINE_MONTHS),
      best: best.effPrice,
      bestStore: best.merchantDisplay,
      bestDate: best.date,
      count: group.length,
    });
  }
  items.sort((a, b) => Math.abs(b.pct) - Math.abs(a.pct) || b.count - a.count);
  return items;
}

// --- 3. Shrinkflation Alerts ------------------------------------------------

/** Per-size-unit cost (price per one unit of the printed size). */
function unitCost(f: InsightFact): number {
  return f.qty != null && f.qty > 0 ? f.total / f.qty : f.total;
}

/**
 * Same product, same store, same size unit: the package shrank over time while
 * the per-size cost rose. Excludes user-corrected rows and needs a recognized
 * size unit and a positive quantity on both ends. Compares the earliest vs the
 * latest size-bearing purchase, so noisy middles never fire a false positive.
 * Grouping is nested (product, then store, then unit) so names with spaces are
 * never collapsed into a shared key.
 */
export function computeShrinkflation(
  facts: InsightFact[],
): ShrinkflationAlert[] {
  const eligible = facts.filter(
    (f) =>
      !f.corrected && f.qty != null && f.qty > 0 && normUnit(f.unit) != null,
  );
  const alerts: ShrinkflationAlert[] = [];
  for (const byProduct of groupBy(eligible, (f) => f.prod).values()) {
    for (const byStore of groupBy(byProduct, (f) => f.merchant).values()) {
      for (const [unit, fs] of groupBy(byStore, (f) => normUnit(f.unit)!)) {
        if (fs.length < 2) continue;
        const sorted = [...fs].sort((a, b) => a.date.localeCompare(b.date));
        const oldest = sorted[0];
        const newest = sorted[sorted.length - 1];
        if (newest.date === oldest.date) continue;
        const oldSize = oldest.qty!;
        const newSize = newest.qty!;
        if (newSize >= oldSize * (1 - SHRINKFLATION_MIN_SHRINK)) continue;
        const oldCost = unitCost(oldest);
        const newCost = unitCost(newest);
        if (oldCost <= 0 || newCost <= oldCost) continue;
        alerts.push({
          prod: newest.prod,
          name: displayName(fs),
          store: newest.merchantDisplay,
          oldSize,
          newSize,
          unit,
          unitCostPct: round1((100 * (newCost - oldCost)) / oldCost),
          since: newest.date,
        });
      }
    }
  }
  alerts.sort((a, b) => b.unitCostPct - a.unitCostPct);
  return alerts;
}

// --- 4. Store Showdown ------------------------------------------------------

/** The user's usual basket priced across the stores they shop, head-to-head
 * over the products both stores carry (so totals are apples-to-apples). */
export function computeStoreShowdown(facts: InsightFact[]): StoreShowdown {
  const cur = dominantCurrency(facts);
  const priced = facts.filter((f) => f.effPrice > 0 && f.merchant);

  const repeatProducts = [...groupBy(priced, (f) => f.prod).entries()]
    .filter(([, g]) => g.length >= INSIGHT_MIN_PURCHASES)
    .sort((a, b) => b[1].length - a[1].length)
    .slice(0, INSIGHT_BASKET_MAX)
    .map(([prod]) => prod);
  const basket = new Set(repeatProducts);

  const sparse: StoreShowdown = {
    state: 'sparse',
    basketSize: repeatProducts.length,
    comparedCount: 0,
    stores: [],
    cheapest: null,
    mostShopped: null,
    savedPerBasket: 0,
    cur,
  };

  // store -> product -> median price; store -> {display, count}. Nested
  // grouping (never a joined+split key) keeps merchant/product names that
  // contain spaces safe.
  const storePrices = new Map<string, Map<string, number>>();
  const storeMeta = new Map<string, { display: string; count: number }>();
  for (const [store, storeFacts] of groupBy(
    priced.filter((f) => basket.has(f.prod)),
    (f) => f.merchant,
  )) {
    const prices = new Map<string, number>();
    for (const [prod, fs] of groupBy(storeFacts, (f) => f.prod)) {
      prices.set(prod, median(fs.map((f) => f.effPrice)));
    }
    storePrices.set(store, prices);
    storeMeta.set(store, {
      display: storeFacts[0].merchantDisplay,
      count: storeFacts.length,
    });
  }

  if (storePrices.size < 2) return sparse;

  // rank stores by basket coverage, then purchase count
  const ranked = [...storePrices.entries()]
    .map(([store, prices]) => ({
      store,
      coverage: prices.size,
      count: storeMeta.get(store)?.count ?? 0,
    }))
    .sort((a, b) => b.coverage - a.coverage || b.count - a.count);

  const top0 = storePrices.get(ranked[0].store)!;
  const top1 = storePrices.get(ranked[1].store)!;
  const common = [...top0.keys()].filter((p) => top1.has(p)).sort();
  if (common.length < 2) return { ...sparse, comparedCount: common.length };

  interface Row {
    display: string;
    total: number;
    coverage: number;
    count: number;
  }
  const rows: Row[] = [];
  for (const r of ranked) {
    const prices = storePrices.get(r.store)!;
    if (!common.every((p) => prices.has(p))) continue;
    rows.push({
      display: storeMeta.get(r.store)!.display,
      total: common.reduce((s, p) => s + prices.get(p)!, 0),
      coverage: r.coverage,
      count: r.count,
    });
  }
  if (rows.length < 2) return { ...sparse, comparedCount: common.length };

  const cheapest = rows.reduce((min, r) => (r.total < min.total ? r : min));
  const mostShopped = rows.reduce((m, r) => (r.count > m.count ? r : m));
  const ordered = [...rows].sort((x, y) => x.total - y.total);
  return {
    state: 'ready',
    basketSize: repeatProducts.length,
    comparedCount: common.length,
    stores: ordered.map(
      (r): StoreShowdownStore => ({
        store: r.display,
        total: r.total,
        coverage: r.coverage,
        count: r.count,
      }),
    ),
    cheapest: cheapest.display,
    mostShopped: mostShopped.display,
    savedPerBasket: Math.max(0, mostShopped.total - cheapest.total),
    cur,
  };
}

// --- 5. Savings Found -------------------------------------------------------

/** Running total of purchases below the user's own median price per product.
 * Always positive: only sub-median purchases contribute. */
export function computeSavings(facts: InsightFact[]): SavingsInsight {
  const cur = dominantCurrency(facts);
  const priced = facts.filter((f) => f.effPrice > 0);
  let total = 0;
  let count = 0;
  const perProduct = new Map<
    string,
    { saved: number; count: number; name: string }
  >();
  for (const [prod, group] of groupBy(priced, (f) => f.prod)) {
    if (group.length < INSIGHT_MIN_PURCHASES) continue;
    // Single basis: every comparison is PER UNIT. `effPrice` is the per-unit
    // price (unitPrice, else total/qty, else the line total treated as one
    // unit - see effectivePrice), so the median is a per-unit median and the
    // per-unit gap is scaled by the line's unit count to give the line's total
    // savings. Median (not mean) keeps one mis-typed line from skewing it.
    const med = median(group.map((f) => f.effPrice));
    const name = displayName(group);
    for (const f of group) {
      if (f.effPrice >= med) continue;
      const units = f.qty != null && f.qty > 0 ? f.qty : 1;
      const saved = Math.round((med - f.effPrice) * units);
      if (saved <= 0) continue;
      total += saved;
      count += 1;
      const agg = perProduct.get(prod) ?? { saved: 0, count: 0, name };
      agg.saved += saved;
      agg.count += 1;
      perProduct.set(prod, agg);
    }
  }
  const products: SavingsProduct[] = [...perProduct.entries()]
    .map(([prod, a]) => ({
      prod,
      name: a.name,
      saved: a.saved,
      count: a.count,
    }))
    .sort((x, y) => y.saved - x.saved)
    .slice(0, 5);
  return { total, count, products, cur };
}

// --- 6. Top Products --------------------------------------------------------

export function computeTopProducts(
  facts: InsightFact[],
  limit = 10,
): TopProduct[] {
  return [...groupBy(facts, (f) => f.prod).entries()]
    .map(([prod, g]) => ({
      prod,
      name: displayName(g),
      total: g.reduce((s, f) => s + f.total, 0),
      count: g.length,
    }))
    .sort((a, b) => b.total - a.total)
    .slice(0, limit);
}

// --- Product detail page ----------------------------------------------------

/** Per-product deep dive: price over time, per-store averages, best-price
 * memory, and the size history that powers the shrinkflation timeline. The
 * service passes only the eligible facts for the one product. */
export function computeProductDetail(
  facts: InsightFact[],
): ReceiptProductDetail | null {
  const priced = facts.filter((f) => f.effPrice > 0);
  if (priced.length === 0) return null;
  const cur = dominantCurrency(priced);
  const sorted = [...priced].sort((a, b) => a.date.localeCompare(b.date));

  const points: ProductPricePoint[] = sorted.map((f) => ({
    date: f.date,
    price: f.effPrice,
    store: f.merchantDisplay,
    rcptId: f.rcptId,
  }));

  const stores: ProductStoreAvg[] = [
    ...groupBy(priced, (f) => f.merchant).values(),
  ]
    .map((g) => ({
      store: g[0].merchantDisplay,
      avg: Math.round(g.reduce((s, f) => s + f.effPrice, 0) / g.length),
      count: g.length,
    }))
    .sort((a, b) => a.avg - b.avg);

  let best = sorted[0];
  for (const f of sorted) {
    if (
      f.effPrice < best.effPrice ||
      (f.effPrice === best.effPrice && f.date > best.date)
    ) {
      best = f;
    }
  }

  const sizes: ProductSizePoint[] = sorted
    .filter((f) => f.qty != null && f.qty > 0 && normUnit(f.unit) != null)
    .map((f) => ({
      date: f.date,
      qty: f.qty!,
      unit: normUnit(f.unit)!,
      unitPrice: Math.round(f.total / f.qty!),
    }));

  const unit = commonUnit(priced);
  return {
    prod: priced[0].prod,
    name: displayName(priced),
    ...(unit ? { unit } : {}),
    latest: sorted[sorted.length - 1].effPrice,
    best: best.effPrice,
    bestStore: best.merchantDisplay,
    bestDate: best.date,
    points,
    stores,
    sizes,
    cur,
    count: priced.length,
  };
}

// --- Dashboard assembly (premium gating lives here, so it is testable) ------

/**
 * The full dashboard envelope. Plan 2 decision 10: personal analytics
 * ("My Receipts") are FREE for everyone, so every card is computed regardless
 * of tier. `tier` is retained in the payload only as a conversion-telemetry
 * signal (who is viewing), not as a gate. The cards stay nullable in the
 * schema for backward compatibility, but the engine never nulls them by tier.
 */
export function buildDashboard(
  facts: InsightFact[],
  tier: 'free' | 'premium',
): ReceiptInsightsDashboard {
  const cur = dominantCurrency(facts);
  const hasReceipts = new Set(facts.map((f) => f.rcptId)).size > 0;
  return {
    tier,
    hasReceipts,
    cur,
    inflation: computeInflation(facts),
    priceWatch: computePriceWatch(facts),
    shrinkflation: computeShrinkflation(facts),
    storeShowdown: computeStoreShowdown(facts),
    savings: computeSavings(facts),
    topProducts: computeTopProducts(facts),
  };
}
