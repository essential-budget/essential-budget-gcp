/**
 * Materialize recipes / past receipts onto a list (D16) end-to-end against
 * Postgres (shopping-list + recipes plan, section 5; slice 4.3).
 *
 * Proves the real behavior the unit tests cannot:
 *   - add-recipes scales each recipe by servings and merges shared ingredients
 *     by canonical into one summed line;
 *   - add-receipts materializes a past receipt's PRODUCT lines only (discount
 *     lines excluded), with quantities used as-is (no scaling, D16);
 *   - the inserted rows really persist on the list (RLS-gated bulk insert).
 *
 * DB-direct (real Postgres), matching recipe-rls / recipe-detail / recipe-search.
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
import { createShoppingListRepository } from '../src/repositories/shopping-list.repository';
import { createRecipeRepository } from '../src/repositories/recipe.repository';
import { createReceiptRepository } from '../src/repositories/receipt.repository';
import {
  recipeIngredientsToGroup,
  receiptLinesToGroup,
} from '../src/services/shopping/materialize.service';
import { redisService } from '../src/services/redis';

const FIREBASE_UID = (id: string) => `firebase_${id}`;
const RUN_ID = randomUUID().slice(0, 8);

let ownerId: string;
let budgetId: string;
let publishSpy: ReturnType<typeof spyOn>;

const listRepo = () =>
  createShoppingListRepository({ firebaseUid: FIREBASE_UID(ownerId) });
const recipeRepo = () =>
  createRecipeRepository({ firebaseUid: FIREBASE_UID(ownerId) });
const rcptRepo = () =>
  createReceiptRepository({ firebaseUid: FIREBASE_UID(ownerId) });

async function makeUser(label: string): Promise<string> {
  const id = randomUUID();
  await sql`
    INSERT INTO users (id, firebase_uid, email)
    VALUES (${id}, ${FIREBASE_UID(id)}, ${`sl-mat-${label}-${RUN_ID}@example.com`})
  `;
  return id;
}

async function newList(name: string): Promise<string> {
  const l = await listRepo().createList(ownerId, budgetId, { nm: name });
  return l!.id;
}

beforeAll(async () => {
  ownerId = await makeUser('owner');
  budgetId = randomUUID();
  await sql`INSERT INTO budgets (id, name, currency) VALUES (${budgetId}, 'SL Materialize', 'USD')`;
  await sql`
    INSERT INTO budget_access (budget_id, shared_with_user_id, shared_with_email, permission, accepted_at)
    VALUES (${budgetId}, ${ownerId}, ${`sl-mat-owner-${RUN_ID}@example.com`}, 'owner', NOW())
  `;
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

describe('materializeEntries (D16, end-to-end)', () => {
  test('add-recipes scales by servings and merges shared ingredients by canonical', async () => {
    const listId = await newList('Recipes list');
    const recipeA = (await recipeRepo().createRecipe(ownerId, budgetId, {
      title: 'A',
    }))!.id;
    await recipeRepo().replaceIngredients(ownerId, budgetId, recipeA, [
      { nm: 'milk', prod: 'milk', qty: 2, unit: 'cup' },
      { nm: 'eggs', prod: 'eggs', qty: 3 },
    ]);
    const recipeB = (await recipeRepo().createRecipe(ownerId, budgetId, {
      title: 'B',
    }))!.id;
    await recipeRepo().replaceIngredients(ownerId, budgetId, recipeB, [
      { nm: 'milk', prod: 'milk', qty: 1, unit: 'cup' },
      { nm: 'flour', prod: 'flour', qty: 2, unit: 'cup' },
    ]);

    const groups = [
      recipeIngredientsToGroup(
        await recipeRepo().getIngredients(ownerId, budgetId, recipeA),
        2, // scale recipe A x2
      ),
      recipeIngredientsToGroup(
        await recipeRepo().getIngredients(ownerId, budgetId, recipeB),
        1,
      ),
    ];
    const inserted = await listRepo().materializeEntries(
      ownerId,
      budgetId,
      listId,
      groups,
    );
    expect(inserted).not.toBeNull();

    const items = await listRepo().getItems(ownerId, budgetId, listId);
    const milk = items.filter((i) => i.nm === 'milk');
    expect(milk).toHaveLength(1); // merged, not duplicated
    expect(milk[0].qty).toBe(5); // 2*2 (A) + 1*1 (B)
    expect(items.find((i) => i.nm === 'eggs')!.qty).toBe(6); // 3*2
    expect(items.find((i) => i.nm === 'flour')!.qty).toBe(2); // 2*1
    expect(items).toHaveLength(3);
  });

  test('add-receipts materializes product lines only (discount excluded), no scaling', async () => {
    const listId = await newList('Receipt list');
    const receipt = await rcptRepo().create(ownerId, budgetId, {
      createdBy: ownerId,
      pst: 'C',
      mer: 'Kroger',
      merN: 'KROGER',
      dt: '2026-03-01',
      tot: 800,
      fp: `fp-${randomUUID().slice(0, 8)}`,
    });
    await rcptRepo().insertLineItems(ownerId, budgetId, receipt!.id, [
      {
        line: 1,
        raw: 'MILK',
        nm: 'milk',
        prod: 'milk',
        qty: 2,
        unit: 'gal',
        tot: 700,
        disc: false,
      },
      { line: 2, raw: '$2.00 OFF', tot: -200, disc: true }, // discount -> excluded
      {
        line: 3,
        raw: 'BREAD',
        nm: 'bread',
        prod: 'bread',
        qty: 1,
        tot: 300,
        disc: false,
      },
    ]);

    const groups = [
      receiptLinesToGroup(
        await rcptRepo().getLineItems(ownerId, budgetId, receipt!.id),
      ),
    ];
    await listRepo().materializeEntries(ownerId, budgetId, listId, groups);

    const items = await listRepo().getItems(ownerId, budgetId, listId);
    expect(items).toHaveLength(2); // discount line dropped
    expect(items.find((i) => i.nm === 'milk')!.qty).toBe(2); // as-is, not scaled
    expect(items.find((i) => i.nm === 'bread')!.qty).toBe(1);
    expect(items.some((i) => i.raw === '$2.00 OFF')).toBe(false);
  });

  test('returns null for a list the caller cannot edit (RLS)', async () => {
    const otherBudget = randomUUID();
    await sql`INSERT INTO budgets (id, name, currency) VALUES (${otherBudget}, 'Other', 'USD')`;
    try {
      const result = await listRepo().materializeEntries(
        ownerId,
        otherBudget, // owner has no access to this budget
        randomUUID(),
        [{ scale: 1, entries: [{ prod: 'milk', nm: 'milk', qty: 1 }] }],
      );
      expect(result).toBeNull();
    } finally {
      await sql`DELETE FROM budgets WHERE id = ${otherBudget}`;
    }
  });
});
