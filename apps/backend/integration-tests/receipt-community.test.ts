/**
 * Community prices read API integration tests (receipt Plan 2, phase 2.5;
 * decisions 1/2/6/8). Repo-direct against my_eb_app_test: seeds a viewer with
 * real receipts/line items plus published community_price_rollups +
 * community_area_density, then asserts the read service.
 *
 * Proves:
 *   - the access gate (sharing + a legit receipt in 30 days) gates pooled data
 *   - geo fallback returns the FINEST published level, labeled
 *   - "you vs your area" delta math
 *   - a suppressed area yields no comparison + a build-your-area coarse percentage
 *   - published payloads carry the coarse `meetsThreshold` flag, never a raw count
 *   - reads touch community_price_rollups / community_area_density only
 *
 *   DATABASE_URL=postgresql://localhost:5432/my_eb_app_test \
 *     bun test integration-tests/receipt-community.test.ts
 *
 * (Apply migrations 081-083 first.)
 */

import { describe, test, expect, beforeEach, afterEach } from 'bun:test';
import { sql } from '../src/db/config';
import { randomUUID } from 'crypto';
import { createReceiptRepository } from '../src/repositories/receipt.repository';
import {
  buildCommunityDashboard,
  buildCommunityProductCheck,
  buildCommunityProductSeries,
  buildStoreGrid,
  getCommunityAccess,
} from '../src/services/receipt-community.service';

/** A recent week start (Monday), `weeksAgo` back, within the series window. */
function recentWeek(weeksAgo: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - weeksAgo * 7);
  const dow = (d.getUTCDay() + 6) % 7; // 0 = Monday
  d.setUTCDate(d.getUTCDate() - dow);
  return d.toISOString().slice(0, 10);
}

const RUN = randomUUID().slice(0, 8);
const FIREBASE_UID = (id: string) => `firebase_${id}`;
const prod = (name: string) => `${name}-${RUN}`;
const AREA = { country: 'US', state: 'ID', city: 'Boise', postal: '83702' };

let viewerId: string;
let budgetId: string;
const userIds: string[] = [];
const budgetIds: string[] = [];

async function makeUser(): Promise<string> {
  const id = randomUUID();
  await sql`INSERT INTO users (id, firebase_uid, email) VALUES (${id}, ${FIREBASE_UID(id)}, ${`comm-${id}@example.com`})`;
  userIds.push(id);
  return id;
}

async function makeBudget(uId: string): Promise<string> {
  const id = randomUUID();
  await sql`INSERT INTO budgets (id, name, currency) VALUES (${id}, 'Community Test', 'USD')`;
  await sql`
    INSERT INTO budget_access (budget_id, shared_with_user_id, shared_with_email, permission, accepted_at)
    VALUES (${id}, ${uId}, ${`comm-${uId}@example.com`}, 'owner', NOW())
  `;
  budgetIds.push(id);
  return id;
}

async function setSharing(uId: string, enabled: boolean): Promise<void> {
  await sql`
    INSERT INTO receipt_share_settings (user_id, enabled, decided_at, enabled_at, consent_version)
    VALUES (${uId}, ${enabled}, now(), ${enabled ? sql`now()` : null}, 1)
    ON CONFLICT (user_id) DO UPDATE SET enabled = ${enabled}, updated_at = now()
  `;
}

/** Set the viewer's self-specified area (the comparison reads this, not the
 * most-recent receipt). Requires the share-settings row to exist. */
async function setArea(
  uId: string,
  area: {
    country: string | null;
    state: string | null;
    city: string | null;
    postal: string | null;
  },
): Promise<void> {
  await sql`
    UPDATE receipt_share_settings
    SET area_country = ${area.country}, area_state = ${area.state},
        area_city = ${area.city}, area_postal = ${area.postal}
    WHERE user_id = ${uId}::uuid
  `;
}

