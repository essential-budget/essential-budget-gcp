/**
 * Receipt report engine (reports rebuild) - pure, DB-free, fixture-testable.
 *
 * Replaces `receipt-insights.compute.ts`. The old engine's numbers looked
 * invalid because they were: it pooled incompatible price bases (a printed
 * per-unit price, total/quantity, and whole line totals) into one median per
 * product, weighted its "inflation" index by all-time spend, shipped
 * percentages computed from two purchases, and counted refund receipts as
 * purchases. This engine:
 *
 * - types every price through `priceReceiptLine` (packages/shared
 *   `receiptUnits`) and aggregates ONLY within a product's dominant basis;
 * - anchors every trend to explicit windows (recent 90 days vs the year
 *   before) with hard floors, suppressing to a 'building' state instead of
 *   shipping a noisy number;
 * - computes spend from what was actually paid (receipt totals, allocated
 *   across departments by line weights, exact via largest remainder);
 * - estimates savings from observed quantities over an observed window,
 *   never a 6x extrapolation.
 *
 * Refund receipts (`adjusts_receipt_id`), duplicates, and unparsed/
 * needs-review rows never reach this module: the service's eligibility query
 * excludes them. All dates are 'YYYY-MM-DD' strings (UTC-derived); `now` is
 * injected for determinism.
 */

import {
  departmentOf,
  departmentLabel,
  RECEIPT_DEPARTMENTS,
  priceReceiptLine,
  dominantBasis,
  pickDisplayUnit,
  type ReceiptLinePricing,
  type ReceiptPriceBasis,
  type ReceiptUnitClass,
} from '@my-eb-app/shared';
import type {
  ReceiptOverviewReport,
  ReceiptSpendingReport,
  ReceiptPricesReport,
  ReceiptPriceDetail,
  ReceiptStoresReport,
  ReportPriceBasis,
  ReportWindow,
  PriceTrend,
  SpendingMonth,
  StoresRow,
  CommunityBandWeek,
  CommunityStatus,
} from '@my-eb-app/shared/schemas/budget-tracker';
import {
  REPORT_TREND_MIN_PURCHASES,
  REPORT_TREND_MIN_MONTHS,
  REPORT_TREND_RECENT_DAYS,
  REPORT_TREND_MIN_PRODUCTS,
  REPORT_SAVINGS_MIN_SPAN_DAYS,
  REPORT_SAVINGS_MIN_PURCHASES,
  REPORT_STORE_MIN_PURCHASES,
  REPORT_SAVINGS_MIN_CENTS,
} from '@my-eb-app/shared/schemas/budget-tracker';
import { minusDays, daysBetween } from '../utils/date-only';

// --- inputs -----------------------------------------------------------------

/** One eligible receipt (header grain). */
export interface ReportReceipt {
  id: string;
  date: string; // 'YYYY-MM-DD'
  merchant: string; // normalized (grouping key)
  merchantDisplay: string;
  totalCents: number; // total_amount (what was paid, incl. tax)
  cur: string;
}

/** One line item of an eligible receipt (includes discount lines). */
export interface ReportLine {
  /** receipt_line_items.id - optional because report math never needs it;
   * the sync apply's composition snapshots (S5) do. */
  id?: string;
  rcptId: string;
  prod: string | null; // product_canonical
  name: string | null;
  qty: number | null;
  unit: string | null;
  unitPriceCents: number | null;
  totalCents: number;
  isDiscount: boolean;
}

export interface ReportFacts {
  receipts: ReportReceipt[];
  lines: ReportLine[];
}

// --- small helpers ----------------------------------------------------------

export function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 0 ? (s[mid - 1] + s[mid]) / 2 : s[mid];
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

/** Rates keep 3 decimals on the wire: enough for sub-cent unit rates, no
 * float noise. */
function rate3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function monthOf(date: string): string {
  return date.slice(0, 7);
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

export function dominantCurrency(receipts: ReportReceipt[]): string {
  return mostCommon(receipts.map((r) => r.cur).filter(Boolean)) ?? 'USD';
}

/** Previous calendar month of a 'YYYY-MM'. */
function priorMonth(month: string): string {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 2, 1));
  return d.toISOString().slice(0, 7);
}

