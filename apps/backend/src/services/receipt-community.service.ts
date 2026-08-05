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

import type postgres from 'postgres';
import { areaProgressPercent } from './receipt-rollup.compute';
import { lookupUsZipCode, normalizeUsZip } from './zip-code-lookup.service';
import {
  COMMUNITY_K_THRESHOLD,
  type CommunityAccess,
  type CommunityArea,
  type CommunityAreaProgress,
  type CommunityGeoLevel,
  type CommunityPriceCell,
} from '@my-eb-app/shared/schemas/budget-tracker';

type Sql = postgres.Sql | postgres.TransactionSql;

const LEVEL_RANK: Record<CommunityGeoLevel, number> = {
  P: 0,
  C: 1,
  S: 2,
  N: 3,
};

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
  // The three price columns are numeric(12,4) (migration 108 widened them from
  // integer to carry fractional per-unit RATES like 2.7 cents/fl oz). porsager
  // returns `numeric` as a STRING, because it does not fit a double without
  // precision loss in the general case, so without these casts the declared
  // `number` type above is a lie and "600.0000" travels all the way to
  // `ItemPrice.estUnitPrice`, which the shared schema declares `z.number()`
  // (D-026). float8, not integer: rounding here would undo exactly the
  // fractional precision migration 108 was written to gain, and a
  // numeric(12,4) has far fewer significant digits than a double carries.
  return sql<CellRow[]>`
    SELECT product_canonical, geo_level, unit,
           median_unit_price::float8 AS median_unit_price,
           p25_unit_price::float8 AS p25_unit_price,
           p75_unit_price::float8 AS p75_unit_price,
           contributor_count,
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
