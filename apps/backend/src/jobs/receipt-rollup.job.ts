/**
 * Community price rollup job (receipt Plan 2, phase 2.5; decisions 1 + 2 + 8).
 *
 * The privacy-critical aggregation. Runs off-peak after the contribution job
 * (POST /cron/receipt-price-rollup). It is the ONLY reader of
 * `shared_price_facts` - per the Cloud SQL performance history
 * (cloud-sql-performance-fix.md), no request path may ever scan that table -
 * and the ONLY writer of the published `community_price_rollups`.
 *
 * Flow:
 *   1. Load the quarantined contributor keys and exclude their facts (decision
 *      2: repeatedly-outlying contributors are silently held out).
 *   2. Load the remaining facts and run the pure `computeRollups` (k-anonymity
 *      >= 20 per cell at every geo level, MAD outlier trim, percentiles).
 *   3. Publish the passing cells with INSERT ... ON CONFLICT DO UPDATE: a re-run
 *      REPLACES a cell's values (never duplicates), and a cell that has dropped
 *      below k is simply absent from the candidate set, so its previously
 *      published row is left untouched (decision 8 + section 4.1: published,
 *      k-anonymized aggregates persist past revocation while raw facts do not).
 *      The bulk upsert is one atomic statement, so readers never see a cell
 *      half-updated.
 *   4. Strike contributors whose data was systematically outlying this run and
 *      flip them to quarantined at the strike threshold.
 *
 * All the math that decides what is safe to publish lives in the pure compute
 * module; this file is I/O + the atomic publish only.
 */

import { sql as defaultSql } from '../db/config';
import type { Sql } from 'postgres';
import {
  computeRollups,
  quarantineStrikes,
  QUARANTINE_STRIKE_THRESHOLD,
  type RollupFact,
} from '../services/receipt-rollup.compute';

export interface RollupResult {
  factsRead: number;
  cellsPublished: number;
  contributorsStruck: number;
  areasRefreshed: number;
  quarantineThreshold: number;
  [key: string]: unknown;
}

export interface RollupJobDeps {
  sql: Sql;
  now: () => Date;
}

function defaultDeps(): RollupJobDeps {
  return { sql: defaultSql, now: () => new Date() };
}

interface FactRow {
  contributor_key: string;
  product_canonical: string;
  taxonomy_version: number;
  unit: string | null;
  currency: string;
  week: string; // 'YYYY-MM-DD' (selected as text to avoid tz drift)
  country: string | null;
  state: string | null;
  city: string | null;
  postal: string | null;
  unit_price: number;
}

