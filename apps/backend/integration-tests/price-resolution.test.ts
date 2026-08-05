/**
 * Price resolution tests (shopping-list + recipes plan, sections 5.1, 7.1).
 *
 * Proves the resolvePrices spine end to end against real receipt data:
 *   - the unit-aware price-history service picks the product's dominant purchase
 *     unit and its median (D13), not a blend across units;
 *   - matching is scoped to the current taxonomy_version, so a future taxonomy
 *     bump can never silently mis-price stored items (plan section 5.1);
 *   - the fallback chain priority holds: explicit manual price > personal
 *     history > community median (geo-fallback) > unpriced.
 *
 * DB-direct (real Postgres). Receipts are seeded through the receipt repo so all
 * the eligibility columns (parse_status, needs_review, fingerprint) are real.
 */

import {
  describe,
  test,
  expect,
  beforeAll,
  afterAll,
  beforeEach,
  afterEach,
  spyOn,
} from 'bun:test';
import { sql } from '../src/db/config';
import { randomUUID } from 'crypto';
import { createReceiptRepository } from '../src/repositories/receipt.repository';
import { getProductPriceHistory } from '../src/services/shopping/price-history.service';
import { resolvePrices } from '../src/services/shopping/item-set.service';
import { redisService } from '../src/services/redis';

const FIREBASE_UID = (id: string) => `firebase_${id}`;
const RUN_ID = randomUUID().slice(0, 8);
const TEST_WEEK = '2099-01-05'; // marker so community rollup cleanup never touches real rows

let ownerId: string;
let budgetId: string;
let publishSpy: ReturnType<typeof spyOn>;

const rcptRepo = (uid: string) =>
  createReceiptRepository({ firebaseUid: FIREBASE_UID(uid) });

async function makeUser(label: string): Promise<string> {
  const id = randomUUID();
  await sql`
    INSERT INTO users (id, firebase_uid, email)
    VALUES (${id}, ${FIREBASE_UID(id)}, ${`price-${label}-${RUN_ID}@example.com`})
  `;
  return id;
}

/** Seed a completed receipt with one line. created now, so it is "recent + legit". */
async function seedReceipt(
  product: string,
  unitPrice: number,
  unit: string,
  receiptDate: string,
  taxonomyVer = 1,
): Promise<void> {
  const r = await rcptRepo(ownerId).create(ownerId, budgetId, {
    createdBy: ownerId,
    pst: 'C',
    mer: 'Kroger',
    merN: 'KROGER',
    // Placeable: getCommunityAccess mirrors the contribution job and requires
    // store_country IS NOT NULL (PR #510); without it the geo-fallback test's
    // "recent legit receipt" gate fails and the community path is never taken.
    country: 'US',
    dt: receiptDate,
    tot: unitPrice,
    fp: `fp-${randomUUID().slice(0, 8)}`,
  });
  await rcptRepo(ownerId).insertLineItems(ownerId, budgetId, r!.id, [
    {
      line: 1,
      raw: product.toUpperCase(),
      nm: product,
      prod: product,
      unit,
      unitPrice,
      tot: unitPrice,
      taxonomyVer,
    },
  ]);
}

beforeAll(async () => {
  ownerId = await makeUser('owner');
  budgetId = randomUUID();
  await sql`INSERT INTO budgets (id, name, currency) VALUES (${budgetId}, 'Price Res', 'USD')`;
  await sql`
    INSERT INTO budget_access (budget_id, shared_with_user_id, shared_with_email, permission, accepted_at)
    VALUES (${budgetId}, ${ownerId}, ${`price-owner-${RUN_ID}@example.com`}, 'owner', NOW())
  `;

  // Milk bought mostly by the gallon (340/350/360) plus once by the ounce.
  await seedReceipt('milk', 340, 'gal', '2026-03-01');
  await seedReceipt('milk', 360, 'gal', '2026-03-08');
  await seedReceipt('milk', 350, 'gal', '2026-03-15');
  await seedReceipt('milk', 50, 'oz', '2026-03-16');
  // A milk line under a FUTURE taxonomy version, wildly mispriced - must be ignored at v1.
  await seedReceipt('milk', 9999, 'gal', '2026-03-20', 2);
});

afterAll(async () => {
  await sql`DELETE FROM community_price_rollups WHERE week = ${TEST_WEEK}`;
  await sql`DELETE FROM receipt_share_settings WHERE user_id = ${ownerId}::uuid`;
  await sql`DELETE FROM budgets WHERE id = ${budgetId}`;
  await sql`DELETE FROM users WHERE id = ${ownerId}`;
});

beforeEach(() => {
  publishSpy = spyOn(redisService, 'publish').mockImplementation(
    () => Promise.resolve() as Promise<never>,
  );
});
afterEach(() => {
  publishSpy.mockRestore();
});