/** Seed a completed receipt scanned now (passes the 30-day legit gate). */
async function seedReceipt(
  uId: string,
  bId: string,
  product: string,
  unitPrice: number,
  receiptDate: string,
  store = 'Kroger',
  overrides: {
    /** false -> leave merchant_normalized NULL (parser produced no normalized
     * merchant). The gate must NOT require it. */
    normalizedMerchant?: boolean;
    /** false -> leave store_country NULL (not placeable; the contribution job
     * skips it, so the gate must too). */
    placeable?: boolean;
    /** true -> contribution_exempt (restored/imported; pool-excluded). */
    exempt?: boolean;
  } = {},
): Promise<void> {
  const {
    normalizedMerchant = true,
    placeable = true,
    exempt = false,
  } = overrides;
  const { country, ...areaNoCountry } = AREA;
  const repo = createReceiptRepository({ firebaseUid: FIREBASE_UID(uId) });
  const r = await repo.create(uId, bId, {
    createdBy: uId,
    pst: 'C',
    mer: store,
    ...(normalizedMerchant ? { merN: store.toUpperCase() } : {}),
    ...areaNoCountry,
    ...(placeable ? { country } : {}),
    dt: receiptDate,
    tot: unitPrice,
    fp: `fp-${randomUUID().slice(0, 8)}`,
    exempt,
  });
  await repo.insertLineItems(uId, bId, r!.id, [
    {
      line: 1,
      raw: 'MILK',
      nm: 'Milk',
      prod: product,
      unit: 'gal',
      unitPrice,
      tot: unitPrice,
    },
  ]);
}

/** Publish a community rollup cell directly. */
async function seedCell(opts: {
  product: string;
  geoLevel: 'N' | 'S' | 'C' | 'P';
  median: number;
  state?: string | null;
  city?: string | null;
  postal?: string | null;
  contributorCount?: number;
  week?: string;
}): Promise<void> {
  await sql`
    INSERT INTO community_price_rollups
      (product_canonical, taxonomy_version, geo_level, country, state, city, postal,
       week, currency, unit, median_unit_price, p25_unit_price, p75_unit_price,
       sample_count, contributor_count)
    VALUES (${opts.product}, 1, ${opts.geoLevel}, 'US',
       ${opts.state ?? null}, ${opts.city ?? null}, ${opts.postal ?? null},
       ${opts.week ?? '2026-03-09'}, 'USD', 'gal', ${opts.median},
       ${opts.median - 20}, ${opts.median + 20}, ${opts.contributorCount ?? 25},
       ${opts.contributorCount ?? 25})
  `;
}

async function seedDensity(
  geoLevel: 'P' | 'C' | 'S' | 'N',
  count: number,
  geo: Partial<typeof AREA> = AREA,
): Promise<void> {
  // Upsert so the seed is idempotent across reruns: the cell unique index is
  // NULLS NOT DISTINCT, and national/state rows are not keyed by the ID/Boise
  // area the afterEach cleans, so a plain INSERT could collide on a leftover.
  await sql`
    INSERT INTO community_area_density (geo_level, country, state, city, postal, contributor_count)
    VALUES (${geoLevel}, 'US', ${geo.state ?? null}, ${geo.city ?? null}, ${geo.postal ?? null}, ${count})
    ON CONFLICT (geo_level, country, state, city, postal)
    DO UPDATE SET contributor_count = EXCLUDED.contributor_count
  `;
}

beforeEach(async () => {
  viewerId = await makeUser();
  budgetId = await makeBudget(viewerId);
});

afterEach(async () => {
  await sql`DELETE FROM community_price_rollups WHERE product_canonical LIKE ${'%-' + RUN}`;
  await sql`DELETE FROM community_area_density WHERE country = 'US' AND (state = 'ID' OR state IS NULL)`;
  await sql`DELETE FROM receipt_share_settings WHERE user_id = ANY(${userIds}::uuid[])`;
  await sql`DELETE FROM budgets WHERE id = ANY(${budgetIds}::uuid[])`;
  await sql`DELETE FROM users WHERE id = ANY(${userIds}::uuid[])`;
  userIds.length = 0;
  budgetIds.length = 0;
});

