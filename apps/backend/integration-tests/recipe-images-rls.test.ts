/**
 * Recipe photo repository: RLS, the per-recipe cap, and the primary invariant
 * (recipe photos plan, slice P.5).
 *
 * The concurrency tests are the reason this slice takes a row lock at all. Each
 * one fails without it, and each failure is silent: the cap is quietly
 * exceeded, or a recipe ends up with two primary photos, or with none while it
 * still has photos. None of that raises an error at the time.
 *
 * DB-direct against real Postgres, matching recipe-rls.test.ts.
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
import {
  createRecipeImageRepository,
  RecipeImageCapError,
} from '../src/repositories/recipe-image.repository';
import { createRecipeRepository } from '../src/repositories/recipe.repository';
import { redisService } from '../src/services/redis';
import { RESOURCE_LIMITS } from '@my-eb-app/shared';

const FIREBASE_UID = (id: string) => `firebase_${id}`;
const RUN_ID = randomUUID().slice(0, 8);

let ownerId: string;
let viewerId: string;
let outsiderId: string;
let budgetId: string;
let otherBudgetId: string;
let recipeId: string;
let publishSpy: ReturnType<typeof spyOn>;

const repo = (uid: string) =>
  createRecipeImageRepository({ firebaseUid: FIREBASE_UID(uid) });

async function makeUser(label: string): Promise<string> {
  const id = randomUUID();
  await sql`
    INSERT INTO users (id, firebase_uid, email)
    VALUES (${id}, ${FIREBASE_UID(id)}, ${`recipe-img-${label}-${RUN_ID}@example.com`})
  `;
  return id;
}

const photo = (n: number) => ({
  id: randomUUID(),
  sha256: `${n}`.padStart(64, '0'),
  width: 800,
  height: 600,
  bytes: 1000 + n,
});

beforeAll(async () => {
  ownerId = await makeUser('owner');
  viewerId = await makeUser('viewer');
  outsiderId = await makeUser('outsider');
  budgetId = randomUUID();
  otherBudgetId = randomUUID();
  await sql`INSERT INTO budgets (id, name, currency) VALUES (${budgetId}, 'Recipe Images', 'USD')`;
  await sql`INSERT INTO budgets (id, name, currency) VALUES (${otherBudgetId}, 'Other', 'USD')`;
  await sql`
    INSERT INTO budget_access (budget_id, shared_with_user_id, shared_with_email, permission, accepted_at)
    VALUES
      (${budgetId}, ${ownerId}, ${`recipe-img-owner-${RUN_ID}@example.com`}, 'owner', NOW()),
      (${budgetId}, ${viewerId}, ${`recipe-img-viewer-${RUN_ID}@example.com`}, 'view', NOW()),
      (${otherBudgetId}, ${outsiderId}, ${`recipe-img-outsider-${RUN_ID}@example.com`}, 'owner', NOW())
  `;
});

afterAll(async () => {
  await sql`DELETE FROM budgets WHERE id IN (${budgetId}, ${otherBudgetId})`;
  await sql`DELETE FROM users WHERE id IN (${ownerId}, ${viewerId}, ${outsiderId})`;
});

beforeEach(async () => {
  publishSpy = spyOn(redisService, 'publish').mockImplementation(
    () => Promise.resolve() as Promise<never>,
  );
  const created = await createRecipeRepository({
    firebaseUid: FIREBASE_UID(ownerId),
  }).createRecipe(ownerId, budgetId, { title: 'Photo recipe' });
  recipeId = created!.id;
});

afterEach(async () => {
  publishSpy.mockRestore();
  await sql`DELETE FROM recipes WHERE id = ${recipeId}`;
});

describe('RLS', () => {
  test('an outsider can neither read nor write', async () => {
    await repo(ownerId).insert(ownerId, budgetId, recipeId, photo(1));

    expect(
      await repo(outsiderId).listByRecipe(outsiderId, budgetId, recipeId),
    ).toEqual([]);
    expect(
      await repo(outsiderId).insert(outsiderId, budgetId, recipeId, photo(2)),
    ).toBeNull();
    expect(
      (await repo(outsiderId).remove(outsiderId, budgetId, recipeId, 'x'))
        .deleted,
    ).toBe(false);
  });

  test('a viewer can READ but not write', async () => {
    // The Premium gate is on upload; read access is membership only, so a free
    // collaborator in a Premium owner's budget still sees the gallery.
    const inserted = await repo(ownerId).insert(
      ownerId,
      budgetId,
      recipeId,
      photo(1),
    );

    expect(
      await repo(viewerId).listByRecipe(viewerId, budgetId, recipeId),
    ).toHaveLength(1);

    expect(
      await repo(viewerId).insert(viewerId, budgetId, recipeId, photo(2)),
    ).toBeNull();
    expect(
      (await repo(viewerId).remove(viewerId, budgetId, recipeId, inserted!.id))
        .deleted,
    ).toBe(false);
    expect(
      await repo(viewerId).setPrimary(
        viewerId,
        budgetId,
        recipeId,
        inserted!.id,
      ),
    ).toBe(false);
  });

  test('a mismatched budget id cannot reach another budget’s recipe', async () => {
    expect(
      await repo(outsiderId).insert(
        outsiderId,
        otherBudgetId,
        recipeId,
        photo(1),
      ),
    ).toBeNull();
  });
});

describe('the per-recipe cap', () => {
  test('refuses the eleventh photo', async () => {
    for (let i = 0; i < RESOURCE_LIMITS.IMAGES_PER_RECIPE; i++) {
      expect(
        await repo(ownerId).insert(ownerId, budgetId, recipeId, photo(i)),
      ).not.toBeNull();
    }
    await expect(
      repo(ownerId).insert(ownerId, budgetId, recipeId, photo(99)),
    ).rejects.toThrow(RecipeImageCapError);
  });

  test('the cap holds when two inserts race at the boundary', async () => {
    // Deterministic, and it took two attempts to get there.
    //
    // Firing two inserts with Promise.allSettled does not test this: the first
    // usually commits before the second counts, so it passes with or without
    // the lock. Holding the lock and asserting a single insert blocks does not
    // test it either, because the version bump at the end of the insert blocks
    // on the same row whether or not the count was taken under a lock.
    //
    // This forces the interleave. Both inserts are started while the recipe row
    // is locked from outside, so they queue at the same point. Releasing the
    // lock lets them proceed together, which is exactly the window where an
    // unlocked count reads a stale 9 twice and both rows land.
    for (let i = 0; i < RESOURCE_LIMITS.IMAGES_PER_RECIPE - 1; i++) {
      await repo(ownerId).insert(ownerId, budgetId, recipeId, photo(i));
    }

    const racers: Promise<unknown>[] = [];
    await sql.begin(async (tx) => {
      await tx`SELECT id FROM recipes WHERE id = ${recipeId} FOR UPDATE`;
      racers.push(
        repo(ownerId)
          .insert(ownerId, budgetId, recipeId, photo(50))
          .catch(() => null),
        repo(ownerId)
          .insert(ownerId, budgetId, recipeId, photo(51))
          .catch(() => null),
      );
      // Both are now queued behind this transaction's lock.
      await new Promise((resolve) => setTimeout(resolve, 400));
    });

    await Promise.all(racers);

    const [{ count }] = await sql<Array<{ count: string }>>`
      SELECT count(*)::text AS count FROM recipe_images WHERE recipe_id = ${recipeId}
    `;
    expect(Number(count)).toBe(RESOURCE_LIMITS.IMAGES_PER_RECIPE);
  });
});

describe('the primary photo', () => {
  test('the first photo becomes primary automatically', async () => {
    const first = await repo(ownerId).insert(
      ownerId,
      budgetId,
      recipeId,
      photo(1),
    );
    expect(first!.prim).toBe(true);

    const second = await repo(ownerId).insert(
      ownerId,
      budgetId,
      recipeId,
      photo(2),
    );
    expect(second!.prim).toBe(false);
  });

  test('two racing setPrimary calls both SUCCEED and leave exactly one primary', async () => {
    // "exactly one primary" alone proves nothing here: the partial unique index
    // guarantees that whatever the code does, so the assertion passes even with
    // the row lock deleted. What the lock actually buys is that neither caller
    // FAILS: unserialised, the two clear-then-set pairs interleave and one hits
    // a transient unique violation against that index.
    //
    // So both promises must fulfil, and the race is forced the same way as the
    // cap test rather than hoped for.
    const a = await repo(ownerId).insert(ownerId, budgetId, recipeId, photo(1));
    const b = await repo(ownerId).insert(ownerId, budgetId, recipeId, photo(2));
    const c = await repo(ownerId).insert(ownerId, budgetId, recipeId, photo(3));

    const racers: Promise<boolean>[] = [];
    await sql.begin(async (tx) => {
      await tx`SELECT id FROM recipes WHERE id = ${recipeId} FOR UPDATE`;
      racers.push(
        repo(ownerId).setPrimary(ownerId, budgetId, recipeId, b!.id),
        repo(ownerId).setPrimary(ownerId, budgetId, recipeId, c!.id),
      );
      await new Promise((resolve) => setTimeout(resolve, 400));
    });

    const settled = await Promise.allSettled(racers);
    expect(settled.every((r) => r.status === 'fulfilled')).toBe(true);

    const rows = await sql<Array<{ id: string }>>`
      SELECT id FROM recipe_images WHERE recipe_id = ${recipeId} AND is_primary
    `;
    expect(rows).toHaveLength(1);
    expect([b!.id, c!.id]).toContain(rows[0]!.id);
    expect(rows[0]!.id).not.toBe(a!.id);
  });

  test('deleting the primary promotes exactly one successor', async () => {
    const first = await repo(ownerId).insert(
      ownerId,
      budgetId,
      recipeId,
      photo(1),
    );
    await repo(ownerId).insert(ownerId, budgetId, recipeId, photo(2));
    await repo(ownerId).insert(ownerId, budgetId, recipeId, photo(3));

    await repo(ownerId).remove(ownerId, budgetId, recipeId, first!.id);

    const rows = await sql<Array<{ id: string; sort_order: number }>>`
      SELECT id, sort_order FROM recipe_images
      WHERE recipe_id = ${recipeId} AND is_primary
    `;
    expect(rows).toHaveLength(1);
    // Promotion follows display order, so the gallery's first photo is the one
    // that becomes primary.
    expect(rows[0]!.sort_order).toBe(1);
  });

  test('deleting a NON-primary leaves the primary alone', async () => {
    const first = await repo(ownerId).insert(
      ownerId,
      budgetId,
      recipeId,
      photo(1),
    );
    const second = await repo(ownerId).insert(
      ownerId,
      budgetId,
      recipeId,
      photo(2),
    );

    await repo(ownerId).remove(ownerId, budgetId, recipeId, second!.id);

    const rows = await sql<Array<{ id: string }>>`
      SELECT id FROM recipe_images WHERE recipe_id = ${recipeId} AND is_primary
    `;
    expect(rows).toHaveLength(1);
    expect(rows[0]!.id).toBe(first!.id);
  });

  test('deleting the last photo leaves no primary and does not error', async () => {
    const only = await repo(ownerId).insert(
      ownerId,
      budgetId,
      recipeId,
      photo(1),
    );
    expect(
      (await repo(ownerId).remove(ownerId, budgetId, recipeId, only!.id))
        .deleted,
    ).toBe(true);

    const rows = await sql<Array<{ id: string }>>`
      SELECT id FROM recipe_images WHERE recipe_id = ${recipeId}
    `;
    expect(rows).toHaveLength(0);
  });
});

describe('delete idempotency', () => {
  test('removing a photo that is already gone is not an error', async () => {
    // A retried request must not fail.
    const only = await repo(ownerId).insert(
      ownerId,
      budgetId,
      recipeId,
      photo(1),
    );
    expect(
      (await repo(ownerId).remove(ownerId, budgetId, recipeId, only!.id))
        .deleted,
    ).toBe(true);
    expect(
      (await repo(ownerId).remove(ownerId, budgetId, recipeId, only!.id))
        .deleted,
    ).toBe(false);
  });
});

describe('SSE', () => {
  test('every mutation publishes exactly one recipe event', async () => {
    publishSpy.mockClear();

    const inserted = await repo(ownerId).insert(
      ownerId,
      budgetId,
      recipeId,
      photo(1),
    );
    expect(publishSpy).toHaveBeenCalledTimes(1);

    await repo(ownerId).insert(ownerId, budgetId, recipeId, photo(2));
    await repo(ownerId).setPrimary(ownerId, budgetId, recipeId, inserted!.id);
    await repo(ownerId).remove(ownerId, budgetId, recipeId, inserted!.id);

    // insert, insert, setPrimary, remove
    expect(publishSpy).toHaveBeenCalledTimes(4);
  });

  test('a refused mutation publishes nothing', async () => {
    publishSpy.mockClear();
    await repo(viewerId).insert(viewerId, budgetId, recipeId, photo(1));
    expect(publishSpy).not.toHaveBeenCalled();
  });

  test('the event bumps the recipe version, so clients refetch', async () => {
    const [before] = await sql<Array<{ version: number }>>`
      SELECT version FROM recipes WHERE id = ${recipeId}
    `;
    await repo(ownerId).insert(ownerId, budgetId, recipeId, photo(1));
    const [after] = await sql<Array<{ version: number }>>`
      SELECT version FROM recipes WHERE id = ${recipeId}
    `;
    expect(after!.version).toBeGreaterThan(before!.version);
  });
});

describe('deleting a photo queues its objects in the SAME transaction', () => {
  const queuedFor = async (imageId: string): Promise<string[]> =>
    (
      await sql<Array<{ object_path: string }>>`
        SELECT object_path FROM pending_storage_deletions
        WHERE object_path LIKE ${`%${imageId}%`}
      `
    )
      .map((r) => r.object_path)
      .sort();

  test('both variants are on the queue once the delete has committed', async () => {
    const only = await repo(ownerId).insert(
      ownerId,
      budgetId,
      recipeId,
      photo(1),
    );
    expect(await queuedFor(only!.id)).toEqual([]);

    await repo(ownerId).remove(ownerId, budgetId, recipeId, only!.id);

    expect(await queuedFor(only!.id)).toEqual(
      [
        `recipes/${budgetId}/${recipeId}/${only!.id}.jpg`,
        `recipes/${budgetId}/${recipeId}/${only!.id}_thumb.jpg`,
      ].sort(),
    );
    await sql`DELETE FROM pending_storage_deletions WHERE object_path LIKE ${`%${only!.id}%`}`;
  });

  test('a refused delete queues nothing', async () => {
    // A viewer cannot delete, so nothing may be queued either. If the enqueue
    // ran outside the permission check, a read-only member could make the
    // owner's photos disappear from storage.
    const only = await repo(ownerId).insert(
      ownerId,
      budgetId,
      recipeId,
      photo(2),
    );
    await repo(viewerId).remove(viewerId, budgetId, recipeId, only!.id);
    expect(await queuedFor(only!.id)).toEqual([]);
    await repo(ownerId).remove(ownerId, budgetId, recipeId, only!.id);
    await sql`DELETE FROM pending_storage_deletions WHERE object_path LIKE ${`%${only!.id}%`}`;
  });

  test('a repeated delete does not queue the objects twice', async () => {
    const only = await repo(ownerId).insert(
      ownerId,
      budgetId,
      recipeId,
      photo(3),
    );
    await repo(ownerId).remove(ownerId, budgetId, recipeId, only!.id);
    await repo(ownerId).remove(ownerId, budgetId, recipeId, only!.id);
    expect(await queuedFor(only!.id)).toHaveLength(2);
    await sql`DELETE FROM pending_storage_deletions WHERE object_path LIKE ${`%${only!.id}%`}`;
  });
});
