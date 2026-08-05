/**
 * `recipe_images` schema contract (recipe photos plan, slice P.1; migration
 * 119).
 *
 * These assert the guarantees the DATABASE makes, not the ones application code
 * makes on top of it. Each one is load-bearing for a later slice:
 *
 * - Cascade from both parents is what makes object cleanup tractable: P.6
 *   enqueues a deleted recipe's objects, and it can only enumerate rows that
 *   still exist at the moment of delete. A missing cascade would leave rows
 *   pointing at objects nobody deletes, which is a permanent storage cost.
 * - The partial unique index is the ONLY thing preventing two primaries. P.5
 *   deliberately does not enforce it in application code, so if this index is
 *   ever dropped the invariant silently disappears with no test to catch it.
 * - `db_app` holding CRUD but not DDL is the runtime-role split the whole
 *   project depends on; a table granted too much is a privilege escalation that
 *   no feature test would notice.
 *
 * DB-direct (real Postgres), matching recipe-rls.test.ts.
 */

import {
  describe,
  test,
  expect,
  beforeAll,
  afterAll,
  beforeEach,
} from 'bun:test';
import { sql } from '../src/db/config';
import { randomUUID } from 'crypto';

const RUN_ID = randomUUID().slice(0, 8);

let userId: string;
let budgetId: string;
let recipeId: string;

async function makeRecipe(budget: string): Promise<string> {
  const id = randomUUID();
  await sql`
    INSERT INTO recipes (id, budget_id, title, created_by_user_id)
    VALUES (${id}, ${budget}, 'Photo Test', ${userId})
  `;
  return id;
}

async function insertImage(
  recipe: string,
  budget: string,
  overrides: { isPrimary?: boolean; sortOrder?: number } = {},
): Promise<string> {
  const id = randomUUID();
  await sql`
    INSERT INTO recipe_images
      (id, recipe_id, budget_id, sort_order, is_primary, sha256, width, height, bytes, created_by_user_id)
    VALUES
      (${id}, ${recipe}, ${budget}, ${overrides.sortOrder ?? 0},
       ${overrides.isPrimary ?? false}, ${randomUUID()}, 800, 600, 12345, ${userId})
  `;
  return id;
}

beforeAll(async () => {
  userId = randomUUID();
  await sql`
    INSERT INTO users (id, firebase_uid, email)
    VALUES (${userId}, ${`firebase_${userId}`}, ${`recipe-images-${RUN_ID}@example.com`})
  `;
  budgetId = randomUUID();
  await sql`INSERT INTO budgets (id, name, currency) VALUES (${budgetId}, 'Recipe Images', 'USD')`;
});

afterAll(async () => {
  await sql`DELETE FROM budgets WHERE id = ${budgetId}`;
  await sql`DELETE FROM users WHERE id = ${userId}`;
});

beforeEach(async () => {
  recipeId = await makeRecipe(budgetId);
});

describe('recipe_images cascade', () => {
  test('deleting the recipe removes its images', async () => {
    await insertImage(recipeId, budgetId);
    await insertImage(recipeId, budgetId, { sortOrder: 1 });

    await sql`DELETE FROM recipes WHERE id = ${recipeId}`;

    const rows = await sql<Array<{ id: string }>>`
      SELECT id FROM recipe_images WHERE recipe_id = ${recipeId}
    `;
    expect(rows.length).toBe(0);
  });

  test('deleting the budget removes its images', async () => {
    // A separate budget, so the shared fixture survives for the other tests.
    const scratchBudget = randomUUID();
    await sql`INSERT INTO budgets (id, name, currency) VALUES (${scratchBudget}, 'Scratch', 'USD')`;
    const scratchRecipe = await makeRecipe(scratchBudget);
    await insertImage(scratchRecipe, scratchBudget);

    await sql`DELETE FROM budgets WHERE id = ${scratchBudget}`;

    const rows = await sql<Array<{ id: string }>>`
      SELECT id FROM recipe_images WHERE budget_id = ${scratchBudget}
    `;
    expect(rows.length).toBe(0);
  });
});

