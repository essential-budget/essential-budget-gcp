/**
 * Unit test for RecipeImageRepository (recipe photos plan, slice P.5).
 *
 * A capturing mock is injected as the repository's sql client, so the method
 * bodies run without a database. This proves the SECURITY-RELEVANT QUERY
 * CONSTRUCTION: that the `budget_access` predicate, the row lock, and the
 * pgUserId bind actually reach SQL. The behaviour those statements produce
 * (the cap under a race, promotion, the primary invariant) is proven against
 * real Postgres in integration-tests/recipe-images-rls.test.ts, which the
 * coverage leg does not run.
 *
 * Mirrors recipe-search.repository.test.ts.
 */

import { describe, test, expect } from 'bun:test';
import {
  createRecipeImageRepository,
  RecipeImageCapError,
} from '../recipe-image.repository';
import { RESOURCE_LIMITS } from '@my-eb-app/shared';

interface Captured {
  queries: string[];
  values: unknown[];
}

/**
 * @param responses rows returned per statement, in order. A statement past the
 *   end of the list gets `[]`, which is how "recipe not found" is simulated.
 */
function makeRepo(responses: unknown[][]) {
  const captured: Captured = { queries: [], values: [] };
  let call = 0;

  const mockSql = ((
    strings: TemplateStringsArray | unknown[],
    ...values: unknown[]
  ) => {
    // Called as sql(rows, 'object_path') -> a VALUES-list fragment (the
    // deletion-outbox insert). Pass the rows through so the enclosing query's
    // captured values carry the paths.
    if (Array.isArray(strings) && !('raw' in strings)) return strings;
    captured.queries.push((strings as TemplateStringsArray).join(' ? '));
    captured.values.push(...values);
    return Promise.resolve(responses[call++] ?? []);
  }) as never;

  const repo = createRecipeImageRepository({ transactionClient: mockSql });
  return { repo, captured };
}

const allQueries = (c: Captured) => c.queries.join('\n---\n');

const IMAGE_ROW = {
  id: 'img-1',
  recipe_id: 'r1',
  budget_id: 'b1',
  sort_order: 0,
  is_primary: true,
  sha256: 'a'.repeat(64),
  width: 800,
  height: 600,
  bytes: 1234,
  created_at: new Date('2026-08-02T00:00:00.000Z'),
};

const RECIPE_ROW = {
  id: 'r1',
  budget_id: 'b1',
  title: 'Soup',
  servings: 2,
  archived: false,
  sort_order: 0,
  version: 3,
};

describe('listByRecipe', () => {
  test('joins budget_access and binds pgUserId', async () => {
    const { repo, captured } = makeRepo([[IMAGE_ROW]]);
    await repo.listByRecipe('user-1', 'b1', 'r1');

    const sqlText = allQueries(captured);
    expect(sqlText).toContain('budget_access');
    expect(sqlText).toContain('shared_with_user_id');
    expect(sqlText).toContain('accepted_at IS NOT NULL');
    expect(captured.values).toContain('user-1');
    expect(captured.values).toContain('b1');
    expect(captured.values).toContain('r1');
  });

  test('does NOT require edit permission, so a viewer can see the gallery', async () => {
    // The Premium gate is on upload. Adding a permission predicate here would
    // hide photos from every free collaborator in a Premium owner's budget.
    const { repo, captured } = makeRepo([[IMAGE_ROW]]);
    await repo.listByRecipe('user-1', 'b1', 'r1');
    expect(allQueries(captured)).not.toContain("permission IN ('edit'");
  });

  test('maps the row to the API shape', async () => {
    const { repo } = makeRepo([[IMAGE_ROW]]);
    const [image] = await repo.listByRecipe('user-1', 'b1', 'r1');

    expect(image).toEqual({
      id: 'img-1',
      sort: 0,
      prim: true,
      w: 800,
      h: 600,
      bytes: 1234,
      cre: IMAGE_ROW.created_at,
    });
  });

  test('carries no storage path, so a payload cannot address an object', async () => {
    // Paths are derived from authorized ids at read time. A path in the payload
    // would be a capability the client could tamper with.
    const { repo } = makeRepo([[IMAGE_ROW]]);
    const [image] = await repo.listByRecipe('user-1', 'b1', 'r1');
    expect(Object.keys(image!)).toEqual([
      'id',
      'sort',
      'prim',
      'w',
      'h',
      'bytes',
      'cre',
    ]);
  });
});

