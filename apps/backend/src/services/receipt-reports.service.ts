/**
 * Receipt report service (reports rebuild) - replaces
 * `receipt-insights.service.ts`.
 *
 * RLS-scoped fetch of the budget's eligible receipts + line items, plus
 * orchestration of the pure computations in `receipt-reports.compute.ts`.
 * No new tables: everything derives at query time, like the tax report.
 *
 * Eligibility lives in ONE place (`fetchReportFacts`) so every report sees
 * the same set:
 * - `parse_status = 'C'` and `needs_review = false` (B-3 hard rule);
 * - a real `receipt_date`;
 * - NOT a refund/adjustment (`adjusts_receipt_id IS NULL`) - a return is not
 *   a purchase, and counting it as one was a core source of invalid numbers;
 * - NOT a pending-triage duplicate (`duplicate_of_receipt_id IS NULL`) - a
 *   duplicate would double-count spend until resolved.
 * Discount lines ARE fetched (spend netting needs them) and filtered inside
 * the compute layer where a computation requires purchases only.
 *
 * Community integration (area medians on Stores & Savings, the band on a
 * price detail) reuses the Plan 2.5 machinery: the data-for-data gate
 * (`getCommunityAccess`), the viewer's saved area (`getUserArea`), and the
 * published k-anonymized rollups (`lookupCells`). After migration 108 the
 * pool stores rates per CANONICAL unit keyed by the canonical class token,
 * so cells match a product's dominant basis exactly or not at all.
 */

import { sql as defaultSql } from '../db/config';
import type postgres from 'postgres';
import { merchantRuleKey, merchantDisplayName } from './receipt-merchant-key';
import {
  displayNameResolver,
  fetchRememberedNamesByMerchant,
} from './receipt-display-names';
import {
  buildPricedProducts,
  computeOverview,
  computeSpending,
  computePrices,
  computePriceDetail,
  computeStores,
  canonicalUnitToken,
  unitClassOfToken,
  taxonomyDisplayName,
  defaultDisplayUnitFor,
  areaChangePct,
  median as medianOf,
  dominantCurrency,
  type ReportFacts,
  type ReportReceipt,
  type ReportLine,
  type PricedProduct,
  type AreaMedians,
  type CommunityBandInput,
} from './receipt-reports.compute';
import { PRODUCT_TAXONOMY } from '@my-eb-app/shared';
import { computeRecap } from './receipt-recap.compute';
import {
  getCommunityAccess,
  getUserArea,
  lookupCells,
  getAreaProgressPercent,
} from './receipt-community.service';
import type {
  ReceiptOverviewReport,
  ReceiptSpendingReport,
  ReceiptPricesReport,
  ReceiptPriceDetail,
  ReceiptStoresReport,
  ReceiptAreaReport,
  ReceiptAreaSeries,
  AreaProductRow,
  ReceiptRecap,
  RecapPeriod,
  CommunityStatus,
  CommunityArea,
  CommunityGeoLevel,
} from '@my-eb-app/shared/schemas/budget-tracker';
import {
  AREA_TREND_MIN_WEEKS,
  AREA_SUMMARY_MIN_PRODUCTS,
} from '@my-eb-app/shared/schemas/budget-tracker';

/** Upper bounds per report build (newest first). */
export const MAX_REPORT_RECEIPTS = 20000;
export const MAX_REPORT_LINES = 50000;

type Sql = postgres.Sql | postgres.TransactionSql;

interface ReceiptRow {
  id: string;
  receipt_date: Date;
  merchant_raw: string | null;
  merchant_normalized: string | null;
  total_amount: number | string;
  currency: string;
}

interface LineRow {
  id: string;
  receipt_id: string;
  product_canonical: string | null;
  name_normalized: string | null;
  quantity: number | string | null;
  unit: string | null;
  unit_price: number | string | null;
  total_price: number | string;
  is_discount: boolean;
  /** The line's identity, for re-deriving its display name (I.5): the printed
   * product code, the printed line the label key comes from, and the merchant
   * that key is only ever matched inside (I7). */
  upc: string | null;
  raw_text: string | null;
  receipt_merchant: string | null;
}

