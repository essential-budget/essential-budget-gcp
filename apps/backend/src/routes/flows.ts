import { Hono } from 'hono';
import { z } from 'zod';
import { authMiddleware } from '../middleware/auth';
import { requireBudgetAccess } from '../utils/access-control';
import { jsonValidator } from '../utils/validation-helpers';
import {
  createFlowRepository,
  createHistoryRepository,
  createCategoryRepository,
  createAccountRepository,
} from '../repositories';
import type { DecodedIdToken } from 'firebase-admin/auth';
import type { Account } from '@my-eb-app/shared/types/budget-tracker';
import {
  CreateFlowSchema,
  UpdateFlowSchema,
  MarkPositionSchema,
  FlowEventStatus,
} from '@my-eb-app/shared';
import { getRepositoryOptions } from '../utils/repository-helpers';
import { sql } from '../db/config';
import { checkResourceLimit } from '../utils/resource-limits';
import { isVersionConflictError } from '../errors/version-conflict.error';
import { isCategoryError } from '../errors/category.errors';
import { isAccountError } from '../errors/account.errors';
import { stripBankFields } from '../utils/data-transformers';

// Inline schemas for bulk operations
const ReorderFlowsSchema = z.object({
  flows: z.array(
    z.object({
      id: z.uuid(),
      sort: z.number(),
    }),
  ),
});

const UpdateAccountRefsSchema = z.object({
  oldAccountId: z.uuid(),
  newAccountId: z.uuid(),
});

const UpdateCategoryRefsSchema = z.object({
  oldCategoryId: z.uuid(),
  newCategoryId: z.uuid(),
});

// Helper to convert null to undefined (database returns null, but our types expect undefined)
const nullToUndefined = <T>(schema: z.ZodType<T>) =>
  z.preprocess((val) => (val === null ? undefined : val), schema.optional());

// Schema for resolve-event endpoint
// Validates the flowEvent structure required by createHistoryEntry. The
// nested `item` sub-object mirrors the shared FlowEvent type's `item` field
// (not renamed by the wire slices; see run-state boundary notes).
// Note: Use nullToUndefined() for optional fields that may be null from the database
const ResolveEventSchema = z.object({
  flowEvent: z.object({
    schId: z.uuid(),
    pos: z.number().int().min(1, 'pos must be a positive integer'),
    dueOn: z
      .string()
      .or(z.date())
      .transform((val) => (typeof val === 'string' ? new Date(val) : val)),
    // payOn: effective/displayed date (user-adjusted via change record, or same as dueOn if not moved)
    // Charts use this to show resolved flows on the same date where they appeared on the planner
    payOn: nullToUndefined(
      z
        .string()
        .or(z.date())
        .transform((val) => (typeof val === 'string' ? new Date(val) : val)),
    ),
    amt: nullToUndefined(z.number()),
    actualAmount: nullToUndefined(z.number()),
    schedule: nullToUndefined(
      z.object({
        amt: nullToUndefined(z.number()),
      }),
    ),
    item: z.object({
      id: z.uuid(),
      nm: nullToUndefined(z.string()),
      des: nullToUndefined(z.string()),
      act: nullToUndefined(z.uuid()),
      cat: nullToUndefined(z.uuid()),
      xfr: nullToUndefined(z.uuid()),
      prg: z.boolean().nullish(),
      rng: z.boolean().nullish(),
    }),
    change: nullToUndefined(
      z.object({
        id: nullToUndefined(z.uuid()),
        nm: nullToUndefined(z.string()),
        des: nullToUndefined(z.string()),
        amt: nullToUndefined(z.number()),
        act: nullToUndefined(z.uuid()),
        cat: nullToUndefined(z.uuid()),
        xfr: nullToUndefined(z.uuid()),
        pdOn: nullToUndefined(
          z
            .string()
            .or(z.date())
            .transform((val) =>
              typeof val === 'string' ? new Date(val) : val,
            ),
        ),
      }),
    ),
  }),
  status: z.enum(['R', 'D']).optional(), // Defaults to 'R' (Resolved)
});