describe('the write lock', () => {
  test('insert locks the recipe row with the RLS predicate in the SAME statement', async () => {
    const { repo, captured } = makeRepo([
      [RECIPE_ROW], // lock
      [{ count: '0' }], // count
      [IMAGE_ROW], // insert
      [RECIPE_ROW], // version bump
      [], // shared user ids
      [{ count: '0' }], // ingredient count
    ]);
    await repo.insert('user-1', 'b1', 'r1', {
      id: 'img-1',
      sha256: 'a'.repeat(64),
      width: 800,
      height: 600,
      bytes: 1,
    });

    const lockQuery = captured.queries[0]!;
    expect(lockQuery).toContain('FOR UPDATE OF r');
    // Same statement: splitting the check from the lock reopens the
    // check-then-act window the lock exists to close.
    expect(lockQuery).toContain('budget_access');
    expect(lockQuery).toContain("permission IN ('edit', 'owner')");
  });

  test('insert counts AFTER taking the lock, not before', async () => {
    // Order matters more than presence: counting first and locking second
    // leaves exactly the race that lets two uploads both see room.
    const { repo, captured } = makeRepo([
      [RECIPE_ROW],
      [{ count: '0' }],
      [IMAGE_ROW],
      [RECIPE_ROW],
      [],
      [{ count: '0' }],
    ]);
    await repo.insert('user-1', 'b1', 'r1', {
      id: 'img-1',
      sha256: 'a'.repeat(64),
      width: 1,
      height: 1,
      bytes: 1,
    });

    expect(captured.queries[0]).toContain('FOR UPDATE');
    expect(captured.queries[1]).toContain('count(*)');
  });

  test('remove and setPrimary take the same lock first', async () => {
    for (const run of [
      (r: ReturnType<typeof makeRepo>['repo']) =>
        r.remove('user-1', 'b1', 'r1', 'img-1'),
      (r: ReturnType<typeof makeRepo>['repo']) =>
        r.setPrimary('user-1', 'b1', 'r1', 'img-1'),
    ]) {
      const { repo, captured } = makeRepo([[RECIPE_ROW]]);
      await run(repo);
      expect(captured.queries[0]).toContain('FOR UPDATE OF r');
    }
  });
});

describe('permission denied', () => {
  test('insert returns null and writes nothing when the lock finds no row', async () => {
    // No row means the caller is not a member, or has only view access.
    const { repo, captured } = makeRepo([[]]);
    expect(
      await repo.insert('outsider', 'b1', 'r1', {
        id: 'img-1',
        sha256: 'a'.repeat(64),
        width: 1,
        height: 1,
        bytes: 1,
      }),
    ).toBeNull();
    expect(captured.queries).toHaveLength(1);
    expect(allQueries(captured)).not.toContain('INSERT INTO recipe_images');
  });

  test('remove reports not-deleted and writes nothing', async () => {
    const { repo, captured } = makeRepo([[]]);
    expect(await repo.remove('outsider', 'b1', 'r1', 'img-1')).toEqual({
      deleted: false,
    });
    expect(allQueries(captured)).not.toContain('DELETE FROM recipe_images');
  });

  test('setPrimary reports false and writes nothing', async () => {
    const { repo, captured } = makeRepo([[]]);
    expect(await repo.setPrimary('outsider', 'b1', 'r1', 'img-1')).toBe(false);
    expect(allQueries(captured)).not.toContain('SET is_primary = true');
  });
});

describe('setPrimary statement shape', () => {
  test('clears the old primary and sets the new one as TWO statements', async () => {
    // A single `SET is_primary = (id = $1)` can transiently violate the partial
    // unique index mid-statement, and whether it does is row-order dependent,
    // so it passes locally and flakes in production.
    const { repo, captured } = makeRepo([
      [RECIPE_ROW], // lock
      [IMAGE_ROW], // target lookup
      [], // clear
      [], // set
      [RECIPE_ROW], // bump
      [],
      [{ count: '0' }],
    ]);
    await repo.setPrimary('user-1', 'b1', 'r1', 'img-1');

    const clear = captured.queries.find((q) =>
      q.includes('SET is_primary = false'),
    );
    const set = captured.queries.find((q) =>
      q.includes('SET is_primary = true'),
    );
    expect(clear).toBeDefined();
    expect(set).toBeDefined();
    expect(captured.queries.indexOf(clear!)).toBeLessThan(
      captured.queries.indexOf(set!),
    );
  });
});