function isoDate(d: Date): string {
  return new Date(d).toISOString().slice(0, 10);
}

export async function fetchReportFacts(
  pgUserId: string,
  budgetId: string,
  sql: Sql,
  productCanonical?: string,
): Promise<ReportFacts> {
  const receiptRows = await sql<ReceiptRow[]>`
    SELECT r.id, r.receipt_date, r.merchant_raw, r.merchant_normalized,
           r.total_amount, r.currency
    FROM receipts r
    INNER JOIN budget_access ba ON ba.budget_id = r.budget_id
    WHERE r.budget_id = ${budgetId}::uuid
      AND ba.shared_with_user_id = ${pgUserId}::uuid
      AND ba.accepted_at IS NOT NULL
      AND r.parse_status = 'C'
      AND r.needs_review = false
      AND r.receipt_date IS NOT NULL
      AND r.adjusts_receipt_id IS NULL
      AND r.duplicate_of_receipt_id IS NULL
    ORDER BY r.receipt_date DESC, r.id
    LIMIT ${MAX_REPORT_RECEIPTS}
  `;
  const receipts: ReportReceipt[] = receiptRows.map((row) => ({
    id: row.id,
    date: isoDate(row.receipt_date),
    // The grouping key is ALSO the sync rule key (E8 byte-identity): derive
    // it through the one shared function, never an inline fallback.
    merchant: merchantRuleKey(row.merchant_normalized, row.merchant_raw),
    merchantDisplay:
      merchantDisplayName(row.merchant_raw, row.merchant_normalized) ||
      'Unknown store',
    totalCents: Number(row.total_amount),
    cur: row.currency,
  }));

  const lineRows = await sql<LineRow[]>`
    SELECT rli.id, rli.receipt_id, rli.product_canonical, rli.name_normalized,
           rli.quantity, rli.unit, rli.unit_price, rli.total_price,
           rli.is_discount, rli.upc, rli.raw_text,
           r.merchant_normalized AS receipt_merchant
    FROM receipt_line_items rli
    INNER JOIN receipts r ON r.id = rli.receipt_id
    INNER JOIN budget_access ba ON ba.budget_id = rli.budget_id
    WHERE rli.budget_id = ${budgetId}::uuid
      AND ba.shared_with_user_id = ${pgUserId}::uuid
      AND ba.accepted_at IS NOT NULL
      AND r.parse_status = 'C'
      AND r.needs_review = false
      AND r.receipt_date IS NOT NULL
      AND r.adjusts_receipt_id IS NULL
      AND r.duplicate_of_receipt_id IS NULL
      ${
        productCanonical
          ? sql`AND rli.product_canonical = ${productCanonical}`
          : sql``
      }
    ORDER BY r.receipt_date DESC, rli.line_no
    LIMIT ${MAX_REPORT_LINES}
  `;
  // The LABEL a report shows is re-derived through this budget's name memory
  // (I.5, I9), so correcting a product makes its label converge on the name the
  // user chose instead of a mix of the parser's reads. It cannot move a FIGURE:
  // `receipt-reports.compute.ts` groups on `prod` (`product_canonical`) and
  // prices from quantity/unit/price, and the name is only the display label the
  // group picks by `mostCommon`.
  const resolveName = displayNameResolver(
    await fetchRememberedNamesByMerchant(pgUserId, budgetId, sql),
  );
  const lines: ReportLine[] = lineRows.map((row) => ({
    id: row.id,
    rcptId: row.receipt_id,
    prod: row.product_canonical,
    name: resolveName(row.receipt_merchant, {
      upc: row.upc,
      name: row.name_normalized,
      rawText: row.raw_text,
    }),
    qty: row.quantity == null ? null : Number(row.quantity),
    unit: row.unit,
    unitPriceCents: row.unit_price == null ? null : Number(row.unit_price),
    totalCents: Number(row.total_price),
    isDiscount: row.is_discount,
  }));

  return { receipts, lines };
}