describe('getProductPriceHistory (unit-aware, taxonomy-scoped)', () => {
  test('picks the dominant purchase unit and its median', async () => {
    const map = await getProductPriceHistory(ownerId, budgetId, ['milk'], sql);
    const milk = map.get('milk');
    expect(milk).toBeDefined();
    expect(milk!.unit).toBe('gal'); // dominant (3 of 4 v1 buys), not blended with oz
    expect(milk!.medianPrice).toBe(350); // median of 340/350/360
    expect(milk!.unitCount).toBe(3);
    expect(milk!.totalCount).toBe(4); // gal + oz, but NOT the v2 row
  });

  test('matches only within the requested taxonomy_version', async () => {
    const v1 = await getProductPriceHistory(
      ownerId,
      budgetId,
      ['milk'],
      sql,
      1,
    );
    expect(v1.get('milk')!.medianPrice).toBe(350); // the 9999 v2 row excluded

    const v2 = await getProductPriceHistory(
      ownerId,
      budgetId,
      ['milk'],
      sql,
      2,
    );
    expect(v2.get('milk')!.medianPrice).toBe(9999); // only the v2 row
    expect(v2.get('milk')!.totalCount).toBe(1);
  });

  test('unknown products are simply absent', async () => {
    const map = await getProductPriceHistory(
      ownerId,
      budgetId,
      ['saffron'],
      sql,
    );
    expect(map.has('saffron')).toBe(false);
  });
});

describe('resolvePrices fallback priority (plan section 7.1)', () => {
  test('explicit manual price wins over personal history', async () => {
    const { prices } = await resolvePrices(
      [{ prod: 'milk', qty: 1, unit: 'gal', manualUnitPrice: 500 }],
      { pgUserId: ownerId, budgetId, sql },
      'purchase',
    );
    expect(prices[0].estSource).toBe('manual');
    expect(prices[0].estUnitPrice).toBe(500);
    expect(prices[0].lineTotal).toBe(500);
  });

  test('personal history is used when no manual price', async () => {
    const { prices } = await resolvePrices(
      [{ prod: 'milk', qty: 2, unit: 'gal' }],
      { pgUserId: ownerId, budgetId, sql },
      'purchase',
    );
    expect(prices[0].estSource).toBe('personal');
    expect(prices[0].estUnitPrice).toBe(350);
    expect(prices[0].lineTotal).toBe(700); // 2 gallons
  });

  test('a product with no data and no community access is unpriced', async () => {
    const { prices } = await resolvePrices(
      [{ prod: 'tea', qty: 1 }],
      { pgUserId: ownerId, budgetId, sql },
      'purchase',
    );
    expect(prices[0].estSource).toBe('none');
    expect(prices[0].lineTotal).toBeUndefined();
  });
});

describe('resolvePrices community geo-fallback (plan section 7.1 step 3)', () => {
  test('falls back to the community median at the finest published level', async () => {
    // Gate: sharing on + a recent legit receipt (the milk receipts above) + an area.
    await sql`
      INSERT INTO receipt_share_settings (user_id, enabled, decided_at, enabled_at, consent_version,
        area_country, area_state, area_city, area_postal)
      VALUES (${ownerId}, true, now(), now(), 1, 'US', 'ID', 'Boise', '83702')
      ON CONFLICT (user_id) DO UPDATE SET enabled = true,
        area_country = 'US', area_state = 'ID', area_city = 'Boise', area_postal = '83702'
    `;
    // 'coffee' has no personal history; publish a national + a state cell.
    const cell = (
      geoLevel: string,
      state: string | null,
      median: number,
    ) => sql`
      INSERT INTO community_price_rollups
        (product_canonical, taxonomy_version, geo_level, country, state, city, postal,
         week, currency, unit, median_unit_price, p25_unit_price, p75_unit_price,
         sample_count, contributor_count)
      VALUES ('coffee', 1, ${geoLevel}, 'US', ${state}, null, null,
         ${TEST_WEEK}, 'USD', 'gal', ${median}, ${median - 20}, ${median + 20}, 25, 25)
    `;
    await cell('N', null, 700);
    await cell('S', 'ID', 600);

    const { prices } = await resolvePrices(
      [{ prod: 'coffee', qty: 1, unit: 'gal' }],
      { pgUserId: ownerId, budgetId, sql },
      'purchase',
    );
    expect(prices[0].estSource).toBe('community');
    expect(prices[0].communityLevel).toBe('S'); // finer than national
    expect(prices[0].estUnitPrice).toBe(600);
    // The price columns are numeric(12,4) since migration 108, and porsager
    // hands `numeric` back as a STRING. Without the read-path cast this was
    // "600.0000" reaching a field the shared schema declares z.number()
    // (D-026). toBe() alone catches it, but only by accident of strict
    // equality, so state the type outright.
    expect(typeof prices[0].estUnitPrice).toBe('number');
  });

  test('a fractional per-unit rate survives the read as a number', async () => {
    // Migration 108 widened these columns precisely to carry rates like
    // 2.7 cents per fluid ounce, so the read cast must be float8 and not a
    // rounding integer cast: rounding here would undo the migration.
    await sql`
      INSERT INTO community_price_rollups
        (product_canonical, taxonomy_version, geo_level, country, state, city, postal,
         week, currency, unit, median_unit_price, p25_unit_price, p75_unit_price,
         sample_count, contributor_count)
      VALUES ('olive oil', 1, 'N', 'US', null, null, null,
         ${TEST_WEEK}, 'USD', 'floz', 2.7, 2.5, 2.9, 25, 25)
    `;

    const { prices } = await resolvePrices(
      [{ prod: 'olive oil', qty: 16, unit: 'floz' }],
      { pgUserId: ownerId, budgetId, sql },
      'purchase',
    );
    expect(prices[0].estSource).toBe('community');
    expect(typeof prices[0].estUnitPrice).toBe('number');
    expect(prices[0].estUnitPrice).toBeCloseTo(2.7, 4);
    // 16 fl oz at 2.7 cents each, rounded once to integer cents.
    expect(prices[0].lineTotal).toBe(43);
  });
});
