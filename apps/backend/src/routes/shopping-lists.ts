/**
 * Shopping list routes (shopping-list + recipes plan, sections 10, 11.1).
 *
 * Security on every route (CLAUDE.md rule 4, plan principle 4):
 *   requireAuth (authMiddleware) -> requireBudgetAccess (sets pgUserId + budgetId,
 *   enforces 'view' for reads / 'edit' for mutations) -> Zod validate -> the
 *   repository, whose every query carries the atomic budget_access RLS clause as
 *   a second defence layer. pgUserId is used for ALL DB ops; the firebaseUid for
 *   SSE routing travels via getRepositoryOptions, never as an argument.
 *
 * Mutations are idempotent (D15): a repeat delete returns success, an
 * already-applied check-off is a no-op. Version conflicts re-throw to the global
 * onError handler (409 with currentVersion/currentData) so the client can
 * reconcile. Prices are computed at read time only (D8); the detail endpoint
 * enriches stored items in the holder's context and never persists an estimate.
 */

import { Hono } from 'hono';
import {
  createShoppingListRepository,
  createRecipeRepository,
  createReceiptRepository,
} from '../repositories';
import { authMiddleware } from '../middleware/auth';
import { requireBudgetAccess } from '../utils/access-control';
import { jsonValidator } from '../utils/validation-helpers';
import { getRepositoryOptions } from '../utils/repository-helpers';
import { isVersionConflictError } from '../errors/version-conflict.error';
import { isAssigneeNotMemberError } from '../errors/shopping-list.errors';
import { enrichShoppingListItems } from '../services/shopping/list-pricing.service';
import {
  getAddItemSuggestions,
  AUTOCOMPLETE_DEFAULT_LIMIT,
} from '../services/shopping/autocomplete.service';
import { getListStoreComparison } from '../services/shopping/store-comparison.service';
import { getReplenishSuggestions } from '../services/shopping/replenish.service';
import { computeListBudgetForecast } from '../services/shopping/list-forecast.service';
import {
  recipeIngredientsToGroup,
  receiptLinesToGroup,
} from '../services/shopping/materialize.service';
import {
  CreateShoppingListSchema,
  UpdateShoppingListSchema,
  CreateShoppingListItemSchema,
  UpdateShoppingListItemSchema,
  AddRecipesToListSchema,
  AddReceiptsToListSchema,
} from '@my-eb-app/shared/schemas/budget-tracker';
import type { ShoppingListDetail } from '@my-eb-app/shared/schemas/budget-tracker';
import type { DecodedIdToken } from 'firebase-admin/auth';

const shoppingListsApp = new Hono<{
  Variables: {
    user: DecodedIdToken;
    budgetId?: string;
    pgUserId?: string;
  };
}>();

shoppingListsApp.use('*', authMiddleware);

// --- lists ------------------------------------------------------------------

// GET all lists for a budget (headers only; archived excluded unless asked).
shoppingListsApp.get(
  '/budgets/:budgetId/shopping-lists',
  requireBudgetAccess(),
  async (c) => {
    const budgetId = c.get('budgetId')!;
    const pgUserId = c.get('pgUserId')!;
    const includeArchived = c.req.query('archived') === 'true';
    try {
      const repo = createShoppingListRepository(getRepositoryOptions(c));
      const lists = await repo.getLists(pgUserId, budgetId, includeArchived);
      return c.json({ lists });
    } catch (error) {
      console.error('Error fetching shopping lists:', error);
      return c.json({ error: 'Failed to fetch shopping lists' }, 500);
    }
  },
);

// GET add-item autocomplete. ONE source: the holder's own purchase history. The
// taxonomy backs canonicalization for pricing but is never volunteered as a
// suggestion (autocomplete.service.ts:8-13). Declared before /:listId so the
// static segment is never captured as a list id.
shoppingListsApp.get(
  '/budgets/:budgetId/shopping-lists/autocomplete',
  requireBudgetAccess(),
  async (c) => {
    const budgetId = c.get('budgetId')!;
    const pgUserId = c.get('pgUserId')!;
    const q = c.req.query('q') ?? '';
    const limitParam = Number(c.req.query('limit'));
    const limit = Number.isFinite(limitParam)
      ? limitParam
      : AUTOCOMPLETE_DEFAULT_LIMIT;
    try {
      const suggestions = await getAddItemSuggestions(
        pgUserId,
        budgetId,
        q,
        limit,
      );
      return c.json({ suggestions });
    } catch (error) {
      console.error('Error fetching autocomplete suggestions:', error);
      return c.json({ error: 'Failed to fetch suggestions' }, 500);
    }
  },
);

