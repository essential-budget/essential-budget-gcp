/**
 * Recipe search (RecipeRepository.searchRecipes) end-to-end against Postgres
 * (shopping-list + recipes plan, sections 6.2, 10; slice 4.2).
 *
 * Proves the real full-text behavior the capturing-mock unit test cannot:
 *   - title/instructions match via the generated `search_vector`;
 *   - partial words match via the `ILIKE '%q%'` substring fallback ("panc" ->
 *     "Banana Pancakes"), which whole-word tsquery lexemes alone never catch;
 *   - ingredient-name match via the recipe_ingredients join (whole word + substring);
 *   - archived recipes are excluded;
 *   - results are budget-scoped (RLS): a read member can search, a non-member
 *     gets nothing, and another budget's recipes never leak in.
 *
 * DB-direct (real Postgres), matching recipe-rls / recipe-detail.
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
import { createRecipeRepository } from '../src/repositories/recipe.repository';
import { redisService } from '../src/services/redis';

const FIREBASE_UID = (id: string) => `firebase_${id}`;
const RUN_ID = randomUUID().slice(0, 8);

let ownerId: string;
let viewerId: string;
let outsiderId: string;
let budgetId: string;
let otherBudgetId: string;
let publishSpy: ReturnType<typeof spyOn>;

const repo = (uid: string) =>
  createRecipeRepository({ firebaseUid: FIREBASE_UID(uid) });

async function makeUser(label: string): Promise<string> {
  const id = randomUUID();
  await sql`
    INSERT INTO users (id, firebase_uid, email)
    VALUES (${id}, ${FIREBASE_UID(id)}, ${`recipe-search-${label}-${RUN_ID}@example.com`})
  `;
  return id;
}

async function makeRecipe(
  actorId: string,
  bgt: string,
  title: string,
  opts: { ingredients?: string[]; archived?: boolean } = {},
): Promise<string> {
  const r = await repo(actorId).createRecipe(actorId, bgt, { title });
  if (opts.ingredients?.length) {
    await repo(actorId).replaceIngredients(
      actorId,
      bgt,
      r!.id,
      opts.ingredients.map((nm) => ({ nm })),
    );
  }
  if (opts.archived) {
    await repo(actorId).updateRecipe(actorId, bgt, r!.id, { arch: true });
  }
  return r!.id;
}

beforeAll(async () => {
  ownerId = await makeUser('owner');
  viewerId = await makeUser('viewer');
  outsiderId = await makeUser('outsider');
  budgetId = randomUUID();
  otherBudgetId = randomUUID();
  await sql`INSERT INTO budgets (id, name, currency) VALUES (${budgetId}, 'Recipe Search', 'USD')`;
  await sql`INSERT INTO budgets (id, name, currency) VALUES (${otherBudgetId}, 'Recipe Search Other', 'USD')`;
  await sql`
    INSERT INTO budget_access (budget_id, shared_with_user_id, shared_with_email, permission, accepted_at)
    VALUES
      (${budgetId}, ${ownerId}, ${`recipe-search-owner-${RUN_ID}@example.com`}, 'owner', NOW()),
      (${budgetId}, ${viewerId}, ${`recipe-search-viewer-${RUN_ID}@example.com`}, 'view', NOW()),
      (${otherBudgetId}, ${outsiderId}, ${`recipe-search-outsider-${RUN_ID}@example.com`}, 'owner', NOW())
  `;

  publishSpy = spyOn(redisService, 'publish').mockImplementation(
    () => Promise.resolve() as Promise<never>,
  );
  await makeRecipe(ownerId, budgetId, 'Banana Pancakes'); // title match
  await makeRecipe(ownerId, budgetId, 'Weekend Brunch', {
    ingredients: ['buttermilk', 'eggs'],
  }); // ingredient match only
  await makeRecipe(ownerId, budgetId, 'Beef Stew'); // no match
  await makeRecipe(ownerId, budgetId, 'Old Pancake Mix', { archived: true }); // archived
  await makeRecipe(outsiderId, otherBudgetId, 'Outsider Pancakes'); // other budget
  publishSpy.mockRestore();
});

afterAll(async () => {
  await sql`DELETE FROM budgets WHERE id IN (${budgetId}, ${otherBudgetId})`;
  await sql`DELETE FROM users WHERE id IN (${ownerId}, ${viewerId}, ${outsiderId})`;
});

beforeEach(() => {
  publishSpy = spyOn(redisService, 'publish').mockImplementation(
    () => Promise.resolve() as Promise<never>,
  );
});
afterEach(() => {
  publishSpy.mockRestore();
});

describe('searchRecipes (full-text + RLS)', () => {
  test('matches by title, excluding archived, other budgets, and non-matches', async () => {
    const titles = (
      await repo(ownerId).searchRecipes(ownerId, budgetId, 'pancake')
    ).map((r) => r.title);
    expect(titles).toEqual(['Banana Pancakes']);
  });

  test('matches a partial word via the ILIKE fallback ("panc" -> Banana Pancakes)', async () => {
    // "panc" is not a tsquery lexeme of "pancakes", so this only matches through
    // the substring fallback - the exact case a user hits typing into the box.
    const titles = (
      await repo(ownerId).searchRecipes(ownerId, budgetId, 'panc')
    ).map((r) => r.title);
    expect(titles).toEqual(['Banana Pancakes']);
  });

  test('matches by ingredient name via the recipe_ingredients join', async () => {
    const titles = (
      await repo(ownerId).searchRecipes(ownerId, budgetId, 'buttermilk')
    ).map((r) => r.title);
    expect(titles).toEqual(['Weekend Brunch']);
  });

  test('matches a partial ingredient name via the ILIKE fallback ("butter")', async () => {
    const titles = (
      await repo(ownerId).searchRecipes(ownerId, budgetId, 'butter')
    ).map((r) => r.title);
    expect(titles).toEqual(['Weekend Brunch']);
  });

  test('a partial word in another budget never leaks across the RLS boundary', async () => {
    // "Outsider Pancakes" lives in otherBudgetId; the substring fallback must not
    // surface it for this budget's caller (scoping happens before matching).
    const titles = (
      await repo(ownerId).searchRecipes(ownerId, budgetId, 'outsider')
    ).map((r) => r.title);
    expect(titles).toEqual([]);
  });

  test('a read member (viewer) can search the budget', async () => {
    const titles = (
      await repo(viewerId).searchRecipes(viewerId, budgetId, 'pancake')
    ).map((r) => r.title);
    expect(titles).toEqual(['Banana Pancakes']);
  });

  test('a non-member gets nothing (RLS)', async () => {
    expect(
      await repo(outsiderId).searchRecipes(outsiderId, budgetId, 'pancake'),
    ).toEqual([]);
  });

  test('a blank query returns nothing', async () => {
    expect(await repo(ownerId).searchRecipes(ownerId, budgetId, '   ')).toEqual(
      [],
    );
  });
});