// Schema for delete-event endpoint - reuses same flowEvent structure as resolve
const DeleteEventSchema = z.object({
  flowEvent: ResolveEventSchema.shape.flowEvent,
});

/**
 * Re-read the accounts a resolve can move (the event's account and a
 * transfer's destination) AFTER the resolve committed, so the response carries
 * the version the resolve produced. Without it the client keeps the
 * pre-resolve version until the SSE event lands, and an account edit made in
 * that window is rejected as stale (R005).
 *
 * Each read goes through the RLS-checked accountRepository.findById (accepted
 * budget_access for this pgUserId), and anything outside this budget is
 * dropped, so the ids in the client's payload can never widen what is read.
 */
async function readResolvedEventAccounts(
  pgUserId: string,
  budgetId: string,
  flowEvent: z.infer<typeof ResolveEventSchema>['flowEvent'],
  options: ReturnType<typeof getRepositoryOptions>,
): Promise<Account[]> {
  const ids = [
    flowEvent.change?.act || flowEvent.item.act,
    flowEvent.change?.xfr || flowEvent.item.xfr,
  ].filter((id, i, all): id is string => !!id && all.indexOf(id) === i);
  if (ids.length === 0) return [];

  // The resolve has already committed: a failed re-read must not turn it into
  // a 500 (the client would roll back a resolve that happened). Fall back to
  // no accounts; the SSE event still delivers them.
  try {
    const accountRepository = createAccountRepository(options);
    const accounts = await Promise.all(
      ids.map((id) => accountRepository.findById(pgUserId, id)),
    );
    return accounts.filter(
      (account): account is Account => !!account && account.bgt === budgetId,
    );
  } catch (error) {
    console.error('[RESOLVE-EVENT] Account re-read failed:', error);
    return [];
  }
}

const flowsApp = new Hono<{
  Variables: {
    user: DecodedIdToken;
    pgUserId: string;
    budgetId: string;
    isPublic: boolean;
    usePublicPath: boolean;
  };
}>();

// Apply auth middleware to all routes
flowsApp.use('*', authMiddleware);

// GET /api/budgets/:budgetId/flows - Get all flows for a budget
flowsApp.get('/budgets/:budgetId/flows', requireBudgetAccess(), async (c) => {
  const budgetId = c.get('budgetId');
  const pgUserId = c.get('pgUserId');
  const isPublic = c.get('isPublic');
  const usePublicPath = c.get('usePublicPath');

  try {
    const options = getRepositoryOptions(c);
    const flowRepository = createFlowRepository(options);

    const flows = usePublicPath
      ? await flowRepository.findByPublicBudget(pgUserId, budgetId)
      : await flowRepository.findByBudgetId(pgUserId, budgetId);

    // Strip bank fields for public budgets (legal requirement)
    if (isPublic) {
      return c.json({ flows: stripBankFields(flows) });
    }

    return c.json({ flows });
  } catch (error) {
    console.error('Error fetching flows:', error);
    return c.json({ error: 'Failed to fetch flows' }, 500);
  }
});

// GET /api/budgets/:budgetId/flows/by-account/:accountId - Get flows by account
flowsApp.get(
  '/budgets/:budgetId/flows/by-account/:accountId',
  requireBudgetAccess(),
  async (c) => {
    const budgetId = c.get('budgetId');
    const pgUserId = c.get('pgUserId');
    const accountId = c.req.param('accountId');
    const isPublic = c.get('isPublic');
    const usePublicPath = c.get('usePublicPath');

    try {
      const options = getRepositoryOptions(c);
      const flowRepository = createFlowRepository(options);

      const flows = usePublicPath
        ? await flowRepository.findByPublicBudgetAccountId(
            pgUserId,
            budgetId,
            accountId,
          )
        : await flowRepository.findByAccountId(pgUserId, budgetId, accountId);

      // Strip bank fields for public budgets (legal requirement)
      if (isPublic) {
        return c.json(stripBankFields(flows));
      }

      return c.json(flows);
    } catch (error) {
      console.error('Error fetching flows by account:', error);
      return c.json({ error: 'Failed to fetch flows' }, 500);
    }
  },
);