// POST create a list.
shoppingListsApp.post(
  '/budgets/:budgetId/shopping-lists',
  requireBudgetAccess('edit'),
  jsonValidator(CreateShoppingListSchema),
  async (c) => {
    const budgetId = c.get('budgetId')!;
    const pgUserId = c.get('pgUserId')!;
    const input = c.req.valid('json');
    try {
      const repo = createShoppingListRepository(getRepositoryOptions(c));
      const list = await repo.createList(pgUserId, budgetId, input);
      if (!list) return c.json({ error: 'Budget not found' }, 404);
      return c.json(list, 201);
    } catch (error) {
      console.error('Error creating shopping list:', error);
      return c.json({ error: 'Failed to create shopping list' }, 500);
    }
  },
);

// GET one list with its items priced in the holder's context + the basket total.
shoppingListsApp.get(
  '/budgets/:budgetId/shopping-lists/:listId',
  requireBudgetAccess(),
  async (c) => {
    const budgetId = c.get('budgetId')!;
    const pgUserId = c.get('pgUserId')!;
    const listId = c.req.param('listId');
    try {
      const repo = createShoppingListRepository(getRepositoryOptions(c));
      const list = await repo.getListById(pgUserId, budgetId, listId);
      if (!list) return c.json({ error: 'Shopping list not found' }, 404);

      const stored = await repo.getItems(pgUserId, budgetId, listId);
      const { items, basket } = await enrichShoppingListItems(stored, {
        pgUserId,
        budgetId,
      });
      const closeout = await repo.getCloseoutSummary(
        pgUserId,
        budgetId,
        listId,
      );
      const detail: ShoppingListDetail = {
        list,
        items,
        basket,
        ...(closeout && { closeout }),
      };
      return c.json(detail);
    } catch (error) {
      console.error('Error fetching shopping list detail:', error);
      return c.json({ error: 'Failed to fetch shopping list' }, 500);
    }
  },
);

// GET the list's trip plan: cheapest single store + per-item multi-store
// breakdown, from the holder's own per-store receipt history (plan 7.2). The
// basket is the list's unchecked items that carry a canonical key, at their
// list quantities.
shoppingListsApp.get(
  '/budgets/:budgetId/shopping-lists/:listId/store-comparison',
  requireBudgetAccess(),
  async (c) => {
    const budgetId = c.get('budgetId')!;
    const pgUserId = c.get('pgUserId')!;
    const listId = c.req.param('listId');
    try {
      const repo = createShoppingListRepository(getRepositoryOptions(c));
      const list = await repo.getListById(pgUserId, budgetId, listId);
      if (!list) return c.json({ error: 'Shopping list not found' }, 404);
      const items = await repo.getItems(pgUserId, budgetId, listId);
      const basket = items
        .filter((i) => !i.chk && i.prod)
        .map((i) => ({ prod: i.prod as string, qty: i.qty ?? 1 }));
      const comparison = await getListStoreComparison(
        pgUserId,
        budgetId,
        basket,
      );
      return c.json(comparison);
    } catch (error) {
      console.error('Error computing trip plan:', error);
      return c.json({ error: 'Failed to compute trip plan' }, 500);
    }
  },
);

// GET replenish suggestions for a list: products the holder is due to rebuy by
// purchase cadence, excluding what is already on this list (plan 7.2).
shoppingListsApp.get(
  '/budgets/:budgetId/shopping-lists/:listId/replenish',
  requireBudgetAccess(),
  async (c) => {
    const budgetId = c.get('budgetId')!;
    const pgUserId = c.get('pgUserId')!;
    const listId = c.req.param('listId');
    try {
      const result = await getReplenishSuggestions(pgUserId, budgetId, listId);
      return c.json(result);
    } catch (error) {
      console.error('Error computing replenish suggestions:', error);
      return c.json({ error: 'Failed to compute replenish suggestions' }, 500);
    }
  },
);