/** Filter facts to the dominant currency: sums and medians across currencies
 * are not numbers. Returns the currency alongside. Exported for the receipt
 * sync engine, which must scope exactly like the reports. */
export function scopeToDominantCurrency(facts: ReportFacts): {
  facts: ReportFacts;
  cur: string;
} {
  const cur = dominantCurrency(facts.receipts);
  const receipts = facts.receipts.filter((r) => r.cur === cur);
  const keep = new Set(receipts.map((r) => r.id));
  return {
    facts: { receipts, lines: facts.lines.filter((l) => keep.has(l.rcptId)) },
    cur,
  };
}

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

// --- community context ------------------------------------------------------

interface CommunityContext {
  status: CommunityStatus;
  progressPct: number | null;
  area: AreaMedians | null;
  userArea: CommunityArea | null;
}

/**
 * Resolve the viewer's community state and, when unlocked, the area median
 * per measure-basis product (rates per canonical unit, matched on the
 * canonical class token the rebuilt contribution job writes).
 */
async function resolveCommunityContext(
  sql: Sql,
  pgUserId: string,
  cur: string,
  products: Map<string, PricedProduct>,
  opts: { includeProgress: boolean },
): Promise<CommunityContext> {
  const access = await getCommunityAccess(sql as postgres.Sql, pgUserId);
  if (!access.sharing) {
    return { status: 'off', progressPct: null, area: null, userArea: null };
  }
  if (!access.eligible) {
    return { status: 'relock', progressPct: null, area: null, userArea: null };
  }
  const userArea = await getUserArea(sql as postgres.Sql, pgUserId);
  if (!userArea) {
    return { status: 'noarea', progressPct: null, area: null, userArea: null };
  }
  const measureProducts = [...products.values()].filter(
    (p) => p.basis.kind === 'measure',
  );
  const cells = await lookupCells(
    sql as postgres.Sql,
    measureProducts.map((p) => p.prod),
    cur,
    userArea,
  );
  const byProd = new Map<string, number>();
  const levelCounts = new Map<string, number>();
  for (const p of measureProducts) {
    if (p.basis.kind !== 'measure') continue;
    const token = canonicalUnitToken(p.basis.unitClass);
    const cell = cells.get(`${p.prod}|${token}`);
    if (!cell) continue;
    byProd.set(p.prod, Number(cell.median));
    levelCounts.set(cell.level, (levelCounts.get(cell.level) ?? 0) + 1);
  }
  if (byProd.size === 0) {
    const progressPct = opts.includeProgress
      ? await getAreaProgressPercent(sql as postgres.Sql, userArea)
      : null;
    return { status: 'building', progressPct, area: null, userArea };
  }
  let level: 'N' | 'S' | 'C' | 'P' = 'N';
  let bestCount = 0;
  for (const [l, n] of levelCounts) {
    if (n > bestCount) {
      bestCount = n;
      level = l as 'N' | 'S' | 'C' | 'P';
    }
  }
  return {
    status: 'on',
    progressPct: null,
    area: { level, byProd },
    userArea,
  };
}

// --- report builders --------------------------------------------------------

export async function buildOverviewReport(
  pgUserId: string,
  budgetId: string,
  sql: Sql = defaultSql,
  now: string = today(),
): Promise<ReceiptOverviewReport> {
  const raw = await fetchReportFacts(pgUserId, budgetId, sql);
  const { facts, cur } = scopeToDominantCurrency(raw);
  const products = buildPricedProducts(facts);
  const community = await resolveCommunityContext(
    sql,
    pgUserId,
    cur,
    products,
    {
      includeProgress: false,
    },
  );
  const stores = computeStores(
    facts,
    products,
    cur,
    now,
    community.status,
    null,
    community.area,
  );
  const savingsRows = stores.rows.filter((r) => r.potentialCentsPerYear > 0);
  // "Ready with $0" must mean "estimates ran and found nothing to save",
  // never "no product had enough history to estimate" - that is 'building'.
  const estimable = stores.rows.some(
    (r) => r.quantityLabel !== 'not enough history yet',
  );
  const savingsState =
    stores.summary.state === 'ready' && !estimable
      ? 'building'
      : stores.summary.state;
  return computeOverview(facts, products, cur, now, {
    state: savingsState,
    centsPerYear:
      savingsState === 'ready' ? stores.summary.potentialCentsPerYear : null,
    products: savingsRows.length,
  });
}

