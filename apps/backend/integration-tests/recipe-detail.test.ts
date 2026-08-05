/**
 * Recipe detail read model: "cost to make" priced over real receipt history in
 * the holder's context (shopping-list + recipes plan, sections 7.1, 7.3; D8/D13).
 *
 * Proves the route-facing recipe read model end-to-end against Postgres, not just
 * the primitive:
 *   - enrichRecipeIngredients prices each stored ingredient in COOKING mode from
 *     the holder's own purchase history, converting within-dimension exactly
 *     (2 qt of milk priced per gallon -> half a gallon), bridging cross-
 *     dimension through the product's density where there is one (1 cup of
 *     flour priced per pound -> the cup, still labelled `approx`), and leaving
 *     a never-bought ingredient unpriced;
 *   - the "cost to make" sums only what it could price, counts the approximate
 *     and unpriced separately, and divides per serving (D13);
 *   - an ingredient-less recipe yields a zeroed USD cost (cold start), never a
 *     fabricated total.
 *
 * DB-direct (real Postgres), matching shopping-list-detail / recipe-rls.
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
import { createRecipeRepository } from '../src/repositories/recipe.repository';
import { enrichRecipeIngredients } from '../src/services/shopping/recipe-pricing.service';
import { redisService } from '../src/services/redis';

const FIREBASE_UID = (id: string) => `firebase_${id}`;
const RUN_ID = randomUUID().slice(0, 8);

let ownerId: string;
let budgetId: string;
let publishSpy: ReturnType<typeof spyOn>;

const rcptRepo = () =>
  createReceiptRepository({ firebaseUid: FIREBASE_UID(ownerId) });
const recipeRepo = () =>
  createRecipeRepository({ firebaseUid: FIREBASE_UID(ownerId) });

async function makeUser(label: string): Promise<string> {
  const id = randomUUID();
  await sql`
    INSERT INTO users (id, firebase_uid, email)
    VALUES (${id}, ${FIREBASE_UID(id)}, ${`recipe-detail-${label}-${RUN_ID}@example.com`})
  `;
  return id;
}

/** Seed a completed receipt with one fully-populated grocery line. */
async function seedLine(opts: {
  prod: string;
  nm: string;
  unit: string;
  unitPrice: number;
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
    },
  ]);
}

beforeAll(async () => {
  ownerId = await makeUser('owner');
  budgetId = randomUUID();
  await sql`INSERT INTO budgets (id, name, currency) VALUES (${budgetId}, 'Recipe Detail', 'USD')`;
  await sql`
    INSERT INTO budget_access (budget_id, shared_with_user_id, shared_with_email, permission, accepted_at)
    VALUES (${budgetId}, ${ownerId}, ${`recipe-detail-owner-${RUN_ID}@example.com`}, 'owner', NOW())
  `;
  // Milk bought three times by the gallon (median 350/gal); flour three times by
  // the pound (median 200/lb). These establish the holder's personal prices.
  await seedLine({
    prod: 'milk',
    nm: 'milk',
    unit: 'gal',
    unitPrice: 340,
    date: '2026-03-01',
  });
  await seedLine({
    prod: 'milk',
    nm: 'milk',
    unit: 'gal',
    unitPrice: 360,
    date: '2026-03-08',
  });
  await seedLine({
    prod: 'milk',
    nm: 'milk',
    unit: 'gal',
    unitPrice: 350,
    date: '2026-03-15',
  });
  await seedLine({
    prod: 'flour',
    nm: 'flour',
    unit: 'lb',
    unitPrice: 200,
    date: '2026-03-02',
  });
  await seedLine({
    prod: 'flour',
    nm: 'flour',
    unit: 'lb',
    unitPrice: 200,
    date: '2026-03-09',
  });
  await seedLine({
    prod: 'flour',
    nm: 'flour',
    unit: 'lb',
    unitPrice: 200,
    date: '2026-03-16',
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

describe('enrichRecipeIngredients (recipe cost read model)', () => {
  test('empty recipe yields a zeroed USD cost, never a fabricated total', async () => {
    const recipe = await recipeRepo().createRecipe(ownerId, budgetId, {
      title: 'Empty',
      serv: 4,
    });
    const { ingredients, cost } = await enrichRecipeIngredients(recipe!, [], {
      pgUserId: ownerId,
      budgetId,
    });
    expect(ingredients).toHaveLength(0);
    expect(cost).toEqual({
      total: 0,
      pricedCount: 0,
      unpricedCount: 0,
      approxCount: 0,
      perServing: 0, // 0 / 4 servings
      cur: 'USD',
    });
  });

  test('prices within + cross dimension, leaves a never-bought item unpriced, divides per serving', async () => {
    const recipe = await recipeRepo().createRecipe(ownerId, budgetId, {
      title: 'Pancakes',
      serv: 5,
    });
    await recipeRepo().replaceIngredients(ownerId, budgetId, recipe!.id, [
      { nm: 'milk', prod: 'milk', qty: 2, unit: 'qt' }, // within-dim: 2qt = 0.5gal -> 175
      { nm: 'flour', prod: 'flour', qty: 1, unit: 'cup' }, // cross-dim: bridged by density -> approx 55
      { nm: 'saffron', qty: 1 }, // never bought -> unpriced
    ]);

    const stored = await recipeRepo().getIngredients(
      ownerId,
      budgetId,
      recipe!.id,
    );
    const { ingredients, cost } = await enrichRecipeIngredients(
      recipe!,
      stored,
      { pgUserId: ownerId, budgetId },
    );

    const milk = ingredients.find((i) => i.nm === 'milk')!;
    const flour = ingredients.find((i) => i.nm === 'flour')!;
    const saffron = ingredients.find((i) => i.nm === 'saffron')!;

    // Within-dimension exact conversion (2 qt of a per-gallon price).
    expect(milk.estSource).toBe('personal');
    expect(milk.estUnitPrice).toBe(350);
    expect(milk.lineTotal).toBe(175);
    expect(milk.approx).toBeUndefined();

    // Cross-dimension (volume vs weight) bridged by the product's density
    // (density plan D.2): 1 cup of flour is ~125 g = ~0.275 lb of a $2.00/lb
    // price, so the line costs the cup rather than the whole pound. The
    // `approx` flag stays set, because packing varies (locked decision 4).
    expect(flour.estSource).toBe('personal');
    expect(flour.lineTotal).toBe(55);
    expect(flour.approx).toBe(true);

    // Never bought -> unpriced, but still present.
    expect(saffron.estSource).toBe('none');
    expect(saffron.lineTotal).toBeUndefined();

    expect(cost).toEqual({
      total: 230, // 175 + 55
      pricedCount: 1, // milk (confident)
      approxCount: 1, // flour (density-bridged, still approximate)
      unpricedCount: 1, // saffron
      perServing: 46, // 230 / 5
      cur: 'USD',
    });
  });
});
