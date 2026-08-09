/**
 * Product -> budget Flow mapping routes (product-budget-item-mapping +
 * tracked-posting plan, Step 2). Route paths keep the
 * `/product-mappings` name (wire contract); requests target the Flow by
 * `flowId` only - slice 5.1 closed the slice 3.2 dual-key window, so a
 * legacy `itemId` body fails Zod validation (400).
 *
 * Security on every route (CLAUDE.md rule 4): requireAuth -> requireBudgetAccess
 * (sets pgUserId + budgetId, 'view' for reads / 'edit' for mutations) -> Zod
 * validate -> the repository, whose every query carries the atomic budget_access
 * RLS clause as a second defence layer. pgUserId is used for ALL DB ops; the
 * firebaseUid for SSE routing travels via getRepositoryOptions, never as an arg.
 *
 * Mutations are idempotent (D15): the upsert is keyed by canonical (re-setting a
 * product replaces its Flow), a repeat delete returns success. An upsert whose
 * target Flow is not in this budget returns 404 (the repo's atomic guard rejects
 * cross-budget Flows). The "just this time" override never reaches here - it is
 * applied at posting time (Step 3); only "always" persists a rule.
 */

import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { createProductMappingRepository } from '../repositories';
import { authMiddleware, requirePremium } from '../middleware/auth';
import { requireBudgetAccess } from '../utils/access-control';
import { jsonValidator } from '../utils/validation-helpers';
import { getRepositoryOptions } from '../utils/repository-helpers';
import { checkRateLimit, RATE_LIMITS } from '../utils/rate-limiter';
import { suggestProductMappings } from '../services/shopping/product-mapping-suggest.service';
import { clearProductSkipsForMappings } from '../services/receipt-sync-rule-hooks';
import {
  SetProductMappingSchema,
  BulkSetProductMappingsSchema,
  ReassignProductMappingsSchema,
  SuggestProductMappingsSchema,
} from '@my-eb-app/shared/schemas/budget-tracker';
import type { DecodedIdToken } from 'firebase-admin/auth';

const productMappingsApp = new Hono<{
  Variables: {
    user: DecodedIdToken;
    budgetId?: string;
    pgUserId?: string;
  };
}>();

productMappingsApp.use('*', authMiddleware);

// GET all of a budget's product -> Flow mappings (the picker resolves locally).
productMappingsApp.get(
  '/budgets/:budgetId/product-mappings',
  requireBudgetAccess(),
  async (c) => {
    const budgetId = c.get('budgetId')!;
    const pgUserId = c.get('pgUserId')!;
    try {
      const repo = createProductMappingRepository(getRepositoryOptions(c));
      const mappings = await repo.getMappings(pgUserId, budgetId);
      return c.json({ mappings });
    } catch (error) {
      console.error('Error fetching product mappings:', error);
      return c.json({ error: 'Failed to fetch product mappings' }, 500);
    }
  },
);

// PUT upsert one mapping (the "always" path). Keyed by canonical, idempotent.
productMappingsApp.put(
  '/budgets/:budgetId/product-mappings',
  requireBudgetAccess('edit'),
  jsonValidator(SetProductMappingSchema),
  async (c) => {
    const budgetId = c.get('budgetId')!;
    const pgUserId = c.get('pgUserId')!;
    const input = c.req.valid('json');
    try {
      const repo = createProductMappingRepository(getRepositoryOptions(c));
      const mapping = await repo.upsertMapping(pgUserId, budgetId, input);
      if (!mapping) return c.json({ error: 'Flow not found in budget' }, 404);
      // The mapping is now the durable verdict (E8): clear any AI skip rule
      // so a later unmap re-opens the product. Non-fatal hook.
      await clearProductSkipsForMappings(
        { pgUserId, budgetId },
        [mapping],
        getRepositoryOptions(c),
      );
      return c.json(mapping);
    } catch (error) {
      console.error('Error saving product mapping:', error);
      return c.json({ error: 'Failed to save product mapping' }, 500);
    }
  },
);

