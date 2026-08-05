/**
 * Shopping-list intelligence (shopping-list + recipes plan, section 7.2, Phase
 * 3). DB-direct against my_eb_app_dev. Covers the read-only intelligence:
 *   - above-your-norm flags (enrichShoppingListItems / resolvePrices)
 *   - cheapest single store + per-item multi-store breakdown (store-comparison)
 *   - auto-replenish from purchase cadence (replenish)
 *   - per-Item budget forecast from the product->Item mapping (M7, Step 4)
 *
 *   DATABASE_URL=postgresql://j@localhost:5432/my_eb_app_dev \
 *     bun test --preload ./test-preload.ts integration-tests/shopping-intelligence.test.ts
 */

import { describe, test, expect, beforeEach, afterEach, spyOn } from 'bun:test';
import { sql } from '../src/db/config';
import { randomUUID } from 'crypto';
import { createReceiptRepository } from '../src/repositories/receipt.repository';
import { createShoppingListRepository } from '../src/repositories/shopping-list.repository';
import { enrichShoppingListItems } from '../src/services/shopping/list-pricing.service';
import { getListStoreComparison } from '../src/services/shopping/store-comparison.service';
import { getReplenishSuggestions } from '../src/services/shopping/replenish.service';
import { computeListBudgetForecast } from '../src/services/shopping/list-forecast.service';
import type { ShoppingListItem } from '@my-eb-app/shared/schemas/budget-tracker';
import { redisService } from '../src/services/redis';

const FIREBASE_UID = (id: string) => `firebase_${id}`;
const RUN_ID = randomUUID().slice(0, 8);

let userId: string;
let budgetId: string;
const userIds: string[] = [];
const budgetIds: string[] = [];
let publishSpy: ReturnType<typeof spyOn>;

function daysAgo(n: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
}

async function makeUser(): Promise<string> {
  const id = randomUUID();
  await sql`
    INSERT INTO users (id, firebase_uid, email)
    VALUES (${id}, ${FIREBASE_UID(id)}, ${`intel-${RUN_ID}-${id.slice(0, 8)}@example.com`})
  `;
  userIds.push(id);
  return id;
}

async function makeBudget(): Promise<string> {
  const id = randomUUID();
  await sql`INSERT INTO budgets (id, name, currency) VALUES (${id}, 'Intel Test', 'USD')`;
  budgetIds.push(id);
  return id;
}

async function grant(bId: string, uId: string): Promise<void> {
  await sql`
    INSERT INTO budget_access (budget_id, shared_with_user_id, shared_with_email, permission, accepted_at)
    VALUES (${bId}, ${uId}, ${`intel-${uId}@example.com`}, 'owner', NOW())
  `;
}

interface SeedLine {
  prod: string;
  unit?: string;
  price: number;
}

/** Seed one completed receipt (a store + date) with priced product lines. */
async function seedReceipt(
  store: string,
  date: string,
  lines: SeedLine[],
): Promise<void> {
  const repo = createReceiptRepository({ firebaseUid: FIREBASE_UID(userId) });
  const r = await repo.create(userId, budgetId, {
    createdBy: userId,
    pst: 'C',
    mer: store,
    merN: store.toUpperCase(),
    country: 'US',
    dt: date,
    tot: lines.reduce((s, l) => s + l.price, 0) || 100,
    fp: `fp-${randomUUID().slice(0, 8)}`,
  });
  await repo.insertLineItems(
    userId,
    budgetId,
    r!.id,
    lines.map((l, i) => ({
      line: i + 1,
      raw: l.prod.toUpperCase(),
      nm: l.prod,
      prod: l.prod,
      unit: l.unit ?? 'ea',
      unitPrice: l.price,
      tot: l.price,
    })),
  );
}

function listItem(prod: string, unit = 'ea'): ShoppingListItem {
  return {
    id: randomUUID(),
    listId: 'l',
    bgt: budgetId,
    taxonomyVer: 1,
    nm: prod,
    prod,
    qty: 1,
    unit,
    chk: false,
    sort: 0,
    cre: new Date(),
    upd: new Date(),
    ver: 1,
  } as ShoppingListItem;
}

beforeEach(async () => {
  publishSpy = spyOn(redisService, 'publish').mockImplementation(
    () => Promise.resolve() as Promise<never>,
  );
  userId = await makeUser();
  budgetId = await makeBudget();
  await grant(budgetId, userId);
});