describe('Community access gate (decision 8)', () => {
  test('not sharing -> not eligible', async () => {
    await setSharing(viewerId, false);
    await seedReceipt(viewerId, budgetId, prod('milk'), 348, '2026-03-10');
    const access = await getCommunityAccess(sql, viewerId);
    expect(access.sharing).toBe(false);
    expect(access.eligible).toBe(false);
  });

  test('sharing but no recent legit receipt -> not eligible', async () => {
    await setSharing(viewerId, true);
    // No receipts at all -> no recent contribution.
    const access = await getCommunityAccess(sql, viewerId);
    expect(access.sharing).toBe(true);
    expect(access.hasRecentReceipt).toBe(false);
    expect(access.eligible).toBe(false);
  });

  test('sharing + a recent legit receipt -> eligible', async () => {
    await setSharing(viewerId, true);
    await seedReceipt(viewerId, budgetId, prod('milk'), 348, '2026-03-10');
    const access = await getCommunityAccess(sql, viewerId);
    expect(access.eligible).toBe(true);
  });

  // The gate mirrors the contribution job's receipt-level filters
  // (receipt-contribution.job.ts), NOT merchant_normalized. A clean, placeable
  // receipt the job would pool keeps access even when its merchant_normalized is
  // NULL - previously that wrongly relocked an active contributor.
  test('sharing + a recent placeable receipt with no normalized merchant -> eligible', async () => {
    await setSharing(viewerId, true);
    await seedReceipt(
      viewerId,
      budgetId,
      prod('milk'),
      348,
      '2026-03-10',
      'Kroger',
      {
        normalizedMerchant: false,
      },
    );
    const access = await getCommunityAccess(sql, viewerId);
    expect(access.hasRecentReceipt).toBe(true);
    expect(access.eligible).toBe(true);
  });

  test('sharing + a recent receipt with no store_country (not placeable) -> not eligible', async () => {
    await setSharing(viewerId, true);
    await seedReceipt(
      viewerId,
      budgetId,
      prod('milk'),
      348,
      '2026-03-10',
      'Kroger',
      {
        placeable: false,
      },
    );
    const access = await getCommunityAccess(sql, viewerId);
    expect(access.hasRecentReceipt).toBe(false);
  });

  test('sharing + a recent but contribution-exempt receipt -> not eligible', async () => {
    await setSharing(viewerId, true);
    await seedReceipt(
      viewerId,
      budgetId,
      prod('milk'),
      348,
      '2026-03-10',
      'Kroger',
      {
        exempt: true,
      },
    );
    const access = await getCommunityAccess(sql, viewerId);
    expect(access.hasRecentReceipt).toBe(false);
  });

  test('non-eligible dashboard returns no pooled data', async () => {
    await setSharing(viewerId, false);
    await seedCell({
      product: prod('milk'),
      geoLevel: 'S',
      median: 339,
      state: 'ID',
    });
    const dash = await buildCommunityDashboard(viewerId, budgetId);
    expect(dash.access.eligible).toBe(false);
    expect(dash.comparisons).toHaveLength(0);
    expect(dash.area).toBeNull();
    expect(dash.summary).toBeNull();
  });
});