export async function buildSpendingReport(
  pgUserId: string,
  budgetId: string,
  sql: Sql = defaultSql,
): Promise<ReceiptSpendingReport> {
  const raw = await fetchReportFacts(pgUserId, budgetId, sql);
  const { facts, cur } = scopeToDominantCurrency(raw);
  return computeSpending(facts, cur);
}

export async function buildPricesReport(
  pgUserId: string,
  budgetId: string,
  sql: Sql = defaultSql,
  now: string = today(),
  q: string | null = null,
): Promise<ReceiptPricesReport> {
  const raw = await fetchReportFacts(pgUserId, budgetId, sql);
  const { facts, cur } = scopeToDominantCurrency(raw);
  const products = buildPricedProducts(facts);
  return computePrices(facts, products, cur, now, q);
}

const SERIES_WINDOW_DAYS = 182;
const SERIES_MIN_WEEKS = 3;

interface SeriesRow {
  geo_level: 'N' | 'S' | 'C' | 'P';
  week: string;
  median_unit_price: number | string;
  p25_unit_price: number | string | null;
  p75_unit_price: number | string | null;
}

/** Weekly published cells for one product at the viewer's area, finest level
 * with a drawable series (>= SERIES_MIN_WEEKS weeks) first. */
async function fetchCommunityBand(
  sql: Sql,
  product: string,
  unitToken: string,
  cur: string,
  area: CommunityArea,
): Promise<CommunityBandInput | null> {
  if (!area.country) return null;
  // row-security-ignore: published, k-anonymized aggregates only; the
  // data-for-data gate is enforced by the caller before this runs.
  const rows = await sql<SeriesRow[]>`
    SELECT geo_level, to_char(week, 'YYYY-MM-DD') AS week,
           median_unit_price, p25_unit_price, p75_unit_price
    FROM community_price_rollups
    WHERE product_canonical = ${product}
      AND unit = ${unitToken}
      AND currency = ${cur}
      AND country = ${area.country}
      AND week >= CURRENT_DATE - ${SERIES_WINDOW_DAYS}::int
      AND (
        geo_level = 'N'
        OR (geo_level = 'S' AND ${area.state}::text IS NOT NULL
              AND state = ${area.state})
        OR (geo_level = 'C' AND ${area.state}::text IS NOT NULL
              AND ${area.city}::text IS NOT NULL
              AND state = ${area.state} AND city = ${area.city})
        OR (geo_level = 'P' AND ${area.postal}::text IS NOT NULL
              AND postal = ${area.postal})
      )
    ORDER BY week
  `;
  const byLevel = new Map<string, SeriesRow[]>();
  for (const row of rows) {
    const arr = byLevel.get(row.geo_level);
    if (arr) arr.push(row);
    else byLevel.set(row.geo_level, [row]);
  }
  for (const level of ['P', 'C', 'S', 'N'] as const) {
    const weeks = byLevel.get(level);
    if (weeks && weeks.length >= SERIES_MIN_WEEKS) {
      return {
        level,
        weeks: weeks.map((w) => ({
          week: w.week,
          median: Number(w.median_unit_price),
          p25: w.p25_unit_price == null ? null : Number(w.p25_unit_price),
          p75: w.p75_unit_price == null ? null : Number(w.p75_unit_price),
        })),
      };
    }
  }
  return null;
}

