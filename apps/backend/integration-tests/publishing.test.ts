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
    expect(published!.published.kind).toBe('list');
    expect(published!.published.title).toBe('Weekly groceries');
    expect(published!.published.slug).toMatch(/^weekly-groceries-[a-z0-9]{6}$/);
    expect(published!.published.srcListId).toBe(listId);
    expect(published!.published.snapshot.items).toHaveLength(2);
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
    expect(published!.published.kind).toBe('recipe');
    expect(published!.published.snapshot.instructions).toBe('Mix and cook.');
    expect(published!.published.snapshot.servings).toBe(4);
    expect(published!.published.snapshot.items).toHaveLength(2);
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
    const json = JSON.stringify(published!.published.snapshot);
    // The probe price (399 cents) and any price-ish key must be absent.
    expect(json).not.toContain('399');
    expect(json).not.toContain('manualUnitPrice');
    expect(json).not.toContain('estUnitPrice');
    expect(json).not.toContain('lineTotal');
    // Items carry only the descriptive fields.
    for (const item of published!.published.snapshot.items) {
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
    const view = await pubRepo(ownerId).getPublicBySlug(
      published!.published.slug,
    );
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
    expect(second!.published.id).toBe(first!.published.id); // same row
    expect(second!.published.slug).toBe(first!.published.slug); // same public slug
    expect(second!.published.snapshot.items).toHaveLength(3); // reflects the new item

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
    expect(
      await pubRepo(outsiderId).unpublish(outsiderId, published!.published.id),
    ).toBe(false);
    expect(
      await pubRepo(ownerId).getPublicBySlug(published!.published.slug),
    ).not.toBeNull();

    // The owner can, and a second unpublish is a no-op.
    expect(
      await pubRepo(ownerId).unpublish(ownerId, published!.published.id),
    ).toBe(true);
    expect(
      await pubRepo(ownerId).unpublish(ownerId, published!.published.id),
    ).toBe(false);
    expect(
      await pubRepo(ownerId).getPublicBySlug(published!.published.slug),
    ).toBeNull();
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
    const view = await pubRepo(ownerId).getPublicBySlug(
      published!.published.slug,
    );
    expect(view!.kind).toBe('recipe');
    expect(view!.title).toBe('Pancakes');
    expect(view!.snapshot.instructions).toBe('Mix and cook.');
    expect(view!.snapshot.items.map((i) => i.nm).sort()).toEqual([
      'flour',
      'milk',
    ]);
  });

  test('getBySlugWithId returns the publish id + price-free snapshot', async () => {
    const listId = await seedList();
    const published = await pubRepo(ownerId).publishList(
      ownerId,
      budgetId,
      listId,
    );
    const src = await pubRepo(ownerId).getBySlugWithId(
      published!.published.slug,
    );
    expect(src).not.toBeNull();
    expect(src!.id).toBe(published!.published.id); // the back-link provenance
    expect(src!.snapshot.items).toHaveLength(2);
    // Still price-free (D8): the probe price never travels.
    expect(JSON.stringify(src!.snapshot)).not.toContain('399');
    expect(await pubRepo(ownerId).getBySlugWithId('nope')).toBeNull();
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

    const src = await pubRepo(ownerId).getBySlugWithId(
      published!.published.slug,
    );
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
    const src = await pubRepo(outsiderId).getBySlugWithId(
      published!.published.slug,
    );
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
    expect(imported!.srcPub).toBe(published!.published.id); // source_published_id provenance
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
    const src = await pubRepo(outsiderId).getBySlugWithId(
      published!.published.slug,
    );
    expect(src).not.toBeNull(); // public read succeeds
    const blocked = await listRepo(outsiderId).createList(
      outsiderId,
      budgetId, // a budget the outsider cannot edit
      { nm: src!.snapshot.title },
    );
    expect(blocked).toBeNull(); // RLS denied the write
  });
});

// ---------------------------------------------------------------------------
// Photos travel with a published recipe (recipe photos plan, P.9a; decisions 4, 8)
// ---------------------------------------------------------------------------

/** Insert a photo row directly: the upload path (moderation, storage, the
 *  premium gate) is P.6a's, and re-running it here would test that slice. */
async function seedPhoto(
  recipeId: string,
  opts: { primary?: boolean; sort?: number } = {},
): Promise<string> {
  const id = randomUUID();
  await sql`
    INSERT INTO recipe_images
      (id, recipe_id, budget_id, sort_order, is_primary, sha256, width, height,
       bytes, created_by_user_id)
    VALUES
      (${id}, ${recipeId}::uuid, ${budgetId}::uuid, ${opts.sort ?? 0},
       ${opts.primary ?? false}, ${randomUUID().replace(/-/g, '')},
       1200, 900, 50000, ${ownerId}::uuid)
  `;
  return id;
}

/** Sorted in JS, not SQL: the database's collation orders `_thumb.jpg` before
 *  `.jpg`, which makes an otherwise-correct assertion fail on ordering alone. */