export async function runReceiptRollupJob(
  deps: RollupJobDeps = defaultDeps(),
): Promise<RollupResult> {
  const { sql } = deps;

  // 1 + 2. Read every non-quarantined fact (the ONLY scan of this table).
  // row-security-ignore: Cron job - internal aggregation over the staging facts
  // table, which carries no user FK; protected by CRON_AUTH_TOKEN middleware.
  const rows = await sql<FactRow[]>`
    SELECT f.contributor_key, f.product_canonical, f.taxonomy_version, f.unit,
           f.unit_price, f.currency, to_char(f.week, 'YYYY-MM-DD') AS week,
           f.country, f.state, f.city, f.postal
    FROM shared_price_facts f
    WHERE NOT EXISTS (
      SELECT 1 FROM shared_contributor_quarantine q
      WHERE q.contributor_key = f.contributor_key AND q.quarantined = true
    )
  `;

  const facts: RollupFact[] = rows.map((r) => ({
    contributorKey: r.contributor_key,
    product: r.product_canonical,
    taxonomyVersion: Number(r.taxonomy_version),
    unit: r.unit,
    currency: r.currency,
    week: r.week,
    country: r.country,
    state: r.state,
    city: r.city,
    postal: r.postal,
    unitPrice: Number(r.unit_price),
  }));

  const { cells, outlierStats } = computeRollups(facts);

  // 3. Atomic publish: one bulk upsert. Cells below k are absent here and so
  // their previously-published rows persist untouched.
  if (cells.length > 0) {
    const cellRows = cells.map((c) => ({
      product_canonical: c.product,
      taxonomy_version: c.taxonomyVersion,
      geo_level: c.geoLevel,
      country: c.country,
      state: c.state,
      city: c.city,
      postal: c.postal,
      week: c.week,
      currency: c.currency,
      unit: c.unit,
      median_unit_price: c.median,
      p25_unit_price: c.p25,
      p75_unit_price: c.p75,
      sample_count: c.sampleCount,
      contributor_count: c.contributorCount,
    }));
    // row-security-ignore: Cron job - publishing aggregate cells; no user data.
    await sql`
      INSERT INTO community_price_rollups ${sql(
        cellRows,
        'product_canonical',
        'taxonomy_version',
        'geo_level',
        'country',
        'state',
        'city',
        'postal',
        'week',
        'currency',
        'unit',
        'median_unit_price',
        'p25_unit_price',
        'p75_unit_price',
        'sample_count',
        'contributor_count',
      )}
      ON CONFLICT (product_canonical, taxonomy_version, geo_level, country,
                   state, city, postal, week, currency, unit)
      DO UPDATE SET
        median_unit_price = EXCLUDED.median_unit_price,
        p25_unit_price = EXCLUDED.p25_unit_price,
        p75_unit_price = EXCLUDED.p75_unit_price,
        sample_count = EXCLUDED.sample_count,
        contributor_count = EXCLUDED.contributor_count,
        refreshed_at = now()
    `;
  }

  // 4. Quarantine strikes for systematically-outlying contributors. A fresh
  // striker starts at 1; a repeat striker increments and flips to quarantined
  // at the threshold (decision 2). One statement via unnest of the strike list.
  const { strike } = quarantineStrikes(outlierStats);
  if (strike.length > 0) {
    // row-security-ignore: Cron job - contributor trust state keyed only by the
    // one-way contributor_key; no user identity.
    await sql`
      INSERT INTO shared_contributor_quarantine
        (contributor_key, outlier_strikes, quarantined, first_strike_at, last_strike_at)
      SELECT key, 1, 1 >= ${QUARANTINE_STRIKE_THRESHOLD}, now(), now()
      FROM unnest(${strike}::text[]) AS t(key)
      ON CONFLICT (contributor_key) DO UPDATE SET
        outlier_strikes = shared_contributor_quarantine.outlier_strikes + 1,
        quarantined =
          shared_contributor_quarantine.outlier_strikes + 1
            >= ${QUARANTINE_STRIKE_THRESHOLD},
        first_strike_at =
          COALESCE(shared_contributor_quarantine.first_strike_at, now()),
        last_strike_at = now(),
        updated_at = now()
    `;
  }

  // 5. Refresh area density (decision 6): distinct contributors per area, the
  // request-readable source for the "build your area" percentage (the request
  // path may never scan the facts table). NOT a published aggregate and NOT
  // sticky - a full current-state replace in one transaction, excluding
  // quarantined contributors to match the rollup read.
  const areasRefreshed = await deps.sql.begin(async (tx) => {
    // Serialize this full-table replace across concurrent rollups. The
    // contribution/rollup crons are at-least-once (Cloud Scheduler can retry a
    // slow run while the first is still executing) and the e2e fires two
    // community specs in parallel, so two DELETE + INSERT refreshes can
    // otherwise deadlock or collide. A transaction-scoped advisory lock
    // (auto-released on commit) makes the second refresh wait, then run
    // cleanly. The publish and quarantine steps above are bulk ON CONFLICT
    // upserts, which already serialize safely per row.
    await tx`SELECT pg_advisory_xact_lock(hashtextextended('community_area_density_refresh', 0))`;
    await tx`DELETE FROM community_area_density`;
    const inserted = await tx`
      INSERT INTO community_area_density
        (geo_level, country, state, city, postal, contributor_count)
      WITH eligible AS (
        SELECT f.contributor_key, f.country, f.state, f.city, f.postal
        FROM shared_price_facts f
        WHERE f.country IS NOT NULL
          AND NOT EXISTS (
            SELECT 1 FROM shared_contributor_quarantine q
            WHERE q.contributor_key = f.contributor_key AND q.quarantined = true
          )
      )
      SELECT 'N', country, NULL, NULL, NULL, COUNT(DISTINCT contributor_key)
        FROM eligible GROUP BY country
      UNION ALL
      SELECT 'S', country, state, NULL, NULL, COUNT(DISTINCT contributor_key)
        FROM eligible WHERE state IS NOT NULL GROUP BY country, state
      UNION ALL
      SELECT 'C', country, state, city, NULL, COUNT(DISTINCT contributor_key)
        FROM eligible WHERE city IS NOT NULL GROUP BY country, state, city
      UNION ALL
      SELECT 'P', country, state, city, postal, COUNT(DISTINCT contributor_key)
        FROM eligible WHERE postal IS NOT NULL GROUP BY country, state, city, postal
      RETURNING geo_level
    `;
    return inserted.length;
  });

  return {
    factsRead: facts.length,
    cellsPublished: cells.length,
    contributorsStruck: strike.length,
    areasRefreshed,
    quarantineThreshold: QUARANTINE_STRIKE_THRESHOLD,
  };
}