// GET /api/budgets/:budgetId/flows/by-category/:categoryId - Get flows by category
flowsApp.get(
  '/budgets/:budgetId/flows/by-category/:categoryId',
  requireBudgetAccess(),
  async (c) => {
    const budgetId = c.get('budgetId');
    const pgUserId = c.get('pgUserId');
    const categoryId = c.req.param('categoryId');
    const isPublic = c.get('isPublic');
    const usePublicPath = c.get('usePublicPath');

    try {
      const options = getRepositoryOptions(c);
      const flowRepository = createFlowRepository(options);

      const flows = usePublicPath
        ? await flowRepository.findByPublicBudgetCategoryId(
            pgUserId,
            budgetId,
            categoryId,
          )
        : await flowRepository.findByCategoryId(pgUserId, budgetId, categoryId);

      // Strip bank fields for public budgets (legal requirement)
      if (isPublic) {
        return c.json(stripBankFields(flows));
      }

      return c.json(flows);
    } catch (error) {
      console.error('Error fetching flows by category:', error);
      return c.json({ error: 'Failed to fetch flows' }, 500);
    }
  },
);

// IMPORTANT: Specific routes MUST come before generic :id routes

// PUT /api/budgets/:budgetId/flows/reorder - Reorder flows
flowsApp.put(
  '/budgets/:budgetId/flows/reorder',
  requireBudgetAccess('edit'),
  jsonValidator(ReorderFlowsSchema),
  async (c) => {
    const budgetId = c.get('budgetId');
    const pgUserId = c.get('pgUserId');
    const { flows } = c.req.valid('json');

    try {
      const options = getRepositoryOptions(c);
      const flowRepository = createFlowRepository(options);
      const updatedCount = await flowRepository.reorderFlows(
        pgUserId,
        budgetId,
        flows,
      );
      return c.json({ success: true, updated: updatedCount });
    } catch (error) {
      console.error('Error reordering flows:', error);
      return c.json({ error: 'Failed to reorder flows' }, 500);
    }
  },
);

// PUT /api/budgets/:budgetId/flows/update-account-refs - Bulk update account references
flowsApp.put(
  '/budgets/:budgetId/flows/update-account-refs',
  requireBudgetAccess('edit'),
  jsonValidator(UpdateAccountRefsSchema),
  async (c) => {
    const budgetId = c.get('budgetId')!;
    const pgUserId = c.get('pgUserId')!;
    const { oldAccountId, newAccountId } = c.req.valid('json');

    try {
      const options = getRepositoryOptions(c);
      const flowRepository = createFlowRepository(options);
      // pgUserId for RLS, firebaseUid via repository options for SSE routing
      const updatedCount = await flowRepository.updateAccountReferences(
        pgUserId,
        budgetId,
        oldAccountId,
        newAccountId,
      );

      return c.json({ success: true, updatedCount });
    } catch (error) {
      // A refused destination (the old account itself, another budget's
      // account, or a missing one) is the caller's error, not a silent
      // success with nothing moved.
      if (isAccountError(error)) {
        return c.json(
          { error: error.message, code: error.code },
          error.statusCode,
        );
      }
      console.error('Error updating account references:', error);
      return c.json({ error: 'Failed to update account references' }, 500);
    }
  },
);

// PUT /api/budgets/:budgetId/flows/update-category-refs - Bulk update category references
flowsApp.put(
  '/budgets/:budgetId/flows/update-category-refs',
  requireBudgetAccess('edit'),
  jsonValidator(UpdateCategoryRefsSchema),
  async (c) => {
    const budgetId = c.get('budgetId')!;
    const pgUserId = c.get('pgUserId')!;
    const { oldCategoryId, newCategoryId } = c.req.valid('json');

    try {
      const options = getRepositoryOptions(c);
      const flowRepository = createFlowRepository(options);
      const { count: updatedCount } =
        await flowRepository.updateCategoryReferencesWithEvent(
          pgUserId,
          budgetId,
          oldCategoryId,
          newCategoryId,
        );

      return c.json({ success: true, updatedCount });
    } catch (error) {
      // A refused destination (another budget, a different type) is the
      // caller's error, not a silent success with nothing moved.
      if (isCategoryError(error)) {
        return c.json(error.toResponseBody(), error.statusCode);
      }
      console.error('Error updating category references:', error);
      return c.json({ error: 'Failed to update category references' }, 500);
    }
  },
);