/**
 * The disclosure window over dated evidence: how many DISTINCT receipts it
 * came from, and its first and last dates. One builder for every report's
 * footer (items are receipts) and the price detail's product basis (items are
 * purchases, several of which can share one receipt, so they are counted by
 * receipt id, never by row: D-123).
 */
function buildWindow<T extends { date: string }>(
  items: readonly T[],
  receiptIdOf: (item: T) => string,
): ReportWindow {
  if (items.length === 0) {
    return { receipts: 0, firstDate: null, lastDate: null };
  }
  const receiptIds = new Set<string>();
  let first = items[0].date;
  let last = items[0].date;
  for (const item of items) {
    receiptIds.add(receiptIdOf(item));
    if (item.date < first) first = item.date;
    if (item.date > last) last = item.date;
  }
  return { receipts: receiptIds.size, firstDate: first, lastDate: last };
}

const receiptIdOfReceipt = (r: ReportReceipt) => r.id;

/**
 * Allocate an integer total across weights exactly (largest remainder), so
 * department stacks always sum to the true paid total.
 */
export function allocateExactly(
  totalCents: number,
  weights: Map<string, number>,
): Map<string, number> {
  const out = new Map<string, number>();
  let weightSum = 0;
  for (const w of weights.values()) weightSum += w;
  if (weightSum <= 0 || weights.size === 0) return out;
  const entries = [...weights.entries()];
  const raw = entries.map(([key, w]) => {
    const exact = (totalCents * w) / weightSum;
    return { key, floor: Math.floor(exact), frac: exact - Math.floor(exact) };
  });
  let allocated = raw.reduce((s, r) => s + r.floor, 0);
  raw.sort((a, b) => b.frac - a.frac);
  for (const r of raw) {
    let cents = r.floor;
    if (allocated < totalCents) {
      cents += 1;
      allocated += 1;
    }
    out.set(r.key, cents);
  }
  return out;
}

// --- basis-aware product pricing --------------------------------------------

export interface PricedPurchase {
  date: string;
  store: string; // display name
  /** Rate per CANONICAL unit (cents, fractional). */
  rate: number;
  /** Quantity in canonical units (or package count). */
  qty: number;
  totalCents: number;
  rcptId: string;
  printedQty: number | null;
  printedUnit: string | null;
  /** The line's normalized name (the receipt-name variant), when present. */
  name: string | null;
}

export interface PricedProduct {
  prod: string;
  name: string;
  department: string;
  basis: ReceiptPriceBasis;
  coveragePct: number;
  displayUnit: { label: string; factor: number };
  /** Conforming purchases only, oldest first. */
  purchases: PricedPurchase[];
  /** Integer cents across ALL non-discount lines of this product (spend is
   * money and does not care about the price basis). */
  spendCentsAll: number;
}

/** Canonical token for a measure class (matches community fact unit keys). */
export function canonicalUnitToken(unitClass: ReceiptUnitClass): string {
  return unitClass === 'weight' ? 'oz' : unitClass === 'volume' ? 'floz' : 'ea';
}

/** Class token -> unit class (the inverse, for reading pooled cells). */
export function unitClassOfToken(token: string): ReceiptUnitClass | null {
  if (token === 'oz') return 'weight';
  if (token === 'floz') return 'volume';
  if (token === 'ea') return 'count';
  return null;
}

/** Sentence-cased display name for a taxonomy product ('peanut butter' ->
 * 'Peanut butter'). Area rows list products the viewer never bought, so
 * there is no printed name to prefer. */
export function taxonomyDisplayName(prod: string): string {
  return prod.length === 0 ? prod : prod[0].toUpperCase() + prod.slice(1);
}

/** The unit a browsed area price displays per, when the viewer has no
 * purchases of their own to borrow a printed unit from: the everyday US
 * grocery unit of the class. */
