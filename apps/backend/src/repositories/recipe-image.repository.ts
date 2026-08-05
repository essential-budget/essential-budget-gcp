/**
 * Recipe photo repository (recipe photos plan, slice P.5).
 *
 * Same security contract as every other budget-scoped repository: atomic RLS
 * against `budget_access` in every statement, mutations inside
 * `executeInTransaction()`, pgUserId for all database work and firebaseUid for
 * SSE routing only.
 *
 * EVERY MUTATION TAKES THE RECIPE ROW LOCK FIRST. That single `FOR UPDATE` is
 * what makes the rest correct, and each of the three writes depends on it for a
 * different reason:
 *
 * - `insert` counts existing photos under the lock. Without it two concurrent
 *   uploads both read nine and both insert, and the cap is exceeded by exactly
 *   the traffic it exists to bound.
 * - `remove` deletes and then promotes a successor under the same lock, so two
 *   concurrent deletes cannot both decide to promote.
 * - `setPrimary` clears the old primary and sets the new one as TWO statements
 *   under the lock. A single `SET is_primary = (id = $1)` can raise a transient
 *   unique violation against the partial index mid-statement, and whether it
 *   does depends on row order, so it passes locally and flakes in production.
 *
 * The lock statement is also the RLS check: the join and the permission
 * predicate are in the same statement, so there is no window between deciding
 * the caller may write and writing.
 */

import { BaseRepository, type RepositoryOptions } from './base.repository';
import { createRecipeEvent } from '../types/events';
import { recipeImagePaths } from '../services/shopping/recipe-image.service';
import { enqueueStorageDeletions } from './storage-deletion.repository';
import { RESOURCE_LIMITS } from '@my-eb-app/shared';
import type { RecipeImage } from '@my-eb-app/shared/schemas/budget-tracker';

interface RecipeImageRow {
  id: string;
  recipe_id: string;
  budget_id: string;
  sort_order: number;
  is_primary: boolean;
  sha256: string;
  width: number;
  height: number;
  bytes: number;
  created_at: Date;
}

interface RecipeRowForEvent {
  id: string;
  budget_id: string;
  title: string;
  servings: number | null;
  archived: boolean;
  sort_order: number;
  version: number;
}

function rowToImage(row: RecipeImageRow): RecipeImage {
  return {
    id: row.id,
    sort: row.sort_order,
    prim: row.is_primary,
    w: row.width,
    h: row.height,
    bytes: row.bytes,
    cre: row.created_at,
  };
}

/** Raised when the per-recipe cap would be exceeded. The route turns this into
 *  the cap message; it is separate from a moderation refusal because the user's
 *  next action is different (delete one, versus try another picture). */
export class RecipeImageCapError extends Error {
  constructor(public readonly limit: number) {
    super(`A recipe can hold at most ${limit} photos.`);
    this.name = 'RecipeImageCapError';
  }
}

export interface InsertRecipeImageInput {
  /**
   * Minted by the CALLER, before the object is uploaded.
   *
   * The id names the storage object, so the route has to know it to write the
   * bytes, and the bytes are written before the row so a failure leaves a
   * reclaimable orphan rather than a row pointing at nothing. Letting the
   * database generate it would mean uploading to a path that does not exist yet.
   */
  id: string;
  sha256: string;
  width: number;
  height: number;
  bytes: number;
}

export class RecipeImageRepository extends BaseRepository<RecipeImage> {
  /**
   * Photos for one recipe, in display order.
   *
   * Read access only requires membership: a free collaborator in a Premium
   * owner's budget still sees the gallery, because the Premium gate is on
   * UPLOAD, not on looking.
   */
  async listByRecipe(
    pgUserId: string,
    budgetId: string,
    recipeId: string,
  ): Promise<RecipeImage[]> {
    const rows = await this.sqlClient<RecipeImageRow[]>`
      SELECT ri.* FROM recipe_images ri
      INNER JOIN budget_access ba ON ba.budget_id = ri.budget_id
      WHERE ri.recipe_id = ${recipeId}::uuid
        AND ri.budget_id = ${budgetId}::uuid
        AND ba.shared_with_user_id = ${pgUserId}::uuid
        AND ba.accepted_at IS NOT NULL
      ORDER BY ri.sort_order, ri.created_at
    `;
    return rows.map(rowToImage);
  }