// PUT bulk upsert many mappings (the receipt "Needs mapping" map-many path; free
// bulk-manual-map + premium accept-all both land here). One atomic transaction,
// one SSE per saved row. Returns the saved mappings plus the canonicals skipped
// because their target Flow is not in this budget (a 200 with both sets, not a
// failure - the client re-targets those and retries).
productMappingsApp.put(
  '/budgets/:budgetId/product-mappings/bulk',
  requireBudgetAccess('edit'),
  jsonValidator(BulkSetProductMappingsSchema),
  async (c) => {
    const budgetId = c.get('budgetId')!;
    const pgUserId = c.get('pgUserId')!;
    const { mappings } = c.req.valid('json');
    try {
      const repo = createProductMappingRepository(getRepositoryOptions(c));
      const result = await repo.upsertMany(pgUserId, budgetId, mappings);
      // Clear AI skip rules for the SAVED rows only (E8); skipped inputs
      // wrote no verdict. Non-fatal hook.
      await clearProductSkipsForMappings(
        { pgUserId, budgetId },
        result.mappings,
        getRepositoryOptions(c),
      );
      return c.json(result);
    } catch (error) {
      console.error('Error bulk-saving product mappings:', error);
      return c.json({ error: 'Failed to save product mappings' }, 500);
    }
  },
);

// PUT reassign every mapping from one Flow to another (M10, Step 5). Used before
// deleting a Flow so its products keep a budget home instead of cascade-
// unmapping. 404 when access fails or either Flow is not in this budget.
productMappingsApp.put(
  '/budgets/:budgetId/product-mappings/reassign',
  requireBudgetAccess('edit'),
  jsonValidator(ReassignProductMappingsSchema),
  async (c) => {
    const budgetId = c.get('budgetId')!;
    const pgUserId = c.get('pgUserId')!;
    const { from, to } = c.req.valid('json');
    try {
      const repo = createProductMappingRepository(getRepositoryOptions(c));
      const result = await repo.reassignAllForFlow(
        pgUserId,
        budgetId,
        from,
        to,
      );
      if (!result) return c.json({ error: 'Flow not found in budget' }, 404);
      return c.json(result);
    } catch (error) {
      console.error('Error reassigning product mappings:', error);
      return c.json({ error: 'Failed to reassign product mappings' }, 500);
    }
  },
);

// POST AI placement suggestion (M4, Step 6, PREMIUM): suggest which budget Flow
// each unmapped product maps to. Suggest-only; the user confirms via the upsert
// path. requireBudgetAccess('edit') -> requirePremium (403 for free) -> daily
// rate limit -> the tracked Gemini call (draws the unified AI budget; a 429 from
// the dollar/token cap propagates to the client).
productMappingsApp.post(
  '/budgets/:budgetId/product-mappings/suggest',
  requireBudgetAccess('edit'),
  requirePremium,
  jsonValidator(SuggestProductMappingsSchema),
  async (c) => {
    const budgetId = c.get('budgetId')!;
    const pgUserId = c.get('pgUserId')!;
    const { products } = c.req.valid('json');
    const options = getRepositoryOptions(c);
    try {
      const rl = await checkRateLimit(
        `product-mapping-suggest:${pgUserId}`,
        RATE_LIMITS.PRODUCT_MAPPING_SUGGEST,
      );
      if (!rl.allowed) {
        return c.json(
          {
            error: `Too many requests. Try again in ${Math.ceil(rl.resetInSeconds / 60)} minutes.`,
          },
          429,
        );
      }
      const suggestions = await suggestProductMappings({
        pgUserId,
        budgetId,
        firebaseUid: c.get('user')!.uid,
        products,
        correlationId: options.correlationId,
        options,
      });
      return c.json({ suggestions });
    } catch (error) {
      if (error instanceof HTTPException) throw error; // AI budget 429s
      console.error('Error suggesting product mappings:', error);
      return c.json({ error: 'Failed to suggest product mappings' }, 500);
    }
  },
);

// DELETE (unmap) one mapping by id. Idempotent: success even if already gone.
productMappingsApp.delete(
  '/budgets/:budgetId/product-mappings/:mappingId',
  requireBudgetAccess('edit'),
  async (c) => {
    const budgetId = c.get('budgetId')!;
    const pgUserId = c.get('pgUserId')!;
    const mappingId = c.req.param('mappingId');
    try {
      const repo = createProductMappingRepository(getRepositoryOptions(c));
      await repo.deleteMapping(pgUserId, budgetId, mappingId);
      return c.json({ success: true });
    } catch (error) {
      console.error('Error deleting product mapping:', error);
      return c.json({ error: 'Failed to delete product mapping' }, 500);
    }
  },
);

export default productMappingsApp;
