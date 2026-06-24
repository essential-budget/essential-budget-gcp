/**
 * Phase 2 read surfaces: list-detail price enrichment + add-item autocomplete
 * (shopping-list + recipes plan, sections 7.1, 7.2; cold-start doc sections 2, 3).
 *
 * Proves the route-facing read model, not just the primitive:
 *   - enrichShoppingListItems zips per-item estimates back onto the stored items
 *     by index, totals only what it could price, and counts the rest as
 *     unpriced (the cold-start "$X, N items not yet priced" basket); an empty
 *     list yields a zeroed USD basket, never a fabricated total over no items;
 *   - autocomplete blends purchase history (frequency-ranked, carrying the
 *     receipt's aisle hint + typical unit) with the taxonomy so the bar still
 *     suggests staples with zero matching receipts (cold start).
 *
 * DB-direct (real Postgres), matching the other shopping integration tests.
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
import { createShoppingListRepository } from '../src/repositories/shopping-list.repository';
import { enrichShoppingListItems } from '../src/services/shopping/list-pricing.service';
import { getAddItemSuggestions } from '../src/services/shopping/autocomplete.service';
import { redisService } from '../src/services/redis';

const FIREBASE_UID = (id: string) => `firebase_${id}`;
const RUN_ID = randomUUID().slice(0, 8);

let ownerId: string;
let budgetId: string;
let publishSpy: ReturnType<typeof spyOn>;

const rcptRepo = () =>
  createReceiptRepository({ firebaseUid: FIREBASE_UID(ownerId) });
const listRepo = () =>
  createShoppingListRepository({ firebaseUid: FIREBASE_UID(ownerId) });

async function makeUser(label: string): Promise<string> {
  const id = randomUUID();
  await sql`
    INSERT INTO users (id, firebase_uid, email)
    VALUES (${id}, ${FIREBASE_UID(id)}, ${`sl-detail-${label}-${RUN_ID}@example.com`})
  `;
  return id;
}

/** Seed a completed receipt with one fully-populated grocery line. */
async function seedLine(opts: {
  prod: string;
  nm: string;
  unit: string;
  unitPrice: number;
  catHint?: string;
  brand?: string;
  date: string;
}): Promise<void> {
  const r = await rcptRepo().create(ownerId, budgetId, {
    createdBy: ownerId,
    pst: 'C',
    mer: 'Kroger',
    merN: 'KROGER',
    dt: opts.date,
    tot: opts.unitPrice,
    fp: `fp-${randomUUID().slice(0, 8)}`,
  });
  await rcptRepo().insertLineItems(ownerId, budgetId, r!.id, [
    {
      line: 1,
      raw: opts.nm.toUpperCase(),
      nm: opts.nm,
      prod: opts.prod,
      unit: opts.unit,
      unitPrice: opts.unitPrice,
      tot: opts.unitPrice,
      taxonomyVer: 1,
      ...(opts.catHint && { catHint: opts.catHint }),
      ...(opts.brand && { brand: opts.brand }),
    },
  ]);
}

beforeAll(async () => {
  ownerId = await makeUser('owner');
  budgetId = randomUUID();
  await sql`INSERT INTO budgets (id, name, currency) VALUES (${budgetId}, 'SL Detail', 'USD')`;
  await sql`
    INSERT INTO budget_access (budget_id, shared_with_user_id, shared_with_email, permission, accepted_at)
    VALUES (${budgetId}, ${ownerId}, ${`sl-detail-owner-${RUN_ID}@example.com`}, 'owner', NOW())
  `;
  // Milk bought three times by the gallon, with an aisle hint - so it both
  // prices personally and ranks first in autocomplete.
  await seedLine({
    prod: 'milk',
    nm: 'milk',
    unit: 'gal',
    unitPrice: 340,
    catHint: 'Dairy & eggs',
    brand: 'Kroger',
    date: '2026-03-01',
  });
  await seedLine({
    prod: 'milk',
    nm: 'milk',
    unit: 'gal',
    unitPrice: 360,
    catHint: 'Dairy & eggs',
    brand: 'Kroger',
    date: '2026-03-08',
  });
  await seedLine({
    prod: 'milk',
    nm: 'milk',
    unit: 'gal',
    unitPrice: 350,
    catHint: 'Dairy & eggs',
    brand: 'Kroger',
    date: '2026-03-15',
  });
});