export async function buildPriceDetailReport(
  pgUserId: string,
  budgetId: string,
  productCanonical: string,
  nameFilter: string | null = null,
  sql: Sql = defaultSql,
): Promise<ReceiptPriceDetail | null> {
  const raw = await fetchReportFacts(pgUserId, budgetId, sql, productCanonical);
  const { facts, cur } = scopeToDominantCurrency(raw);
  const products = buildPricedProducts(facts);
  const product = products.get(productCanonical);
  if (!product || product.purchases.length === 0) return null;

  let band: CommunityBandInput | null = null;
  if (product.basis.kind === 'measure') {
    const access = await getCommunityAccess(sql as postgres.Sql, pgUserId);
    if (access.eligible) {
      const userArea = await getUserArea(sql as postgres.Sql, pgUserId);
      if (userArea) {
        band = await fetchCommunityBand(
          sql,
          productCanonical,
          canonicalUnitToken(product.basis.unitClass),
          cur,
          userArea,
        );
      }
    }
  }
  return computePriceDetail(product, cur, band, nameFilter);
}

export async function buildStoresReport(
  pgUserId: string,
  budgetId: string,
  sql: Sql = defaultSql,
  now: string = today(),
): Promise<ReceiptStoresReport> {
  const raw = await fetchReportFacts(pgUserId, budgetId, sql);
  const { facts, cur } = scopeToDominantCurrency(raw);
  const products = buildPricedProducts(facts);
  const community = await resolveCommunityContext(
    sql,
    pgUserId,
    cur,
    products,
    {
      includeProgress: true,
    },
  );
  return computeStores(
    facts,
    products,
    cur,
    now,
    community.status,
    community.progressPct,
    community.area,
  );
}

// --- Area Prices (the community report) -------------------------------------

interface AreaWeekRow {
  product_canonical: string;
  unit: string;
  geo_level: CommunityGeoLevel;
  week: string;
  median_unit_price: number | string;
  p25_unit_price: number | string | null;
  p75_unit_price: number | string | null;
}

const AREA_WINDOW_DAYS = 182;

/** Every published weekly cell for the viewer's area across all levels,
 * TAXONOMY products only (synthetic/test keys never reach the browse
 * surface, and only taxonomy keys have display names). Published,
 * k-anonymized aggregates only. */
async function fetchAreaWeekRows(
  sql: Sql,
  cur: string,
  area: CommunityArea,
): Promise<AreaWeekRow[]> {
  if (!area.country) return [];
  // row-security-ignore: published, k-anonymized aggregates only; the
  // data-for-data gate is enforced by the caller before this runs.
  return sql<AreaWeekRow[]>`
    SELECT product_canonical, unit, geo_level,
           to_char(week, 'YYYY-MM-DD') AS week,
           median_unit_price, p25_unit_price, p75_unit_price
    FROM community_price_rollups
    WHERE product_canonical = ANY(${[...PRODUCT_TAXONOMY]}::text[])
      AND unit IN ('oz', 'floz', 'ea')
      AND currency = ${cur}
      AND country = ${area.country}
      AND week >= CURRENT_DATE - ${AREA_WINDOW_DAYS}::int
      AND (
        geo_level = 'N'
        OR (geo_level = 'S' AND ${area.state}::text IS NOT NULL
              AND state = ${area.state})
        OR (geo_level = 'C' AND ${area.state}::text IS NOT NULL
              AND ${area.city}::text IS NOT NULL
              AND state = ${area.state} AND city = ${area.city})
        OR (geo_level = 'P' AND ${area.postal}::text IS NOT NULL
              AND postal = ${area.postal})
      )
    ORDER BY week
  `;
}

const LEVEL_FINE_TO_COARSE: CommunityGeoLevel[] = ['P', 'C', 'S', 'N'];
const LEVEL_COARSE_TO_FINE: CommunityGeoLevel[] = ['N', 'S', 'C', 'P'];

/** The viewer's display unit + trailing-year typical for a product, borrowed
 * from their own purchases when the basis class matches, else the class
 * default unit and no typical. */
