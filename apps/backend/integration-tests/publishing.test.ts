/**
 * Published item-set repository tests (shopping-list + recipes plan, sections 5,
 * 8; D8). Slice 6.1a: publish / re-publish-in-place / unpublish + public read.
 *
 * Same defense-in-depth contract as recipe-rls / shopping-list-rls: publishing
 * reads the source through the atomic budget_access RLS (owner/edit only), proven
 * against a non-member and a read-only member with the owner as the positive
 * control. The slice's load-bearing guarantee is verified explicitly: the stored
 * + publicly-read snapshot carries items but NEVER prices or stores (D8).
 *
 * DB-direct (real Postgres), matching the receipt-* / recipe-rls tests.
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
import { createPublishedItemSetRepository } from '../src/repositories/published-item-set.repository';
import { createShoppingListRepository } from '../src/repositories/shopping-list.repository';
import { createRecipeRepository } from '../src/repositories/recipe.repository';
import { snapshotToEntries } from '../src/services/shopping/item-set.service';

const FIREBASE_UID = (id: string) => `firebase_${id}`;
const RUN_ID = randomUUID().slice(0, 8);

let ownerId: string;
let viewerId: string;
let outsiderId: string;
let budgetId: string;
let otherBudgetId: string;

const pubRepo = (uid: string) =>
  createPublishedItemSetRepository({ firebaseUid: FIREBASE_UID(uid) });
const listRepo = (uid: string) =>
  createShoppingListRepository({ firebaseUid: FIREBASE_UID(uid) });
const recipeRepo = (uid: string) =>
  createRecipeRepository({ firebaseUid: FIREBASE_UID(uid) });

async function makeUser(label: string): Promise<string> {
  const id = randomUUID();
  await sql`
    INSERT INTO users (id, firebase_uid, email)
    VALUES (${id}, ${FIREBASE_UID(id)}, ${`pub-${label}-${RUN_ID}@example.com`})
  `;
  return id;
}

/** A list with a couple of priced items (manual price is the price-free probe). */
async function seedList(): Promise<string> {
  const list = await listRepo(ownerId).createList(ownerId, budgetId, {
    nm: 'Weekly groceries',
  });
  await listRepo(ownerId).addItem(ownerId, budgetId, list!.id, {
    nm: 'Milk',
    qty: 2,
    unit: 'gal',
    manPrice: 399, // a stored price that MUST NOT reach the snapshot
  });
  await listRepo(ownerId).addItem(ownerId, budgetId, list!.id, {
    nm: 'Eggs',
    qty: 1,
    unit: 'dozen',
  });
  return list!.id;
}

async function seedRecipe(): Promise<string> {
  const recipe = await recipeRepo(ownerId).createRecipe(ownerId, budgetId, {
    title: 'Pancakes',
    instr: 'Mix and cook.',
    serv: 4,
  });
  await recipeRepo(ownerId).replaceIngredients(ownerId, budgetId, recipe!.id, [
    { nm: 'flour', qty: 2, unit: 'cup' },
    { nm: 'milk', qty: 1, unit: 'cup' },
  ]);
  return recipe!.id;
}

beforeAll(async () => {
  ownerId = await makeUser('owner');
  viewerId = await makeUser('viewer');
  outsiderId = await makeUser('outsider');
  budgetId = randomUUID();
  otherBudgetId = randomUUID();
  await sql`INSERT INTO budgets (id, name, currency) VALUES (${budgetId}, 'Publish', 'USD')`;
  await sql`INSERT INTO budgets (id, name, currency) VALUES (${otherBudgetId}, 'Publish Other', 'USD')`;
  await sql`
    INSERT INTO budget_access (budget_id, shared_with_user_id, shared_with_email, permission, accepted_at)
    VALUES
      (${budgetId}, ${ownerId}, ${`pub-owner-${RUN_ID}@example.com`}, 'owner', NOW()),
      (${budgetId}, ${viewerId}, ${`pub-viewer-${RUN_ID}@example.com`}, 'view', NOW()),
      (${otherBudgetId}, ${outsiderId}, ${`pub-outsider-${RUN_ID}@example.com`}, 'owner', NOW())
  `;
});

