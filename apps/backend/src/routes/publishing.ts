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
  PublishHeadlineSchema,
  ImportSnapshotSchema,
} from '@my-eb-app/shared/schemas/budget-tracker';
import type {
  ImportResult,
  PublishedSnapshot,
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
      const published = await repo.publishList(pgUserId, budgetId, listId, {
        ...(headlineTotal !== undefined && { headlineTotal }),
      });
      if (!published) return c.json({ error: 'List not found' }, 404);
      return c.json(published, 201);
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
      const published = await repo.publishRecipe(pgUserId, budgetId, recipeId, {
        ...(headlineTotal !== undefined && { headlineTotal }),
      });
      if (!published) return c.json({ error: 'Recipe not found' }, 404);
      return c.json(published, 201);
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
      const source = await pubRepo.getForImportBySlug(slug);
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