  /**
   * Store a photo's row. The object is already in storage by this point; the
   * caller compensates by deleting it if this throws.
   *
   * The first photo on a recipe becomes primary automatically, so a gallery is
   * never in the state of having photos but no primary.
   */
  async insert(
    pgUserId: string,
    budgetId: string,
    recipeId: string,
    input: InsertRecipeImageInput,
  ): Promise<RecipeImage | null> {
    return this.executeInTransaction(async () => {
      const recipe = await this.lockRecipeForWrite(
        pgUserId,
        budgetId,
        recipeId,
      );
      if (!recipe) return null;

      // Counted under the lock. Two concurrent uploads serialise here, so they
      // cannot both see room for one more.
      const [{ count }] = await this.sqlClient<Array<{ count: string }>>`
        SELECT count(*)::text AS count FROM recipe_images
        WHERE recipe_id = ${recipeId}::uuid
      `;
      const existing = Number(count);
      if (existing >= RESOURCE_LIMITS.IMAGES_PER_RECIPE) {
        throw new RecipeImageCapError(RESOURCE_LIMITS.IMAGES_PER_RECIPE);
      }

      const [row] = await this.sqlClient<RecipeImageRow[]>`
        INSERT INTO recipe_images
          (id, recipe_id, budget_id, sort_order, is_primary, sha256, width,
           height, bytes, created_by_user_id)
        VALUES
          (${input.id}::uuid, ${recipeId}::uuid, ${budgetId}::uuid, ${existing},
           ${existing === 0}, ${input.sha256}, ${input.width}, ${input.height},
           ${input.bytes}, ${pgUserId}::uuid)
        RETURNING *
      `;

      await this.bumpAndPublish(pgUserId, budgetId, recipeId);
      return rowToImage(row);
    });
  }

  /**
   * Remove a photo. Idempotent: deleting one that is already gone is not an
   * error, because a retried request must not fail.
   *
   * ENQUEUES THE OBJECTS ON THIS TRANSACTION, not afterwards. The row and the
   * durable deletion record commit or roll back together, which is the whole
   * contract of `enqueueStorageDeletions`: an aborted delete never leaves a
   * queued deletion, and a committed one always has a record. Doing it in the
   * route with the global client (which is what this did until P.9a's review)
   * leaves the objects orphaned whenever the process dies between the two, with
   * the row already gone to point at them and the weekly sweep as the only
   * remaining hope of reclaiming them.
   */
  async remove(
    pgUserId: string,
    budgetId: string,
    recipeId: string,
    imageId: string,
  ): Promise<{ deleted: boolean }> {
    return this.executeInTransaction(async () => {
      const recipe = await this.lockRecipeForWrite(
        pgUserId,
        budgetId,
        recipeId,
      );
      if (!recipe) return { deleted: false };

      const [removed] = await this.sqlClient<RecipeImageRow[]>`
        DELETE FROM recipe_images
        WHERE id = ${imageId}::uuid
          AND recipe_id = ${recipeId}::uuid
          AND budget_id = ${budgetId}::uuid
        RETURNING *
      `;
      if (!removed) return { deleted: false };

      // Promote a successor only if the deleted row was the primary. Under the
      // recipe lock, so two concurrent deletes cannot both promote.
      if (removed.is_primary) {
        const [next] = await this.sqlClient<RecipeImageRow[]>`
          SELECT * FROM recipe_images
          WHERE recipe_id = ${recipeId}::uuid
          ORDER BY sort_order, created_at
          LIMIT 1
        `;
        if (next) {
          await this.sqlClient`
            UPDATE recipe_images SET is_primary = true WHERE id = ${next.id}::uuid
          `;
        }
        // No successor means the recipe has no photos at all, which is a valid
        // state: no primary, and nothing to promote.
      }

      const paths = recipeImagePaths(budgetId, recipeId, imageId);
      await enqueueStorageDeletions(this.sqlClient, [
        paths.imagePath,
        paths.thumbnailPath,
      ]);

      await this.bumpAndPublish(pgUserId, budgetId, recipeId);
      return { deleted: true };
    });
  }

