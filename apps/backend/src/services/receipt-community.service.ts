/**
 * Community prices read API (receipt Plan 2, phase 2.5; decisions 1/2/6/8).
 *
 * Serves the "you vs your area" surfaces from the PUBLISHED, k-anonymized
 * `community_price_rollups` ONLY. It NEVER scans `shared_price_facts` (Cloud SQL
 * performance history) - the build-your-area progress reads the tiny
 * precomputed `community_area_density` table instead, and exposes only a coarse
 * named tier, never a raw count or invertible percentage (decision 6).
 *
 * Geo fallback (section 4.4): for a product the lookup walks postal -> city ->
 * state -> national and returns the FIRST published (k-passing) cell, labeled
 * with its level. Because the rollup job only ever writes k-passing cells, any
 * row found already satisfies k-anonymity - the read does no thresholding.
 *
 * Access gate (decision 8): pooled data is returned ONLY when the viewer is
 * currently sharing AND has contributed a legitimate receipt in the last 30
 * days (the data-for-data exchange). A non-eligible budget member gets a 200
 * with eligible:false and no pooled data, so the app renders the locked / opt-in
 * state; this is a data-visibility gate, not an auth error (auth is
 * requireBudgetAccess on the route).
 */

import { sql as defaultSql } from '../db/config';
import type postgres from 'postgres';
import { dominantCurrency, type InsightFact } from './receipt-insights.compute';
import { fetchEligibleFacts } from './receipt-insights.service';
import { areaProgressPercent } from './receipt-rollup.compute';
import { lookupUsZipCode, normalizeUsZip } from './zip-code-lookup.service';
import {
  COMMUNITY_K_THRESHOLD,
  INSIGHT_MIN_PURCHASES,
  INSIGHT_BASKET_MAX,
  type CommunityAccess,
  type CommunityArea,
  type CommunityAreaProgress,
  type CommunityComparisonItem,
  type CommunityDashboard,
  type CommunityGeoLevel,
  type CommunityPriceCell,
  type CommunityProductCheck,
  type CommunityProductSeries,
  type CommunityWeekPoint,
  type StoreGrid,
  type StoreGridRow,
} from '@my-eb-app/shared/schemas/budget-tracker';

type Sql = postgres.Sql | postgres.TransactionSql;

const LEVEL_RANK: Record<CommunityGeoLevel, number> = {
  P: 0,
  C: 1,
  S: 2,
  N: 3,
};

/** Coarse -> fine, for emitting `availableLevels` and matching the geo selector
 * (National, your State, your City, your ZIP). */
const LEVEL_ORDER_COARSE_TO_FINE: CommunityGeoLevel[] = ['N', 'S', 'C', 'P'];