export function defaultDisplayUnitFor(unitClass: ReceiptUnitClass): {
  label: string;
  factor: number;
} {
  if (unitClass === 'weight') return { label: 'lb', factor: 16 };
  if (unitClass === 'volume') return { label: 'gal', factor: 128 };
  return { label: 'each', factor: 1 };
}

/** First vs latest published week's median, floored on week count. */
export function areaChangePct(
  weeks: Array<{ median: number }>,
  minWeeks: number,
): number | null {
  if (weeks.length < minWeeks) return null;
  const first = weeks[0].median;
  const last = weeks[weeks.length - 1].median;
  if (first <= 0) return null;
  return round1(((last - first) / first) * 100);
}

/**
 * Group priceable lines by product and resolve each product's dominant price
 * basis. Only conforming purchases feed price aggregates; spend counts all.
 */
export function buildPricedProducts(
  facts: ReportFacts,
): Map<string, PricedProduct> {
  const receiptById = new Map(facts.receipts.map((r) => [r.id, r]));
  interface Candidate {
    line: ReportLine;
    receipt: ReportReceipt;
    pricing: ReceiptLinePricing | null;
  }
  const byProd = new Map<string, Candidate[]>();
  for (const line of facts.lines) {
    if (line.isDiscount || !line.prod || line.prod === 'other') continue;
    const receipt = receiptById.get(line.rcptId);
    if (!receipt) continue;
    const pricing = priceReceiptLine({
      qty: line.qty,
      unit: line.unit,
      unitPriceCents: line.unitPriceCents,
      totalCents: line.totalCents,
    });
    const arr = byProd.get(line.prod);
    const candidate = { line, receipt, pricing };
    if (arr) arr.push(candidate);
    else byProd.set(line.prod, [candidate]);
  }

  const out = new Map<string, PricedProduct>();
  for (const [prod, candidates] of byProd) {
    const dominant = dominantBasis(candidates, (c) => c.pricing);
    if (!dominant) continue;
    const conforming = dominant.conforming;
    const displayUnit =
      dominant.basis.kind === 'measure'
        ? pickDisplayUnit(
            conforming.map((c) => c.line.unit),
            dominant.basis.unitClass,
          )
        : { label: 'package', canonicalPerPrinted: 1 };
    const purchases: PricedPurchase[] = conforming
      .map((c) => ({
        date: c.receipt.date,
        store: c.receipt.merchantDisplay,
        rate: c.pricing!.rate,
        qty: c.pricing!.quantity,
        totalCents: c.line.totalCents,
        rcptId: c.receipt.id,
        printedQty: c.line.qty,
        printedUnit: c.line.unit,
        name: c.line.name ?? null,
      }))
      .sort((a, b) => a.date.localeCompare(b.date));
    out.set(prod, {
      prod,
      name:
        mostCommon(
          candidates.map((c) => c.line.name).filter((n): n is string => !!n),
        ) ?? prod,
      department: departmentOf(prod),
      basis: dominant.basis,
      coveragePct: dominant.coveragePct,
      displayUnit: {
        label: displayUnit.label,
        factor: displayUnit.canonicalPerPrinted,
      },
      purchases,
      spendCentsAll: candidates.reduce((s, c) => s + c.line.totalCents, 0),
    });
  }
  return out;
}

function toReportBasis(p: PricedProduct): ReportPriceBasis {
  return {
    kind: p.basis.kind,
    ...(p.basis.kind === 'measure' ? { unitClass: p.basis.unitClass } : {}),
    displayUnit: p.displayUnit.label,
    coveragePct: p.coveragePct,
  };
}

/** Convert a canonical-unit rate to the product's display unit. */
function displayRate(p: PricedProduct, canonicalRate: number): number {
  return rate3(canonicalRate * p.displayUnit.factor);
}

// --- trends -----------------------------------------------------------------

/**
 * Price trend: typical (median) rate over the recent window vs the year
 * before it, both anchored at `now`. Ships only past hard floors; otherwise
 * 'building' with the counts disclosed.
 */