// GET /api/budgets/:budgetId/flows/:id - Get a specific flow (MUST come after specific routes)
flowsApp.get(
  '/budgets/:budgetId/flows/:id',
  requireBudgetAccess(),
  async (c) => {
    const budgetId = c.get('budgetId');
    const pgUserId = c.get('pgUserId');
    const flowId = c.req.param('id');
    const isPublic = c.get('isPublic');

    try {
      const options = getRepositoryOptions(c);
      const flowRepository = createFlowRepository(options);
      const flow = await flowRepository.findById(pgUserId, flowId, budgetId);
      if (!flow) {
        return c.json({ error: 'Flow not found' }, 404);
      }

      // Strip bnk field on a published budget for ALL users (legal requirement)
      if (isPublic) {
        const { bnk: _bnk, ...rest } = flow;
        return c.json(rest);
      }

      return c.json(flow);
    } catch (error) {
      console.error('Error fetching flow:', error);
      return c.json({ error: 'Failed to fetch flow' }, 500);
    }
  },
);

// POST /api/budgets/:budgetId/flows - Create a new flow
flowsApp.post(
  '/budgets/:budgetId/flows',
  requireBudgetAccess('edit'),
  jsonValidator(CreateFlowSchema),
  async (c) => {
    const budgetId = c.get('budgetId');
    const pgUserId = c.get('pgUserId');
    const validated = c.req.valid('json');
    const options = getRepositoryOptions(c);

    try {
      // 'flows' is the fn_check_resource_count DB key (renamed with the DB
      // in slice 6.1 / migration 107)
      const limitCheck = await checkResourceLimit(sql, budgetId, 'flows');
      if (!limitCheck.allowed) {
        return c.json(
          {
            error: `Flow limit reached (${limitCheck.used}/${limitCheck.limit} per budget).`,
          },
          429,
        );
      }

      // Validate transfer flows if category is provided
      if (validated.cat) {
        const categoryRepository = createCategoryRepository(options);
        const category = await categoryRepository.findById(
          pgUserId!,
          validated.cat,
        );

        if (category && category.typ === 'T') {
          // Transfer category requires destination account
          if (!validated.xfr) {
            return c.json(
              {
                error:
                  'Transfer flows must specify a destination account (xfr field)',
              },
              400,
            );
          }
          // Transfer destination must be different from source account
          if (validated.xfr === validated.act) {
            return c.json(
              {
                error:
                  'Transfer destination must be different from source account. Cannot transfer to the same account.',
              },
              400,
            );
          }
          // Transfers are dated moves between accounts: no progress bar, no
          // date range.
          if (validated.prg || validated.rng) {
            return c.json(
              {
                error:
                  'Transfer flows cannot use spending progress or a date range',
              },
              400,
            );
          }
        }
      }

      const flowRepository = createFlowRepository(options);

      // Apply defaults for optional fields
      if (validated.sort === undefined) {
        const existingFlows = await flowRepository.findByBudgetId(
          pgUserId,
          budgetId,
        );
        validated.sort =
          existingFlows.length > 0
            ? Math.max(
                ...existingFlows.filter((i) => i != null).map((i) => i.sort),
              ) + 1
            : 100;
      }

      if (validated.des === undefined) {
        validated.des = '';
      }

      if (validated.auto === undefined) {
        validated.auto = false;
      }

      // Ensure cat has a value (use empty string as default if not provided)
      const flowData = {
        ...validated,
        cat: validated.cat || '',
      };

      const flow = await flowRepository.create(
        pgUserId,
        budgetId,
        flowData as Parameters<typeof flowRepository.create>[2],
      );

      return c.json(flow, 201);
    } catch (error) {
      // Surface limit errors as 429 (authoritative check in repository transaction)
      if (error instanceof Error && error.message.includes('limit reached')) {
        return c.json({ error: error.message }, 429);
      }
      console.error('Error creating flow:', error);
      return c.json({ error: 'Failed to create flow' }, 500);
    }
  },
);