const queuedPaths = async (): Promise<string[]> =>
  (
    await sql<Array<{ object_path: string }>>`
      SELECT object_path FROM pending_storage_deletions
      WHERE object_path LIKE 'published/%'
    `
  )
    .map((r) => r.object_path)
    .sort();

describe('a published recipe carries its photos', () => {
  beforeEach(async () => {
    await sql`DELETE FROM pending_storage_deletions WHERE object_path LIKE 'published/%'`;
  });

  test('the snapshot carries id, order, primary and dimensions - and nothing else', async () => {
    const recipeId = await seedRecipe();
    const a = await seedPhoto(recipeId, { primary: true, sort: 0 });
    const b = await seedPhoto(recipeId, { sort: 1 });

    const out = await pubRepo(ownerId).publishRecipe(
      ownerId,
      budgetId,
      recipeId,
    );

    expect(out!.published.snapshot.images).toEqual([
      { id: a, sort: 0, prim: true, w: 1200, h: 900 },
      { id: b, sort: 1, prim: false, w: 1200, h: 900 },
    ]);
    // No sha256 and no byte count: those describe the publisher's own storage
    // and are of no use to a reader.
    const json = JSON.stringify(out!.published.snapshot);
    expect(json).not.toContain('sha');
    expect(json).not.toContain('bytes');
  });

  test('the outcome tells the caller exactly what to copy, and from where', async () => {
    const recipeId = await seedRecipe();
    const a = await seedPhoto(recipeId, { primary: true });
    const out = await pubRepo(ownerId).publishRecipe(
      ownerId,
      budgetId,
      recipeId,
    );
    expect(out!.imagesToCopy.map((i) => i.id)).toEqual([a]);
    expect(out!.sourceRecipeId).toBe(recipeId);
    expect(out!.sourceBudgetId).toBe(budgetId);
  });

  test('a recipe with no photos omits images entirely', async () => {
    // Absent, not an empty array: a snapshot published before photos existed
    // and one published from a photo-less recipe must be the same document.
    const recipeId = await seedRecipe();
    const out = await pubRepo(ownerId).publishRecipe(
      ownerId,
      budgetId,
      recipeId,
    );
    expect(out!.published.snapshot.images).toBeUndefined();
    expect(out!.imagesToCopy).toEqual([]);
  });

  test('a published LIST never grows an images key', async () => {
    const listId = await seedList();
    const out = await pubRepo(ownerId).publishList(ownerId, budgetId, listId);
    expect(out!.published.snapshot.images).toBeUndefined();
    expect(out!.sourceRecipeId).toBeNull();
  });

  test('the public read exposes the photos to anyone', async () => {
    const recipeId = await seedRecipe();
    const a = await seedPhoto(recipeId, { primary: true });
    const out = await pubRepo(ownerId).publishRecipe(
      ownerId,
      budgetId,
      recipeId,
    );
    // A repository with NO user context at all, which is what the public route
    // uses.
    const view = await createPublishedItemSetRepository().getPublicBySlug(
      out!.published.slug,
    );
    expect(view!.snapshot.images!.map((i) => i.id)).toEqual([a]);
  });
});

describe('republishing REPLACES the published photo set', () => {
  beforeEach(async () => {
    await sql`DELETE FROM pending_storage_deletions WHERE object_path LIKE 'published/%'`;
  });

  test('a photo dropped since the last publish has its published copy retired', async () => {
    // The sweep keys on the published ROW, which still exists, so it would
    // never collect these. If the re-publish does not enqueue them, nothing
    // ever will and they are a permanent cost.
    const recipeId = await seedRecipe();
    const keep = await seedPhoto(recipeId, { primary: true, sort: 0 });
    const drop = await seedPhoto(recipeId, { sort: 1 });
    const first = await pubRepo(ownerId).publishRecipe(
      ownerId,
      budgetId,
      recipeId,
    );
    const publishedId = first!.published.id;

    await sql`DELETE FROM recipe_images WHERE id = ${drop}::uuid`;
    const second = await pubRepo(ownerId).publishRecipe(
      ownerId,
      budgetId,
      recipeId,
    );

    expect(second!.published.id).toBe(publishedId); // same row, same slug
    expect(second!.published.snapshot.images!.map((i) => i.id)).toEqual([keep]);
    expect(await queuedPaths()).toEqual([
      `published/${publishedId}/${drop}.jpg`,
      `published/${publishedId}/${drop}_thumb.jpg`,
    ]);
  });

  test('a photo that survives the republish is NOT retired', async () => {
    const recipeId = await seedRecipe();
    await seedPhoto(recipeId, { primary: true });
    await pubRepo(ownerId).publishRecipe(ownerId, budgetId, recipeId);
    await pubRepo(ownerId).publishRecipe(ownerId, budgetId, recipeId);
    expect(await queuedPaths()).toEqual([]);
  });
});

