/**
 * Recipe URL import persistence + RLS, end-to-end against Postgres (shopping-list
 * + recipes plan, section 8.5, D10; slice 5.1a).
 *
 * The fetch (SSRF guard) and the route's status mapping are covered by the unit
 * tests. This proves the seam those cannot: a recipe PARSED from a page's JSON-LD
 * flows through the SAME repository create + replace-ingredients path as manual
 * authoring, so:
 *   - the ingredient names are canonicalized identically to every other producer
 *     (D14): "2 cups flour" stores product_canonical 'flour' at the current
 *     taxonomy version, while a non-taxonomy name ("all-purpose flour") stays
 *     unkeyed (null) - shown but unpriced, the honest behavior (plan 7.1);
 *   - the parsed qty/unit are persisted on each ingredient;
 *   - `source_url` is stored for provenance (legal guardrail);
 *   - the result is budget-scoped (RLS): a non-member cannot read the imported
 *     recipe.
 *
 * DB-direct, matching recipe-detail / recipe-search / recipe-rls.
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
  extractRecipeJsonLd,
  normalizeJsonLdRecipe,
  buildImportedRecipe,
} from '../src/services/shopping/recipe-import.service';
import { PRODUCT_TAXONOMY_VERSION } from '@my-eb-app/shared';
import { redisService } from '../src/services/redis';

const FIREBASE_UID = (id: string) => `firebase_${id}`;
const RUN_ID = randomUUID().slice(0, 8);

let ownerId: string;
let outsiderId: string;
let budgetId: string;
let publishSpy: ReturnType<typeof spyOn>;

const repo = (uid: string) =>
  createRecipeRepository({ firebaseUid: FIREBASE_UID(uid) });

const PAGE_HTML = `<html><head>
  <script type="application/ld+json">${JSON.stringify({
    '@context': 'https://schema.org',
    '@graph': [
      { '@type': 'WebSite', name: 'Some Recipe Blog' },
      {
        '@type': 'Recipe',
        name: 'Simple Pancakes',
        description: 'A long copyrighted headnote story we must not store...',
        image: 'https://example.com/pancakes.jpg',
        recipeIngredient: [
          '2 cups flour',
          '2 eggs',
          '1 cup all-purpose flour blend',
        ],
        recipeInstructions: [
          { '@type': 'HowToStep', text: 'Mix the dry ingredients.' },
          { '@type': 'HowToStep', text: 'Whisk in the eggs and cook.' },
        ],
        recipeYield: '4 servings',
        prepTime: 'PT10M',
        cookTime: 'PT15M',
      },
    ],
  })}</script>
</head><body></body></html>`;

async function makeUser(label: string): Promise<string> {
  const id = randomUUID();
  await sql`
    INSERT INTO users (id, firebase_uid, email)
    VALUES (${id}, ${FIREBASE_UID(id)}, ${`recipe-import-${label}-${RUN_ID}@example.com`})
  `;
  return id;
}

/** Run the full parse -> persist path exactly as the route does. */
async function importPage(
  actorId: string,
  bgt: string,
  html: string,
  url: string,
): Promise<string | null> {
  const node = extractRecipeJsonLd(html);
  const normalized = node ? normalizeJsonLdRecipe(node) : null;
  if (!normalized) return null;
  const { create, ingredients } = buildImportedRecipe(normalized, url);
  const created = await repo(actorId).createRecipe(actorId, bgt, create);
  if (!created) return null;
  await repo(actorId).replaceIngredients(actorId, bgt, created.id, ingredients);
  return created.id;
}

beforeAll(async () => {
  ownerId = await makeUser('owner');
  outsiderId = await makeUser('outsider');
  budgetId = randomUUID();
  await sql`INSERT INTO budgets (id, name, currency) VALUES (${budgetId}, 'Recipe Import', 'USD')`;
  await sql`
    INSERT INTO budget_access (budget_id, shared_with_user_id, shared_with_email, permission, accepted_at)
    VALUES (${budgetId}, ${ownerId}, ${`recipe-import-owner-${RUN_ID}@example.com`}, 'owner', NOW())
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
});
afterEach(() => {
  publishSpy.mockRestore();
});

describe('recipe URL import (parse -> persist -> RLS)', () => {
  test('persists the parsed recipe header with source_url and functional content only', async () => {
    const id = await importPage(
      ownerId,
      budgetId,
      PAGE_HTML,
      'https://blog.example.com/pancakes',
    );
    expect(id).toBeTruthy();

    const recipe = await repo(ownerId).getRecipeById(ownerId, budgetId, id!);
    expect(recipe?.title).toBe('Simple Pancakes');
    expect(recipe?.srcUrl).toBe('https://blog.example.com/pancakes');
    expect(recipe?.serv).toBe(4);
    expect(recipe?.prep).toBe(10);
    expect(recipe?.cook).toBe(15);
    // Functional content only: steps kept, headnote story NOT stored.
    expect(recipe?.instr).toContain('Mix the dry ingredients.');
    expect(recipe?.instr).not.toContain('headnote story');
  });

  test('canonicalizes ingredient names identically to manual entry, stamping the taxonomy version', async () => {
    const id = await importPage(
      ownerId,
      budgetId,
      PAGE_HTML,
      'https://blog.example.com/pancakes-2',
    );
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

  test('a non-member cannot read an imported recipe (RLS)', async () => {
    const id = await importPage(
      ownerId,
      budgetId,
      PAGE_HTML,
      'https://blog.example.com/pancakes-3',
    );
    expect(
      await repo(outsiderId).getRecipeById(outsiderId, budgetId, id!),
    ).toBeNull();
    // ...and an outsider cannot import into a budget they lack edit access to.
    const denied = await importPage(
      outsiderId,
      budgetId,
      PAGE_HTML,
      'https://blog.example.com/denied',
    );
    expect(denied).toBeNull();
  });
});