afterAll(async () => {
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

describe('enrichShoppingListItems (read-model pricing)', () => {
  test('empty list yields a zeroed USD basket, never a fabricated total', async () => {
    const { items, basket } = await enrichShoppingListItems([], {
      pgUserId: ownerId,
      budgetId,
    });
    expect(items).toHaveLength(0);
    expect(basket).toEqual({
      total: 0,
      pricedCount: 0,
      unpricedCount: 0,
      cur: 'USD',
    });
  });

  test('prices personal + manual items, counts the rest unpriced, aligns by index', async () => {
    const list = await listRepo().createList(ownerId, budgetId, {
      nm: 'Detail list',
    });
    // 1: milk x2 -> personal 350/gal -> 700. 2: saffron -> no data, unpriced.
    // 3: fancy water with a manual price -> 250.
    await listRepo().addItem(ownerId, budgetId, list!.id, {
      nm: 'milk',
      qty: 2,
      unit: 'gal',
    });
    await listRepo().addItem(ownerId, budgetId, list!.id, {
      nm: 'saffron',
      qty: 1,
    });
    await listRepo().addItem(ownerId, budgetId, list!.id, {
      nm: 'fancy water',
      qty: 1,
      manPrice: 250,
    });

    const stored = await listRepo().getItems(ownerId, budgetId, list!.id);
    const { items, basket } = await enrichShoppingListItems(stored, {
      pgUserId: ownerId,
      budgetId,
    });

    const milk = items.find((i) => i.nm === 'milk')!;
    const saffron = items.find((i) => i.nm === 'saffron')!;
    const water = items.find((i) => i.nm === 'fancy water')!;

    expect(milk.estSource).toBe('personal');
    expect(milk.estUnitPrice).toBe(350);
    expect(milk.lineTotal).toBe(700);

    expect(saffron.estSource).toBe('none');
    expect(saffron.lineTotal).toBeUndefined();

    expect(water.estSource).toBe('manual');
    expect(water.lineTotal).toBe(250);

    expect(basket).toEqual({
      total: 950,
      pricedCount: 2,
      unpricedCount: 1,
      cur: 'USD',
    });
  });
});

describe('getAddItemSuggestions (purchase history only)', () => {
  test('suggests a bought product, carrying its aisle hint + typical unit', async () => {
    const suggestions = await getAddItemSuggestions(ownerId, budgetId, 'mi');
    const milk = suggestions.find((s) => s.prod === 'milk');
    expect(milk).toBeDefined();
    expect(milk!.freq).toBe(3);
    expect(milk!.catHint).toBe('Dairy & eggs');
    expect(milk!.unit).toBe('gal');
    expect(milk!.brand).toBe('Kroger');
    expect(suggestions[0].prod).toBe('milk');
  });

  test('does NOT volunteer a never-bought product (lists are not always groceries)', async () => {
    // 'eggs' is in the grocery taxonomy but was never purchased - it must not
    // be suggested, or a hardware-store list would fill with groceries.
    const suggestions = await getAddItemSuggestions(ownerId, budgetId, 'egg');
    expect(suggestions.find((s) => s.prod === 'eggs')).toBeUndefined();
    expect(suggestions).toHaveLength(0);
  });

  test('a non-matching query returns nothing rather than guessing', async () => {
    const suggestions = await getAddItemSuggestions(
      ownerId,
      budgetId,
      'zzzznotathing',
    );
    expect(suggestions).toHaveLength(0);
  });
});