describe('the per-recipe cap', () => {
  test('throws RecipeImageCapError at the limit, before inserting anything', async () => {
    const { repo, captured } = makeRepo([
      [RECIPE_ROW], // lock
      [{ count: String(RESOURCE_LIMITS.IMAGES_PER_RECIPE) }], // already full
    ]);

    await expect(
      repo.insert('user-1', 'b1', 'r1', {
        id: 'img-1',
        sha256: 'a'.repeat(64),
        width: 1,
        height: 1,
        bytes: 1,
      }),
    ).rejects.toThrow(RecipeImageCapError);

    // No row written, and no version bump, so a refused upload does not emit an
    // SSE event that tells every collaborator something changed.
    expect(allQueries(captured)).not.toContain('INSERT INTO recipe_images');
    expect(allQueries(captured)).not.toContain('version = r.version + 1');
  });

  test('the error carries the limit, so the route can state it', async () => {
    const error = new RecipeImageCapError(RESOURCE_LIMITS.IMAGES_PER_RECIPE);
    expect(error.limit).toBe(RESOURCE_LIMITS.IMAGES_PER_RECIPE);
    expect(error.name).toBe('RecipeImageCapError');
    expect(error.message).toContain(String(RESOURCE_LIMITS.IMAGES_PER_RECIPE));
  });
});

describe('deleting a photo queues its objects ATOMICALLY (P.9a review)', () => {
  const PRIMARY_ROW = { ...IMAGE_ROW, is_primary: false };

  test('enqueues both variants on the SAME client as the row delete', async () => {
    // The injected client IS the transaction, so an INSERT that appears here at
    // all is an INSERT inside it. That is the property: the row and the durable
    // deletion record commit or roll back together. Enqueueing afterwards, from
    // the route with the global client, orphans the objects whenever the process
    // dies between the two, with the row already gone to point at them.
    const { repo, captured } = makeRepo([
      [RECIPE_ROW], // lock
      [PRIMARY_ROW], // the deleted row (not primary, so no promotion)
      [], // enqueue
      [RECIPE_ROW], // version bump
      [], // shared user ids
      [{ count: '0' }], // ingredient count
    ]);

    expect(await repo.remove('user-1', 'b1', 'r1', 'img-1')).toEqual({
      deleted: true,
    });

    const enqueue = captured.queries.find((q) =>
      /INSERT INTO pending_storage_deletions/.test(q),
    );
    expect(enqueue).toBeDefined();
    const paths = JSON.stringify(captured.values);
    expect(paths).toContain('recipes/b1/r1/img-1.jpg');
    expect(paths).toContain('recipes/b1/r1/img-1_thumb.jpg');
  });

  test('derives the paths from the authorized ids, never from the row', async () => {
    // Same rule as the serve route: a stored path would be a capability. The
    // row that came back is deliberately not consulted for a path.
    const { repo, captured } = makeRepo([
      [RECIPE_ROW],
      [{ ...PRIMARY_ROW, id: 'img-1' }],
      [],
      [RECIPE_ROW],
      [],
      [{ count: '0' }],
    ]);
    await repo.remove('user-1', 'budget-9', 'recipe-9', 'image-9');
    const paths = JSON.stringify(captured.values);
    expect(paths).toContain('recipes/budget-9/recipe-9/image-9.jpg');
  });

  test('enqueues nothing when the caller cannot write the recipe', async () => {
    const { repo, captured } = makeRepo([[]]); // lock finds no row
    await repo.remove('outsider', 'b1', 'r1', 'img-1');
    expect(allQueries(captured)).not.toContain('pending_storage_deletions');
  });

  test('enqueues nothing when the row was already gone (idempotent repeat)', async () => {
    // A retried delete must not queue a second deletion for objects the first
    // pass already queued.
    const { repo, captured } = makeRepo([
      [RECIPE_ROW], // lock
      [], // DELETE matched nothing
    ]);
    expect(await repo.remove('user-1', 'b1', 'r1', 'img-1')).toEqual({
      deleted: false,
    });
    expect(allQueries(captured)).not.toContain('pending_storage_deletions');
  });

  test('enqueues before the version bump, so an SSE failure cannot skip it', async () => {
    const { repo, captured } = makeRepo([
      [RECIPE_ROW],
      [PRIMARY_ROW],
      [],
      [RECIPE_ROW],
      [],
      [{ count: '0' }],
    ]);
    await repo.remove('user-1', 'b1', 'r1', 'img-1');
    const enqueueAt = captured.queries.findIndex((q) =>
      /pending_storage_deletions/.test(q),
    );
    const bumpAt = captured.queries.findIndex((q) =>
      /UPDATE recipes r SET version/.test(q),
    );
    expect(enqueueAt).toBeGreaterThan(-1);
    expect(bumpAt).toBeGreaterThan(enqueueAt);
  });
});