function viewerDisplayFor(
  products: Map<string, PricedProduct>,
  prod: string,
  unitClass: 'weight' | 'volume' | 'count',
  now: string,
): { label: string; factor: number; yourTypical: number | null } {
  const own = products.get(prod);
  if (
    own &&
    own.basis.kind === 'measure' &&
    own.basis.unitClass === unitClass
  ) {
    const yearStart = new Date(
      Date.parse(`${now}T00:00:00Z`) - 365 * 86_400_000,
    )
      .toISOString()
      .slice(0, 10);
    const trailing = own.purchases.filter((x) => x.date >= yearStart);
    const pool = trailing.length >= 2 ? trailing : own.purchases;
    return {
      label: own.displayUnit.label,
      factor: own.displayUnit.factor,
      yourTypical:
        pool.length > 0
          ? Math.round(
              medianOf(pool.map((x) => x.rate)) * own.displayUnit.factor * 1000,
            ) / 1000
          : null,
    };
  }
  const fallback = defaultDisplayUnitFor(unitClass);
  return { label: fallback.label, factor: fallback.factor, yourTypical: null };
}

/**
 * The Area Prices report: every taxonomy product with published prices in
 * the viewer's area at the served geo level, with the area's price change
 * over the published window and the viewer's own typical beside it. This is
 * the browse surface a low-receipt user relies on before they have history
 * of their own; the data-for-data gate still applies (decision 8).
 */
export async function buildAreaReport(
  pgUserId: string,
  budgetId: string,
  sql: Sql = defaultSql,
  requestedLevel?: CommunityGeoLevel,
  now: string = today(),
): Promise<ReceiptAreaReport> {
  const raw = await fetchReportFacts(pgUserId, budgetId, sql);
  const { facts, cur } = scopeToDominantCurrency(raw);
  const products = buildPricedProducts(facts);

  const empty = (
    status: CommunityStatus,
    progressPct: number | null,
    area: CommunityArea | null,
  ): ReceiptAreaReport => ({
    cur,
    communityStatus: status,
    communityProgressPct: progressPct,
    level: null,
    availableLevels: [],
    area,
    summary: { state: 'empty', changePct: null, products: 0, windowWeeks: 0 },
    products: [],
  });

  const access = await getCommunityAccess(sql as postgres.Sql, pgUserId);
  if (!access.sharing) return empty('off', null, null);
  if (!access.eligible) return empty('relock', null, null);
  const userArea = await getUserArea(sql as postgres.Sql, pgUserId);
  if (!userArea) return empty('noarea', null, null);

  const rows = await fetchAreaWeekRows(sql, cur, userArea);
  if (rows.length === 0) {
    const progressPct = await getAreaProgressPercent(
      sql as postgres.Sql,
      userArea,
    );
    return empty('building', progressPct, userArea);
  }

  const availableSet = new Set(rows.map((r) => r.geo_level));
  const availableLevels = LEVEL_COARSE_TO_FINE.filter((l) =>
    availableSet.has(l),
  );
  const level =
    requestedLevel && availableSet.has(requestedLevel)
      ? requestedLevel
      : LEVEL_FINE_TO_COARSE.find((l) => availableSet.has(l))!;

  // Group the served level's weeks per product (canonical rates).
  const byProd = new Map<string, AreaWeekRow[]>();
  for (const row of rows) {
    if (row.geo_level !== level) continue;
    const arr = byProd.get(row.product_canonical);
    if (arr) arr.push(row);
    else byProd.set(row.product_canonical, [row]);
  }

  const productRows: AreaProductRow[] = [];
  for (const [prod, weeks] of byProd) {
    const unitClass = unitClassOfToken(weeks[0].unit);
    if (!unitClass) continue;
    const display = viewerDisplayFor(products, prod, unitClass, now);
    const canonicalWeeks = weeks.map((w) => ({
      median: Number(w.median_unit_price),
    }));
    const latest = canonicalWeeks[canonicalWeeks.length - 1].median;
    productRows.push({
      prod,
      name: taxonomyDisplayName(prod),
      unitClass,
      displayUnit: display.label,
      median: Math.round(latest * display.factor * 1000) / 1000,
      changePct: areaChangePct(canonicalWeeks, AREA_TREND_MIN_WEEKS),
      weeksPublished: weeks.length,
      yourTypical: display.yourTypical,
    });
  }
  productRows.sort(
    (a, b) =>
      b.weeksPublished - a.weeksPublished || a.name.localeCompare(b.name),
  );

  const changes = productRows
    .map((p) => p.changePct)
    .filter((c): c is number => c !== null);
  const windowWeeks = productRows.reduce(
    (max, p) => Math.max(max, p.weeksPublished),
    0,
  );
  return {
    cur,
    communityStatus: 'on',
    communityProgressPct: null,
    level,
    availableLevels,
    area: userArea,
    summary: {
      state: 'ready',
      changePct:
        changes.length >= AREA_SUMMARY_MIN_PRODUCTS
          ? Math.round(medianOf(changes) * 10) / 10
          : null,
      products: productRows.length,
      windowWeeks,
    },
    products: productRows,
  };
}