describe('recipe_images one-primary index', () => {
  test('a second primary on the same recipe is rejected', async () => {
    await insertImage(recipeId, budgetId, { isPrimary: true });

    await expect(
      insertImage(recipeId, budgetId, { isPrimary: true, sortOrder: 1 }),
    ).rejects.toThrow();
  });

  test('many non-primary images on one recipe are allowed', async () => {
    // The index is PARTIAL: it constrains only rows where is_primary is true.
    // A plain unique index on recipe_id would break the whole feature, and this
    // is what tells the two apart.
    await insertImage(recipeId, budgetId, { sortOrder: 0 });
    await insertImage(recipeId, budgetId, { sortOrder: 1 });
    await insertImage(recipeId, budgetId, { sortOrder: 2 });

    const rows = await sql<Array<{ id: string }>>`
      SELECT id FROM recipe_images WHERE recipe_id = ${recipeId}
    `;
    expect(rows.length).toBe(3);
  });

  test('two different recipes may each have their own primary', async () => {
    const otherRecipe = await makeRecipe(budgetId);
    await insertImage(recipeId, budgetId, { isPrimary: true });
    await insertImage(otherRecipe, budgetId, { isPrimary: true });

    const rows = await sql<Array<{ recipe_id: string }>>`
      SELECT recipe_id FROM recipe_images
      WHERE is_primary AND recipe_id IN (${recipeId}, ${otherRecipe})
    `;
    expect(rows.length).toBe(2);
  });

  test('the primary can move once the old one is cleared', async () => {
    // This is the two-statement sequence P.5 uses for setPrimary, and it must
    // work: clear, then set. The single-statement form is what the migration
    // comment warns against.
    const first = await insertImage(recipeId, budgetId, { isPrimary: true });
    const second = await insertImage(recipeId, budgetId, { sortOrder: 1 });

    await sql`UPDATE recipe_images SET is_primary = false WHERE id = ${first}`;
    await sql`UPDATE recipe_images SET is_primary = true WHERE id = ${second}`;

    const rows = await sql<Array<{ id: string }>>`
      SELECT id FROM recipe_images WHERE recipe_id = ${recipeId} AND is_primary
    `;
    expect(rows.length).toBe(1);
    expect(rows[0]!.id).toBe(second);
  });
});

describe('recipe_images index definition', () => {
  test('the one-primary index is PARTIAL on is_primary', async () => {
    // The behavioural tests above pass under several wrong index definitions
    // (for example a plain unique index on (recipe_id, is_primary), which
    // allows two primaries). This pins the predicate itself, so widening or
    // dropping the WHERE clause fails here with an obvious message rather than
    // surfacing later as a recipe with two primary photos.
    const [row] = await sql<Array<{ indexdef: string }>>`
      SELECT indexdef FROM pg_indexes
      WHERE tablename = 'recipe_images'
        AND indexname = 'idx_recipe_images_one_primary'
    `;
    expect(row).toBeDefined();
    expect(row!.indexdef).toContain('UNIQUE');
    expect(row!.indexdef).toContain('WHERE');
    expect(row!.indexdef).toContain('is_primary');
    expect(row!.indexdef).toMatch(/\(recipe_id\)/);
  });
});

describe('recipe_images permissions', () => {
  test('db_app has CRUD and no DDL', async () => {
    const grants = await sql<Array<{ privilege_type: string }>>`
      SELECT privilege_type FROM information_schema.role_table_grants
      WHERE table_name = 'recipe_images' AND grantee = 'db_app'
    `;
    const held = grants.map((g) => g.privilege_type).sort();
    expect(held).toEqual(['DELETE', 'INSERT', 'SELECT', 'UPDATE']);

    // Anything beyond CRUD (TRUNCATE, REFERENCES, TRIGGER) would be a widening
    // of the runtime role, which is the thing the two-role split exists to stop.
    expect(held).not.toContain('TRUNCATE');
    expect(held).not.toContain('TRIGGER');
  });

  test('the table is owned by db_owner', async () => {
    const [row] = await sql<Array<{ tableowner: string }>>`
      SELECT tableowner FROM pg_tables WHERE tablename = 'recipe_images'
    `;
    expect(row!.tableowner).toBe('db_owner');
  });
});

describe('recipe_images updated_at trigger', () => {
  test('updating a row advances updated_at past created_at', async () => {
    const id = await insertImage(recipeId, budgetId);

    // Both columns default to now() at insert, so before the update they are
    // equal. The trigger sets updated_at = NOW(), which is the TRANSACTION
    // timestamp, so this second statement gets a later one.
    const [untouched] = await sql<Array<{ advanced: boolean }>>`
      SELECT updated_at > created_at AS advanced FROM recipe_images WHERE id = ${id}
    `;
    expect(untouched!.advanced).toBe(false);

    await sql`UPDATE recipe_images SET sort_order = 5 WHERE id = ${id}`;

    // Compared in SQL, at the column's own precision. Reading both into JS and
    // comparing getTime() truncates to milliseconds, and the insert and the
    // update land in the same millisecond often enough to flake.
    const [after] = await sql<Array<{ advanced: boolean }>>`
      SELECT updated_at > created_at AS advanced FROM recipe_images WHERE id = ${id}
    `;
    expect(after!.advanced).toBe(true);
  });
});