export function productTrend(p: PricedProduct, now: string): PriceTrend {
  const recentStart = minusDays(now, REPORT_TREND_RECENT_DAYS);
  const baselineStart = minusDays(now, 365 + REPORT_TREND_RECENT_DAYS);
  const recent = p.purchases.filter((x) => x.date >= recentStart);
  const baseline = p.purchases.filter(
    (x) => x.date >= baselineStart && x.date < recentStart,
  );
  const months = new Set(p.purchases.map((x) => monthOf(x.date))).size;
  const ready =
    p.purchases.length >= REPORT_TREND_MIN_PURCHASES &&
    months >= REPORT_TREND_MIN_MONTHS &&
    recent.length >= 2 &&
    baseline.length >= 2;
  if (!ready) {
    return {
      state: 'building',
      pct: null,
      recentPurchases: recent.length,
      baselinePurchases: baseline.length,
    };
  }
  const recentMed = median(recent.map((x) => x.rate));
  const baseMed = median(baseline.map((x) => x.rate));
  if (baseMed <= 0) {
    return {
      state: 'building',
      pct: null,
      recentPurchases: recent.length,
      baselinePurchases: baseline.length,
    };
  }
  return {
    state: 'ready',
    pct: round1(((recentMed - baseMed) / baseMed) * 100),
    recentPurchases: recent.length,
    baselinePurchases: baseline.length,
  };
}

// --- 2. Spending ------------------------------------------------------------

/** Trailing months included in the Spending payload. */
// Five years of monthly buckets: the client's date range control aggregates
// them into quarterly and yearly bars and windows them with the arrows.
export const SPENDING_MAX_MONTHS = 60;

export function computeSpending(
  facts: ReportFacts,
  cur: string,
): ReceiptSpendingReport {
  const linesByReceipt = new Map<string, ReportLine[]>();
  for (const line of facts.lines) {
    const arr = linesByReceipt.get(line.rcptId);
    if (arr) arr.push(line);
    else linesByReceipt.set(line.rcptId, [line]);
  }

  const months = new Map<string, SpendingMonth>();
  const deptTotals = new Map<string, number>();
  const storeTotals = new Map<string, number>();

  for (const receipt of facts.receipts) {
    const month = monthOf(receipt.date);
    let m = months.get(month);
    if (!m) {
      m = {
        month,
        totalCents: 0,
        receipts: 0,
        byDepartment: {},
        byStore: {},
      };
      months.set(month, m);
    }
    m.totalCents += receipt.totalCents;
    m.receipts += 1;

    // Department allocation: the paid total split by non-discount line
    // weights; a lineless receipt lands wholesale in 'other'.
    const lines = (linesByReceipt.get(receipt.id) ?? []).filter(
      (l) => !l.isDiscount && l.totalCents > 0,
    );
    const weights = new Map<string, number>();
    for (const line of lines) {
      const dept = departmentOf(line.prod);
      weights.set(dept, (weights.get(dept) ?? 0) + line.totalCents);
    }
    const allocation =
      weights.size > 0
        ? allocateExactly(receipt.totalCents, weights)
        : new Map([['other', receipt.totalCents]]);
    for (const [dept, cents] of allocation) {
      m.byDepartment[dept] = (m.byDepartment[dept] ?? 0) + cents;
      deptTotals.set(dept, (deptTotals.get(dept) ?? 0) + cents);
    }
    const store = receipt.merchantDisplay || 'Unknown store';
    m.byStore[store] = (m.byStore[store] ?? 0) + receipt.totalCents;
    storeTotals.set(store, (storeTotals.get(store) ?? 0) + receipt.totalCents);
  }

  const orderedMonths = [...months.values()]
    .sort((a, b) => a.month.localeCompare(b.month))
    .slice(-SPENDING_MAX_MONTHS);

  const deptOrder = new Map(RECEIPT_DEPARTMENTS.map((d, i) => [d.id, i]));
  const departments = [...deptTotals.entries()]
    .sort(
      (a, b) =>
        b[1] - a[1] ||
        (deptOrder.get(a[0]) ?? 99) - (deptOrder.get(b[0]) ?? 99),
    )
    .map(([key, totalCents]) => ({
      key,
      label: departmentLabel(key),
      totalCents,
    }));
  const stores = [...storeTotals.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([key, totalCents]) => ({ key, label: key, totalCents }));

  return {
    cur,
    window: buildWindow(facts.receipts, receiptIdOfReceipt),
    months: orderedMonths,
    departments,
    stores,
  };
}