// GET the list's per-Item budget forecast (M7, Step 4): each product resolved to
// its mapped budget Item via the remembered rule, priced in the holder's context,
// summed per Item ("this list will pull ~$80 from Groceries"). Pure compute;
// actuals still post from the receipt at close-out (Step 3).
shoppingListsApp.get(
  '/budgets/:budgetId/shopping-lists/:listId/budget-forecast',
  requireBudgetAccess(),
  async (c) => {
    const budgetId = c.get('budgetId')!;
    const pgUserId = c.get('pgUserId')!;
    const listId = c.req.param('listId');
    try {
      const repo = createShoppingListRepository(getRepositoryOptions(c));
      const list = await repo.getListById(pgUserId, budgetId, listId);
      if (!list) return c.json({ error: 'Shopping list not found' }, 404);
      const forecast = await computeListBudgetForecast({
        pgUserId,
        budgetId,
        listId,
      });
      return c.json(forecast);
    } catch (error) {
      console.error('Error computing list budget forecast:', error);
      return c.json({ error: 'Failed to compute budget forecast' }, 500);
    }
  },
);

// PUT update a list (rename / archive / re-sort).
shoppingListsApp.put(
  '/budgets/:budgetId/shopping-lists/:listId',
  requireBudgetAccess('edit'),
  jsonValidator(UpdateShoppingListSchema),
  async (c) => {
    const budgetId = c.get('budgetId')!;
    const pgUserId = c.get('pgUserId')!;
    const listId = c.req.param('listId');
    const patch = c.req.valid('json');
    try {
      const repo = createShoppingListRepository(getRepositoryOptions(c));
      const list = await repo.updateList(pgUserId, budgetId, listId, patch);
      if (!list) return c.json({ error: 'Shopping list not found' }, 404);
      return c.json(list);
    } catch (error) {
      if (isVersionConflictError(error)) throw error;
      console.error('Error updating shopping list:', error);
      return c.json({ error: 'Failed to update shopping list' }, 500);
    }
  },
);

// DELETE a list (cascades to items). Idempotent: success even if already gone.
shoppingListsApp.delete(
  '/budgets/:budgetId/shopping-lists/:listId',
  requireBudgetAccess('edit'),
  async (c) => {
    const budgetId = c.get('budgetId')!;
    const pgUserId = c.get('pgUserId')!;
    const listId = c.req.param('listId');
    try {
      const repo = createShoppingListRepository(getRepositoryOptions(c));
      await repo.deleteList(pgUserId, budgetId, listId);
      return c.json({ success: true });
    } catch (error) {
      console.error('Error deleting shopping list:', error);
      return c.json({ error: 'Failed to delete shopping list' }, 500);
    }
  },
);

// --- items ------------------------------------------------------------------

// POST add an item to a list.
shoppingListsApp.post(
  '/budgets/:budgetId/shopping-lists/:listId/items',
  requireBudgetAccess('edit'),
  jsonValidator(CreateShoppingListItemSchema),
  async (c) => {
    const budgetId = c.get('budgetId')!;
    const pgUserId = c.get('pgUserId')!;
    const listId = c.req.param('listId');
    const input = c.req.valid('json');
    try {
      const repo = createShoppingListRepository(getRepositoryOptions(c));
      const item = await repo.addItem(pgUserId, budgetId, listId, input);
      if (!item) return c.json({ error: 'Shopping list not found' }, 404);
      return c.json(item, 201);
    } catch (error) {
      if (isAssigneeNotMemberError(error))
        return c.json({ error: error.message }, 403);
      console.error('Error adding shopping list item:', error);
      return c.json({ error: 'Failed to add item' }, 500);
    }
  },
);

