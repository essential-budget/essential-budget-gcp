/**
 * Community prices read-path integration tests (reports rebuild).
 *
 * Repo-direct against my_eb_app_test: seeds a viewer with real receipts/line
 * items plus published community_price_rollups + community_area_density, then
 * asserts the community surface as the REPORTS consume it (the Stores &
 * Savings report and the Price History detail band).
 *
 * Proves:
 *   - the access gate (sharing + a legit receipt in 30 days) still gates all
 *     pooled data (decision 8), surfaced as `communityStatus`;
 *   - the status ladder: off -> relock -> noarea -> building (+ coarse
 *     progress) -> on;
 *   - cells match on the CANONICAL unit token only ('floz'), converted to
 *     the viewer's display unit; legacy raw-unit cells never match;
 *   - the area median can be the best price source;
 *   - the weekly band appears only with enough published weeks, at the
 *     finest level, and never for a non-eligible viewer.
 *
 *   DATABASE_URL=postgresql://localhost:5432/my_eb_app_test \
 *     bun test integration-tests/receipt-community.test.ts
 *
 * (Apply migrations 081-083 + 108 first.)
 */

import { describe, test, expect, beforeEach, afterEach } from 'bun:test';
import { sql } from '../src/db/config';
import { randomUUID } from 'crypto';
import { createReceiptRepository } from '../src/repositories/receipt.repository';
import { getCommunityAccess } from '../src/services/receipt-community.service';
import {
  buildStoresReport,
  buildPriceDetailReport,
  buildAreaReport,
  buildAreaSeries,
} from '../src/services/receipt-reports.service';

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
/** Milk rate helpers: cents per fl oz (canonical) for a per-gal price. */
const perFloz = (perGal: number) => perGal / 128;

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

/** Seed a completed 1-gal receipt scanned now (passes the 30-day gate). */
async function seedReceipt(
  uId: string,
  bId: string,
  product: string,
  priceCents: number,
  receiptDate: string,
  store = 'Kroger',
  overrides: {
    normalizedMerchant?: boolean;
    placeable?: boolean;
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
    tot: priceCents,
    fp: `fp-${randomUUID().slice(0, 8)}`,
    exempt,
  });
  await repo.insertLineItems(uId, bId, r!.id, [
    {
      line: 1,
      raw: 'MILK',
      nm: 'Milk',
      prod: product,
      qty: 1,
      unit: 'gal',
      tot: priceCents,
    },
  ]);
}