// --- 3. Price History -------------------------------------------------------

/** Products need this many conforming purchases to appear in the list. */
export const PRICES_MIN_PURCHASES = 2;

/**
 * The list is capped to this many products (by trailing spend). A heavy
 * scanner accumulates hundreds of products over years; an uncapped list is
 * a multi-hundred-kilobyte payload and an unvirtualized phone panel of a
 * thousand rows. The search filter runs BEFORE the cap, so every product
 * stays reachable.
 */
export const PRICES_MAX_PRODUCTS = 50;

/**
 * Index of the best (cheapest) purchase in a date-ascending series: lowest
 * raw rate, ties going to the LATEST date (the price the shopper can most
 * plausibly still get), then to the later entry. ONE rule shared by the
 * product summary and the detail payload, so the panel's Best stat and the
 * chart's star always name the same purchase; picking independently on each
 * surface is how display rounding made them disagree (2026-08-06 screenshot:
 * star missing in the month that the panel's Best pointed into).
 */
export function bestPurchaseIndex(purchases: PricedPurchase[]): number {
  let best = 0;
  for (let i = 1; i < purchases.length; i++) {
    const cur = purchases[i];
    const b = purchases[best];
    if (cur.rate < b.rate || (cur.rate === b.rate && cur.date >= b.date)) {
      best = i;
    }
  }
  return best;
}

export function computePrices(
  facts: ReportFacts,
  products: Map<string, PricedProduct>,
  cur: string,
  now: string,
  /** Case-insensitive search over product key, display name, and variant
   * receipt names; applied BEFORE the top-50 cap. */
  q: string | null = null,
): ReceiptPricesReport {
  const yearStart = minusDays(now, 365);
  const summaries = [];
  for (const p of products.values()) {
    if (p.purchases.length < PRICES_MIN_PURCHASES) continue;
    const last = p.purchases[p.purchases.length - 1];
    const trailing = p.purchases.filter((x) => x.date >= yearStart);
    const typicalPool = trailing.length >= 2 ? trailing : p.purchases;
    const best = p.purchases[bestPurchaseIndex(p.purchases)];
    const spendCents = trailing.reduce((s, x) => s + x.totalCents, 0);
    // The receipt-name variants behind this product (nested in the UI).
    const nameCounts = new Map<string, number>();
    for (const x of p.purchases) {
      const key = x.name ?? p.name;
      nameCounts.set(key, (nameCounts.get(key) ?? 0) + 1);
    }
    const names = [...nameCounts]
      .map(([name, n]) => ({ name, n }))
      .sort((a, b) => b.n - a.n || a.name.localeCompare(b.name));
    summaries.push({
      prod: p.prod,
      name: p.name,
      department: p.department,
      basis: toReportBasis(p),
      purchases: p.purchases.length,
      stores: new Set(p.purchases.map((x) => x.store)).size,
      latest: displayRate(p, last.rate),
      latestDate: last.date,
      typical: displayRate(p, median(typicalPool.map((x) => x.rate))),
      best: displayRate(p, best.rate),
      bestStore: best.store,
      bestDate: best.date,
      trend: productTrend(p, now),
      spendCents,
      names,
    });
  }
  summaries.sort((a, b) => b.spendCents - a.spendCents);
  const needle = q?.trim().toLowerCase() ?? '';
  const matching = needle
    ? summaries.filter(
        (s) =>
          s.prod.toLowerCase().includes(needle) ||
          s.name.toLowerCase().includes(needle) ||
          s.names.some((v) => v.name.toLowerCase().includes(needle)),
      )
    : summaries;
  return {
    cur,
    window: buildWindow(facts.receipts, receiptIdOfReceipt),
    products: matching.slice(0, PRICES_MAX_PRODUCTS),
    totalProducts: matching.length,
  };
}