afterEach(async () => {
  publishSpy.mockRestore();
  if (budgetIds.length)
    await sql`DELETE FROM budgets WHERE id = ANY(${budgetIds}::uuid[])`;
  if (userIds.length)
    await sql`DELETE FROM users WHERE id = ANY(${userIds}::uuid[])`;
  userIds.length = 0;
  budgetIds.length = 0;
});

describe('above-your-norm flag', () => {
  test('flags a product whose latest price is clearly above its median, not a stable one', async () => {
    // milk: three buys at 300 then a recent buy at 400 (>15% over the 300 median).
    await seedReceipt('Kroger', daysAgo(40), [
      { prod: 'milk', unit: 'gal', price: 300 },
    ]);
    await seedReceipt('Kroger', daysAgo(30), [
      { prod: 'milk', unit: 'gal', price: 300 },
    ]);
    await seedReceipt('Kroger', daysAgo(20), [
      { prod: 'milk', unit: 'gal', price: 300 },
    ]);
    await seedReceipt('Kroger', daysAgo(3), [
      { prod: 'milk', unit: 'gal', price: 400 },
    ]);
    // eggs: stable price, enough history -> not above norm.
    for (const d of [40, 30, 20, 3])
      await seedReceipt('Kroger', daysAgo(d), [{ prod: 'eggs', price: 250 }]);

    const { items } = await enrichShoppingListItems(
      [listItem('milk', 'gal'), listItem('eggs')],
      { pgUserId: userId, budgetId },
    );
    const milk = items.find((i) => i.prod === 'milk')!;
    const eggs = items.find((i) => i.prod === 'eggs')!;
    expect(milk.estSource).toBe('personal');
    expect(milk.aboveNorm).toBe(true);
    expect(eggs.aboveNorm).toBeUndefined();
  });

  test('does not flag with too little history (no norm yet)', async () => {
    await seedReceipt('Kroger', daysAgo(20), [{ prod: 'butter', price: 300 }]);
    await seedReceipt('Kroger', daysAgo(3), [{ prod: 'butter', price: 500 }]);
    const { items } = await enrichShoppingListItems([listItem('butter')], {
      pgUserId: userId,
      budgetId,
    });
    expect(items[0].aboveNorm).toBeUndefined(); // only 2 buys < the 3 minimum
  });
});

describe('store comparison (cheapest single store + per-item split)', () => {
  test('reads per-store history and picks the cheapest store + per-item split', async () => {
    // Two purchases per store per product: a store prices a product only once
    // it has bought it REPORT_STORE_MIN_PURCHASES times, which is what the
    // 'a single purchase at a store does not make it a price source' test
    // below pins. This test seeded one each and so read as `sparse` (D-032).
    // The repeated price keeps each median where it was.
    await seedReceipt('Kroger', daysAgo(10), [
      { prod: 'milk', price: 300 },
      { prod: 'eggs', price: 250 },
    ]);
    await seedReceipt('Kroger', daysAgo(9), [
      { prod: 'milk', price: 300 },
      { prod: 'eggs', price: 250 },
    ]);
    await seedReceipt('Aldi', daysAgo(8), [
      { prod: 'milk', price: 280 },
      { prod: 'eggs', price: 300 },
    ]);
    await seedReceipt('Aldi', daysAgo(7), [
      { prod: 'milk', price: 280 },
      { prod: 'eggs', price: 300 },
    ]);

    const r = await getListStoreComparison(userId, budgetId, [
      { prod: 'milk', qty: 1 },
      { prod: 'eggs', qty: 1 },
    ]);
    expect(r.state).toBe('ready');
    expect(r.pricedCount).toBe(2);
    // milk cheapest at Aldi (280), eggs cheapest at Kroger (250) -> split 530.
    expect(r.splitTotal).toBe(530);
    expect(r.perItem.find((p) => p.prod === 'milk')!.store).toBe('Aldi');
    expect(r.perItem.find((p) => p.prod === 'eggs')!.store).toBe('Kroger');
    // One stop: Kroger 550 vs Aldi 580 -> Kroger; save 20 by splitting.
    expect(r.cheapestStore).toBe('Kroger');
    expect(r.cheapestStoreTotal).toBe(550);
    expect(r.savedBySplitting).toBe(20);
  });

  test('prices the basket at list quantities', async () => {
    await seedReceipt('Kroger', daysAgo(10), [{ prod: 'milk', price: 300 }]);
    await seedReceipt('Kroger', daysAgo(9), [{ prod: 'milk', price: 300 }]);
    await seedReceipt('Aldi', daysAgo(8), [{ prod: 'milk', price: 280 }]);
    await seedReceipt('Aldi', daysAgo(7), [{ prod: 'milk', price: 280 }]);

    const r = await getListStoreComparison(userId, budgetId, [
      { prod: 'milk', qty: 3 },
    ]);
    expect(r.perItem[0].qty).toBe(3);
    expect(r.perItem[0].price).toBe(280);
    expect(r.perItem[0].lineTotal).toBe(840);
    expect(r.splitTotal).toBe(840);
  });

  test('a single purchase at a store does not make it a price source', async () => {
    await seedReceipt('Kroger', daysAgo(10), [{ prod: 'milk', price: 300 }]);
    await seedReceipt('Kroger', daysAgo(9), [{ prod: 'milk', price: 300 }]);
    await seedReceipt('Aldi', daysAgo(8), [{ prod: 'milk', price: 100 }]);

    const r = await getListStoreComparison(userId, budgetId, [
      { prod: 'milk', qty: 1 },
    ]);
    // Aldi's lone shop is ignored, so there is no second store to compare.
    expect(r.state).toBe('sparse');
    expect(r.perItem[0].store).toBe('Kroger');
    expect(r.savedBySplitting).toBe(0);
  });
});

