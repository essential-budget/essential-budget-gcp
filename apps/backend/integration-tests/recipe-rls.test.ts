/**
 * Recipe + ingredient mutation RLS, idempotency, and version-conflict tests
 * (shopping-list + recipes plan, sections 10, 11.1; D15). Same defense-in-depth
 * contract as shopping-list-rls: every mutation embeds the atomic budget_access
 * clause, proven against a non-member and a read-only member with the owner as a
 * positive control. replaceIngredients is the multi-step transactional path.
 *
 * DB-direct (real Postgres), matching the receipt-* / shopping-list-rls tests.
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
import { VersionConflictError } from '../src/errors/version-conflict.error';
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
    VALUES (${id}, ${FIREBASE_UID(id)}, ${`recipe-rls-${label}-${RUN_ID}@example.com`})
  `;
  return id;
}

async function seedRecipe(): Promise<string> {
  const r = await repo(ownerId).createRecipe(ownerId, budgetId, {
    title: 'Pancakes',
    serv: 4,
  });
  return r!.id;
}

beforeAll(async () => {
  ownerId = await makeUser('owner');
  viewerId = await makeUser('viewer');
  outsiderId = await makeUser('outsider');
  budgetId = randomUUID();
  otherBudgetId = randomUUID();
  await sql`INSERT INTO budgets (id, name, currency) VALUES (${budgetId}, 'Recipe RLS', 'USD')`;
  await sql`INSERT INTO budgets (id, name, currency) VALUES (${otherBudgetId}, 'Recipe RLS Other', 'USD')`;
  await sql`
    INSERT INTO budget_access (budget_id, shared_with_user_id, shared_with_email, permission, accepted_at)
    VALUES
      (${budgetId}, ${ownerId}, ${`recipe-rls-owner-${RUN_ID}@example.com`}, 'owner', NOW()),
      (${budgetId}, ${viewerId}, ${`recipe-rls-viewer-${RUN_ID}@example.com`}, 'view', NOW()),
      (${otherBudgetId}, ${outsiderId}, ${`recipe-rls-outsider-${RUN_ID}@example.com`}, 'owner', NOW())
  `;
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

describe('recipe RLS (non-member + read-only member denied)', () => {
  test('createRecipe: viewer/outsider cannot; owner can', async () => {
    expect(
      await repo(outsiderId).createRecipe(outsiderId, budgetId, { title: 'X' }),
    ).toBeNull();
    expect(
      await repo(viewerId).createRecipe(viewerId, budgetId, { title: 'X' }),
    ).toBeNull();
    expect(
      await repo(ownerId).createRecipe(ownerId, budgetId, { title: 'Soup' }),
    ).not.toBeNull();
  });

  test('replaceIngredients: viewer/outsider cannot; owner can (canonicalized, version bumps)', async () => {
    const id = await seedRecipe();
    const ingredients = [
      { nm: 'milk', qty: 2, unit: 'cup' },
      { nm: 'eggs', qty: 3, unit: 'ea' },
      { nm: 'Fancy artisan thing', qty: 1 }, // free text -> unkeyed
    ];
    expect(
      await repo(outsiderId).replaceIngredients(
        outsiderId,
        budgetId,
        id,
        ingredients,
      ),
    ).toBeNull();
    expect(
      await repo(viewerId).replaceIngredients(
        viewerId,
        budgetId,
        id,
        ingredients,
      ),
    ).toBeNull();

    const before = await repo(ownerId).getRecipeById(ownerId, budgetId, id);
    const result = await repo(ownerId).replaceIngredients(
      ownerId,
      budgetId,
      id,
      ingredients,
    );
    expect(result).toHaveLength(3);
    expect(result![0].prod).toBe('milk'); // canonicalized
    expect(result![0].taxonomyVer).toBe(1);
    expect(result![2].prod).toBeUndefined(); // free text stays unkeyed
    const after = await repo(ownerId).getRecipeById(ownerId, budgetId, id);
    expect(after!.ver).toBe(before!.ver + 1); // version bumped
    expect(after!.ingredientCount).toBe(3);
  });

  test('replaceIngredients replaces (does not append)', async () => {
    const id = await seedRecipe();
    await repo(ownerId).replaceIngredients(ownerId, budgetId, id, [
      { nm: 'milk', qty: 1, unit: 'cup' },
    ]);
    await repo(ownerId).replaceIngredients(ownerId, budgetId, id, [
      { nm: 'flour', qty: 2, unit: 'cup' },
    ]);
    const ings = await repo(ownerId).getIngredients(ownerId, budgetId, id);
    expect(ings).toHaveLength(1);
    expect(ings[0].prod).toBe('flour');
  });

  test('cross-budget: another budget owner cannot read/mutate this recipe', async () => {
    const id = await seedRecipe();
    expect(
      await repo(outsiderId).getRecipeById(outsiderId, budgetId, id),
    ).toBeNull();
    expect(
      await repo(outsiderId).replaceIngredients(outsiderId, budgetId, id, []),
    ).toBeNull();
  });
});

describe('idempotency + version conflict (D15)', () => {
  test('deleteRecipe is idempotent: first true, second false', async () => {
    const id = await seedRecipe();
    expect(await repo(ownerId).deleteRecipe(ownerId, budgetId, id)).toBe(true);
    expect(await repo(ownerId).deleteRecipe(ownerId, budgetId, id)).toBe(false);
  });

  test('stale version on updateRecipe throws VersionConflictError', async () => {
    const id = await seedRecipe();
    const before = await repo(ownerId).getRecipeById(ownerId, budgetId, id);
    await repo(ownerId).updateRecipe(ownerId, budgetId, id, {
      title: 'New title',
    });
    await expect(
      repo(ownerId).updateRecipe(ownerId, budgetId, id, {
        title: 'Conflict',
        ver: before!.ver, // stale
      }),
    ).rejects.toBeInstanceOf(VersionConflictError);
  });
});