/** Community cells for one product, already unit-matched (canonical rates). */
export interface CommunityBandInput {
  level: 'N' | 'S' | 'C' | 'P';
  weeks: Array<{
    week: string;
    median: number;
    p25: number | null;
    p75: number | null;
  }>;
}

export function computePriceDetail(
  p: PricedProduct,
  cur: string,
  community: CommunityBandInput | null,
  /** Restrict the series to one receipt-name variant (the nested list). */
  nameFilter: string | null = null,
): ReceiptPriceDetail | null {
  const purchases = nameFilter
    ? p.purchases.filter((x) => (x.name ?? p.name) === nameFilter)
    : p.purchases;
  if (purchases.length === 0) return null;
  const points = purchases.map((x) => ({
    date: x.date,
    rate: displayRate(p, x.rate),
    store: x.store,
    rcptId: x.rcptId,
    size:
      x.printedQty != null && x.printedUnit
        ? `${x.printedQty} ${x.printedUnit}`
        : null,
  }));
  // Points map 1:1 onto purchases, so the raw-rate best carries over as an
  // index; the client must not re-derive it from the ROUNDED display rates.
  const bestIdx = bestPurchaseIndex(purchases);
  const byStore = new Map<string, PricedPurchase[]>();
  for (const x of purchases) {
    const arr = byStore.get(x.store);
    if (arr) arr.push(x);
    else byStore.set(x.store, [x]);
  }
  const stores = [...byStore.entries()]
    .map(([store, xs]) => ({
      store,
      median: displayRate(p, median(xs.map((x) => x.rate))),
      purchases: xs.length,
      lastDate: xs[xs.length - 1].date,
    }))
    .sort(
      (a, b) => b.purchases - a.purchases || a.store.localeCompare(b.store),
    );
  const sizes =
    p.basis.kind === 'measure'
      ? purchases
          .filter((x) => x.printedQty != null && x.printedUnit)
          .map((x) => ({
            date: x.date,
            qty: x.printedQty!,
            unit: x.printedUnit!,
          }))
      : [];
  const band: {
    level: 'N' | 'S' | 'C' | 'P';
    weeks: CommunityBandWeek[];
  } | null =
    community && community.weeks.length > 0
      ? {
          level: community.level,
          weeks: community.weeks.map((w) => ({
            week: w.week,
            median: displayRate(p, w.median),
            p25: w.p25 == null ? null : displayRate(p, w.p25),
            p75: w.p75 == null ? null : displayRate(p, w.p75),
          })),
        }
      : null;
  return {
    prod: p.prod,
    name: p.name,
    cur,
    basis: toReportBasis(p),
    points,
    bestIdx,
    // From the same (variant-filtered) purchases as the points, so the
    // product basis line always describes the series on screen.
    window: buildWindow(purchases, (x) => x.rcptId),
    stores,
    sizes,
    community: band,
  };
}

// --- 4. Stores & Savings ----------------------------------------------------

/** Area medians per product (canonical rates), plus the level they came from. */
export interface AreaMedians {
  level: 'N' | 'S' | 'C' | 'P' | null;
  /** prod -> median rate per canonical unit (fractional cents). */
  byProd: Map<string, number>;
}

