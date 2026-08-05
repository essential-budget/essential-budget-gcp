/**
 * Publishing routes (shopping-list + recipes plan, sections 8, 10; D8).
 *
 * Publishing freezes a shopping list or recipe into a price-free, read-only
 * snapshot on the owner's public profile, addressable by a public slug. This is
 * the public axis of sharing (distinct from the budget-inherited collaboration,
 * D1) and the viral loop. Publishing is FREE (D7): it is pure CRUD, no AI.
 *
 * Single responsibility: all of the publish/re-publish/unpublish lifecycle for
 * BOTH lists and recipes lives here (one place), wrapping the shared
 * `buildPublishSnapshot` primitive via `PublishedItemSetRepository`. The public,
 * unauthenticated READ of a snapshot lives in `published.ts` (a separate app so
 * it can be mounted before the auth middleware).
 *
 * Security on every route (CLAUDE.md rule 4): authMiddleware -> requireBudgetAccess
 * ('edit', since you may only publish content you can edit) -> Zod -> the
 * repository, whose snapshot read enforces the same atomic budget_access RLS as a
 * second defence layer. pgUserId for all DB ops; firebaseUid is not needed
 * (publishing is not a collaborative real-time mutation).
 *
 * D8 (privacy): the stored snapshot carries items by canonical + name + qty +
 * unit + brand + note and NEVER personal prices or stores; `headlineTotal` is the
 * one explicit, off-by-default publisher opt-in. Re-publishing the same source
 * overwrites its snapshot in place and keeps the slug. Unpublish is idempotent.
 */

import { Hono } from 'hono';
import {
  createPublishedItemSetRepository,
  createShoppingListRepository,
  createRecipeRepository,
} from '../repositories';
import { authMiddleware } from '../middleware/auth';
import { requireBudgetAccess } from '../utils/access-control';
import { jsonValidator } from '../utils/validation-helpers';
import { getRepositoryOptions } from '../utils/repository-helpers';
import { getAuthenticatedPgUser } from '../utils/user-helpers';
import { snapshotToEntries } from '../services/shopping/item-set.service';
import {
  recipeImagePaths,
  publishedImagePaths,
} from '../services/shopping/recipe-image.service';
import {
  copyObject,
  downloadObject,
  uploadObjectPair,
  deleteObjects,
} from '../services/object-storage.service';
import { createRecipeImageRepository } from '../repositories/recipe-image.repository';
import { randomUUID, createHash } from 'crypto';
import type { PublishOutcome } from '../repositories/published-item-set.repository';
import {
  PublishHeadlineSchema,
  ImportSnapshotSchema,
} from '@my-eb-app/shared/schemas/budget-tracker';
import type {
  ImportResult,
  PublishedSnapshot,
  PublishedSnapshotImage,
} from '@my-eb-app/shared/schemas/budget-tracker';
import type { DecodedIdToken } from 'firebase-admin/auth';

const publishingApp = new Hono<{
  Variables: {
    user: DecodedIdToken;
    budgetId?: string;
    pgUserId?: string;
  };
}>();

publishingApp.use('*', authMiddleware);

/**
 * Storage collaborator, injected rather than `mock.module`'d, for the same
 * reason `recipePhotoDeps` is: mocking `object-storage.service` process-wide
 * would strip the real module for its own unit test in the same run.
 */
export const publishingPhotoDeps = {
  copyObject,
  downloadObject,
  uploadObjectPair,
  deleteObjects,
};