/** Weekly area series for one product (the Area Prices chart), served at the
 * requested level when published there, else the finest published level. */
export async function buildAreaSeries(
  pgUserId: string,
  budgetId: string,
  productCanonical: string,
  sql: Sql = defaultSql,
  requestedLevel?: CommunityGeoLevel,
  now: string = today(),
): Promise<ReceiptAreaSeries | null> {
  if (!PRODUCT_TAXONOMY.includes(productCanonical)) return null;
  const access = await getCommunityAccess(sql as postgres.Sql, pgUserId);
  if (!access.eligible) return null;
  const userArea = await getUserArea(sql as postgres.Sql, pgUserId);
  if (!userArea) return null;

  const raw = await fetchReportFacts(pgUserId, budgetId, sql, productCanonical);
  const { facts, cur } = scopeToDominantCurrency(raw);
  const products = buildPricedProducts(facts);

  const rows = (await fetchAreaWeekRows(sql, cur, userArea)).filter(
    (r) => r.product_canonical === productCanonical,
  );
  if (rows.length === 0) return null;
  const availableSet = new Set(rows.map((r) => r.geo_level));
  const level =
    requestedLevel && availableSet.has(requestedLevel)
      ? requestedLevel
      : LEVEL_FINE_TO_COARSE.find((l) => availableSet.has(l))!;
  const weeks = rows.filter((r) => r.geo_level === level);
  const unitClass = unitClassOfToken(weeks[0].unit);
  if (!unitClass) return null;
  const display = viewerDisplayFor(products, productCanonical, unitClass, now);
  const rate = (v: number | string) =>
    Math.round(Number(v) * display.factor * 1000) / 1000;
  return {
    prod: productCanonical,
    name: taxonomyDisplayName(productCanonical),
    level,
    displayUnit: display.label,
    weeks: weeks.map((w) => ({
      week: w.week,
      median: rate(w.median_unit_price),
      p25: w.p25_unit_price == null ? null : rate(w.p25_unit_price),
      p75: w.p75_unit_price == null ? null : rate(w.p75_unit_price),
    })),
    changePct: areaChangePct(
      weeks.map((w) => ({ median: Number(w.median_unit_price) })),
      AREA_TREND_MIN_WEEKS,
    ),
    yourTypical: display.yourTypical,
  };
}

/**
 * A Year/Month in Receipts recap, computed ON DEMAND from the same eligible
 * facts as the reports (so a recap can never disagree with the reports).
 * Free for everyone (decision 10); `tier` is telemetry only.
 */
export async function buildReceiptRecap(
  pgUserId: string,
  budgetId: string,
  period: RecapPeriod,
  key: string,
  tier: 'free' | 'premium',
  sql: Sql = defaultSql,
): Promise<ReceiptRecap> {
  const raw = await fetchReportFacts(pgUserId, budgetId, sql);
  const { facts, cur } = scopeToDominantCurrency(raw);
  return computeRecap(facts, cur, period, key, tier);
}