// PUT update an item (check-off / edit / qty / manual price / assign / re-sort).
shoppingListsApp.put(
  '/budgets/:budgetId/shopping-lists/:listId/items/:itemId',
  requireBudgetAccess('edit'),
  jsonValidator(UpdateShoppingListItemSchema),
  async (c) => {
    const budgetId = c.get('budgetId')!;
    const pgUserId = c.get('pgUserId')!;
    const listId = c.req.param('listId');
    const itemId = c.req.param('itemId');
    const patch = c.req.valid('json');
    try {
      const repo = createShoppingListRepository(getRepositoryOptions(c));
      const item = await repo.updateItem(
        pgUserId,
        budgetId,
        listId,
        itemId,
        patch,
      );
      if (!item) return c.json({ error: 'Item not found' }, 404);
      return c.json(item);
    } catch (error) {
      if (isVersionConflictError(error)) throw error;
      if (isAssigneeNotMemberError(error))
        return c.json({ error: error.message }, 403);
      console.error('Error updating shopping list item:', error);
      return c.json({ error: 'Failed to update item' }, 500);
    }
  },
);

// DELETE an item. Idempotent: success even if already gone.
shoppingListsApp.delete(
  '/budgets/:budgetId/shopping-lists/:listId/items/:itemId',
  requireBudgetAccess('edit'),
  async (c) => {
    const budgetId = c.get('budgetId')!;
    const pgUserId = c.get('pgUserId')!;
    const listId = c.req.param('listId');
    const itemId = c.req.param('itemId');
    try {
      const repo = createShoppingListRepository(getRepositoryOptions(c));
      await repo.deleteItem(pgUserId, budgetId, listId, itemId);
      return c.json({ success: true });
    } catch (error) {
      console.error('Error deleting shopping list item:', error);
      return c.json({ error: 'Failed to delete item' }, 500);
    }
  },
);

// --- materialize recipes / past receipts onto a list (drag-and-drop, D16) ---

// POST drag one or more recipes onto a list: each scaled by servings, all merged
// by canonical (plan section 5 primitive 2).
shoppingListsApp.post(
  '/budgets/:budgetId/shopping-lists/:listId/add-recipes',
  requireBudgetAccess('edit'),
  jsonValidator(AddRecipesToListSchema),
  async (c) => {
    const budgetId = c.get('budgetId')!;
    const pgUserId = c.get('pgUserId')!;
    const listId = c.req.param('listId');
    const input = c.req.valid('json');
    try {
      const options = getRepositoryOptions(c);
      const recipeRepo = createRecipeRepository(options);
      const groups = await Promise.all(
        input.recipes.map(async (r) =>
          recipeIngredientsToGroup(
            await recipeRepo.getIngredients(pgUserId, budgetId, r.recipeId),
            r.scale,
          ),
        ),
      );
      const repo = createShoppingListRepository(options);
      const items = await repo.materializeEntries(
        pgUserId,
        budgetId,
        listId,
        groups,
      );
      if (!items) return c.json({ error: 'Shopping list not found' }, 404);
      return c.json({ items }, 201);
    } catch (error) {
      console.error('Error adding recipes to list:', error);
      return c.json({ error: 'Failed to add recipes to list' }, 500);
    }
  },
);

// POST drag one or more PAST receipts onto a list (D16): product line items only
// (discount lines excluded), merged by canonical, quantities used as-is.
shoppingListsApp.post(
  '/budgets/:budgetId/shopping-lists/:listId/add-receipts',
  requireBudgetAccess('edit'),
  jsonValidator(AddReceiptsToListSchema),
  async (c) => {
    const budgetId = c.get('budgetId')!;
    const pgUserId = c.get('pgUserId')!;
    const listId = c.req.param('listId');
    const input = c.req.valid('json');
    try {
      const options = getRepositoryOptions(c);
      const receiptRepo = createReceiptRepository(options);
      const groups = await Promise.all(
        input.receiptIds.map(async (receiptId) =>
          receiptLinesToGroup(
            await receiptRepo.getLineItems(pgUserId, budgetId, receiptId),
          ),
        ),
      );
      const repo = createShoppingListRepository(options);
      const items = await repo.materializeEntries(
        pgUserId,
        budgetId,
        listId,
        groups,
      );
      if (!items) return c.json({ error: 'Shopping list not found' }, 404);
      return c.json({ items }, 201);
    } catch (error) {
      console.error('Error adding receipts to list:', error);
      return c.json({ error: 'Failed to add receipts to list' }, 500);
    }
  },
);

export default shoppingListsApp;