/**
 * Copy a published recipe's photos into the IMPORTER's own budget and rows
 * (decision 8, assumption A2).
 *
 * FROM THE PUBLISHED COPIES, never the publisher's budget objects. That is what
 * makes an import survive the publisher unpublishing or deleting afterwards, and
 * it is the only prefix an importer is entitled to read anyway.
 *
 * NEW IMAGE IDS, not the published ones. Reusing them would collide the moment
 * anyone imported the same recipe twice, since the id is the primary key, and it
 * would tie two budgets' rows to one identifier for no benefit.
 *
 * NOT RE-MODERATED. Every photo passed SafeSearch and Gemini at the publisher's
 * upload; moderation gates the ROW, and this is a copy of an already-gated one.
 * Re-running it would charge the platform twice for the same verdict.
 *
 * NOT PREMIUM-GATED either: a copy is not an upload, and a free user importing a
 * recipe should get the recipe they were shown.
 *
 * BEST EFFORT, deliberately unlike the publish path. Publishing returns 500 on a
 * failed copy because re-publishing is idempotent and repairs it. Re-importing
 * is not: it would create a SECOND recipe. So a photo that fails to copy is
 * logged and skipped, and the user keeps the recipe and ingredients they asked
 * for rather than being pushed into duplicating them.
 */
async function importPublishedPhotos(
  publishedId: string,
  images: PublishedSnapshotImage[],
  pgUserId: string,
  budgetId: string,
  recipeId: string,
  options: ReturnType<typeof getRepositoryOptions>,
): Promise<void> {
  const repo = createRecipeImageRepository(options);
  for (const image of images) {
    const imageId = randomUUID();
    const from = publishedImagePaths(publishedId, image.id);
    const to = recipeImagePaths(budgetId, recipeId, imageId);
    try {
      const [full, thumb] = await Promise.all([
        publishingPhotoDeps.downloadObject(from.imagePath),
        publishingPhotoDeps.downloadObject(from.thumbnailPath),
      ]);
      // Objects first, row second, compensating on failure - the same ordering
      // the upload path uses. A reclaimable orphan beats a row pointing at
      // nothing, which renders as a permanently broken image.
      await publishingPhotoDeps.uploadObjectPair(to, full, thumb);
      try {
        await repo.insert(pgUserId, budgetId, recipeId, {
          id: imageId,
          sha256: createHash('sha256').update(full).digest('hex'),
          width: image.w,
          height: image.h,
          bytes: full.length,
        });
      } catch (error) {
        await publishingPhotoDeps.deleteObjects([
          to.imagePath,
          to.thumbnailPath,
        ]);
        throw error;
      }
    } catch (error) {
      console.error(
        `[Import] photo ${image.id} of published ${publishedId} did not copy:`,
        error,
      );
    }
  }
}

/**
 * Copy a published recipe's photos into the published prefix (decision 8).
 *
 * COPIES, never references. The snapshot is frozen, so the publisher deleting or
 * replacing a photo afterwards must not mutate what a reader sees, and serving
 * the public page from budget-scoped paths would put live budget ids in public
 * URLs.
 *
 * Sequential and small (ten photos at most). Runs AFTER the publish transaction
 * commits, because the published id names the destination and does not exist
 * until then; the repository has already enqueued the copies this publish
 * retired, so the only failure this can leave behind is a photo that does not
 * serve until the owner publishes again.
 */
async function copyPublishedPhotos(outcome: PublishOutcome): Promise<void> {
  if (!outcome.sourceRecipeId) return;
  for (const image of outcome.imagesToCopy) {
    const from = recipeImagePaths(
      outcome.sourceBudgetId,
      outcome.sourceRecipeId,
      image.id,
    );
    const to = publishedImagePaths(outcome.published.id, image.id);
    await publishingPhotoDeps.copyObject(from.imagePath, to.imagePath);
    await publishingPhotoDeps.copyObject(from.thumbnailPath, to.thumbnailPath);
  }
}

