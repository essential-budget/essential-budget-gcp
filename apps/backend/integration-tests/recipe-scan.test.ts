/**
 * Recipe SCAN persistence + RLS, end-to-end against Postgres (shopping-list +
 * recipes plan, section 8.5, Phase 8; slice 8.1a). Premium AI is the only piece
 * of this feature that costs money (D4).
 *
 * The premium gate, the rate limit, and the route's status mapping are covered
 * by the route unit tests; the model call itself is mocked here (no Gemini). This
 * proves the seam those cannot: a recipe PARSED from a scanned image flows
 * through the SAME repository create + replace-ingredients path as authoring and
 * URL import, so:
 *   - the ingredient names are canonicalized identically to every other producer
 *     (D14): "2 cups flour" stores product_canonical 'flour' at the current
 *     taxonomy version, while a non-taxonomy name stays unkeyed (null) - shown
 *     but unpriced (plan 7.1);
 *   - the parsed qty/unit are persisted on each ingredient;
 *   - NO source_url is stored (a scan came from an upload, not a page);
 *   - the result is budget-scoped (RLS): a non-member can neither read the
 *     scanned recipe nor scan into a budget they lack edit access to.
 *
 * DB-direct, matching recipe-detail / recipe-search / recipe-import-url / rls.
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
import {
  scanRecipe,
  recipeScanDeps,
} from '../src/services/shopping/recipe-scan.service';
import { PRODUCT_TAXONOMY_VERSION } from '@my-eb-app/shared';
import { redisService } from '../src/services/redis';

const FIREBASE_UID = (id: string) => `firebase_${id}`;
const RUN_ID = randomUUID().slice(0, 8);

let ownerId: string;
let outsiderId: string;
let budgetId: string;
let publishSpy: ReturnType<typeof spyOn>;
const realCallModel = recipeScanDeps.callModel;

const repo = (uid: string) =>
  createRecipeRepository({ firebaseUid: FIREBASE_UID(uid) });

// What the (mocked) model returns for a scanned pancake photo. Includes a
// non-taxonomy ingredient to prove the same keyed/unkeyed behavior as import.
const MODEL_JSON = JSON.stringify({
  title: 'Scanned Pancakes',
  instructions: 'Mix the dry ingredients. Whisk in the eggs and cook.',
  servings: 4,
  prepMinutes: 10,
  cookMinutes: 15,
  ingredients: [
    { raw: '2 cups flour', name: 'flour', quantity: 2, unit: 'cup' },
    { raw: '2 eggs', name: 'eggs', quantity: 2, unit: null },
    {
      raw: '1 cup all-purpose flour blend',
      name: 'all-purpose flour blend',
      quantity: 1,
      unit: 'cup',
    },
  ],
  confidence: 0.9,
});

async function makeUser(label: string): Promise<string> {
  const id = randomUUID();
  await sql`
    INSERT INTO users (id, firebase_uid, email)
    VALUES (${id}, ${FIREBASE_UID(id)}, ${`recipe-scan-${label}-${RUN_ID}@example.com`})
  `;
  return id;
}

/**
 * Run the full scan -> persist path exactly as the route does (model mocked):
 * scanRecipe() produces { create, ingredients }, then the shared create +
 * replace-ingredients persists it under the actor's RLS context.
 */
async function scanAndPersist(
  actorId: string,
  bgt: string,
): Promise<string | null> {
  const outcome = await scanRecipe({
    pgUserId: actorId,
    budgetId: bgt,
    firebaseUid: FIREBASE_UID(actorId),
    source: { kind: 'image', imageBase64: 'x'.repeat(200) },
  });
  if (!outcome.ok) return null;
  const created = await repo(actorId).createRecipe(
    actorId,
    bgt,
    outcome.create,
  );
  if (!created) return null;
  if (outcome.ingredients.length > 0) {
    await repo(actorId).replaceIngredients(
      actorId,
      bgt,
      created.id,
      outcome.ingredients,
    );
  }
  return created.id;
}

beforeAll(async () => {
  ownerId = await makeUser('owner');
  outsiderId = await makeUser('outsider');
  budgetId = randomUUID();
  await sql`INSERT INTO budgets (id, name, currency) VALUES (${budgetId}, 'Recipe Scan', 'USD')`;
  await sql`
    INSERT INTO budget_access (budget_id, shared_with_user_id, shared_with_email, permission, accepted_at)
    VALUES (${budgetId}, ${ownerId}, ${`recipe-scan-owner-${RUN_ID}@example.com`}, 'owner', NOW())
  `;
});

afterAll(async () => {
  await sql`DELETE FROM budgets WHERE id = ${budgetId}`;
  await sql`DELETE FROM users WHERE id IN (${ownerId}, ${outsiderId})`;
});

beforeEach(() => {
  publishSpy = spyOn(redisService, 'publish').mockImplementation(
    () => Promise.resolve() as Promise<never>,
  );
  // Mock the Gemini vision call (no model in tests); the persist path is real.
  recipeScanDeps.callModel = async () => MODEL_JSON;
});
afterEach(() => {
  publishSpy.mockRestore();
  recipeScanDeps.callModel = realCallModel;
});

describe('recipe scan (model -> persist -> RLS)', () => {
  test('persists the scanned recipe header with NO source_url and functional content', async () => {
    const id = await scanAndPersist(ownerId, budgetId);
    expect(id).toBeTruthy();

    const recipe = await repo(ownerId).getRecipeById(ownerId, budgetId, id!);
    expect(recipe?.title).toBe('Scanned Pancakes');
    expect(recipe?.srcUrl).toBeUndefined(); // a scan has no source page
    expect(recipe?.serv).toBe(4);
    expect(recipe?.prep).toBe(10);
    expect(recipe?.cook).toBe(15);
    expect(recipe?.instr).toContain('Mix the dry ingredients.');
  });

  test('canonicalizes ingredient names identically to authoring, stamping the taxonomy version', async () => {
    const id = await scanAndPersist(ownerId, budgetId);
    const ingredients = await repo(ownerId).getIngredients(
      ownerId,
      budgetId,
      id!,
    );

    const flour = ingredients.find((i) => i.nm === 'flour');
    expect(flour?.prod).toBe('flour'); // exact taxonomy match -> keyed
    expect(flour?.qty).toBe(2);
    expect(flour?.unit).toBe('cup');
    expect(flour?.taxonomyVer).toBe(PRODUCT_TAXONOMY_VERSION);

    const eggs = ingredients.find((i) => i.nm === 'eggs');
    expect(eggs?.prod).toBe('eggs');
    expect(eggs?.qty).toBe(2);

    // A non-taxonomy name stays unkeyed (null) -> shown but unpriced (plan 7.1).
    const blend = ingredients.find((i) => i.nm === 'all-purpose flour blend');
    expect(blend).toBeTruthy();
    expect(blend?.prod).toBeUndefined();
  });

  test('a non-member can neither read a scanned recipe nor scan into the budget (RLS)', async () => {
    const id = await scanAndPersist(ownerId, budgetId);
    expect(
      await repo(outsiderId).getRecipeById(outsiderId, budgetId, id!),
    ).toBeNull();
    // ...and an outsider cannot scan-and-persist into a budget they lack edit on
    // (the shared create path's atomic budget_access RLS rejects it).
    const denied = await scanAndPersist(outsiderId, budgetId);
    expect(denied).toBeNull();
  });
});