  /**
   * Promote one photo to primary.
   *
   * TWO statements, deliberately. See the file header: a single
   * `SET is_primary = (id = $1)` can transiently violate the partial unique
   * index part-way through, and whether it does is row-order dependent.
   */
  async setPrimary(
    pgUserId: string,
    budgetId: string,
    recipeId: string,
    imageId: string,
  ): Promise<boolean> {
    return this.executeInTransaction(async () => {
      const recipe = await this.lockRecipeForWrite(
        pgUserId,
        budgetId,
        recipeId,
      );
      if (!recipe) return false;

      const [target] = await this.sqlClient<RecipeImageRow[]>`
        SELECT * FROM recipe_images
        WHERE id = ${imageId}::uuid
          AND recipe_id = ${recipeId}::uuid
          AND budget_id = ${budgetId}::uuid
      `;
      if (!target) return false;

      await this.sqlClient`
        UPDATE recipe_images SET is_primary = false
        WHERE recipe_id = ${recipeId}::uuid AND is_primary
      `;
      await this.sqlClient`
        UPDATE recipe_images SET is_primary = true WHERE id = ${imageId}::uuid
      `;

      await this.bumpAndPublish(pgUserId, budgetId, recipeId);
      return true;
    });
  }

  /**
   * Lock the recipe row AND check write permission in one statement.
   *
   * Splitting these would open a window between the check and the write, which
   * is the check-then-act pattern the project bans.
   */
  private async lockRecipeForWrite(
    pgUserId: string,
    budgetId: string,
    recipeId: string,
  ): Promise<RecipeRowForEvent | null> {
    const [row] = await this.sqlClient<RecipeRowForEvent[]>`
      SELECT r.id, r.budget_id, r.title, r.servings, r.archived, r.sort_order,
             r.version
      FROM recipes r
      INNER JOIN budget_access ba ON ba.budget_id = r.budget_id
      WHERE r.id = ${recipeId}::uuid AND r.budget_id = ${budgetId}::uuid
        AND ba.shared_with_user_id = ${pgUserId}::uuid
        AND ba.accepted_at IS NOT NULL
        AND ba.permission IN ('edit', 'owner')
      FOR UPDATE OF r
    `;
    return row ?? null;
  }

  /**
   * Bump the recipe version and publish the existing `recipe` SSE event.
   *
   * Photos ride the recipe's own event rather than getting their own type: the
   * mobile layer already subscribes to it, so `awaitSSEConfirmation` on a photo
   * mutation resolves instead of timing out, and a collaborator's gallery
   * updates live with no new plumbing.
   */
  private async bumpAndPublish(
    pgUserId: string,
    budgetId: string,
    recipeId: string,
  ): Promise<void> {
    const [updated] = await this.sqlClient<RecipeRowForEvent[]>`
      UPDATE recipes r SET version = r.version + 1
      WHERE r.id = ${recipeId}::uuid
      RETURNING r.id, r.budget_id, r.title, r.servings, r.archived,
                r.sort_order, r.version
    `;
    if (!updated || !this.firebaseUid) return;

    const shared = await this.getBudgetUserIds(pgUserId, budgetId);
    const [{ count }] = await this.sqlClient<Array<{ count: string }>>`
      SELECT count(*)::text AS count FROM recipe_ingredients
      WHERE recipe_id = ${recipeId}::uuid
    `;

    await this.publishEvent(
      createRecipeEvent(
        'update',
        this.firebaseUid,
        budgetId,
        updated.id,
        {
          id: updated.id,
          bgt: updated.budget_id,
          ver: updated.version,
          title: updated.title,
          serv: updated.servings ?? undefined,
          arch: updated.archived,
          sort: updated.sort_order,
          ingredientCount: Number(count),
        },
        this.correlationId,
        shared,
      ),
    );
  }
}

export function createRecipeImageRepository(
  options?: RepositoryOptions,
): RecipeImageRepository {
  return new RecipeImageRepository(options);
}