// POST publish (or re-publish in place) a shopping list to the owner's profile.
publishingApp.post(
  '/budgets/:budgetId/shopping-lists/:listId/publish',
  requireBudgetAccess('edit'),
  jsonValidator(PublishHeadlineSchema),
  async (c) => {
    const budgetId = c.get('budgetId')!;
    const pgUserId = c.get('pgUserId')!;
    const listId = c.req.param('listId');
    const { headlineTotal } = c.req.valid('json');
    try {
      const repo = createPublishedItemSetRepository(getRepositoryOptions(c));
      const outcome = await repo.publishList(pgUserId, budgetId, listId, {
        ...(headlineTotal !== undefined && { headlineTotal }),
      });
      if (!outcome) return c.json({ error: 'List not found' }, 404);
      return c.json(outcome.published, 201);
    } catch (error) {
      console.error('Error publishing list:', error);
      return c.json({ error: 'Failed to publish list' }, 500);
    }
  },
);

// POST publish (or re-publish in place) a recipe to the owner's profile.
publishingApp.post(
  '/budgets/:budgetId/recipes/:recipeId/publish',
  requireBudgetAccess('edit'),
  jsonValidator(PublishHeadlineSchema),
  async (c) => {
    const budgetId = c.get('budgetId')!;
    const pgUserId = c.get('pgUserId')!;
    const recipeId = c.req.param('recipeId');
    const { headlineTotal } = c.req.valid('json');
    try {
      const repo = createPublishedItemSetRepository(getRepositoryOptions(c));
      const outcome = await repo.publishRecipe(pgUserId, budgetId, recipeId, {
        ...(headlineTotal !== undefined && { headlineTotal }),
      });
      if (!outcome) return c.json({ error: 'Recipe not found' }, 404);
      await copyPublishedPhotos(outcome);
      return c.json(outcome.published, 201);
    } catch (error) {
      console.error('Error publishing recipe:', error);
      return c.json({ error: 'Failed to publish recipe' }, 500);
    }
  },
);

// DELETE unpublish a published artifact by its id. Owner-scoped + idempotent:
// a second unpublish (or an unknown/foreign id) returns success without error
// (D15), the same shape as deleting an already-deleted list. requireBudgetAccess
// gates that the caller can edit the budget the publish came from; the repo
// additionally scopes the delete to owner_user_id = pgUserId.
publishingApp.delete(
  '/budgets/:budgetId/publish/:publishedId',
  requireBudgetAccess('edit'),
  async (c) => {
    const pgUserId = c.get('pgUserId')!;
    const publishedId = c.req.param('publishedId');
    try {
      const repo = createPublishedItemSetRepository(getRepositoryOptions(c));
      await repo.unpublish(pgUserId, publishedId);
      return c.json({ success: true });
    } catch (error) {
      console.error('Error unpublishing item set:', error);
      return c.json({ error: 'Failed to unpublish' }, 500);
    }
  },
);