describe('unpublishing takes the published copies with it', () => {
  beforeEach(async () => {
    await sql`DELETE FROM pending_storage_deletions WHERE object_path LIKE 'published/%'`;
  });

  test('every published copy is enqueued for deletion', async () => {
    const recipeId = await seedRecipe();
    const a = await seedPhoto(recipeId, { primary: true, sort: 0 });
    const b = await seedPhoto(recipeId, { sort: 1 });
    const out = await pubRepo(ownerId).publishRecipe(
      ownerId,
      budgetId,
      recipeId,
    );
    const publishedId = out!.published.id;

    expect(await pubRepo(ownerId).unpublish(ownerId, publishedId)).toBe(true);

    expect(await queuedPaths()).toEqual(
      [
        `published/${publishedId}/${a}.jpg`,
        `published/${publishedId}/${a}_thumb.jpg`,
        `published/${publishedId}/${b}.jpg`,
        `published/${publishedId}/${b}_thumb.jpg`,
      ].sort(),
    );
  });

  test('the publisher KEEPS their own photos: only the published copies go', async () => {
    // The copies are the published row's alone. Unpublishing must not touch the
    // gallery in the publisher's own budget.
    const recipeId = await seedRecipe();
    await seedPhoto(recipeId, { primary: true });
    const out = await pubRepo(ownerId).publishRecipe(
      ownerId,
      budgetId,
      recipeId,
    );
    await pubRepo(ownerId).unpublish(ownerId, out!.published.id);

    const [{ count }] = await sql<Array<{ count: string }>>`
      SELECT count(*)::text AS count FROM recipe_images
      WHERE recipe_id = ${recipeId}::uuid
    `;
    expect(Number(count)).toBe(1);
    const queued = await sql<Array<{ object_path: string }>>`
      SELECT object_path FROM pending_storage_deletions
      WHERE object_path LIKE 'recipes/%'
    `;
    expect(queued).toHaveLength(0);
  });

  test('a foreign unpublish enqueues nothing (owner-scoped)', async () => {
    const recipeId = await seedRecipe();
    await seedPhoto(recipeId, { primary: true });
    const out = await pubRepo(ownerId).publishRecipe(
      ownerId,
      budgetId,
      recipeId,
    );
    expect(
      await pubRepo(outsiderId).unpublish(outsiderId, out!.published.id),
    ).toBe(false);
    expect(await queuedPaths()).toEqual([]);
  });
});

describe('an import is independent of the publisher (P.9b, A2)', () => {
  beforeEach(async () => {
    await sql`DELETE FROM pending_storage_deletions WHERE object_path LIKE 'published/%' OR object_path LIKE 'recipes/%'`;
  });

  test('unpublishing touches ONLY published objects, never an importer copy', async () => {
    // This is the mechanism that makes decision 8 hold end to end. An importer's
    // photos are their own rows under their own budget prefix, so the publisher
    // withdrawing the recipe can reach none of them. If unpublish ever enqueued
    // a `recipes/` path, every import of that recipe would lose its gallery.
    const recipeId = await seedRecipe();
    const publisherPhoto = await seedPhoto(recipeId, { primary: true });
    const out = await pubRepo(ownerId).publishRecipe(
      ownerId,
      budgetId,
      recipeId,
    );

    // Stand in for the import: a row of the importer's own, in their own budget.
    const importedRecipeId = randomUUID();
    await sql`
      INSERT INTO recipes (id, budget_id, title, created_by_user_id, sort_order,
                           source_published_id)
      VALUES (${importedRecipeId}, ${otherBudgetId}::uuid, 'Imported stew',
              ${outsiderId}::uuid, 0, ${out!.published.id}::uuid)
    `;
    const importedPhoto = randomUUID();
    await sql`
      INSERT INTO recipe_images
        (id, recipe_id, budget_id, sort_order, is_primary, sha256, width, height,
         bytes, created_by_user_id)
      VALUES
        (${importedPhoto}, ${importedRecipeId}::uuid, ${otherBudgetId}::uuid, 0,
         true, ${'c'.repeat(64)}, 1200, 900, 50000, ${outsiderId}::uuid)
    `;

    await pubRepo(ownerId).unpublish(ownerId, out!.published.id);

    // The importer's row survives, and nothing of theirs was queued for deletion.
    const [{ count }] = await sql<Array<{ count: string }>>`
      SELECT count(*)::text AS count FROM recipe_images
      WHERE id = ${importedPhoto}::uuid
    `;
    expect(Number(count)).toBe(1);
    const queued = (
      await sql<Array<{ object_path: string }>>`
        SELECT object_path FROM pending_storage_deletions
      `
    ).map((r) => r.object_path);
    expect(queued.some((p) => p.startsWith('recipes/'))).toBe(false);
    expect(queued).toContain(
      `published/${out!.published.id}/${publisherPhoto}.jpg`,
    );

    await sql`DELETE FROM recipes WHERE id = ${importedRecipeId}::uuid`;
  });
});