describe('auto-replenish from purchase cadence', () => {
  test('flags an overdue product and excludes what is already on the list', async () => {
    // bread bought every ~7 days, last 14 days ago -> overdue.
    for (const d of [28, 21, 14])
      await seedReceipt('Kroger', daysAgo(d), [{ prod: 'bread', price: 350 }]);

    const before = await getReplenishSuggestions(userId, budgetId);
    const bread = before.items.find((i) => i.prod === 'bread');
    expect(before.state).toBe('ready');
    expect(bread).toBeDefined();
    expect(bread!.cadenceDays).toBe(7);
    expect(bread!.daysSince).toBeGreaterThanOrEqual(14);
    expect(bread!.overdueDays).toBeGreaterThan(0);

    // Put bread on a list -> replenish excludes it (never duplicates the list).
    const listRepo = createShoppingListRepository({
      firebaseUid: FIREBASE_UID(userId),
    });
    const list = await listRepo.createList(userId, budgetId, {
      nm: 'Groceries',
    });
    await listRepo.addItem(userId, budgetId, list!.id, {
      nm: 'Bread',
      prod: 'bread',
    });

    const after = await getReplenishSuggestions(userId, budgetId, list!.id);
    expect(after.items.find((i) => i.prod === 'bread')).toBeUndefined();
  });

  test('a one-off purchase has no cadence and is never flagged', async () => {
    await seedReceipt('Kroger', daysAgo(10), [{ prod: 'cake', price: 999 }]);
    const r = await getReplenishSuggestions(userId, budgetId);
    expect(r.items.find((i) => i.prod === 'cake')).toBeUndefined();
  });
});