afterAll(async () => {
  await sql`DELETE FROM published_item_sets WHERE owner_user_id IN (${ownerId}, ${viewerId}, ${outsiderId})`;
  await sql`DELETE FROM budgets WHERE id IN (${budgetId}, ${otherBudgetId})`;
  await sql`DELETE FROM users WHERE id IN (${ownerId}, ${viewerId}, ${outsiderId})`;
});

beforeEach(async () => {
  // Each test starts from a clean publish slate for this owner.
  await sql`DELETE FROM published_item_sets WHERE owner_user_id IN (${ownerId}, ${viewerId}, ${outsiderId})`;
});

describe('publish RLS (only an edit member of the source budget can publish)', () => {
  test('publishList: viewer/outsider cannot; owner can', async () => {
    const listId = await seedList();
    expect(
      await pubRepo(outsiderId).publishList(outsiderId, budgetId, listId),
    ).toBeNull();
    expect(
      await pubRepo(viewerId).publishList(viewerId, budgetId, listId),
    ).toBeNull();

    const published = await pubRepo(ownerId).publishList(
      ownerId,
      budgetId,
      listId,
    );
    expect(published).not.toBeNull();
    expect(published!.kind).toBe('list');
    expect(published!.title).toBe('Weekly groceries');
    expect(published!.slug).toMatch(/^weekly-groceries-[a-z0-9]{6}$/);
    expect(published!.srcListId).toBe(listId);
    expect(published!.snapshot.items).toHaveLength(2);
  });

  test('publishRecipe: viewer/outsider cannot; owner can (carries metadata)', async () => {
    const recipeId = await seedRecipe();
    expect(
      await pubRepo(outsiderId).publishRecipe(outsiderId, budgetId, recipeId),
    ).toBeNull();
    expect(
      await pubRepo(viewerId).publishRecipe(viewerId, budgetId, recipeId),
    ).toBeNull();

    const published = await pubRepo(ownerId).publishRecipe(
      ownerId,
      budgetId,
      recipeId,
    );
    expect(published).not.toBeNull();
    expect(published!.kind).toBe('recipe');
    expect(published!.snapshot.instructions).toBe('Mix and cook.');
    expect(published!.snapshot.servings).toBe(4);
    expect(published!.snapshot.items).toHaveLength(2);
  });

  test('publishList: a missing/foreign list returns null', async () => {
    expect(
      await pubRepo(ownerId).publishList(ownerId, budgetId, randomUUID()),
    ).toBeNull();
  });
});

describe('D8: the snapshot is price-free and store-free', () => {
  test('a manual price on a list item never reaches the published snapshot', async () => {
    const listId = await seedList();
    const published = await pubRepo(ownerId).publishList(
      ownerId,
      budgetId,
      listId,
    );
    const json = JSON.stringify(published!.snapshot);
    // The probe price (399 cents) and any price-ish key must be absent.
    expect(json).not.toContain('399');
    expect(json).not.toContain('manualUnitPrice');
    expect(json).not.toContain('estUnitPrice');
    expect(json).not.toContain('lineTotal');
    // Items carry only the descriptive fields.
    for (const item of published!.snapshot.items) {
      expect(Object.keys(item).sort()).toEqual(
        expect.arrayContaining(['nm', 'qty']),
      );
      expect(item).not.toHaveProperty('manualUnitPrice');
      expect(item).not.toHaveProperty('estUnitPrice');
    }
  });

  test('the public read exposes no owner/budget identity', async () => {
    const listId = await seedList();
    const published = await pubRepo(ownerId).publishList(
      ownerId,
      budgetId,
      listId,
    );
    const view = await pubRepo(ownerId).getPublicBySlug(published!.slug);
    expect(view).not.toBeNull();
    expect(Object.keys(view!).sort()).toEqual([
      'kind',
      'slug',
      'snapshot',
      'title',
    ]);
    const json = JSON.stringify(view);
    expect(json).not.toContain(ownerId);
    expect(json).not.toContain(budgetId);
  });
});