/** The finest (most local) of a set of present levels, or null when empty. */
function finestPresent(
  levels: Set<CommunityGeoLevel>,
): CommunityGeoLevel | null {
  for (const l of ['P', 'C', 'S', 'N'] as CommunityGeoLevel[]) {
    if (levels.has(l)) return l;
  }
  return null;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

/**
 * Annualize observed spend over the purchase window. The multiplier is floored
 * at a 60-day window so a couple of tightly-clustered purchases cannot explode
 * the figure, and a window of a year or more deflates correctly to per-year.
 */
function annualizeSpend(
  totalSpend: number,
  firstDate: string,
  lastDate: string,
): number {
  const ms = Date.parse(lastDate) - Date.parse(firstDate);
  const spanDays = Number.isFinite(ms) ? Math.max(1, ms / 86_400_000) : 1;
  return Math.round((totalSpend * 365) / Math.max(spanDays, 60));
}

function modeOf(values: (string | null)[]): string | null {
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

/**
 * The viewer's area, from the area they SET in their sharing settings (Plan
 * 2.5). The settings row stores only user-provided fields; when the user saved
 * a ZIP, city/state are resolved from the static ZIP lookup table at read time
 * so the row does not duplicate public lookup data. Returns null when they have
 * not set an area yet (the app then prompts them to). Country defaults to US
 * when they gave a finer field but no country. Deriving the area from a saved
 * setting (not the latest receipt) keeps the comparison stable: a one-off
 * out-of-town scan no longer flips it.
 */
export async function getUserArea(
  sql: Sql,
  pgUserId: string,
): Promise<CommunityArea | null> {
  // row-security-ignore: the caller's own settings row, keyed by the
  // authenticated user id; account-level.
  const [row] = await sql<
    {
      area_country: string | null;
      area_state: string | null;
      area_city: string | null;
      area_postal: string | null;
    }[]
  >`
    SELECT area_country, area_state, area_city, area_postal
    FROM receipt_share_settings
    WHERE user_id = ${pgUserId}::uuid
  `;
  if (!row) return null;
  const hasArea = !!(row.area_state || row.area_city || row.area_postal);
  if (!hasArea) return null;
  const postal = normalizeUsZip(row.area_postal);
  if (postal) {
    const lookup = await lookupUsZipCode(sql, postal);
    return {
      country: row.area_country ?? 'US',
      state: lookup?.preferredState ?? row.area_state,
      city: lookup?.preferredCity ?? row.area_city,
      postal,
    };
  }
  return {
    country: row.area_country ?? 'US',
    state: row.area_state,
    city: row.area_city,
    postal: row.area_postal,
  };
}

/** Sharing + ongoing-contribution gate (decision 8). */
export async function getCommunityAccess(
  sql: Sql,
  pgUserId: string,
): Promise<CommunityAccess> {
  // row-security-ignore: the caller's own settings + own scans, keyed by the
  // authenticated user id; account-level.
  const [share] = await sql<{ enabled: boolean }[]>`
    SELECT enabled FROM receipt_share_settings WHERE user_id = ${pgUserId}::uuid
  `;
  const sharing = share?.enabled === true;

  // A legitimate, recently-contributed receipt, mirroring the SAME receipt-level
  // filters the contribution job applies (receipt-contribution.job.ts): clean
  // parse, real date, placeable (store_country, needed for >= national), not a
  // duplicate, not corrected/user-entered, not contribution-exempt
  // (restored/imported), scanned in the rolling 30-day window. Only checked when
  // sharing (the toll only matters for a sharer). merchant_normalized is
  // deliberately NOT required: it is not a contribution criterion and can be null
  // on a receipt that still pools, which used to wrongly relock active
  // contributors.
  let hasRecentReceipt = false;
  if (sharing) {
    const [recent] = await sql<{ one: number }[]>`
      SELECT 1 AS one FROM receipts
      WHERE created_by_user_id = ${pgUserId}::uuid
        AND parse_status = 'C'
        AND needs_review = false
        AND user_corrected = false
        AND duplicate_of_receipt_id IS NULL
        AND contribution_exempt = false
        AND receipt_date IS NOT NULL
        AND store_country IS NOT NULL
        AND created_at >= now() - interval '30 days'
      LIMIT 1
    `;
    hasRecentReceipt = !!recent;
  }

  return { sharing, hasRecentReceipt, eligible: sharing && hasRecentReceipt };
}

interface CellRow {
  geo_level: CommunityGeoLevel;
  unit: string | null;
  median_unit_price: number;
  p25_unit_price: number | null;
  p75_unit_price: number | null;
  // Internal only: derives the coarse `meetsThreshold` flag. NEVER surfaced raw.
  contributor_count: number;
  week: string;
  product_canonical: string;
}

/**
 * Every published cell for the viewer's area across all geo levels (postal,
 * city, state, national) for the given products. Reads rollups only - one
 * indexed lookup, not a search. Callers pick the finest level (or a specific
 * one) and derive `availableLevels` from the level set present here.
 */
async function fetchAreaCellRows(
  sql: Sql,
  products: string[],
  currency: string,
  area: CommunityArea,
): Promise<CellRow[]> {
  if (products.length === 0 || !area.country) return [];
  return sql<CellRow[]>`
    SELECT product_canonical, geo_level, unit, median_unit_price,
           p25_unit_price, p75_unit_price, contributor_count,
           to_char(week, 'YYYY-MM-DD') AS week
    FROM community_price_rollups
    WHERE product_canonical = ANY(${products}::text[])
      AND currency = ${currency}
      AND country = ${area.country}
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
  `;
}

/** Geo levels present in a set of fetched cells, coarse -> fine. */
function availableLevelsOf(rows: CellRow[]): CommunityGeoLevel[] {
  const present = new Set(rows.map((r) => r.geo_level));
  return LEVEL_ORDER_COARSE_TO_FINE.filter((l) => present.has(l));
}

/**
 * Reduce raw area cells to one cell per `${prod}|${unit ?? ''}`. With no `level`
 * the finest published level wins (the geo-fallback used by the dashboard and
 * the product check); with a `level` the picker restricts to that exact level
 * so the geo selector shows medians AT the chosen granularity. The most recent
 * week breaks ties.
 */
function pickCells(
  rows: CellRow[],
  level?: CommunityGeoLevel,
): Map<string, CommunityPriceCell & { prod: string }> {
  const candidate = level ? rows.filter((r) => r.geo_level === level) : rows;
  const best = new Map<string, CellRow>();
  for (const r of candidate) {
    const key = `${r.product_canonical}|${r.unit ?? ''}`;
    const cur = best.get(key);
    if (
      !cur ||
      LEVEL_RANK[r.geo_level] < LEVEL_RANK[cur.geo_level] ||
      (LEVEL_RANK[r.geo_level] === LEVEL_RANK[cur.geo_level] &&
        r.week > cur.week)
    ) {
      best.set(key, r);
    }
  }
  const out = new Map<string, CommunityPriceCell & { prod: string }>();
  for (const [key, r] of best) {
    out.set(key, {
      prod: r.product_canonical,
      level: r.geo_level,
      median: r.median_unit_price,
      p25: r.p25_unit_price,
      p75: r.p75_unit_price,
      // Coarse k-threshold flag only; the raw count never leaves the backend.
      meetsThreshold: r.contributor_count >= COMMUNITY_K_THRESHOLD,
      week: r.week,
    });
  }
  return out;
}

/** The published cell per product for the viewer's area: pinned to `geo` when
 * given (and published there), else the finest published level (geo fallback).
 * Thin wrapper over fetch + pick; used by the price check and the store grid. */
export async function lookupCells(
  sql: Sql,
  products: string[],
  currency: string,
  area: CommunityArea,
  geo?: CommunityGeoLevel,
): Promise<Map<string, CommunityPriceCell & { prod: string }>> {
  return pickCells(await fetchAreaCellRows(sql, products, currency, area), geo);
}

/**
 * Build-your-area progress (decision 6, revised 2026-06-19): a coarse percentage
 * rounded to the nearest 25% toward k for the viewer's FINEST area, read from
 * community_area_density (never the facts table). Density is read ONLY at the
 * viewer's finest matched geo level: a sub-national area must NOT borrow the
 * always-present national row, or an empty neighborhood would read as nearly
 * full (the national figure stands in for the local one). Returns 0 when that
 * finest level has no recorded contributors yet.
 */
export async function getAreaProgressPercent(
  sql: Sql,
  area: CommunityArea,
): Promise<CommunityAreaProgress> {
  if (!area.country) return 0;
  let row: { contributor_count: number } | undefined;
  if (area.postal) {
    [row] = await sql<{ contributor_count: number }[]>`
      SELECT contributor_count FROM community_area_density
      WHERE country = ${area.country} AND geo_level = 'P'
        AND postal = ${area.postal}
      LIMIT 1
    `;
  } else if (area.state && area.city) {
    [row] = await sql<{ contributor_count: number }[]>`
      SELECT contributor_count FROM community_area_density
      WHERE country = ${area.country} AND geo_level = 'C'
        AND state = ${area.state} AND city = ${area.city}
      LIMIT 1
    `;
  } else if (area.state) {
    [row] = await sql<{ contributor_count: number }[]>`
      SELECT contributor_count FROM community_area_density
      WHERE country = ${area.country} AND geo_level = 'S'
        AND state = ${area.state}
      LIMIT 1
    `;
  } else {
    // Country-only area: the national row IS the viewer's finest level.
    [row] = await sql<{ contributor_count: number }[]>`
      SELECT contributor_count FROM community_area_density
      WHERE country = ${area.country} AND geo_level = 'N'
      LIMIT 1
    `;
  }
  return areaProgressPercent(row?.contributor_count ?? 0);
}

interface UserProductAgg {
  prod: string;
  name: string;
  unit: string | null;
  yourMedian: number; // cents
  yourLatest: number; // cents (most recent effective unit price)
  yourCount: number;
  totalSpend: number; // cents
  firstDate: string; // 'YYYY-MM-DD'
  lastDate: string;
  currency: string;
}

/**
 * Per-product aggregates of the viewer's own eligible purchases, computed by a
 * single SQL `GROUP BY` over whatever products are ON their receipts (nothing is
 * keyed to specific items): median via `percentile_cont`, count, summed spend,
 * so the payload stays tiny regardless of how many receipts they have scanned.
 * We deliberately do NOT load every line item into app memory (the
 * `fetchEligible` path's `LIMIT 50000` scaling risk): this surface pushes the
 * math into Postgres. RLS-scoped to a budget member via `budget_access`, like
 * every other receipt read. Returns only repeat products (>= INSIGHT_MIN_PURCHASES),
 * MOST FREQUENTLY BOUGHT FIRST (ties broken by spend), capped at the basket size.
 */
async function fetchUserProductAggregates(
  sql: Sql,
  pgUserId: string,
  budgetId: string,
): Promise<UserProductAgg[]> {
  const rows = await sql<
    {
      prod: string;
      name: string | null;
      unit: string | null;
      currency: string;
      your_median: number | string;
      your_latest: number | string;
      your_count: number | string;
      total_spend: number | string;
      first_date: string;
      last_date: string;
    }[]
  >`
    WITH eligible AS (
      SELECT rli.product_canonical AS prod,
             rli.name_normalized AS name,
             rli.unit AS unit,
             r.currency AS currency,
             r.receipt_date AS dt,
             CASE
               WHEN rli.unit_price IS NOT NULL AND rli.unit_price > 0
                 THEN rli.unit_price
               WHEN rli.quantity IS NOT NULL AND rli.quantity > 0
                 THEN round(rli.total_price::numeric / rli.quantity)::int
               ELSE rli.total_price
             END AS eff_price,
             rli.total_price AS total_price
      FROM receipt_line_items rli
      INNER JOIN receipts r ON r.id = rli.receipt_id
      INNER JOIN budget_access ba ON ba.budget_id = rli.budget_id
      WHERE rli.budget_id = ${budgetId}::uuid
        AND ba.shared_with_user_id = ${pgUserId}::uuid
        AND ba.accepted_at IS NOT NULL
        AND r.parse_status = 'C'
        AND r.needs_review = false
        AND r.receipt_date IS NOT NULL
        AND rli.product_canonical IS NOT NULL
        AND rli.is_discount = false
    )
    SELECT prod,
           (array_agg(name ORDER BY dt DESC)
              FILTER (WHERE name IS NOT NULL))[1] AS name,
           (array_agg(unit ORDER BY dt DESC)
              FILTER (WHERE unit IS NOT NULL))[1] AS unit,
           mode() WITHIN GROUP (ORDER BY currency) AS currency,
           round(percentile_cont(0.5)
              WITHIN GROUP (ORDER BY eff_price))::int AS your_median,
           (array_agg(eff_price ORDER BY dt DESC))[1] AS your_latest,
           count(*)::int AS your_count,
           sum(total_price)::bigint AS total_spend,
           to_char(min(dt), 'YYYY-MM-DD') AS first_date,
           to_char(max(dt), 'YYYY-MM-DD') AS last_date
    FROM eligible
    GROUP BY prod
    HAVING count(*) >= ${INSIGHT_MIN_PURCHASES}
    ORDER BY count(*) DESC, sum(total_price) DESC
    LIMIT ${INSIGHT_BASKET_MAX}
  `;
  return rows.map((r) => ({
    prod: r.prod,
    name: r.name ?? r.prod,
    unit: r.unit,
    yourMedian: Number(r.your_median),
    yourLatest: Number(r.your_latest),
    yourCount: Number(r.your_count),
    totalSpend: Number(r.total_spend),
    firstDate: r.first_date,
    lastDate: r.last_date,
    currency: r.currency,
  }));
}

/**
 * The Shared Receipts panel payload. `geo` (from the global geo selector) pins
 * the comparison to one level (National / State / City / ZIP); omitted, it geo-
 * falls-back to the finest published level per product. Either way the response
 * carries `availableLevels` so the selector can disable levels with no data.
 */
export async function buildCommunityDashboard(
  pgUserId: string,
  budgetId: string,
  sql: Sql = defaultSql,
  geo?: CommunityGeoLevel,
): Promise<CommunityDashboard> {
  const access = await getCommunityAccess(sql, pgUserId);
  if (!access.eligible) {
    return {
      access,
      area: null,
      level: null,
      availableLevels: [],
      areaProgressPercent: null,
      comparisons: [],
      summary: null,
    };
  }

  const area = await getUserArea(sql, pgUserId);
  const aggregates = await fetchUserProductAggregates(sql, pgUserId, budgetId);

  const suppressed = async (
    availableLevels: CommunityGeoLevel[] = [],
  ): Promise<CommunityDashboard> => ({
    access,
    area,
    level: null,
    availableLevels,
    areaProgressPercent: area ? await getAreaProgressPercent(sql, area) : null,
    comparisons: [],
    summary: null,
  });

  if (!area || aggregates.length === 0) return suppressed();

  const currency = aggregates[0]?.currency ?? 'USD';
  const cellRows = await fetchAreaCellRows(
    sql,
    aggregates.map((a) => a.prod),
    currency,
    area,
  );
  const availableLevels = availableLevelsOf(cellRows);
  const cells = pickCells(cellRows, geo);

  const comparisons: CommunityComparisonItem[] = [];
  for (const a of aggregates) {
    const cell = cells.get(`${a.prod}|${a.unit ?? ''}`);
    if (!cell || cell.median <= 0) continue;
    comparisons.push({
      prod: a.prod,
      name: a.name,
      unit: a.unit ?? null,
      level: cell.level,
      communityMedian: cell.median,
      p25: cell.p25,
      p75: cell.p75,
      yourPrice: a.yourLatest,
      yourMedian: a.yourMedian,
      yourCount: a.yourCount,
      yourAnnualSpend: annualizeSpend(a.totalSpend, a.firstDate, a.lastDate),
      deltaPct: round1(((a.yourMedian - cell.median) / cell.median) * 100),
      meetsThreshold: cell.meetsThreshold,
    });
  }

  if (comparisons.length === 0) return suppressed(availableLevels);

  const levelCounts = new Map<CommunityGeoLevel, number>();
  for (const c of comparisons)
    levelCounts.set(c.level, (levelCounts.get(c.level) ?? 0) + 1);
  let dominantLevel: CommunityGeoLevel | null = null;
  let bestN = 0;
  for (const [lvl, n] of levelCounts)
    if (n > bestN) {
      bestN = n;
      dominantLevel = lvl;
    }

  const cheaper = comparisons.filter((c) => c.deltaPct < 0).length;
  const pricier = comparisons.filter((c) => c.deltaPct > 0).length;
  const avgDeltaPct = round1(
    comparisons.reduce((s, c) => s + c.deltaPct, 0) / comparisons.length,
  );

  return {
    access,
    area,
    level: dominantLevel,
    availableLevels,
    areaProgressPercent: null,
    comparisons,
    summary: {
      productsCompared: comparisons.length,
      cheaperThanArea: cheaper,
      pricierThanArea: pricier,
      avgDeltaPct,
      level: dominantLevel,
    },
  };
}

/** The product-detail Community Price Check (one product). */
export async function buildCommunityProductCheck(
  pgUserId: string,
  budgetId: string,
  product: string,
  sql: Sql = defaultSql,
): Promise<CommunityProductCheck> {
  const access = await getCommunityAccess(sql, pgUserId);
  if (!access.eligible) return { eligible: false, area: null, cell: null };

  const area = await getUserArea(sql, pgUserId);
  if (!area) return { eligible: true, area: null, cell: null };

  const facts: InsightFact[] = await fetchEligibleFacts(
    pgUserId,
    budgetId,
    sql,
    product,
  );
  const unit = modeOf(facts.map((f) => f.unit));
  const currency = dominantCurrency(facts);

  const cells = await lookupCells(sql, [product], currency, area);
  const found = cells.get(`${product}|${unit ?? ''}`);
  const cell: CommunityPriceCell | null = found
    ? {
        level: found.level,
        median: found.median,
        p25: found.p25,
        p75: found.p75,
        meetsThreshold: found.meetsThreshold,
        week: found.week,
      }
    : null;
  return { eligible: true, area, cell };
}

interface SeriesRow {
  geo_level: CommunityGeoLevel;
  unit: string | null;
  currency: string;
  median_unit_price: number;
  p25_unit_price: number | null;
  p75_unit_price: number | null;
  // Internal only: derives the coarse `meetsThreshold` flag. NEVER surfaced raw.
  contributor_count: number;
  week: string;
}

/** Window (weeks) the over-time community series reads back. Bounds the indexed
 * range scan; chart 1 is a recent trend, not a full history. */
const SERIES_WINDOW_WEEKS = 26;

/**
 * The weekly community price series for one product (chart 1). Reads rollups
 * only: all published weeks for the viewer's area within the window, resolved to
 * ONE geo level (the requested `geo` when it has data, else the finest published
 * level). Within that level it keeps the dominant (unit, currency) combination
 * so a product priced two ways does not interleave.
 */
async function lookupSeries(
  sql: Sql,
  product: string,
  area: CommunityArea,
  geo?: CommunityGeoLevel,
): Promise<CommunityProductSeries> {
  const empty: CommunityProductSeries = {
    product,
    level: null,
    unit: null,
    weeks: [],
    suppressed: true,
  };
  if (!area.country) return empty;

  const rows = await sql<SeriesRow[]>`
    SELECT geo_level, unit, currency, median_unit_price, p25_unit_price,
           p75_unit_price, contributor_count, to_char(week, 'YYYY-MM-DD') AS week
    FROM community_price_rollups
    WHERE product_canonical = ${product}
      AND country = ${area.country}
      AND week >= (CURRENT_DATE - (${SERIES_WINDOW_WEEKS} * 7) * interval '1 day')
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
  if (rows.length === 0) return empty;

  const present = new Set(rows.map((r) => r.geo_level));
  const target = geo && present.has(geo) ? geo : finestPresent(present);
  if (!target) return empty;

  // Keep the most-represented (unit, currency) at the chosen level so a product
  // priced two ways (e.g. gal vs ea) does not interleave on one line.
  const atLevel = rows.filter((r) => r.geo_level === target);
  const comboCounts = new Map<string, number>();
  for (const r of atLevel) {
    const key = `${r.unit ?? ''}|${r.currency}`;
    comboCounts.set(key, (comboCounts.get(key) ?? 0) + 1);
  }
  let bestCombo = '';
  let bestN = -1;
  for (const [key, n] of comboCounts)
    if (n > bestN) {
      bestN = n;
      bestCombo = key;
    }
  const [bestUnit, bestCurrency] = bestCombo.split('|');

  const weeks: CommunityWeekPoint[] = atLevel
    .filter((r) => (r.unit ?? '') === bestUnit && r.currency === bestCurrency)
    .sort((a, b) => (a.week < b.week ? -1 : a.week > b.week ? 1 : 0))
    .map((r) => ({
      week: r.week,
      median: r.median_unit_price,
      p25: r.p25_unit_price,
      p75: r.p75_unit_price,
      // Coarse k-threshold flag only; the raw count never leaves the backend.
      meetsThreshold: r.contributor_count >= COMMUNITY_K_THRESHOLD,
    }));

  return {
    product,
    level: target,
    unit: bestUnit === '' ? null : bestUnit,
    weeks,
    suppressed: weeks.length === 0,
  };
}

/**
 * The weekly community series for one product (chart 1), gated like the rest of
 * the community surface (decision 8: sharing + a recent legit receipt). A
 * non-eligible viewer, or one with no saved area, gets a suppressed series.
 */
export async function buildCommunityProductSeries(
  pgUserId: string,
  // Series is keyed by the viewer's saved area, not a budget; kept in the
  // signature so the route wires like the other community builders.
  _budgetId: string,
  product: string,
  sql: Sql = defaultSql,
  geo?: CommunityGeoLevel,
): Promise<CommunityProductSeries> {
  const access = await getCommunityAccess(sql, pgUserId);
  const empty: CommunityProductSeries = {
    product,
    level: null,
    unit: null,
    weeks: [],
    suppressed: true,
  };
  if (!access.eligible) return empty;
  const area = await getUserArea(sql, pgUserId);
  if (!area) return empty;
  return lookupSeries(sql, product, area, geo);
}

interface StoreCellRow {
  prod: string;
  name: string | null;
  unit: string | null;
  currency: string;
  store: string;
  avg_price: number | string;
  n: number | string;
}

/**
 * The store cheat-sheet (chart 3): the viewer's average effective unit price per
 * repeat product at each of their stores, plus the community median per product
 * (the Area column). The per-store matrix is a single SQL `GROUP BY product,
 * merchant` over the viewer's own RLS-scoped line items (most-frequent products,
 * capped) - no raw-row scan into app memory; the area median is gated like the
 * rest of the community surface and joined from the published rollups only.
 */
export async function buildStoreGrid(
  pgUserId: string,
  budgetId: string,
  geo?: CommunityGeoLevel,
  sql: Sql = defaultSql,
): Promise<StoreGrid> {
  const access = await getCommunityAccess(sql, pgUserId);

  const rows = await sql<StoreCellRow[]>`
    WITH eligible AS (
      SELECT rli.product_canonical AS prod,
             rli.name_normalized AS name,
             rli.unit AS unit,
             r.currency AS currency,
             r.receipt_date AS dt,
             COALESCE(NULLIF(trim(r.merchant_raw), ''),
                      r.merchant_normalized, 'Unknown store') AS store,
             CASE
               WHEN rli.unit_price IS NOT NULL AND rli.unit_price > 0
                 THEN rli.unit_price
               WHEN rli.quantity IS NOT NULL AND rli.quantity > 0
                 THEN round(rli.total_price::numeric / rli.quantity)::int
               ELSE rli.total_price
             END AS eff_price
      FROM receipt_line_items rli
      INNER JOIN receipts r ON r.id = rli.receipt_id
      INNER JOIN budget_access ba ON ba.budget_id = rli.budget_id
      WHERE rli.budget_id = ${budgetId}::uuid
        AND ba.shared_with_user_id = ${pgUserId}::uuid
        AND ba.accepted_at IS NOT NULL
        AND r.parse_status = 'C'
        AND r.needs_review = false
        AND r.receipt_date IS NOT NULL
        AND rli.product_canonical IS NOT NULL
        AND rli.is_discount = false
    ),
    repeat_prod AS (
      SELECT prod
      FROM eligible
      GROUP BY prod
      HAVING count(*) >= ${INSIGHT_MIN_PURCHASES}
      ORDER BY count(*) DESC
      LIMIT ${INSIGHT_BASKET_MAX}
    )
    SELECT e.prod,
           (array_agg(e.name ORDER BY e.dt DESC)
              FILTER (WHERE e.name IS NOT NULL))[1] AS name,
           (array_agg(e.unit ORDER BY e.dt DESC)
              FILTER (WHERE e.unit IS NOT NULL))[1] AS unit,
           mode() WITHIN GROUP (ORDER BY e.currency) AS currency,
           e.store,
           round(avg(e.eff_price))::int AS avg_price,
           count(*)::int AS n
    FROM eligible e
    INNER JOIN repeat_prod p ON p.prod = e.prod
    GROUP BY e.prod, e.store
  `;

  if (rows.length === 0) {
    return { eligible: access.eligible, stores: [], rows: [] };
  }

  // Pivot per (prod, store) cells into product rows; track per-store and
  // per-product purchase counts so stores and rows order most-shopped first.
  interface Acc {
    name: string;
    unit: string | null;
    byStore: Map<string, number>;
  }
  const byProd = new Map<string, Acc>();
  const storeCounts = new Map<string, number>();
  const prodCounts = new Map<string, number>();
  const currencyCounts = new Map<string, number>();
  for (const r of rows) {
    const n = Number(r.n);
    storeCounts.set(r.store, (storeCounts.get(r.store) ?? 0) + n);
    prodCounts.set(r.prod, (prodCounts.get(r.prod) ?? 0) + n);
    currencyCounts.set(r.currency, (currencyCounts.get(r.currency) ?? 0) + n);
    let acc = byProd.get(r.prod);
    if (!acc) {
      acc = { name: r.name ?? r.prod, unit: r.unit, byStore: new Map() };
      byProd.set(r.prod, acc);
    }
    acc.byStore.set(r.store, Number(r.avg_price));
  }

  const stores = [...storeCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([s]) => s);

  // Area median per product (gated): the published rollups only.
  let cells = new Map<string, CommunityPriceCell & { prod: string }>();
  if (access.eligible) {
    const area = await getUserArea(sql, pgUserId);
    if (area) {
      let currency = 'USD';
      let bestN = -1;
      for (const [cur, n] of currencyCounts)
        if (n > bestN) {
          bestN = n;
          currency = cur;
        }
      cells = await lookupCells(sql, [...byProd.keys()], currency, area, geo);
    }
  }

  const outRows: StoreGridRow[] = [...byProd.keys()]
    .sort((a, b) => (prodCounts.get(b) ?? 0) - (prodCounts.get(a) ?? 0))
    .map((prod) => {
      const acc = byProd.get(prod)!;
      const cell = cells.get(`${prod}|${acc.unit ?? ''}`);
      return {
        prod,
        name: acc.name,
        unit: acc.unit,
        byStore: Object.fromEntries(acc.byStore),
        areaMedian: cell && cell.median > 0 ? cell.median : null,
      };
    });

  return { eligible: access.eligible, stores, rows: outRows };
}