describe('Community comparison + geo fallback', () => {
  beforeEach(async () => {
    await setSharing(viewerId, true);
    await setArea(viewerId, AREA); // the comparison reads the user-set area
    // Two purchases of milk so price-watch yields a current price (348 latest).
    await seedReceipt(viewerId, budgetId, prod('milk'), 350, '2026-01-10');
    await seedReceipt(viewerId, budgetId, prod('milk'), 348, '2026-03-10');
  });

  test('without a set area: eligible but no pooled comparison (prompt to set it)', async () => {
    // Clear the area set in beforeEach; a published cell exists but the viewer
    // has no area, so the dashboard returns no comparison and no area.
    await setArea(viewerId, {
      country: null,
      state: null,
      city: null,
      postal: null,
    });
    await seedCell({
      product: prod('milk'),
      geoLevel: 'S',
      median: 339,
      state: 'ID',
    });
    const dash = await buildCommunityDashboard(viewerId, budgetId);
    expect(dash.access.eligible).toBe(true);
    expect(dash.area).toBeNull();
    expect(dash.comparisons).toHaveLength(0);
  });

  test('returns the finest published level, labeled, with the delta', async () => {
    // Both a state and a postal cell exist -> postal (finest) wins.
    await seedCell({
      product: prod('milk'),
      geoLevel: 'S',
      median: 339,
      state: 'ID',
    });
    await seedCell({
      product: prod('milk'),
      geoLevel: 'P',
      median: 360,
      state: 'ID',
      city: 'Boise',
      postal: '83702',
    });
    const dash = await buildCommunityDashboard(viewerId, budgetId);
    expect(dash.access.eligible).toBe(true);
    expect(dash.comparisons).toHaveLength(1);
    const milk = dash.comparisons[0];
    expect(milk.level).toBe('P'); // postal beats state
    expect(milk.communityMedian).toBe(360);
    expect(milk.yourPrice).toBe(348); // latest effective unit price
    expect(milk.yourMedian).toBe(349); // median of the 350 + 348 purchases
    expect(milk.yourCount).toBe(2);
    expect(milk.yourAnnualSpend).toBeGreaterThan(0);
    // (349 - 360) / 360 * 100 = -3.06 -> the viewer is cheaper than the area.
    expect(milk.deltaPct).toBeCloseTo(-3.1, 1);
    // Coarse k-threshold flag is surfaced; the raw count is NOT (S1 hardening).
    expect(milk.meetsThreshold).toBe(true);
    expect(
      (milk as unknown as { contributorCount?: number }).contributorCount,
    ).toBeUndefined();
    expect(dash.summary!.cheaperThanArea).toBe(1);
    expect(dash.summary!.level).toBe('P');
    expect(dash.areaProgressPercent).toBeNull(); // not suppressed
    // Both a state and postal cell exist for the area -> both selectable.
    expect(dash.availableLevels).toEqual(['S', 'P']);
  });

  test('the geo selector pins the comparison to the requested level', async () => {
    // State (339) and postal (360) cells both exist; the dashboard falls back to
    // postal by default, but ?geo=S pins it to the state median.
    await seedCell({
      product: prod('milk'),
      geoLevel: 'S',
      median: 339,
      state: 'ID',
    });
    await seedCell({
      product: prod('milk'),
      geoLevel: 'P',
      median: 360,
      state: 'ID',
      city: 'Boise',
      postal: '83702',
    });
    const fallback = await buildCommunityDashboard(viewerId, budgetId);
    expect(fallback.comparisons[0].level).toBe('P');
    expect(fallback.level).toBe('P');

    const pinned = await buildCommunityDashboard(viewerId, budgetId, sql, 'S');
    expect(pinned.comparisons[0].level).toBe('S');
    expect(pinned.comparisons[0].communityMedian).toBe(339);
    expect(pinned.level).toBe('S');
    expect(pinned.availableLevels).toEqual(['S', 'P']);
  });

  test('falls back to national when only a national cell exists', async () => {
    await seedCell({ product: prod('milk'), geoLevel: 'N', median: 339 });
    const dash = await buildCommunityDashboard(viewerId, budgetId);
    expect(dash.comparisons[0].level).toBe('N');
  });

  test('orders comparisons by purchase FREQUENCY, not spend or name', async () => {
    // The beforeEach already gave milk 2 purchases. Bread gets 3 (more
    // frequent) but a smaller total spend, so frequency - not spend - must win.
    const bread = prod('bread');
    await seedReceipt(viewerId, budgetId, bread, 90, '2026-01-12');
    await seedReceipt(viewerId, budgetId, bread, 92, '2026-02-12');
    await seedReceipt(viewerId, budgetId, bread, 94, '2026-03-12');
    await seedCell({
      product: prod('milk'),
      geoLevel: 'S',
      median: 339,
      state: 'ID',
    });
    await seedCell({
      product: bread,
      geoLevel: 'S',
      median: 100,
      state: 'ID',
    });
    const dash = await buildCommunityDashboard(viewerId, budgetId);
    expect(dash.comparisons.map((c) => c.prod)).toEqual([bread, prod('milk')]);
    expect(dash.comparisons[0].yourCount).toBe(3);
  });

  test('suppressed area -> no comparison + a build-your-area percentage', async () => {
    // No published cell for milk; the viewer's postal has 13 contributors.
    await seedDensity('P', 13);
    const dash = await buildCommunityDashboard(viewerId, budgetId);
    expect(dash.comparisons).toHaveLength(0);
    expect(dash.summary).toBeNull();
    // 13 contributors -> 75% (nearest-25% bucket, spans 13..19). A coarse value,
    // never a raw count or a fine percentage that could be inverted to one.
    expect(dash.areaProgressPercent).toBe(75);
  });

  test('an empty local area does NOT borrow the national density figure', async () => {
    // The viewer's postal has no density row, but a busy national row exists.
    // Progress must reflect the viewer's FINEST level (postal -> empty), never
    // fall through to national, or an empty neighborhood would read as 100%.
    await seedDensity('N', 50, {});
    const dash = await buildCommunityDashboard(viewerId, budgetId);
    expect(dash.comparisons).toHaveLength(0);
    expect(dash.areaProgressPercent).toBe(0);
  });

  test('product check returns the cell for an eligible viewer', async () => {
    await seedCell({
      product: prod('milk'),
      geoLevel: 'S',
      median: 339,
      state: 'ID',
    });
    const check = await buildCommunityProductCheck(
      viewerId,
      budgetId,
      prod('milk'),
    );
    expect(check.eligible).toBe(true);
    expect(check.cell!.level).toBe('S');
    expect(check.cell!.median).toBe(339);
    // Coarse flag only; no raw sample/contributor count on the wire (S1).
    expect(check.cell!.meetsThreshold).toBe(true);
    const rawCell = check.cell as unknown as {
      contributorCount?: number;
      sampleCount?: number;
    };
    expect(rawCell.contributorCount).toBeUndefined();
    expect(rawCell.sampleCount).toBeUndefined();
  });

  test('product check hides the cell from a non-eligible viewer', async () => {
    await setSharing(viewerId, false);
    await seedCell({
      product: prod('milk'),
      geoLevel: 'S',
      median: 339,
      state: 'ID',
    });
    const check = await buildCommunityProductCheck(
      viewerId,
      budgetId,
      prod('milk'),
    );
    expect(check.eligible).toBe(false);
    expect(check.cell).toBeNull();
  });
});