export function computeStores(
  facts: ReportFacts,
  products: Map<string, PricedProduct>,
  cur: string,
  now: string,
  communityStatus: CommunityStatus,
  communityProgressPct: number | null,
  area: AreaMedians | null,
): ReceiptStoresReport {
  const yearStart = minusDays(now, 365);
  const rows: StoresRow[] = [];

  for (const p of products.values()) {
    const trailing = p.purchases.filter((x) => x.date >= yearStart);
    if (trailing.length === 0) continue;

    const byStore = new Map<string, PricedPurchase[]>();
    for (const x of trailing) {
      const arr = byStore.get(x.store);
      if (arr) arr.push(x);
      else byStore.set(x.store, [x]);
    }
    const storeStats = [...byStore.entries()]
      .map(([store, xs]) => ({
        store,
        median: median(xs.map((x) => x.rate)),
        purchases: xs.length,
      }))
      .sort(
        (a, b) => b.purchases - a.purchases || a.store.localeCompare(b.store),
      );
    const reliable = storeStats.filter(
      (s) => s.purchases >= REPORT_STORE_MIN_PURCHASES,
    );
    const areaMedian =
      p.basis.kind === 'measure' ? (area?.byProd.get(p.prod) ?? null) : null;

    // A row is a comparison when there are at least two price sources.
    const sources = reliable.length + (areaMedian != null ? 1 : 0);
    if (sources < 2 && !(reliable.length === 1 && storeStats.length > 1)) {
      continue;
    }

    const yourTypical = median(trailing.map((x) => x.rate));

    // Best reliable source.
    let best: { source: string; rate: number } | null = null;
    for (const s of reliable) {
      if (!best || s.median < best.rate)
        best = { source: s.store, rate: s.median };
    }
    if (areaMedian != null && (!best || areaMedian < best.rate)) {
      best = { source: 'area', rate: areaMedian };
    }

    // Savings from observed quantities over the observed span (no
    // small-window extrapolation: below the span floor there is no estimate).
    const first = trailing[0].date;
    const spanDays = Math.max(daysBetween(first, now), 1);
    const qtyObserved = trailing.reduce((s, x) => s + x.qty, 0);
    let potential = 0;
    let quantityLabel = 'not enough history yet';
    const canEstimate =
      spanDays >= REPORT_SAVINGS_MIN_SPAN_DAYS &&
      trailing.length >= REPORT_SAVINGS_MIN_PURCHASES;
    if (canEstimate) {
      const annualQty = (qtyObserved * 365) / Math.min(spanDays, 365);
      const annualQtyDisplay = annualQty / p.displayUnit.factor;
      quantityLabel = `about ${formatQty(annualQtyDisplay)} ${p.displayUnit.label}/year`;
      if (best && best.rate < yourTypical) {
        potential = Math.round((yourTypical - best.rate) * annualQty);
        if (potential < REPORT_SAVINGS_MIN_CENTS) potential = 0;
      }
    }

    rows.push({
      prod: p.prod,
      name: p.name,
      basis: toReportBasis(p),
      yourTypical: displayRate(p, yourTypical),
      byStore: storeStats.map((s) => ({
        store: s.store,
        median: displayRate(p, s.median),
        purchases: s.purchases,
      })),
      areaMedian: areaMedian == null ? null : displayRate(p, areaMedian),
      best: best
        ? { source: best.source, rate: displayRate(p, best.rate) }
        : null,
      potentialCentsPerYear: potential,
      quantityLabel,
    });
  }

  rows.sort(
    (a, b) =>
      b.potentialCentsPerYear - a.potentialCentsPerYear ||
      a.name.localeCompare(b.name),
  );

  // Store list + months observed from receipts in the window.
  const trailingReceipts = facts.receipts.filter((r) => r.date >= yearStart);
  const receiptsByStore = new Map<string, number>();
  for (const r of trailingReceipts) {
    const store = r.merchantDisplay || 'Unknown store';
    receiptsByStore.set(store, (receiptsByStore.get(store) ?? 0) + 1);
  }
  const stores = [...receiptsByStore.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([store]) => store);
  const monthsObserved = new Set(trailingReceipts.map((r) => monthOf(r.date)))
    .size;
  const potentialTotal = rows.reduce((s, r) => s + r.potentialCentsPerYear, 0);

  return {
    cur,
    window: buildWindow(facts.receipts, receiptIdOfReceipt),
    communityStatus,
    communityProgressPct,
    communityLevel: area?.level ?? null,
    summary: {
      state:
        rows.length > 0
          ? 'ready'
          : facts.receipts.length > 0
            ? 'building'
            : 'empty',
      potentialCentsPerYear: potentialTotal,
      productsCompared: rows.length,
      monthsObserved,
      mostShopped: stores[0] ?? null,
    },
    stores,
    rows,
  };
}

function formatQty(n: number): string {
  if (n >= 100) return String(Math.round(n));
  if (n >= 10) return String(Math.round(n * 2) / 2);
  return String(Math.round(n * 10) / 10);
}