describe('re-publish in place + unpublish', () => {
  test('re-publishing the same list keeps the slug and updates the snapshot', async () => {
    const listId = await seedList();
    const first = await pubRepo(ownerId).publishList(ownerId, budgetId, listId);
    // Mutate the source, then re-publish.
    await listRepo(ownerId).addItem(ownerId, budgetId, listId, {
      nm: 'Bananas',
      qty: 6,
      unit: 'ea',
    });
    const second = await pubRepo(ownerId).publishList(
      ownerId,
      budgetId,
      listId,
    );
    expect(second!.id).toBe(first!.id); // same row
    expect(second!.slug).toBe(first!.slug); // same public slug
    expect(second!.snapshot.items).toHaveLength(3); // reflects the new item

    // Exactly one published row for this source (no duplicate on re-publish).
    const own = await pubRepo(ownerId).listOwn(ownerId);
    expect(own).toHaveLength(1);
  });

  test('unpublish is owner-scoped and idempotent', async () => {
    const listId = await seedList();
    const published = await pubRepo(ownerId).publishList(
      ownerId,
      budgetId,
      listId,
    );
    // A non-owner cannot unpublish it.
    expect(await pubRepo(outsiderId).unpublish(outsiderId, published!.id)).toBe(
      false,
    );
    expect(
      await pubRepo(ownerId).getPublicBySlug(published!.slug),
    ).not.toBeNull();

    // The owner can, and a second unpublish is a no-op.
    expect(await pubRepo(ownerId).unpublish(ownerId, published!.id)).toBe(true);
    expect(await pubRepo(ownerId).unpublish(ownerId, published!.id)).toBe(
      false,
    );
    expect(await pubRepo(ownerId).getPublicBySlug(published!.slug)).toBeNull();
  });

  test('publishing both a list and a recipe lists both for the owner', async () => {
    const listId = await seedList();
    const recipeId = await seedRecipe();
    await pubRepo(ownerId).publishList(ownerId, budgetId, listId);
    await pubRepo(ownerId).publishRecipe(ownerId, budgetId, recipeId);
    const own = await pubRepo(ownerId).listOwn(ownerId);
    expect(own).toHaveLength(2);
    expect(own.map((p) => p.kind).sort()).toEqual(['list', 'recipe']);
  });
});

describe('public read', () => {
  test('an unknown slug returns null', async () => {
    expect(await pubRepo(ownerId).getPublicBySlug('does-not-exist')).toBeNull();
  });

  test('a published recipe reads back its full functional content', async () => {
    const recipeId = await seedRecipe();
    const published = await pubRepo(ownerId).publishRecipe(
      ownerId,
      budgetId,
      recipeId,
    );
    const view = await pubRepo(ownerId).getPublicBySlug(published!.slug);
    expect(view!.kind).toBe('recipe');
    expect(view!.title).toBe('Pancakes');
    expect(view!.snapshot.instructions).toBe('Mix and cook.');
    expect(view!.snapshot.items.map((i) => i.nm).sort()).toEqual([
      'flour',
      'milk',
    ]);
  });

  test('getForImportBySlug returns the publish id + price-free snapshot', async () => {
    const listId = await seedList();
    const published = await pubRepo(ownerId).publishList(
      ownerId,
      budgetId,
      listId,
    );
    const src = await pubRepo(ownerId).getForImportBySlug(published!.slug);
    expect(src).not.toBeNull();
    expect(src!.id).toBe(published!.id); // the back-link provenance
    expect(src!.snapshot.items).toHaveLength(2);
    // Still price-free (D8): the probe price never travels.
    expect(JSON.stringify(src!.snapshot)).not.toContain('399');
    expect(await pubRepo(ownerId).getForImportBySlug('nope')).toBeNull();
  });
});

/**
 * Clone/import round trip (slice 6.1b, plan section 8; D8). A DIFFERENT user
 * imports a published snapshot into a DIFFERENT budget through the same repo
 * primitives the import route orchestrates, proving: the items land in the
 * importer's budget, no personal prices travel, a recipe records provenance, and
 * the importer's own RLS gates the write (a non-member of the target budget
 * cannot import into it).
 */