describe('per-Item budget forecast from the product->Item mapping (M7)', () => {
  async function seedAccount(): Promise<string> {
    const id = randomUUID();
    await sql`INSERT INTO accounts (id, budget_id, name) VALUES (${id}, ${budgetId}, 'Checking')`;
    return id;
  }

  /** Seed a category + Item (with a schedule, so it hydrates) and return its id. */
  async function seedItem(
    accountId: string,
    categoryName: string,
    itemName: string,
    track: boolean,
  ): Promise<string> {
    const categoryId = randomUUID();
    const itemId = randomUUID();
    await sql`INSERT INTO categories (id, budget_id, type, name) VALUES (${categoryId}, ${budgetId}, 'E', ${categoryName})`;
    await sql`
      INSERT INTO flows (id, budget_id, account_id, category_id, name, spans_period)
      VALUES (${itemId}, ${budgetId}, ${accountId}, ${categoryId}, ${itemName}, ${track})
    `;
    await sql`
      INSERT INTO schedules (flow_id, amount, is_repeating, is_weekly, interval_every, start_date)
      VALUES (${itemId}, 2000, true, true, 1, ${daysAgo(60)})
    `;
    return itemId;
  }

  /** Remember a product->Item rule (the M2 mapping the forecast reads). */
  async function map(prod: string, itemId: string): Promise<void> {
    await sql`
      INSERT INTO product_budget_mappings
        (budget_id, product_canonical, taxonomy_version, flow_id, created_by_user_id, source)
      VALUES (${budgetId}, ${prod}, 1, ${itemId}, ${userId}, 'M')
    `;
  }

  test('sums each mapped Item draw, flags tracking, counts unmapped + unpriced', async () => {
    const accountId = await seedAccount();
    const groceriesItem = await seedItem(
      accountId,
      'Groceries',
      'Weekly groceries',
      true, // tracks actuals -> its draw will post from the receipt (M5)
    );
    const homeItem = await seedItem(
      accountId,
      'Home',
      'Home supplies',
      false, // non-tracking -> forecast/info only (M6)
    );

    // Personal price history so the list prices: milk 300, eggs 250, nails 500.
    await seedReceipt('Kroger', daysAgo(10), [
      { prod: 'milk', price: 300 },
      { prod: 'eggs', price: 250 },
      { prod: 'nails', price: 500 },
    ]);

    await map('milk', groceriesItem);
    await map('eggs', groceriesItem);
    await map('soap', groceriesItem); // mapped but no price -> unpriced (no draw)
    await map('nails', homeItem);
    // 'candy' is intentionally left unmapped (has a canonical, no rule).

    const listRepo = createShoppingListRepository({
      firebaseUid: FIREBASE_UID(userId),
    });
    const list = await listRepo.createList(userId, budgetId, {
      nm: 'Shop run',
    });
    const add = (nm: string, prod: string, qty: number) =>
      listRepo.addItem(userId, budgetId, list!.id, { nm, prod, qty });
    await add('Milk', 'milk', 2);
    await add('Eggs', 'eggs', 1);
    await add('Nails', 'nails', 1);
    await add('Soap', 'soap', 1);
    await add('Candy', 'candy', 1);

    const f = await computeListBudgetForecast({
      pgUserId: userId,
      budgetId,
      listId: list!.id,
    });

    expect(f.state).toBe('ready');
    expect(f.cur).toBe('USD');
    expect(f.total).toBe(1350); // groceries 850 + home 500
    expect(f.flows.map((i) => i.flowId)).toEqual([groceriesItem, homeItem]); // draw desc

    const groceries = f.flows.find((i) => i.flowId === groceriesItem)!;
    expect(groceries.draw).toBe(850); // milk 2*300 + eggs 1*250 (soap is unpriced)
    expect(groceries.typ).toBe('E');

    const home = f.flows.find((i) => i.flowId === homeItem)!;
    expect(home.draw).toBe(500); // nails 1*500

    expect(f.mappedCount).toBe(4); // milk, eggs, soap, nails
    expect(f.unmappedCount).toBe(1); // candy (canonical, no rule)
    expect(f.unpricedCount).toBe(1); // soap (mapped, no price)
  });

  test('RLS: another user cannot read this budget forecast', async () => {
    const accountId = await seedAccount();
    const item = await seedItem(accountId, 'Groceries', 'Weekly', true);
    await seedReceipt('Kroger', daysAgo(10), [{ prod: 'milk', price: 300 }]);
    await map('milk', item);
    const listRepo = createShoppingListRepository({
      firebaseUid: FIREBASE_UID(userId),
    });
    const list = await listRepo.createList(userId, budgetId, {
      nm: 'Shop run',
    });
    await listRepo.addItem(userId, budgetId, list!.id, {
      nm: 'Milk',
      prod: 'milk',
      qty: 1,
    });

    const intruder = await makeUser(); // no budget_access grant
    const f = await computeListBudgetForecast({
      pgUserId: intruder,
      budgetId,
      listId: list!.id,
    });
    // No access -> the list reads as empty (RLS denies every leg), never another
    // user's spend.
    expect(f.state).toBe('empty');
    expect(f.total).toBe(0);
    expect(f.flows).toEqual([]);
  });

  test('a list with no mapped + priced products returns state empty', async () => {
    const listRepo = createShoppingListRepository({
      firebaseUid: FIREBASE_UID(userId),
    });
    const list = await listRepo.createList(userId, budgetId, {
      nm: 'Empty run',
    });
    await listRepo.addItem(userId, budgetId, list!.id, {
      nm: 'Mystery',
      prod: 'mystery',
    });
    const f = await computeListBudgetForecast({
      pgUserId: userId,
      budgetId,
      listId: list!.id,
    });
    expect(f.state).toBe('empty');
    expect(f.total).toBe(0);
    expect(f.flows).toEqual([]);
    expect(f.unmappedCount).toBe(1);
  });
});