// PUT /api/budgets/:budgetId/flows/:id - Update a flow
flowsApp.put(
  '/budgets/:budgetId/flows/:id',
  requireBudgetAccess('edit'),
  jsonValidator(UpdateFlowSchema),
  async (c) => {
    const budgetId = c.get('budgetId');
    const flowId = c.req.param('id');
    const pgUserId = c.get('pgUserId');
    const validated = c.req.valid('json');
    const options = getRepositoryOptions(c);

    try {
      const flowRepository = createFlowRepository(options);

      // RLS check built into findById - will return null if user lacks access
      const existingFlow = await flowRepository.findById(
        pgUserId,
        flowId,
        budgetId,
      );
      if (!existingFlow) {
        return c.json({ error: 'Flow not found' }, 404);
      }

      // Validate transfer flows if category is being updated
      if (validated.cat) {
        const categoryRepository = createCategoryRepository(options);
        const category = await categoryRepository.findById(
          pgUserId,
          validated.cat,
        );

        if (category && category.typ === 'T') {
          // Transfer category requires destination account
          if (!validated.xfr) {
            return c.json(
              {
                error:
                  'Transfer flows must specify a destination account (xfr field)',
              },
              400,
            );
          }
          // Transfer destination must be different from source account
          if (validated.act && validated.xfr === validated.act) {
            return c.json(
              {
                error:
                  'Transfer destination must be different from source account. Cannot transfer to the same account.',
              },
              400,
            );
          }
          // Transfers are dated moves between accounts: no progress bar, no
          // date range.
          if (validated.prg || validated.rng) {
            return c.json(
              {
                error:
                  'Transfer flows cannot use spending progress or a date range',
              },
              400,
            );
          }
        }
      }

      // Validate transfer destination if being updated
      if (validated.xfr && validated.act && validated.xfr === validated.act) {
        return c.json(
          {
            error:
              'Transfer destination must be different from source account. Cannot transfer to the same account.',
          },
          400,
        );
      }

      const flow = await flowRepository.update(pgUserId, flowId, validated);
      if (!flow) {
        return c.json({ error: 'Flow not found' }, 404);
      }

      return c.json(flow);
    } catch (error) {
      // Re-throw version conflict errors for global handler to return 409
      if (isVersionConflictError(error)) {
        throw error;
      }
      console.error('Error updating flow:', error);
      return c.json({ error: 'Failed to update flow' }, 500);
    }
  },
);

// PATCH /api/budgets/:budgetId/flows/:id - Partially update a flow
flowsApp.patch(
  '/budgets/:budgetId/flows/:id',
  requireBudgetAccess('edit'),
  jsonValidator(UpdateFlowSchema),
  async (c) => {
    const budgetId = c.get('budgetId');
    const flowId = c.req.param('id');
    const pgUserId = c.get('pgUserId');
    const validated = c.req.valid('json');
    const options = getRepositoryOptions(c);

    try {
      const flowRepository = createFlowRepository(options);

      // RLS check built into findById - will return null if user lacks access
      const existingFlow = await flowRepository.findById(
        pgUserId,
        flowId,
        budgetId,
      );
      if (!existingFlow) {
        return c.json({ error: 'Flow not found' }, 404);
      }

      // Validate transfer flows if category is being updated
      if (validated.cat) {
        const categoryRepository = createCategoryRepository(options);
        const category = await categoryRepository.findById(
          pgUserId,
          validated.cat,
        );

        if (category && category.typ === 'T') {
          // Transfer category requires destination account
          if (!validated.xfr) {
            return c.json(
              {
                error:
                  'Transfer flows must specify a destination account (xfr field)',
              },
              400,
            );
          }
          // Transfer destination must be different from source account
          if (validated.act && validated.xfr === validated.act) {
            return c.json(
              {
                error:
                  'Transfer destination must be different from source account. Cannot transfer to the same account.',
              },
              400,
            );
          }
          // Transfers are dated moves between accounts: no progress bar, no
          // date range.
          if (validated.prg || validated.rng) {
            return c.json(
              {
                error:
                  'Transfer flows cannot use spending progress or a date range',
              },
              400,
            );
          }
        }
      }

      // Validate transfer destination if being updated
      if (validated.xfr && validated.act && validated.xfr === validated.act) {
        return c.json(
          {
            error:
              'Transfer destination must be different from source account. Cannot transfer to the same account.',
          },
          400,
        );
      }

      const flow = await flowRepository.update(pgUserId, flowId, validated);
      if (!flow) {
        return c.json({ error: 'Flow not found' }, 404);
      }

      return c.json(flow);
    } catch (error) {
      // Re-throw version conflict errors for global handler to return 409
      if (isVersionConflictError(error)) {
        throw error;
      }
      console.error('Error updating flow:', error);
      return c.json({ error: 'Failed to update flow' }, 500);
    }
  },
);