describe('clone/import a published snapshot (D8, prices resolve locally)', () => {
  test('the owner clones a published list into their OTHER budget', async () => {
    // Publish from budgetId, then import into otherBudgetId (the owner is a
    // member of both, mirroring "clone someone's public list into my budget").
    const listId = await seedList();
    const published = await pubRepo(ownerId).publishList(
      ownerId,
      budgetId,
      listId,
    );
    // Give the owner edit access to the other budget for this test.
    await sql`
      INSERT INTO budget_access (budget_id, shared_with_user_id, shared_with_email, permission, accepted_at)
      VALUES (${otherBudgetId}, ${ownerId}, ${`pub-owner-${RUN_ID}@example.com`}, 'owner', NOW())
      ON CONFLICT DO NOTHING
    `;

    const src = await pubRepo(ownerId).getForImportBySlug(published!.slug);
    const entries = snapshotToEntries(src!.snapshot);
    const newList = await listRepo(ownerId).createList(ownerId, otherBudgetId, {
      nm: src!.snapshot.title,
    });
    await listRepo(ownerId).materializeEntries(
      ownerId,
      otherBudgetId,
      newList!.id,
      [{ entries }],
    );

    const items = await listRepo(ownerId).getItems(
      ownerId,
      otherBudgetId,
      newList!.id,
    );
    expect(items.map((i) => i.nm).sort()).toEqual(['Eggs', 'Milk']);
    // D8: no personal price was carried into the imported items.
    for (const item of items) expect(item.manPrice ?? null).toBeNull();

    await sql`DELETE FROM budget_access WHERE budget_id = ${otherBudgetId} AND shared_with_user_id = ${ownerId}`;
  });

  test('the outsider imports a published recipe into THEIR budget (with provenance)', async () => {
    const recipeId = await seedRecipe();
    const published = await pubRepo(ownerId).publishRecipe(
      ownerId,
      budgetId,
      recipeId,
    );

    // The outsider (owner of otherBudgetId, with NO access to budgetId) imports
    // the public snapshot into their own budget.
    const src = await pubRepo(outsiderId).getForImportBySlug(published!.slug);
    expect(src).not.toBeNull();
    const entries = snapshotToEntries(src!.snapshot);
    const created = await recipeRepo(outsiderId).createRecipe(
      outsiderId,
      otherBudgetId,
      {
        title: src!.snapshot.title,
        instr: src!.snapshot.instructions,
        serv: src!.snapshot.servings,
      },
      { srcPub: src!.id },
    );
    await recipeRepo(outsiderId).replaceIngredients(
      outsiderId,
      otherBudgetId,
      created!.id,
      entries,
    );

    const imported = await recipeRepo(outsiderId).getRecipeById(
      outsiderId,
      otherBudgetId,
      created!.id,
    );
    expect(imported!.title).toBe('Pancakes');
    expect(imported!.srcPub).toBe(published!.id); // source_published_id provenance
    const ings = await recipeRepo(outsiderId).getIngredients(
      outsiderId,
      otherBudgetId,
      created!.id,
    );
    expect(ings.map((i) => i.nm).sort()).toEqual(['flour', 'milk']);
  });

  test('a non-member cannot import into a budget they lack edit access to', async () => {
    // The snapshot read is public, but the WRITE is RLS-gated: the outsider has
    // no access to budgetId, so createList there returns null (no row written).
    const listId = await seedList();
    const published = await pubRepo(ownerId).publishList(
      ownerId,
      budgetId,
      listId,
    );
    const src = await pubRepo(outsiderId).getForImportBySlug(published!.slug);
    expect(src).not.toBeNull(); // public read succeeds
    const blocked = await listRepo(outsiderId).createList(
      outsiderId,
      budgetId, // a budget the outsider cannot edit
      { nm: src!.snapshot.title },
    );
    expect(blocked).toBeNull(); // RLS denied the write
  });
});