// POST clone/import a published snapshot into one of the caller's budgets (plan
// section 8, D8). The target budget comes from the path (requireBudgetAccess
// 'edit' gates that the caller may write to it); the body carries the public
// slug of the snapshot to copy. A published LIST clones into a new shopping list;
// a published RECIPE imports into a new recipe (with instructions/servings +
// source_published_id provenance). The entries are re-clamped to the importer's
// taxonomy by `snapshotToEntries` and written through the same create + bulk
// merge / replace-ingredients primitives as authoring, so they are canonicalized
// + taxonomy-stamped identically (D14); prices then resolve locally (D8).
//
// The snapshot read is the PUBLIC read by slug (no owner/budget identity), so a
// user can import anyone's published content. The WRITE is RLS-gated to the
// target budget by the create primitives' atomic budget_access clause.
publishingApp.post(
  '/budgets/:budgetId/import',
  requireBudgetAccess('edit'),
  jsonValidator(ImportSnapshotSchema),
  async (c) => {
    const budgetId = c.get('budgetId')!;
    const pgUserId = c.get('pgUserId')!;
    const { slug } = c.req.valid('json');
    try {
      const options = getRepositoryOptions(c);
      const pubRepo = createPublishedItemSetRepository(options);
      const source = await pubRepo.getBySlugWithId(slug);
      if (!source) return c.json({ error: 'Published item not found' }, 404);

      const snapshot: PublishedSnapshot = source.snapshot;
      const entries = snapshotToEntries(snapshot);

      if (snapshot.kind === 'recipe') {
        const recipeRepo = createRecipeRepository(options);
        const created = await recipeRepo.createRecipe(
          pgUserId,
          budgetId,
          {
            title: snapshot.title,
            ...(snapshot.instructions !== undefined && {
              instr: snapshot.instructions,
            }),
            ...(snapshot.servings !== undefined && { serv: snapshot.servings }),
            ...(snapshot.prepMinutes !== undefined && {
              prep: snapshot.prepMinutes,
            }),
            ...(snapshot.cookMinutes !== undefined && {
              cook: snapshot.cookMinutes,
            }),
            ...(snapshot.sourceUrl !== undefined && {
              srcUrl: snapshot.sourceUrl,
            }),
          },
          { srcPub: source.id },
        );
        if (!created) return c.json({ error: 'Budget not found' }, 404);
        if (entries.length > 0) {
          await recipeRepo.replaceIngredients(
            pgUserId,
            budgetId,
            created.id,
            entries,
          );
        }
        // Photos travel with the import (decision 8, A2): the importer gets
        // their OWN copies, so their storage and their deletes never reach into
        // the publisher's budget, and their gallery survives an unpublish.
        if (snapshot.images?.length) {
          await importPublishedPhotos(
            source.id,
            snapshot.images,
            pgUserId,
            budgetId,
            created.id,
            options,
          );
        }
        const result: ImportResult = { kind: 'recipe', id: created.id };
        return c.json(result, 201);
      }

      // A list clones into a new shopping list, then bulk-merges the entries in.
      const listRepo = createShoppingListRepository(options);
      const list = await listRepo.createList(pgUserId, budgetId, {
        nm: snapshot.title,
      });
      if (!list) return c.json({ error: 'Budget not found' }, 404);
      if (entries.length > 0) {
        await listRepo.materializeEntries(pgUserId, budgetId, list.id, [
          { entries },
        ]);
      }
      const result: ImportResult = { kind: 'list', id: list.id };
      return c.json(result, 201);
    } catch (error) {
      console.error('Error importing published snapshot:', error);
      return c.json({ error: 'Failed to import published content' }, 500);
    }
  },
);

// GET the caller's own published content (across budgets), newest first, for the
// "my published lists & recipes" management surface. Owner-scoped by pgUserId;
// authenticated but budget-agnostic, so it does not use requireBudgetAccess.
publishingApp.get('/published-by-me', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);
  const options = getRepositoryOptions(c);
  try {
    const pgUser = await getAuthenticatedPgUser(c, options);
    const repo = createPublishedItemSetRepository(options);
    const published = await repo.listOwn(pgUser.id);
    return c.json({ published });
  } catch (error) {
    console.error('Error listing own published content:', error);
    return c.json({ error: 'Failed to list published content' }, 500);
  }
});

// DELETE /api/published-by-me/:publishedId - owner-scoped unpublish.
// Mirrors the GET above: authenticated but budget-agnostic, so it does not use
// requireBudgetAccess. The repo unpublish is keyed by (pgUserId, publishedId)
// and is idempotent, so the owner can unpublish from anywhere (e.g. their
// profile page) without a budget context.
publishingApp.delete('/published-by-me/:publishedId', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);
  const options = getRepositoryOptions(c);
  const publishedId = c.req.param('publishedId');
  try {
    const pgUser = await getAuthenticatedPgUser(c, options);
    const repo = createPublishedItemSetRepository(options);
    await repo.unpublish(pgUser.id, publishedId);
    return c.json({ success: true });
  } catch (error) {
    console.error('Error unpublishing own content:', error);
    return c.json({ error: 'Failed to unpublish' }, 500);
  }
});

export default publishingApp;