// POST /api/budgets/:budgetId/flows/:id/resolve - Mark flow position as resolved (deprecated, use /resolve-event)
// Note: Now requires scheduleId since positions are per-schedule
flowsApp.post(
  '/budgets/:budgetId/flows/:id/resolve',
  requireBudgetAccess('edit'),
  jsonValidator(MarkPositionSchema.extend({ scheduleId: z.string().uuid() })),
  async (c) => {
    const budgetId = c.req.param('budgetId');
    const pgUserId = c.get('pgUserId');
    const validated = c.req.valid('json');

    try {
      const options = getRepositoryOptions(c);
      const flowRepository = createFlowRepository(options);
      await flowRepository.markScheduleResolved(
        pgUserId,
        budgetId,
        validated.scheduleId,
        validated.position,
      );
      return c.json({ success: true }, 201);
    } catch (error) {
      console.error('Error resolving flow:', error);
      return c.json({ error: 'Failed to resolve flow' }, 500);
    }
  },
);

// POST /api/budgets/:budgetId/flows/:id/resolve-event - Atomically resolve flow event
// This endpoint performs all resolution operations in a single ACID transaction:
// 1. Marks position as resolved
// 2. Updates account balance
// 3. Creates history record
// 4. Marks change record as in_history (if exists)
flowsApp.post(
  '/budgets/:budgetId/flows/:id/resolve-event',
  requireBudgetAccess('edit'),
  jsonValidator(ResolveEventSchema),
  async (c) => {
    const budgetId = c.req.param('budgetId');
    const pgUserId = c.get('pgUserId');
    const firebaseUser = c.get('user');
    const firebaseUid = firebaseUser?.uid;

    const { flowEvent, status } = c.req.valid('json');

    try {
      console.log('[RESOLVE-EVENT] Starting resolve operation:', {
        flowId: flowEvent.item.id,
        position: flowEvent.pos,
        amount: flowEvent.amt,
        accountId: flowEvent.item.act || flowEvent.change?.act,
        budgetId,
        firebaseUid,
        pgUserId,
      });

      const options = getRepositoryOptions(c);
      const historyRepository = createHistoryRepository(options);

      // This single call does everything in one transaction:
      // - Inserts into item_resolved_positions
      // - Updates account balance
      // - Creates history record
      // - Marks change as in_history if exists
      // - Publishes SSE event with [item, history, account]
      // NOTE: Pass pgUserId for database operations (repository uses firebaseUid from options for SSE routing)
      const historyId = await historyRepository.createHistoryEntry(
        pgUserId,
        budgetId,
        flowEvent,
        (status || FlowEventStatus.Resolved) as
          | FlowEventStatus.Resolved
          | FlowEventStatus.Deleted,
      );

      console.log(
        '[RESOLVE-EVENT] Resolve operation completed successfully, historyId:',
        historyId,
      );
      const accounts = await readResolvedEventAccounts(
        pgUserId,
        budgetId,
        flowEvent,
        options,
      );
      return c.json({ success: true, historyId, accounts });
    } catch (error) {
      console.error('Error resolving flow event:', error);
      return c.json({ error: 'Failed to resolve flow event' }, 500);
    }
  },
);