// --- 1. Overview ------------------------------------------------------------

export function computeOverview(
  facts: ReportFacts,
  products: Map<string, PricedProduct>,
  cur: string,
  now: string,
  potentialSavings: {
    state: 'ready' | 'building' | 'empty';
    centsPerYear: number | null;
    products: number;
  },
): ReceiptOverviewReport {
  // Trailing 12 calendar months of paid totals.
  const byMonth = new Map<string, { totalCents: number; receipts: number }>();
  for (const r of facts.receipts) {
    const month = monthOf(r.date);
    const m = byMonth.get(month) ?? { totalCents: 0, receipts: 0 };
    m.totalCents += r.totalCents;
    m.receipts += 1;
    byMonth.set(month, m);
  }
  const months = [...byMonth.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .slice(-12)
    .map(([month, m]) => ({ month, ...m }));

  // This month, compared like-for-like: month-to-date vs the prior month
  // through the same day (a raw partial-vs-full comparison would always read
  // as a collapse early in the month).
  const thisMonthKey = monthOf(now);
  const dayOfMonth = Number(now.slice(8, 10));
  const prior = priorMonth(thisMonthKey);
  const thisMonth = byMonth.get(thisMonthKey) ?? { totalCents: 0, receipts: 0 };
  let priorToDate = 0;
  let priorHasData = false;
  for (const r of facts.receipts) {
    if (monthOf(r.date) === prior) {
      priorHasData = true;
      if (Number(r.date.slice(8, 10)) <= dayOfMonth) {
        priorToDate += r.totalCents;
      }
    }
  }
  const deltaPct =
    priorHasData && priorToDate > 0 && thisMonth.receipts > 0
      ? round1(((thisMonth.totalCents - priorToDate) / priorToDate) * 100)
      : null;

  // Price trend tile: spend-weighted mean of qualifying product trends.
  const yearStart = minusDays(now, 365);
  const qualifying: Array<{ pct: number; weight: number }> = [];
  const movers = [];
  for (const p of products.values()) {
    const trend = productTrend(p, now);
    if (trend.state !== 'ready' || trend.pct == null) continue;
    const weight = p.purchases
      .filter((x) => x.date >= yearStart)
      .reduce((s, x) => s + x.totalCents, 0);
    qualifying.push({ pct: trend.pct, weight: Math.max(weight, 1) });
    const trailing = p.purchases.filter((x) => x.date >= yearStart);
    const typicalPool = trailing.length >= 2 ? trailing : p.purchases;
    movers.push({
      prod: p.prod,
      name: p.name,
      pct: trend.pct,
      rate: displayRate(p, median(typicalPool.map((x) => x.rate))),
      displayUnit: p.displayUnit.label,
      purchases: p.purchases.length,
    });
  }
  movers.sort((a, b) => Math.abs(b.pct) - Math.abs(a.pct));
  let priceTrend: ReceiptOverviewReport['priceTrend'];
  if (facts.receipts.length === 0) {
    priceTrend = { state: 'empty', pct: null, products: 0, label: '' };
  } else if (qualifying.length < REPORT_TREND_MIN_PRODUCTS) {
    priceTrend = {
      state: 'building',
      pct: null,
      products: qualifying.length,
      label: 'Keep scanning to unlock your price trend',
    };
  } else {
    const weightSum = qualifying.reduce((s, q) => s + q.weight, 0);
    const pct = qualifying.reduce(
      (s, q) => s + q.pct * (q.weight / weightSum),
      0,
    );
    priceTrend = {
      state: 'ready',
      pct: round1(pct),
      products: qualifying.length,
      label: `your ${qualifying.length} regular products, last ${REPORT_TREND_RECENT_DAYS} days vs the year before`,
    };
  }

  return {
    cur,
    window: buildWindow(facts.receipts, receiptIdOfReceipt),
    months,
    thisMonth: {
      month: thisMonthKey,
      totalCents: thisMonth.totalCents,
      receipts: thisMonth.receipts,
      deltaPct,
    },
    priceTrend,
    potentialSavings,
    movers: movers.slice(0, 3),
  };
}