/** Publish a community rollup cell directly (canonical-unit form). */
async function seedCell(opts: {
  product: string;
  geoLevel: 'N' | 'S' | 'C' | 'P';
  /** Median rate per canonical unit (fractional cents). */
  median: number;
  unit?: string;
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
       ${opts.week ?? '2026-03-09'}, 'USD', ${opts.unit ?? 'floz'},
       ${opts.median}, ${opts.median * 0.9}, ${opts.median * 1.1},
       ${opts.contributorCount ?? 25}, ${opts.contributorCount ?? 25})
  `;
}

async function seedDensity(
  geoLevel: 'P' | 'C' | 'S' | 'N',
  count: number,
  geo: Partial<typeof AREA> = AREA,
): Promise<void> {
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
  // The Area Prices tests seed REAL taxonomy keys (the browse surface
  // filters to them); sweep those cells so the gate-ladder test starts from
  // an empty area.
  await sql`
    DELETE FROM community_price_rollups
    WHERE product_canonical IN ('milk', 'eggs') AND country = 'US'
      AND (state = 'ID' OR state IS NULL)
  `;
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
    expect(access.eligible).toBe(true);
  });

  test('sharing + a recent receipt with no store_country -> not eligible', async () => {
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
    expect(access.eligible).toBe(false);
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
    expect(access.eligible).toBe(false);
  });
});

describe('Stores report community status ladder', () => {
  test('sharing without a recent receipt -> relock, no pooled data', async () => {
    await setSharing(viewerId, true);
    const report = await buildStoresReport(viewerId, budgetId, sql);
    expect(report.communityStatus).toBe('relock');
    expect(report.communityLevel).toBeNull();
  });

  test('eligible without a set area -> noarea', async () => {
    await setSharing(viewerId, true);
    await seedReceipt(viewerId, budgetId, prod('milk'), 348, '2026-03-10');
    const report = await buildStoresReport(viewerId, budgetId, sql);
    expect(report.communityStatus).toBe('noarea');
  });

  test('eligible with an area but no published cells -> building with coarse progress', async () => {
    await setSharing(viewerId, true);
    await setArea(viewerId, AREA);
    await seedReceipt(viewerId, budgetId, prod('milk'), 348, '2026-03-10');
    await seedDensity('P', 10); // 10 of k=20 -> 50%
    const report = await buildStoresReport(viewerId, budgetId, sql);
    expect(report.communityStatus).toBe('building');
    expect(report.communityProgressPct).toBe(50);
    expect(report.rows.every((r) => r.areaMedian === null)).toBe(true);
  });

  test('published canonical cells surface as area medians in the display unit', async () => {
    await setSharing(viewerId, true);
    await setArea(viewerId, AREA);
    const milk = prod('milk');
    // Two reliable Kroger purchases at $3.40 and $3.48/gal.
    await seedReceipt(viewerId, budgetId, milk, 340, '2026-03-10');
    await seedReceipt(viewerId, budgetId, milk, 348, '2026-04-10');
    // Area median $3.00/gal, published at city level in canonical fl oz.
    await seedCell({
      product: milk,
      geoLevel: 'C',
      state: AREA.state,
      city: AREA.city,
      median: perFloz(300),
    });
    const report = await buildStoresReport(viewerId, budgetId, sql);
    expect(report.communityStatus).toBe('on');
    expect(report.communityLevel).toBe('C');
    const row = report.rows.find((r) => r.prod === milk)!;
    expect(row.areaMedian).toBeCloseTo(300, 0); // converted back to per-gal
    // The area is cheaper than the only reliable store -> best source.
    expect(row.best!.source).toBe('area');
  });

  test('legacy raw-unit cells never match the canonical read', async () => {
    await setSharing(viewerId, true);
    await setArea(viewerId, AREA);
    const milk = prod('milk');
    await seedReceipt(viewerId, budgetId, milk, 340, '2026-03-10');
    await seedReceipt(viewerId, budgetId, milk, 348, '2026-04-10');
    // A pre-108 cell keyed by the raw printed unit at a per-gal rate: if it
    // matched, the "area median" would read as $3.20 per GALLON worth of
    // fl-oz units (a 128x error).
    await seedCell({
      product: milk,
      geoLevel: 'C',
      state: AREA.state,
      city: AREA.city,
      unit: 'gal',
      median: 320,
    });
    const report = await buildStoresReport(viewerId, budgetId, sql);
    expect(report.communityStatus).toBe('building'); // nothing matched
    const row = report.rows.find((r) => r.prod === milk);
    expect(row?.areaMedian ?? null).toBeNull();
  });
});

describe('Area Prices report', () => {
  test('lists taxonomy products at the served level with change and your-price', async () => {
    await setSharing(viewerId, true);
    await setArea(viewerId, AREA);
    // The viewer buys milk (so their own typical joins the row) but NOT
    // eggs; eggs must still appear (the low-receipt browse case).
    await seedReceipt(viewerId, budgetId, 'milk', 340, '2026-03-10');
    await seedReceipt(viewerId, budgetId, 'milk', 348, '2026-04-10');
    // City-level weekly cells: milk drifting up over 4 weeks; eggs flat for
    // 2 weeks (below the change floor); a synthetic product that must be
    // FILTERED OUT of the browse surface.
    for (const [i, perGal] of [300, 305, 310, 330].entries()) {
      await seedCell({
        product: 'milk',
        geoLevel: 'C',
        state: AREA.state,
        city: AREA.city,
        median: perFloz(perGal),
        week: recentWeek(4 - i),
      });
    }
    for (const i of [2, 1]) {
      await seedCell({
        product: 'eggs',
        geoLevel: 'C',
        state: AREA.state,
        city: AREA.city,
        unit: 'ea',
        median: 30,
        week: recentWeek(i),
      });
    }
    await seedCell({
      product: prod('milk'), // synthetic run-scoped key, not in the taxonomy
      geoLevel: 'C',
      state: AREA.state,
      city: AREA.city,
      median: perFloz(300),
    });

    const report = await buildAreaReport(viewerId, budgetId, sql);
    expect(report.communityStatus).toBe('on');
    expect(report.level).toBe('C');
    expect(report.availableLevels).toContain('C');

    const milk = report.products.find((p) => p.prod === 'milk')!;
    expect(milk.name).toBe('Milk');
    expect(milk.displayUnit).toBe('gal'); // borrowed from the viewer's buys
    expect(milk.median).toBeCloseTo(330, 0); // latest week, per gallon
    expect(milk.changePct).toBeCloseTo(10, 0);
    expect(milk.yourTypical).toBeCloseTo(344, 0);

    const eggs = report.products.find((p) => p.prod === 'eggs')!;
    expect(eggs.displayUnit).toBe('each'); // class default, viewer never buys
    expect(eggs.changePct).toBeNull(); // 2 weeks < the floor
    expect(eggs.yourTypical).toBeNull();

    // Synthetic keys never reach the browse surface.
    expect(report.products.some((p) => p.prod === prod('milk'))).toBe(false);

    // The series endpoint serves the same product with the reference line.
    const series = await buildAreaSeries(viewerId, budgetId, 'milk', sql);
    expect(series).not.toBeNull();
    expect(series!.weeks).toHaveLength(4);
    expect(series!.changePct).toBeCloseTo(10, 0);
    expect(series!.yourTypical).toBeCloseTo(344, 0);
    // Non-taxonomy products 404 (null) even when cells exist.
    expect(
      await buildAreaSeries(viewerId, budgetId, prod('milk'), sql),
    ).toBeNull();
  });

  test('honors the requested level and falls back when unpublished', async () => {
    await setSharing(viewerId, true);
    await setArea(viewerId, AREA);
    await seedReceipt(viewerId, budgetId, 'milk', 340, '2026-03-10');
    await seedCell({
      product: 'milk',
      geoLevel: 'N',
      median: perFloz(320),
      week: recentWeek(1),
    });
    await seedCell({
      product: 'milk',
      geoLevel: 'S',
      state: AREA.state,
      median: perFloz(310),
      week: recentWeek(1),
    });

    const national = await buildAreaReport(viewerId, budgetId, sql, 'N');
    expect(national.level).toBe('N');
    // ZIP has nothing published: fall back to the finest available (state).
    const fallback = await buildAreaReport(viewerId, budgetId, sql, 'P');
    expect(fallback.level).toBe('S');
    expect(fallback.availableLevels).toEqual(['N', 'S']);
  });

  test('the gate ladder mirrors the stores report', async () => {
    await setSharing(viewerId, false);
    const off = await buildAreaReport(viewerId, budgetId, sql);
    expect(off.communityStatus).toBe('off');
    expect(off.products).toEqual([]);

    await setSharing(viewerId, true);
    const relock = await buildAreaReport(viewerId, budgetId, sql);
    expect(relock.communityStatus).toBe('relock');

    await seedReceipt(viewerId, budgetId, 'milk', 340, '2026-03-10');
    const noarea = await buildAreaReport(viewerId, budgetId, sql);
    expect(noarea.communityStatus).toBe('noarea');

    await setArea(viewerId, AREA);
    await seedDensity('P', 10);
    const building = await buildAreaReport(viewerId, budgetId, sql);
    expect(building.communityStatus).toBe('building');
    expect(building.communityProgressPct).toBe(50);
  });
});

describe('Price History detail community band', () => {
  test('an eligible viewer gets the weekly band at the finest level, in the display unit', async () => {
    await setSharing(viewerId, true);
    await setArea(viewerId, AREA);
    const milk = prod('milk');
    await seedReceipt(viewerId, budgetId, milk, 348, '2026-03-10');
    // Three recent weekly state-level cells around $3.00-$3.20/gal.
    for (const [i, perGal] of [300, 310, 320].entries()) {
      await seedCell({
        product: milk,
        geoLevel: 'S',
        state: AREA.state,
        median: perFloz(perGal),
        week: recentWeek(3 - i),
      });
    }
    const detail = await buildPriceDetailReport(
      viewerId,
      budgetId,
      milk,
      null,
      sql,
    );
    expect(detail!.community).not.toBeNull();
    expect(detail!.community!.level).toBe('S');
    expect(detail!.community!.weeks).toHaveLength(3);
    const medians = detail!.community!.weeks.map((w) => Math.round(w.median));
    expect(medians).toEqual([300, 310, 320]); // ascending weeks, per-gal
  });

  test('fewer than the minimum weeks -> no band', async () => {
    await setSharing(viewerId, true);
    await setArea(viewerId, AREA);
    const milk = prod('milk');
    await seedReceipt(viewerId, budgetId, milk, 348, '2026-03-10');
    await seedCell({
      product: milk,
      geoLevel: 'S',
      state: AREA.state,
      median: perFloz(300),
      week: recentWeek(1),
    });
    const detail = await buildPriceDetailReport(
      viewerId,
      budgetId,
      milk,
      null,
      sql,
    );
    expect(detail!.community).toBeNull();
  });

  test('a non-eligible viewer never gets a band', async () => {
    await setSharing(viewerId, false);
    const milk = prod('milk');
    await seedReceipt(viewerId, budgetId, milk, 348, '2026-03-10');
    for (const i of [1, 2, 3]) {
      await seedCell({
        product: milk,
        geoLevel: 'S',
        state: AREA.state,
        median: perFloz(300),
        week: recentWeek(i),
      });
    }
    const detail = await buildPriceDetailReport(
      viewerId,
      budgetId,
      milk,
      null,
      sql,
    );
    expect(detail).not.toBeNull();
    expect(detail!.community).toBeNull();
  });
});