// POST /api/budgets/:budgetId/flows/:id/delete-position - Mark flow position as deleted (deprecated, use /delete-event)
// Note: Now requires scheduleId since positions are per-schedule
flowsApp.post(
  '/budgets/:budgetId/flows/:id/delete-position',
  requireBudgetAccess('edit'),
  jsonValidator(MarkPositionSchema.extend({ scheduleId: z.string().uuid() })),
  async (c) => {
    const budgetId = c.req.param('budgetId');
    const pgUserId = c.get('pgUserId');
    const validated = c.req.valid('json');

    try {
      const options = getRepositoryOptions(c);
      const flowRepository = createFlowRepository(options);
      await flowRepository.markScheduleDeleted(
        pgUserId,
        budgetId,
        validated.scheduleId,
        validated.position,
      );
      return c.json({ success: true });
    } catch (error) {
      console.error('Error marking flow as deleted:', error);
      return c.json({ error: 'Failed to mark flow as deleted' }, 500);
    }
  },
);

// POST /api/budgets/:budgetId/flows/:id/delete-event - Atomically delete flow event
// This endpoint performs all deletion operations in a single ACID transaction:
// 1. Marks position as deleted
// 2. Creates history record (with status 'D')
// 3. Marks change record as in_history (if exists)
// 4. Publishes SSE event with [item, history]
// Note: Delete operations never affect account balance
flowsApp.post(
  '/budgets/:budgetId/flows/:id/delete-event',
  requireBudgetAccess('edit'),
  jsonValidator(DeleteEventSchema),
  async (c) => {
    const budgetId = c.req.param('budgetId');
    const pgUserId = c.get('pgUserId');

    try {
      const { flowEvent } = c.req.valid('json');

      console.log('[DELETE-EVENT] Starting delete operation:', {
        flowId: flowEvent?.item?.id,
        position: flowEvent?.pos,
        budgetId,
        pgUserId,
        hasChange: !!flowEvent?.change,
      });

      const options = getRepositoryOptions(c);
      const historyRepository = createHistoryRepository(options);

      // This single call does everything in one transaction:
      // - Inserts into item_deleted_positions
      // - Creates history record with status 'D'
      // - Marks change as in_history if exists
      // - Publishes SSE event with [item, history] (no account since balance not affected)
      // NOTE: Pass pgUserId for database operations (repository uses firebaseUid from options for SSE routing)
      const historyId = await historyRepository.createHistoryEntry(
        pgUserId,
        budgetId,
        flowEvent,
        FlowEventStatus.Deleted, // Status 'D' for deleted
      );

      console.log(
        '[DELETE-EVENT] Delete operation completed successfully, historyId:',
        historyId,
      );
      return c.json({ success: true, historyId });
    } catch (error) {
      console.error('[DELETE-EVENT] Error deleting flow event:', error);
      console.error(
        '[DELETE-EVENT] Error stack:',
        error instanceof Error ? error.stack : 'No stack trace',
      );
      console.error('[DELETE-EVENT] Error details:', {
        name: error instanceof Error ? error.name : 'Unknown',
        message: error instanceof Error ? error.message : String(error),
      });
      return c.json({ error: 'Failed to delete flow event' }, 500);
    }
  },
);

// DELETE /api/budgets/:budgetId/flows/:id - Delete a flow
flowsApp.delete(
  '/budgets/:budgetId/flows/:id',
  requireBudgetAccess('edit'),
  async (c) => {
    const budgetId = c.get('budgetId')!;
    const flowId = c.req.param('id');
    const pgUserId = c.get('pgUserId');

    try {
      const options = getRepositoryOptions(c);
      const flowRepository = createFlowRepository(options);

      // RLS check built into findById - will return null if user lacks access
      const flow = await flowRepository.findById(pgUserId, flowId, budgetId);
      if (!flow) {
        return c.json({ error: 'Flow not found' }, 404);
      }

      await flowRepository.delete(pgUserId, budgetId, flowId);
      return c.json({ success: true });
    } catch (error) {
      console.error('Error deleting flow:', error);
      return c.json({ error: 'Failed to delete flow' }, 500);
    }
  },
);

export default flowsApp;