describe('Community weekly series (chart 1)', () => {
  beforeEach(async () => {
    await setSharing(viewerId, true);
    await setArea(viewerId, AREA);
    // One recent legit receipt so the viewer passes the data-for-data gate.
    await seedReceipt(viewerId, budgetId, prod('milk'), 348, '2026-03-10');
  });

  test('returns the published weeks for the finest level, sorted ascending', async () => {
    const p = prod('milk');
    // Three weekly state cells (a gentle trend), each published (>= k).
    await seedCell({
      product: p,
      geoLevel: 'S',
      median: 340,
      state: 'ID',
      week: recentWeek(3),
    });
    await seedCell({
      product: p,
      geoLevel: 'S',
      median: 345,
      state: 'ID',
      week: recentWeek(2),
    });
    await seedCell({
      product: p,
      geoLevel: 'S',
      median: 352,
      state: 'ID',
      week: recentWeek(1),
    });

    const series = await buildCommunityProductSeries(viewerId, budgetId, p);
    expect(series.suppressed).toBe(false);
    expect(series.level).toBe('S');
    expect(series.weeks).toHaveLength(3);
    // Ascending by week.
    const weeks = series.weeks.map((w) => w.week);
    expect([...weeks].sort()).toEqual(weeks);
    expect(series.weeks[0].median).toBe(340);
    expect(series.weeks[2].median).toBe(352);
    expect(series.weeks[0].p25).not.toBeNull();
    // Each week carries the coarse flag, not the raw contributor count (S1).
    expect(series.weeks[0].meetsThreshold).toBe(true);
    expect(
      (series.weeks[0] as unknown as { contributorCount?: number })
        .contributorCount,
    ).toBeUndefined();
  });

  test('a requested geo level pins the series to that level', async () => {
    const p = prod('milk');
    await seedCell({
      product: p,
      geoLevel: 'S',
      median: 345,
      state: 'ID',
      week: recentWeek(1),
    });
    await seedCell({
      product: p,
      geoLevel: 'P',
      median: 360,
      state: 'ID',
      city: 'Boise',
      postal: '83702',
      week: recentWeek(1),
    });
    // Default resolves to the finest (postal); ?geo=S pins it to state.
    const fallback = await buildCommunityProductSeries(viewerId, budgetId, p);
    expect(fallback.level).toBe('P');
    const pinned = await buildCommunityProductSeries(
      viewerId,
      budgetId,
      p,
      sql,
      'S',
    );
    expect(pinned.level).toBe('S');
    expect(pinned.weeks[0].median).toBe(345);
  });

  test('no published cell -> a suppressed series', async () => {
    const series = await buildCommunityProductSeries(
      viewerId,
      budgetId,
      prod('milk'),
    );
    expect(series.suppressed).toBe(true);
    expect(series.weeks).toHaveLength(0);
    expect(series.level).toBeNull();
  });

  test('a non-eligible viewer gets a suppressed series (no pooled data)', async () => {
    await setSharing(viewerId, false);
    await seedCell({
      product: prod('milk'),
      geoLevel: 'S',
      median: 345,
      state: 'ID',
      week: recentWeek(1),
    });
    const series = await buildCommunityProductSeries(
      viewerId,
      budgetId,
      prod('milk'),
    );
    expect(series.suppressed).toBe(true);
    expect(series.weeks).toHaveLength(0);
  });
});

describe('Store cheat-sheet (chart 3)', () => {
  test('per-store averages + the area median, repeat products only', async () => {
    await setSharing(viewerId, true);
    await setArea(viewerId, AREA);
    const milk = prod('milk');
    // Milk bought twice each at two stores (a repeat product).
    await seedReceipt(viewerId, budgetId, milk, 290, '2026-03-02', 'Kroger');
    await seedReceipt(viewerId, budgetId, milk, 300, '2026-03-09', 'Kroger');
    await seedReceipt(viewerId, budgetId, milk, 320, '2026-03-10', 'Safeway');
    await seedReceipt(viewerId, budgetId, milk, 330, '2026-03-11', 'Safeway');
    // A one-off product is below the repeat threshold -> excluded.
    await seedReceipt(viewerId, budgetId, prod('truffle'), 4500, '2026-03-10');
    await seedCell({
      product: milk,
      geoLevel: 'P',
      median: 310,
      state: 'ID',
      city: 'Boise',
      postal: '83702',
    });

    const grid = await buildStoreGrid(viewerId, budgetId);
    expect(grid.eligible).toBe(true);
    expect(grid.stores).toContain('Kroger');
    expect(grid.stores).toContain('Safeway');
    const row = grid.rows.find((r) => r.prod === milk);
    expect(row).toBeTruthy();
    expect(row!.byStore['Kroger']).toBe(295); // avg(290, 300)
    expect(row!.byStore['Safeway']).toBe(325); // avg(320, 330)
    expect(row!.areaMedian).toBe(310);
    // The single-purchase truffle is not a repeat product.
    expect(grid.rows.some((r) => r.prod === prod('truffle'))).toBe(false);
  });

  test('a non-eligible viewer gets store data but no area median', async () => {
    await setSharing(viewerId, false);
    const milk = prod('milk');
    await seedReceipt(viewerId, budgetId, milk, 290, '2026-03-02', 'Kroger');
    await seedReceipt(viewerId, budgetId, milk, 300, '2026-03-09', 'Kroger');
    await seedCell({
      product: milk,
      geoLevel: 'P',
      median: 310,
      state: 'ID',
      city: 'Boise',
      postal: '83702',
    });
    const grid = await buildStoreGrid(viewerId, budgetId);
    expect(grid.eligible).toBe(false);
    const row = grid.rows.find((r) => r.prod === milk);
    expect(row!.byStore['Kroger']).toBe(295);
    // Pooled data is gated: no area median for a non-contributing viewer.
    expect(row!.areaMedian).toBeNull();
  });
});
