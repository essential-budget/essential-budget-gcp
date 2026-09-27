import { Flow } from '@my-eb-app/shared/types/budget-tracker';
import type { UpdateFlow } from '@my-eb-app/shared';
import {
  ACCESS_TYPE,
  classifyScheduleTimingChange,
  type ScheduleTiming,
} from '@my-eb-app/shared';
import { BaseRepository, RepositoryOptions } from './base.repository';
import { createReceiptRepository } from './receipt.repository';
import {
  VersionConflictError,
  versionConflictMessage,
} from '../errors/version-conflict.error';
import { InvalidReplacementCategoryError } from '../errors/category.errors';
import { InvalidReplacementAccountError } from '../errors/account.errors';
import {
  createFlowEvent,
  createBulkEvent,
  createCompositeEvent,
} from '../types/events';

// Type alias for flow data without runtime fields
type FrontendFlowData = Omit<Flow, 'id' | 'bgt' | 'category' | 'account'>;

// Database row types (raw from PostgreSQL)
interface DbCategory {
  id: string;
  budget_id: string;
  type: 'I' | 'E' | 'T';
  name: string;
  description?: string | null;
  icon_name?: string | null;
  sort_order: number;
  parent_id?: string | null;
  created_at: Date;
  updated_at: Date;
}

interface DbAccount {
  id: string;
  budget_id: string;
  name: string;
  description?: string | null;
  balance: number;
  icon_name?: string | null;
  sort_order: number;
  created_at: Date;
  updated_at: Date;
}

interface DbSchedule {
  id: string;
  flow_id: string;
  amount: number;
  is_repeating: boolean;
  is_weekly: boolean;
  interval_every?: number | null;
  one_time_date?: Date | null;
  start_date?: Date | null;
  has_end: boolean;
  end_date?: Date | null;
  monthly_dates?: number[];
  week_days?: number[];
  // Schedule-level positions (from schedule_resolved_positions and schedule_deleted_positions)
  res?: number[];
  del?: number[];
  // Starting position for display offset (events show as starting_position + calculated_position - 1)
  starting_position?: number;
  created_at: Date;
  updated_at: Date;
}

interface DbTransactionHash {
  id: string;
  flow_id: string;
  hash: string;
  processed_date: Date;
  created_at: Date;
}

// Raw flow from database (without relations)
interface DbFlow {
  id: string;
  budget_id: string;
  account_id: string;
  category_id: string;
  transfer_to_account_id?: string | null;
  name: string;
  description?: string | null;
  bank_description?: string | null;
  plaid_stream_id?: string | null;
  show_progress: boolean;
  spans_period: boolean;
  auto_pay: boolean;
  sort_order: number;
  version: number;
  created_at: Date;
  updated_at: Date;
}

interface DbFlowWithRelations extends DbFlow {
  schedules: DbSchedule[]; // Schedules now include res and del arrays
  transaction_hashes: DbTransactionHash[];
  category: DbCategory | null;
  account: DbAccount | null;
}

/**
 * Flow repository (historically ItemRepository; the old class/factory names
 * remain as deprecated aliases in `item.repository.ts`). Transforms between
 * database format and frontend format for the budget parent object.
 *
 * Item -> Flow rename status: the SSE event type renamed to 'flow' in slice
 * 5.2, and migration 107 (slice 6.1) renamed the DB itself: the `flows` table
 * (formerly `items`) with `flow_id` foreign keys. Db* row interfaces and
 * `flowId` parameters mirror those renamed columns 1:1.
 *
 * SECURITY MODEL:
 * Authorization is enforced at the route level via requireBudgetAccess middleware.
 * Repository methods operate on data for which access has already been verified.
 * Methods receive budgetId/flowId from authorized context.
 *
 * row-security-ignore: All queries operate on budget-scoped data after route-level authorization
 */
export class FlowRepository extends BaseRepository<Flow> {
  constructor(options?: RepositoryOptions) {
    super(options);
  }
  /**
   * Find flow by ID and return in frontend format
   * @param pgUserId PostgreSQL user ID for RLS verification
   * @param flowId Flow ID to find
   * @param budgetId Optional budget ID for defense-in-depth filtering
   */
  async findById(pgUserId: string, flowId: string, budgetId?: string) {
    const flowWithRelations = await this.getFlowWithRelationsHelper(
      pgUserId,
      flowId,
      budgetId,
    );
    if (!flowWithRelations) return null;

    // Transform to frontend format
    return this.transformToFrontend(flowWithRelations);
  }

  /**
   * Find flows by budget ID and return in frontend format (shared budget access via budget_access)
   * Uses batched queries for O(1) query complexity regardless of flow count.
   * @param pgUserId PostgreSQL user ID for RLS verification
   * @param budgetId Budget ID to find flows for
   */
  async findByBudgetId(pgUserId: string, budgetId: string) {
    const flows = await this.queryFindByBudgetId(pgUserId, budgetId);
    if (flows.length === 0) return [];

    // Get all relations using batched queries (8 queries total vs N*7)
    const flowsWithRelations =
      await this.getMultipleFlowsWithRelationsBatched(flows);

    // Transform to frontend format
    return flowsWithRelations.map((flow) => this.transformToFrontend(flow));
  }

  /**
   * Find flows for a PUBLIC budget (access via public_budget_users)
   * Used when a user has added a public budget to their list but doesn't have budget_access
   * Legal requirement: Public budget data is read-only, bank descriptions will be stripped by caller
   * @param pgUserId PostgreSQL user ID for RLS verification
   * @param budgetId Budget ID to find flows for
   */
  async findByPublicBudget(pgUserId: string, budgetId: string) {
    const flows = await this.queryFindByPublicBudget(pgUserId, budgetId);
    if (flows.length === 0) return [];

    // Get all relations using batched queries (8 queries total vs N*7)
    const flowsWithRelations =
      await this.getMultipleFlowsWithRelationsBatched(flows);

    // Transform to frontend format
    return flowsWithRelations.map((flow) => this.transformToFrontend(flow));
  }

  /**
   * Find flows by account ID and return in frontend format (shared budget access)
   * Uses batched queries for O(1) query complexity regardless of flow count.
   * @param pgUserId PostgreSQL user ID for RLS verification
   * @param budgetId Budget ID
   * @param accountId Account ID to find flows for
   */
  async findByAccountId(pgUserId: string, budgetId: string, accountId: string) {
    const flows = await this.queryFindByAccountId(
      pgUserId,
      budgetId,
      accountId,
    );
    if (flows.length === 0) return [];

    // Get all relations using batched queries (8 queries total vs N*7)
    const flowsWithRelations =
      await this.getMultipleFlowsWithRelationsBatched(flows);

    // Transform to frontend format
    return flowsWithRelations.map((flow) => this.transformToFrontend(flow));
  }

  /**
   * Find flows by account ID for a PUBLIC budget (access via public_budget_users)
   * @param pgUserId PostgreSQL user ID for RLS verification
   * @param budgetId Budget ID
   * @param accountId Account ID to find flows for
   */
  async findByPublicBudgetAccountId(
    pgUserId: string,
    budgetId: string,
    accountId: string,
  ) {
    const flows = await this.queryFindByPublicBudgetAccountId(
      pgUserId,
      budgetId,
      accountId,
    );
    if (flows.length === 0) return [];

    const flowsWithRelations =
      await this.getMultipleFlowsWithRelationsBatched(flows);

    return flowsWithRelations.map((flow) => this.transformToFrontend(flow));
  }

  /**
   * Find flows by category ID and return in frontend format (shared budget access)
   * Uses batched queries for O(1) query complexity regardless of flow count.
   * @param pgUserId PostgreSQL user ID for RLS verification
   * @param budgetId Budget ID
   * @param categoryId Category ID to find flows for
   */
  async findByCategoryId(
    pgUserId: string,
    budgetId: string,
    categoryId: string,
  ) {
    const flows = await this.queryFindByCategoryId(
      pgUserId,
      budgetId,
      categoryId,
    );
    if (flows.length === 0) return [];

    // Get all relations using batched queries (8 queries total vs N*7)
    const flowsWithRelations =
      await this.getMultipleFlowsWithRelationsBatched(flows);

    // Transform to frontend format
    return flowsWithRelations.map((flow) => this.transformToFrontend(flow));
  }

  /**
   * Find flows by category ID for a PUBLIC budget (access via public_budget_users)
   * @param pgUserId PostgreSQL user ID for RLS verification
   * @param budgetId Budget ID
   * @param categoryId Category ID to find flows for
   */
  async findByPublicBudgetCategoryId(
    pgUserId: string,
    budgetId: string,
    categoryId: string,
  ) {
    const flows = await this.queryFindByPublicBudgetCategoryId(
      pgUserId,
      budgetId,
      categoryId,
    );
    if (flows.length === 0) return [];

    const flowsWithRelations =
      await this.getMultipleFlowsWithRelationsBatched(flows);

    return flowsWithRelations.map((flow) => this.transformToFrontend(flow));
  }

  /**
   * Create a new flow with schedules
   * @param pgUserId - PostgreSQL user ID for RLS verification (NOT Firebase UID)
   */
  async create(pgUserId: string, budgetId: string, data: FrontendFlowData) {
    try {
      return await this.executeInTransaction(async () => {
        // Extract schedules from data
        const { sch, ...flowData } = data;

        // Atomic INSERT with RLS check AND resource limit check in WHERE clause
        // This prevents TOCTOU race conditions - both checks happen atomically
        const [flow] = await this.sqlClient`
        INSERT INTO flows (
          budget_id, account_id, category_id, transfer_to_account_id, name, description,
          bank_description, plaid_stream_id, show_progress, spans_period, auto_pay, sort_order
        )
        SELECT
          ${budgetId}, ${flowData.act || ''}, ${flowData.cat || ''},
          ${flowData.xfr || null},
          ${flowData.nm}, ${flowData.des || null},
          ${flowData.bnk || null}, ${flowData.plaidStreamId || null}, ${flowData.prg || false},
          ${flowData.rng || false},
          ${flowData.auto || false}, ${flowData.sort || 100}
        WHERE EXISTS (
          SELECT 1 FROM budget_access ba
          WHERE ba.budget_id = ${budgetId}::uuid
            AND ba.shared_with_user_id = ${pgUserId}::uuid
            AND ba.accepted_at IS NOT NULL
            AND ba.permission IN ('edit', 'owner')
        )
        AND (SELECT COUNT(*) FROM flows WHERE budget_id = ${budgetId}::uuid) < 250
        RETURNING *
      `;

        if (!flow) {
          // Permission was verified by requireBudgetAccess middleware, so this must be limit
          throw new Error('Flow limit reached (250 per budget).');
        }

        // Create schedules if provided and collect them
        const createdSchedules: DbSchedule[] = [];
        if (sch && Array.isArray(sch)) {
          for (const schedule of sch) {
            // Create schedule using this.sqlClient to respect transactions
            // row-security-ignore: INSERT with flow_id from verified flow
            const [createdSchedule] = await this.sqlClient`
            INSERT INTO schedules (
              flow_id, amount, is_repeating, is_weekly, interval_every,
              one_time_date, start_date, has_end, end_date, starting_position
            ) VALUES (
              ${flow.id}, ${schedule.amt}, ${schedule.rep || false},
              ${Boolean(
                ('wkly' in schedule && schedule.wkly) || schedule.weekly,
              )}, ${schedule.evy || null},
              ${schedule.on || null}, ${schedule.beg || null},
              ${schedule.hasEnd || false}, ${schedule.end || null},
              ${schedule.startPos || 1}
            )
            RETURNING *
          `;

            // Insert monthly dates if provided (bulk insert for performance)
            const monthlyDates = schedule.dts || [];
            if (monthlyDates.length > 0) {
              // row-security-ignore: INSERT with schedule_id from verified schedule
              await this.sqlClient`
              INSERT INTO schedule_monthly_dates (schedule_id, day_of_month)
              SELECT ${createdSchedule.id}::uuid, unnest(${monthlyDates}::int[])
            `;
            }

            // Insert week days if provided (bulk insert for performance)
            const weekDays = schedule.dys || [];
            if (weekDays.length > 0) {
              await this.sqlClient`
              INSERT INTO schedule_weekdays (schedule_id, day_of_week)
              SELECT ${createdSchedule.id}::uuid, unnest(${weekDays}::int[])
            `;
            }

            // Build schedule object with monthly_dates and week_days
            createdSchedules.push({
              ...createdSchedule,
              monthly_dates: monthlyDates,
              week_days: weekDays,
            } as DbSchedule);
          }
        }
        // toctou-ignore: All operations above are within executeInTransaction() which provides ACID guarantees

        // Fetch category and account within the transaction
        // row-security-ignore: Called after route-level authorization verifies budget access
        const [category, account] = await Promise.all([
          flow.category_id
            ? // row-security-ignore: category_id from flow just inserted with verified budget_id above
              this.sqlClient<
                DbCategory[]
              >`SELECT * FROM categories WHERE id = ${flow.category_id}`.then(
                (rows) => rows[0] || null,
              )
            : Promise.resolve(null),
          flow.account_id
            ? // row-security-ignore: account_id from flow just inserted with verified budget_id above
              this.sqlClient<
                DbAccount[]
              >`SELECT * FROM accounts WHERE id = ${flow.account_id}`.then(
                (rows) => rows[0] || null,
              )
            : Promise.resolve(null),
        ]);

        console.log('*** FlowRepository.create: row returned from DB:', {
          id: flow.id,
          name: flow.name,
          transfer_to_account_id: flow.transfer_to_account_id,
          account_id: flow.account_id,
        });

        // Build flow with relations object directly from created data (transaction-safe)
        const flowWithRelations: DbFlowWithRelations = {
          id: flow.id,
          budget_id: flow.budget_id,
          account_id: flow.account_id,
          category_id: flow.category_id,
          transfer_to_account_id: flow.transfer_to_account_id,
          name: flow.name,
          description: flow.description,
          bank_description: flow.bank_description,
          show_progress: flow.show_progress,
          spans_period: flow.spans_period,
          auto_pay: flow.auto_pay,
          sort_order: flow.sort_order,
          version: flow.version ?? 1, // New flows start at version 1
          created_at: flow.created_at,
          updated_at: flow.updated_at,
          schedules: createdSchedules, // New schedules have empty res and del arrays
          transaction_hashes: [],
          category: category as DbCategory | null,
          account: account as DbAccount | null,
        };

        console.log('*** FlowRepository.create: flowWithRelations built:', {
          id: flowWithRelations.id,
          transfer_to_account_id: flowWithRelations.transfer_to_account_id,
        });

        // Transform to frontend format
        const frontendFlow = this.transformToFrontend(flowWithRelations);

        console.log('*** FlowRepository.create: frontend flow transformed:', {
          id: frontendFlow?.id,
          nm: frontendFlow?.nm,
          xfr: frontendFlow?.xfr,
          act: frontendFlow?.act,
        });

        // Get shared users for SSE event distribution
        const sharedUsers = await this.getBudgetUserIds(pgUserId, budgetId);

        // Publish event (will be queued in transaction)
        // MUST use Firebase UID for SSE routing (SSE connections are keyed by Firebase UID)
        if (!this.firebaseUid) {
          throw new Error(
            '[ITEM CREATE] Missing firebaseUid in repository options. SSE events require Firebase UID.',
          );
        }
        await this.publishEvent(
          createFlowEvent(
            'create',
            this.firebaseUid,
            budgetId,
            flow.id,
            frontendFlow as Flow,
            this.correlationId,
            sharedUsers,
          ),
        );

        return frontendFlow;
      });
    } catch (error: unknown) {
      // Handle unique constraint violation for flow name
      this.rethrowUniqueViolation(
        error,
        `A flow named "${data.nm}" already exists in this budget`,
      );
    }
  }

  /**
   * Update a flow
   * @param pgUserId - PostgreSQL user ID for RLS verification (NOT Firebase UID)
   */
  async update(pgUserId: string, flowId: string, data: UpdateFlow) {
    const updateData: Record<string, unknown> = {};

    // Extract version for optimistic locking (if provided)
    const expectedVersion = data.ver;

    // Map frontend fields to database fields
    if (data.nm !== undefined) updateData.name = data.nm;
    if (data.des !== undefined) updateData.description = data.des;
    if (data.act !== undefined) updateData.account_id = data.act;
    if (data.cat !== undefined) updateData.category_id = data.cat;
    if (data.xfr !== undefined) updateData.transfer_to_account_id = data.xfr;
    if (data.bnk !== undefined) updateData.bank_description = data.bnk;
    if (data.plaidStreamId !== undefined)
      updateData.plaid_stream_id = data.plaidStreamId;
    if (data.prg !== undefined) updateData.show_progress = data.prg;
    if (data.rng !== undefined) updateData.spans_period = data.rng;
    if (data.auto !== undefined) updateData.auto_pay = data.auto;
    if (data.sort !== undefined) updateData.sort_order = data.sort;

    // Check if schedules are being updated
    const schedulesChanged = data.sch !== undefined;

    if (Object.keys(updateData).length === 0 && !schedulesChanged) {
      return this.findById(pgUserId, flowId);
    }

    try {
      return await this.executeInTransaction(async () => {
        // Defense-in-depth: Lock flow with RLS check embedded in WHERE clause
        // Also fetch version for optimistic locking check
        const [existingFlow] = await this.sqlClient<
          Array<{ budget_id: string; version: number }>
        >`
        SELECT i.budget_id, i.version FROM flows i
        WHERE i.id = ${flowId}
          AND EXISTS (
            SELECT 1 FROM budget_access ba
            WHERE ba.budget_id = i.budget_id
              AND ba.shared_with_user_id = ${pgUserId}::uuid
              AND ba.accepted_at IS NOT NULL
              AND ba.permission IN ('edit', 'owner')
          )
        FOR UPDATE OF i
      `;
        if (!existingFlow) {
          throw new Error('Flow not found or access denied');
        }

        // Optimistic locking: verify version matches if provided
        if (
          expectedVersion !== undefined &&
          existingFlow.version !== expectedVersion
        ) {
          // Fetch current flow data for conflict response
          const currentFlow = await this.findById(pgUserId, flowId);
          throw new VersionConflictError(
            versionConflictMessage('flow'),
            existingFlow.version,
            currentFlow,
          );
        }

        const budgetId = existingFlow.budget_id;

        // SMART CASCADE: only schedules whose timing moved lose records, and
        // an end date that cuts a schedule off clears only the positions it
        // excludes. Truncated schedules have their res/del pruned here, so
        // the client's arrays are not synced for them below.
        const truncatedScheduleIds =
          schedulesChanged && data.sch
            ? await this.cascadeScheduleTimingChanges(
                pgUserId,
                budgetId,
                flowId,
                data.sch,
              )
            : new Set<string>();

        // Update flow fields if any
        if (Object.keys(updateData).length > 0) {
          const { sql } = await import('../db/config');
          // Defense-in-depth: RLS check embedded in WHERE clause
          // toctou-ignore: UPDATE with atomic EXISTS check embedded
          const [updated] = await this.sqlClient`
          UPDATE flows i
          SET ${sql(
            updateData,
          )}, updated_at = NOW() /* sql-injection-ignore: postgres.js helper - safe */
          WHERE i.id = ${flowId}
            AND i.budget_id = ${budgetId}
            AND EXISTS (
              SELECT 1 FROM budget_access ba
              WHERE ba.budget_id = i.budget_id
                AND ba.shared_with_user_id = ${pgUserId}::uuid
                AND ba.accepted_at IS NOT NULL
                AND ba.permission IN ('edit', 'owner')
            )
          RETURNING *
        `;
          if (!updated) return null;
        }

        // Update schedules if provided
        if (schedulesChanged && data.sch) {
          console.log(`[Flow Update] Updating schedules for flow ${flowId}`);

          // Separate schedules into updates (have ID) and creates (no ID)
          const schedulesToUpdate = data.sch.filter((s) => s.id);
          const schedulesToCreate = data.sch.filter((s) => !s.id);
          const scheduleIdsToKeep = schedulesToUpdate.map(
            (s) => s.id as string,
          );

          // Delete schedules not being kept (user explicitly provided sch array, so honor it)
          // Security: Authorization check embedded in DELETE WHERE clause (atomic operation)
          if (scheduleIdsToKeep.length > 0) {
            // Keep specified schedules, delete the rest
            // toctou-ignore: authorization check is embedded in the DELETE WHERE clause
            await this.sqlClient`
            DELETE FROM schedules s
            WHERE s.flow_id = ${flowId}
              AND s.id != ALL(${scheduleIdsToKeep}::uuid[])
              AND EXISTS (
                SELECT 1 FROM flows i
                INNER JOIN budget_access ba ON ba.budget_id = i.budget_id
                WHERE i.id = s.flow_id
                  AND ba.shared_with_user_id = ${pgUserId}::uuid
                  AND ba.permission IN ('owner', 'edit')
              )
          `;
          } else {
            // No existing schedules to keep - delete all (user removed them or sent empty array)
            // toctou-ignore: authorization check is embedded in the DELETE WHERE clause
            await this.sqlClient`
            DELETE FROM schedules s
            WHERE s.flow_id = ${flowId}
              AND EXISTS (
                SELECT 1 FROM flows i
                INNER JOIN budget_access ba ON ba.budget_id = i.budget_id
                WHERE i.id = s.flow_id
                  AND ba.shared_with_user_id = ${pgUserId}::uuid
                  AND ba.permission IN ('owner', 'edit')
              )
          `;
          }

          // Update existing schedules in place (preserves ID, res, del)
          for (const schedule of schedulesToUpdate) {
            // schedule.id is guaranteed to exist (filtered above)
            const scheduleId = schedule.id as string;

            // Update the schedule - flow_id check ensures schedule belongs to this flow
            // row-security-ignore: schedule ownership verified by flow_id constraint
            const [updatedSchedule] = await this.sqlClient<{ id: string }[]>`
            UPDATE schedules SET
              amount = ${schedule.amt},
              is_repeating = ${schedule.rep || false},
              is_weekly = ${Boolean(('wkly' in schedule && schedule.wkly) || schedule.weekly)},
              interval_every = ${schedule.evy || null},
              one_time_date = ${schedule.on || null},
              start_date = ${schedule.beg || null},
              has_end = ${schedule.hasEnd || false},
              end_date = ${schedule.end || null},
              starting_position = ${schedule.startPos || 1}
            WHERE id = ${scheduleId} AND flow_id = ${flowId}
            RETURNING id
          `;

            // Skip child table updates if schedule doesn't belong to this flow
            if (!updatedSchedule) {
              console.warn(
                `[Flow Update] Schedule ${scheduleId} not found for flow ${flowId} - skipping`,
              );
              continue;
            }

            // Replace monthly_dates (delete old, insert new)
            // row-security-ignore: schedule_id verified by UPDATE above
            await this.sqlClient`
            DELETE FROM schedule_monthly_dates WHERE schedule_id = ${scheduleId}
          `;
            const monthlyDates = schedule.dts || [];
            if (monthlyDates.length > 0) {
              // row-security-ignore: schedule_id verified by UPDATE above
              await this.sqlClient`
              INSERT INTO schedule_monthly_dates (schedule_id, day_of_month)
              SELECT ${scheduleId}::uuid, unnest(${monthlyDates}::int[])
            `;
            }

            // row-security-ignore: schedule_id verified by UPDATE above
            // Replace weekdays (delete old, insert new)
            await this.sqlClient`
            DELETE FROM schedule_weekdays WHERE schedule_id = ${scheduleId}
          `;
            const weekDays = schedule.dys || [];
            if (weekDays.length > 0) {
              // row-security-ignore: schedule_id verified by UPDATE above
              // toctou-ignore: Delete-then-insert is within executeInTransaction(); flow row locked with FOR UPDATE at start of update()
              await this.sqlClient`
              INSERT INTO schedule_weekdays (schedule_id, day_of_week)
              SELECT ${scheduleId}::uuid, unnest(${weekDays}::int[])
            `;
            }

            // Sync positions if provided (res/del arrays). A truncated
            // schedule was already pruned server-side: an old client that
            // still sends `res: []` must not widen the clear.
            const hasResolvedUpdate = schedule.res !== undefined;
            const hasDeletedUpdate = schedule.del !== undefined;
            if (
              (hasResolvedUpdate || hasDeletedUpdate) &&
              !truncatedScheduleIds.has(scheduleId)
            ) {
              await this.syncSchedulePositions(
                scheduleId,
                schedule.res || [],
                schedule.del || [],
              );
            }
          }

          // Create new schedules (no ID provided)
          for (const schedule of schedulesToCreate) {
            // row-security-ignore: INSERT with verified flow_id
            const [createdSchedule] = await this.sqlClient`
            INSERT INTO schedules (
              flow_id, amount, is_repeating, is_weekly, interval_every,
              one_time_date, start_date, has_end, end_date, starting_position
            ) VALUES (
              ${flowId}, ${schedule.amt}, ${schedule.rep || false},
              ${Boolean(
                ('wkly' in schedule && schedule.wkly) || schedule.weekly,
              )}, ${schedule.evy || null},
              ${schedule.on || null}, ${schedule.beg || null},
              ${schedule.hasEnd || false}, ${schedule.end || null},
              ${schedule.startPos || 1}
            )
            RETURNING *
          `;

            const monthlyDates = schedule.dts || [];
            if (monthlyDates.length > 0) {
              // row-security-ignore: schedule_id from INSERT above (owned by verified flow_id)
              await this.sqlClient`
              INSERT INTO schedule_monthly_dates (schedule_id, day_of_month)
              SELECT ${createdSchedule.id}::uuid, unnest(${monthlyDates}::int[])
            `;
            }

            const weekDays = schedule.dys || [];
            if (weekDays.length > 0) {
              // row-security-ignore: schedule_id from INSERT above (owned by verified flow_id)
              await this.sqlClient`
              INSERT INTO schedule_weekdays (schedule_id, day_of_week)
              SELECT ${createdSchedule.id}::uuid, unnest(${weekDays}::int[])
            `;
            }
          }
        }

        // Fetch flow with all relations using this.sqlClient within transaction
        const flowWithRelations = await this.getFlowWithRelationsHelper(
          pgUserId,
          flowId,
          budgetId,
        );
        const frontendFlow = this.transformToFrontend(flowWithRelations);

        // Get shared users for SSE event distribution
        const sharedUsers = await this.getBudgetUserIds(
          pgUserId,
          flowWithRelations!.budget_id,
        );

        // Publish event (will be queued in transaction)
        // MUST use Firebase UID for SSE routing (SSE connections are keyed by Firebase UID)
        if (!this.firebaseUid) {
          throw new Error(
            '[ITEM UPDATE] Missing firebaseUid in repository options. SSE events require Firebase UID.',
          );
        }
        await this.publishEvent(
          createFlowEvent(
            'update',
            this.firebaseUid,
            flowWithRelations!.budget_id,
            flowId,
            frontendFlow as Flow,
            this.correlationId,
            sharedUsers,
          ),
        );

        return frontendFlow;
      });
    } catch (error: unknown) {
      // Handle unique constraint violation for flow name
      this.rethrowUniqueViolation(
        error,
        `A flow named "${data.nm}" already exists in this budget`,
      );
    }
  }

  /**
   * Clears the records a schedule edit invalidates, inside update()'s
   * transaction. Deleted schedules and `reset` edits lose every record;
   * `truncate` edits (an end date added or moved earlier) lose only the
   * positions after the new end. One composite SSE event lists exactly the
   * change ids removed.
   *
   * @returns ids of the truncated schedules (their res/del were pruned here)
   */
  private async cascadeScheduleTimingChanges(
    pgUserId: string,
    budgetId: string,
    flowId: string,
    incoming: NonNullable<UpdateFlow['sch']>,
  ): Promise<Set<string>> {
    const existing = await this.loadScheduleTimings(flowId);
    const incomingIds = new Set(
      incoming.filter((s) => s.id).map((s) => s.id as string),
    );
    // Deleted schedules (in the DB but not in the payload) always reset.
    const resetIds = [...existing.keys()].filter((id) => !incomingIds.has(id));
    const truncations: Array<{ scheduleId: string; lastKept: number }> = [];

    for (const newSch of incoming) {
      const old = newSch.id ? existing.get(newSch.id) : undefined;
      if (!newSch.id || !old) continue; // new schedules have nothing to clear
      const timing = classifyScheduleTimingChange(old, {
        rep: newSch.rep ?? false,
        weekly: Boolean(('wkly' in newSch && newSch.wkly) || newSch.weekly),
        evy: newSch.evy ?? 1,
        on: this.normalizeDateToNoonUTC(newSch.on) ?? undefined,
        beg: this.normalizeDateToNoonUTC(newSch.beg) ?? undefined,
        end: this.normalizeDateToNoonUTC(newSch.end) ?? undefined,
        dts: newSch.dts ?? [],
        dys: newSch.dys ?? [],
        startPos: newSch.startPos || 1,
      });
      if (timing.kind === 'reset') resetIds.push(newSch.id);
      if (timing.kind === 'truncate') {
        truncations.push({
          scheduleId: newSch.id,
          lastKept: timing.lastKeptPosition,
        });
      }
    }

    if (resetIds.length === 0 && truncations.length === 0) {
      console.log(
        `[Flow Update] No timing changes detected for flow ${flowId}, preserving customizations`,
      );
      return new Set();
    }

    const receiptRepository = createReceiptRepository({
      transactionClient: this.transactionClient,
      firebaseUid: this.firebaseUid,
      correlationId: this.correlationId,
      eventQueue: this.eventQueue,
    });
    const removedChangeIds = await this.resetScheduleRecords(
      pgUserId,
      budgetId,
      flowId,
      resetIds,
    );
    if (resetIds.length > 0) {
      // Receipt lifecycle hook (receipt plan 1 section 6): unresolved
      // receipts on these schedules detach; resolved ones are immune.
      await receiptRepository.detachReceiptsForSchedules(
        pgUserId,
        budgetId,
        resetIds,
      );
    }
    for (const { scheduleId, lastKept } of truncations) {
      removedChangeIds.push(
        ...(await this.truncateScheduleRecords(
          pgUserId,
          budgetId,
          flowId,
          scheduleId,
          lastKept,
        )),
      );
      await receiptRepository.detachReceiptsForSchedules(
        pgUserId,
        budgetId,
        [scheduleId],
        { afterPosition: lastKept },
      );
    }

    if (removedChangeIds.length > 0 && this.firebaseUid) {
      const sharedUsers = await this.getBudgetUserIds(pgUserId, budgetId);
      await this.publishEvent(
        createCompositeEvent(
          'deleted',
          removedChangeIds.map((id) => ({
            entityType: 'flow-event',
            entityId: id,
          })),
          budgetId,
          this.firebaseUid,
          this.correlationId,
          undefined,
          sharedUsers,
        ),
      );
    }
    return new Set(truncations.map((t) => t.scheduleId));
  }

  /** The saved timing of each of a flow's schedules, dates at noon UTC. */
  private async loadScheduleTimings(
    flowId: string,
  ): Promise<Map<string, ScheduleTiming>> {
    // row-security-ignore: flow already verified with RLS by update()'s FOR UPDATE lock; schedules inherit via flow_id
    const schedules = await this.sqlClient<
      Array<{
        id: string;
        is_repeating: boolean | null;
        is_weekly: boolean | null;
        interval_every: number | null;
        one_time_date: Date | null;
        start_date: Date | null;
        end_date: Date | null;
        starting_position: number | null;
      }>
    >`
      SELECT s.id, s.is_repeating, s.is_weekly, s.interval_every,
             s.one_time_date, s.start_date, s.end_date, s.starting_position
      FROM schedules s
      WHERE s.flow_id = ${flowId}
    `;
    // row-security-ignore: flow already verified with RLS by update()'s FOR UPDATE lock; schedules inherit via flow_id
    const monthlyDates = await this.sqlClient<
      Array<{ schedule_id: string; day_of_month: number }>
    >`
      SELECT smd.schedule_id, smd.day_of_month
      FROM schedule_monthly_dates smd
      INNER JOIN schedules s ON s.id = smd.schedule_id
      WHERE s.flow_id = ${flowId}
    `;
    // row-security-ignore: flow already verified with RLS by update()'s FOR UPDATE lock; schedules inherit via flow_id
    const weekDays = await this.sqlClient<
      Array<{ schedule_id: string; day_of_week: number }>
    >`
      SELECT sw.schedule_id, sw.day_of_week
      FROM schedule_weekdays sw
      INNER JOIN schedules s ON s.id = sw.schedule_id
      WHERE s.flow_id = ${flowId}
    `;

    const timings = new Map<string, ScheduleTiming>();
    for (const sch of schedules) {
      timings.set(sch.id, {
        rep: sch.is_repeating ?? false,
        weekly: sch.is_weekly ?? false,
        evy: sch.interval_every ?? 1,
        on: this.normalizeDateToNoonUTC(sch.one_time_date) ?? undefined,
        beg: this.normalizeDateToNoonUTC(sch.start_date) ?? undefined,
        end: this.normalizeDateToNoonUTC(sch.end_date) ?? undefined,
        dts: monthlyDates
          .filter((d) => d.schedule_id === sch.id)
          .map((d) => d.day_of_month),
        dys: weekDays
          .filter((d) => d.schedule_id === sch.id)
          .map((d) => d.day_of_week),
        startPos: sch.starting_position ?? 1,
      });
    }
    return timings;
  }

  /**
   * `reset`: clears every customization, active transaction and unresolved
   * position record on the schedules. History rows and archived transactions
   * stay, and balances are not reversed. The flow-wide transaction_hashes
   * delete is the existing behavior (logged as a defect, not changed here).
   *
   * @returns ids of the removed flow_event_changes
   */
  private async resetScheduleRecords(
    pgUserId: string,
    budgetId: string,
    flowId: string,
    scheduleIds: string[],
  ): Promise<string[]> {
    if (scheduleIds.length === 0) return [];
    console.log(
      `[Flow Update] ${scheduleIds.length} schedule(s) have timing changes for flow ${flowId}, cascading delete`,
    );

    // Get IDs of changes to be deleted for SSE notification
    const changesToDelete = await this.sqlClient<Array<{ id: string }>>`
      SELECT iec.id FROM flow_event_changes iec
      INNER JOIN budget_access ba ON ba.budget_id = iec.budget_id
      WHERE iec.schedule_id = ANY(${scheduleIds}::uuid[])
        AND iec.budget_id = ${budgetId}
        AND ba.shared_with_user_id = ${pgUserId}::uuid
        AND ba.accepted_at IS NOT NULL
    `;

    // Only delete active transactions for affected schedules
    // toctou-ignore: DELETE with atomic EXISTS check embedded
    await this.sqlClient`
      DELETE FROM transactions t
      WHERE t.schedule_id = ANY(${scheduleIds}::uuid[])
        AND t.in_history = false
        AND EXISTS (
          SELECT 1 FROM flows i
          INNER JOIN budget_access ba ON ba.budget_id = i.budget_id
          WHERE i.id = t.flow_id
            AND ba.shared_with_user_id = ${pgUserId}::uuid
            AND ba.accepted_at IS NOT NULL
            AND ba.permission IN ('edit', 'owner')
        )
    `;

    // Clean up transaction hashes for affected schedules
    // toctou-ignore: DELETE with atomic EXISTS check embedded
    await this.sqlClient`
      DELETE FROM transaction_hashes th
      WHERE th.flow_id = ${flowId}
        AND EXISTS (
          SELECT 1 FROM flows i
          INNER JOIN budget_access ba ON ba.budget_id = i.budget_id
          WHERE i.id = th.flow_id
            AND ba.shared_with_user_id = ${pgUserId}::uuid
            AND ba.accepted_at IS NOT NULL
            AND ba.permission IN ('edit', 'owner')
        )
    `;

    // Delete flow_event_changes for affected schedules
    // toctou-ignore: DELETE with atomic EXISTS check embedded
    await this.sqlClient`
      DELETE FROM flow_event_changes iec
      WHERE iec.schedule_id = ANY(${scheduleIds}::uuid[])
        AND iec.budget_id = ${budgetId}
        AND EXISTS (
          SELECT 1 FROM budget_access ba
          WHERE ba.budget_id = iec.budget_id
            AND ba.shared_with_user_id = ${pgUserId}::uuid
            AND ba.accepted_at IS NOT NULL
            AND ba.permission IN ('edit', 'owner')
        )
    `;
    return changesToDelete.map((c) => c.id);
  }

  /**
   * `truncate`: clears only positions after `lastKept` on one schedule: their
   * customizations (active and archived), active transactions and those
   * transactions' hashes, and their resolved/deleted markers. History rows,
   * archived transactions and balances are kept (L2).
   *
   * @returns ids of the removed flow_event_changes
   */
  private async truncateScheduleRecords(
    pgUserId: string,
    budgetId: string,
    flowId: string,
    scheduleId: string,
    lastKept: number,
  ): Promise<string[]> {
    console.log(
      `[Flow Update] schedule ${scheduleId} end date excludes positions after ${lastKept}, clearing only those`,
    );

    // toctou-ignore: DELETE with atomic EXISTS check embedded
    const removedTransactions = await this.sqlClient<
      Array<{ hash: string | null }>
    >`
      DELETE FROM transactions t
      WHERE t.schedule_id = ${scheduleId}::uuid
        AND t.position > ${lastKept}
        AND t.in_history = false
        AND EXISTS (
          SELECT 1 FROM flows i
          INNER JOIN budget_access ba ON ba.budget_id = i.budget_id
          WHERE i.id = t.flow_id
            AND ba.shared_with_user_id = ${pgUserId}::uuid
            AND ba.accepted_at IS NOT NULL
            AND ba.permission IN ('edit', 'owner')
        )
      RETURNING t.hash
    `;
    const hashes = removedTransactions
      .map((t) => t.hash)
      .filter((h): h is string => Boolean(h));
    if (hashes.length > 0) {
      // Only the removed transactions' hashes, so a later bank import can
      // match them again; every other hash on the flow stays.
      // toctou-ignore: DELETE with atomic EXISTS check embedded
      await this.sqlClient`
        DELETE FROM transaction_hashes th
        WHERE th.flow_id = ${flowId}
          AND th.hash = ANY(${hashes}::text[])
          AND EXISTS (
            SELECT 1 FROM flows i
            INNER JOIN budget_access ba ON ba.budget_id = i.budget_id
            WHERE i.id = th.flow_id
              AND ba.shared_with_user_id = ${pgUserId}::uuid
              AND ba.accepted_at IS NOT NULL
              AND ba.permission IN ('edit', 'owner')
          )
      `;
    }

    // toctou-ignore: DELETE with atomic EXISTS check embedded
    const removedChanges = await this.sqlClient<Array<{ id: string }>>`
      DELETE FROM flow_event_changes iec
      WHERE iec.schedule_id = ${scheduleId}::uuid
        AND iec.position > ${lastKept}
        AND iec.budget_id = ${budgetId}
        AND EXISTS (
          SELECT 1 FROM budget_access ba
          WHERE ba.budget_id = iec.budget_id
            AND ba.shared_with_user_id = ${pgUserId}::uuid
            AND ba.accepted_at IS NOT NULL
            AND ba.permission IN ('edit', 'owner')
        )
      RETURNING iec.id
    `;

    // toctou-ignore: DELETE with atomic EXISTS check embedded
    await this.sqlClient`
      DELETE FROM schedule_resolved_positions p
      WHERE p.schedule_id = ${scheduleId}::uuid
        AND p.position > ${lastKept}
        AND EXISTS (
          SELECT 1 FROM schedules s
          INNER JOIN flows i ON i.id = s.flow_id
          INNER JOIN budget_access ba ON ba.budget_id = i.budget_id
          WHERE s.id = p.schedule_id
            AND i.budget_id = ${budgetId}::uuid
            AND ba.shared_with_user_id = ${pgUserId}::uuid
            AND ba.accepted_at IS NOT NULL
            AND ba.permission IN ('edit', 'owner')
        )
    `;
    // toctou-ignore: DELETE with atomic EXISTS check embedded
    await this.sqlClient`
      DELETE FROM schedule_deleted_positions p
      WHERE p.schedule_id = ${scheduleId}::uuid
        AND p.position > ${lastKept}
        AND EXISTS (
          SELECT 1 FROM schedules s
          INNER JOIN flows i ON i.id = s.flow_id
          INNER JOIN budget_access ba ON ba.budget_id = i.budget_id
          WHERE s.id = p.schedule_id
            AND i.budget_id = ${budgetId}::uuid
            AND ba.shared_with_user_id = ${pgUserId}::uuid
            AND ba.accepted_at IS NOT NULL
            AND ba.permission IN ('edit', 'owner')
        )
    `;
    return removedChanges.map((c) => c.id);
  }

  /**
   * Mark schedule position as resolved
   */
  async markScheduleResolved(
    pgUserId: string,
    budgetId: string,
    scheduleId: string,
    position: number,
  ) {
    await this.addScheduleResolvedPosition(
      pgUserId,
      budgetId,
      scheduleId,
      position,
    );
  }

  /**
   * Mark schedule position as deleted
   */
  async markScheduleDeleted(
    pgUserId: string,
    budgetId: string,
    scheduleId: string,
    position: number,
  ) {
    // One transaction: the deleted-position marker and the receipt detach
    // (receipt plan 1 section 6 - single event deleted) land together.
    await this.executeInTransaction(async () => {
      await this.addScheduleDeletedPosition(
        pgUserId,
        budgetId,
        scheduleId,
        position,
      );
      const receiptRepository = createReceiptRepository({
        transactionClient: this.transactionClient,
        firebaseUid: this.firebaseUid,
        correlationId: this.correlationId,
        eventQueue: this.eventQueue,
      });
      await receiptRepository.detachReceiptsAtPosition(
        pgUserId,
        budgetId,
        scheduleId,
        position,
      );
    });
  }

  /**
   * Reorder flows within a budget
   * @param pgUserId PostgreSQL user ID for RLS verification
   * @param budgetId Budget ID
   * @param flowOrders Array of flow ID and sort order pairs
   */
  async reorderFlows(
    pgUserId: string,
    budgetId: string,
    flowOrders: Array<{ id: string; sort: number }>,
  ) {
    if (flowOrders.length === 0) return 0;

    // Bulk UPDATE using unnest for performance (1 query instead of N)
    const flowIds = flowOrders.map((o) => o.id);
    const sortOrders = flowOrders.map((o) => o.sort);

    // Defense-in-depth: Atomic UPDATE with RLS check in WHERE clause
    // toctou-ignore: UPDATE with atomic EXISTS check embedded
    const result = await this.sqlClient`
      UPDATE flows i
      SET sort_order = bulk.sort_order, updated_at = NOW()
      FROM (
        SELECT unnest(${flowIds}::uuid[]) AS id, unnest(${sortOrders}::int[]) AS sort_order
      ) AS bulk
      WHERE i.id = bulk.id AND i.budget_id = ${budgetId}
        AND EXISTS (
          SELECT 1 FROM budget_access ba
          WHERE ba.budget_id = i.budget_id
            AND ba.shared_with_user_id = ${pgUserId}::uuid
            AND ba.accepted_at IS NOT NULL
            AND ba.permission IN ('edit', 'owner')
        )
      RETURNING i.id
    `;
    const updatedCount = result.length;

    // Fetch updated flows with full relations using batched queries and send bulk event
    if (updatedCount > 0 && this.firebaseUid) {
      // Fetch the raw flows that were updated (with RLS)
      const rawFlows = await this.sqlClient<DbFlow[]>`
        SELECT i.* FROM flows i
        INNER JOIN budget_access ba ON ba.budget_id = i.budget_id
        WHERE i.id = ANY(${flowIds}::uuid[])
          AND ba.shared_with_user_id = ${pgUserId}::uuid
          AND ba.accepted_at IS NOT NULL
      `;

      // Use batched fetch for all relations (8 queries total vs N*7)
      const updatedFlows =
        await this.getMultipleFlowsWithRelationsBatched(rawFlows);

      // Get shared users for SSE event distribution
      const sharedUsers = await this.getBudgetUserIds(pgUserId, budgetId);

      // Transform to frontend format and prepare entities array
      const entities = updatedFlows.map((flow) => ({
        id: flow.id,
        data: this.transformToFrontend(flow),
      }));

      // Send ONE bulk event with all full entities
      await this.publishEvent(
        createBulkEvent(
          'flow',
          'reorder',
          budgetId,
          entities,
          { flowOrders },
          this.firebaseUid,
          this.correlationId,
          sharedUsers,
        ),
      );
    }

    return updatedCount;
  }

  /**
   * Bulk update account references (both `account_id` and
   * `transfer_to_account_id`) and send one bulk SSE event.
   *
   * The destination is checked inside the same statement: it must be another
   * account in the flows' own budget, so no caller can point this budget's
   * flows at another budget's account, or "move" them onto the account they
   * are leaving (which an account delete would then cascade away). An invalid
   * destination moves nothing and throws InvalidReplacementAccountError
   * (400), so a caller can tell "that destination is refused" from "no flow
   * used the old account" (a valid destination with nothing to move returns
   * 0).
   *
   * The destination check also requires the caller's edit access to the
   * budget. WHY: without it, a caller with no access got 400 for an id that
   * does not exist and 0 for one that does (the UPDATEs' own access checks
   * moved nothing), which told them whether the id exists. Now a caller
   * without edit access always gets the same 400, whatever the id.
   *
   * The verdict and both moves come from ONE statement (a CTE feeding the
   * UPDATEs), so they read the same snapshot: there is no check-then-act gap
   * in which the destination could change between the two. The two UPDATEs
   * never touch the same row, because a flow's transfer target always differs
   * from its account (the flows_transfer_different_accounts check).
   * @returns The number of flow references moved
   * @throws InvalidReplacementAccountError when the destination is refused
   */
  async updateAccountReferences(
    pgUserId: string,
    budgetId: string,
    oldAccountId: string,
    newAccountId: string,
  ): Promise<number> {
    // Defense-in-depth: Atomic UPDATEs with RLS and destination checks in WHERE
    // One row always comes back: `destination_valid` plus a moved flow id,
    // or a single row with a NULL id when nothing moved.
    // toctou-ignore: UPDATE with atomic EXISTS checks embedded
    const rows = await this.sqlClient<
      Array<{ destination_valid: boolean; id: string | null }>
    >`
      WITH destination AS (
        SELECT EXISTS (
          SELECT 1 FROM accounts na
          WHERE na.id = ${newAccountId}::uuid
            AND na.budget_id = ${budgetId}::uuid
            AND na.id <> ${oldAccountId}::uuid
            AND EXISTS (
              SELECT 1 FROM budget_access ba
              WHERE ba.budget_id = na.budget_id
                AND ba.shared_with_user_id = ${pgUserId}::uuid
                AND ba.accepted_at IS NOT NULL
                AND ba.permission IN ('edit', 'owner')
            )
        ) AS valid
      ),
      moved_account AS (
        UPDATE flows i
        SET account_id = ${newAccountId}::uuid, updated_at = NOW()
        WHERE i.budget_id = ${budgetId}::uuid
          AND i.account_id = ${oldAccountId}::uuid
          AND EXISTS (
            SELECT 1 FROM budget_access ba
            WHERE ba.budget_id = i.budget_id
              AND ba.shared_with_user_id = ${pgUserId}::uuid
              AND ba.accepted_at IS NOT NULL
              AND ba.permission IN ('edit', 'owner')
          )
          AND (SELECT valid FROM destination)
        RETURNING i.id
      ),
      moved_transfer AS (
        UPDATE flows i
        SET transfer_to_account_id = ${newAccountId}::uuid, updated_at = NOW()
        WHERE i.budget_id = ${budgetId}::uuid
          AND i.transfer_to_account_id = ${oldAccountId}::uuid
          AND EXISTS (
            SELECT 1 FROM budget_access ba
            WHERE ba.budget_id = i.budget_id
              AND ba.shared_with_user_id = ${pgUserId}::uuid
              AND ba.accepted_at IS NOT NULL
              AND ba.permission IN ('edit', 'owner')
          )
          AND (SELECT valid FROM destination)
        RETURNING i.id
      ),
      moved AS (
        SELECT id FROM moved_account
        UNION ALL
        SELECT id FROM moved_transfer
      )
      SELECT d.valid AS destination_valid, m.id
      FROM destination d
      LEFT JOIN moved m ON true
    `;

    if (!rows[0]?.destination_valid) {
      throw new InvalidReplacementAccountError();
    }
    const allFlowIds = rows
      .map((row) => row.id)
      .filter((id): id is string => id !== null);
    const totalUpdatedCount = allFlowIds.length;

    // Fetch updated flows with full relations using batched queries and send bulk event
    // toctou-ignore: the UPDATEs above are atomic with RETURNING; subsequent SELECT is for SSE event data where slightly newer data is acceptable
    if (totalUpdatedCount > 0 && this.firebaseUid) {
      // Fetch raw flows that were updated (with RLS)
      const rawFlows = await this.sqlClient<DbFlow[]>`
        SELECT i.* FROM flows i
        INNER JOIN budget_access ba ON ba.budget_id = i.budget_id
        WHERE i.id = ANY(${allFlowIds}::uuid[])
          AND ba.shared_with_user_id = ${pgUserId}::uuid
          AND ba.accepted_at IS NOT NULL
      `;

      // Use batched fetch for all relations (8 queries total vs N*7)
      const updatedFlows =
        await this.getMultipleFlowsWithRelationsBatched(rawFlows);

      // Get shared users for SSE event distribution
      const sharedUsers = await this.getBudgetUserIds(pgUserId, budgetId);

      // Transform to frontend format and prepare entities array
      const entities = updatedFlows.map((flow) => ({
        id: flow.id,
        data: this.transformToFrontend(flow),
      }));

      // Send ONE bulk event with all full entities
      await this.publishEvent(
        createBulkEvent(
          'flow',
          'updateAccountReferences',
          budgetId,
          entities,
          { oldAccountId, newAccountId },
          this.firebaseUid,
          this.correlationId,
          sharedUsers,
        ),
      );
    }

    return totalUpdatedCount;
  }

  /**
   * Bulk delete all flows associated with an account
   * Sends a composite delete SSE event
   */
  async bulkDeleteByAccountId(
    pgUserId: string,
    budgetId: string,
    accountId: string,
  ): Promise<number> {
    // Defense-in-depth: Atomic DELETE with RLS check in WHERE clause
    // Returns deleted IDs for SSE event
    // toctou-ignore: DELETE with atomic EXISTS check embedded
    const deletedFlows = await this.sqlClient<Array<{ id: string }>>`
      DELETE FROM flows i
      WHERE i.budget_id = ${budgetId}
        AND (i.account_id = ${accountId} OR i.transfer_to_account_id = ${accountId})
        AND EXISTS (
          SELECT 1 FROM budget_access ba
          WHERE ba.budget_id = i.budget_id
            AND ba.shared_with_user_id = ${pgUserId}::uuid
            AND ba.accepted_at IS NOT NULL
            AND ba.permission IN ('edit', 'owner')
        )
      RETURNING id
    `;

    if (deletedFlows.length === 0) {
      return 0;
    }

    const flowIds = deletedFlows.map((flow) => flow.id);

    // Send composite delete event if we have flows and firebaseUid
    if (flowIds.length > 0 && this.firebaseUid) {
      // Get shared users for SSE event distribution
      const sharedUsers = await this.getBudgetUserIds(pgUserId, budgetId);

      // Send composite event for bulk flow deletion
      const event = createCompositeEvent(
        'deleted',
        flowIds.map((id) => ({ entityType: 'flow', entityId: id })),
        budgetId,
        this.firebaseUid,
        this.correlationId,
        undefined, // No entity data for deletes
      );
      event.context = {
        action: 'batch-edit' as const,
        primaryEntityId: accountId,
        description: `Bulk deleted ${flowIds.length} flows for account deletion`,
      };

      // Add shared users
      if (sharedUsers.length > 0) {
        event.sharedUserIds = sharedUsers;
      }

      await this.publishEvent(event);
    }

    return deletedFlows.length;
  }

  /**
   * Bulk update category references (DB work only - caller sends SSE event)
   * Uses a single SQL UPDATE for all flows (fast!)
   *
   * The destination is checked inside the same statement: it must be a
   * category in the flow's own budget with the same type as the old one, so
   * no caller can file flows under another budget's category or flip their
   * money direction (a type is what decides whether a flow adds or
   * subtracts). An invalid destination moves nothing and throws
   * InvalidReplacementCategoryError (400), so a caller can tell "that
   * destination is refused" from "no flow used the old category" (a valid
   * destination with nothing to move returns count 0).
   *
   * The destination check also requires the caller's edit access to the
   * budget. WHY: without it, a caller with no access got 400 for an id that
   * does not exist and count 0 for one that does (the UPDATE's own access
   * check moved nothing), which told them whether the id exists. Now a caller
   * without edit access always gets the same 400, whatever the id.
   *
   * The verdict and the move come from ONE statement (a CTE feeding the
   * UPDATE), so they read the same snapshot: there is no check-then-act gap
   * in which the destination could change between the two. A missing old
   * category (already gone, so no flow can reference it) does not make the
   * destination invalid; the COALESCE falls back to the destination's own
   * type and the move is simply empty.
   * @returns Object with count and the updated flows data for SSE events
   * @throws InvalidReplacementCategoryError when the destination is refused
   */
  async updateCategoryReferences(
    pgUserId: string,
    budgetId: string,
    oldCategoryId: string,
    newCategoryId: string,
  ): Promise<{ count: number; flows: Flow[] }> {
    // Defense-in-depth: Atomic UPDATE with RLS and destination checks in WHERE
    // One row always comes back: `destination_valid` plus a moved flow id,
    // or a single row with a NULL id when nothing moved.
    // toctou-ignore: UPDATE with atomic EXISTS checks embedded
    const rows = await this.sqlClient<
      Array<{ destination_valid: boolean; id: string | null }>
    >`
      WITH destination AS (
        SELECT EXISTS (
          SELECT 1 FROM categories nc
          WHERE nc.id = ${newCategoryId}::uuid
            AND nc.budget_id = ${budgetId}::uuid
            AND nc.type = COALESCE(
              (SELECT oc.type FROM categories oc
               WHERE oc.id = ${oldCategoryId}::uuid),
              nc.type
            )
            AND EXISTS (
              SELECT 1 FROM budget_access ba
              WHERE ba.budget_id = nc.budget_id
                AND ba.shared_with_user_id = ${pgUserId}::uuid
                AND ba.accepted_at IS NOT NULL
                AND ba.permission IN ('edit', 'owner')
            )
        ) AS valid
      ),
      moved AS (
        UPDATE flows i
        SET category_id = ${newCategoryId}::uuid, updated_at = NOW()
        WHERE i.budget_id = ${budgetId} AND i.category_id = ${oldCategoryId}
          AND EXISTS (
            SELECT 1 FROM budget_access ba
            WHERE ba.budget_id = i.budget_id
              AND ba.shared_with_user_id = ${pgUserId}::uuid
              AND ba.accepted_at IS NOT NULL
              AND ba.permission IN ('edit', 'owner')
          )
          AND (SELECT valid FROM destination)
        RETURNING i.id
      )
      SELECT d.valid AS destination_valid, m.id
      FROM destination d
      LEFT JOIN moved m ON true
    `;

    if (!rows[0]?.destination_valid) {
      throw new InvalidReplacementCategoryError();
    }
    const updated = rows.filter(
      (row): row is { destination_valid: boolean; id: string } =>
        row.id !== null,
    );
    const updatedCount = updated.length;

    if (updatedCount === 0) {
      return { count: 0, flows: [] };
    }

    const flowIds = updated.map((i) => i.id);

    // Fetch raw flows that were updated (with RLS)
    const rawFlows = await this.sqlClient<DbFlow[]>`
      SELECT i.* FROM flows i
      INNER JOIN budget_access ba ON ba.budget_id = i.budget_id
      WHERE i.id = ANY(${flowIds}::uuid[])
        AND ba.shared_with_user_id = ${pgUserId}::uuid
        AND ba.accepted_at IS NOT NULL
    `;

    // Use batched fetch for all relations (8 queries total vs N*7)
    const updatedFlows =
      await this.getMultipleFlowsWithRelationsBatched(rawFlows);

    // Transform to frontend format (filter out nulls from invalid flows)
    const transformedFlows = updatedFlows
      .map((flow) => this.transformToFrontend(flow))
      .filter((flow): flow is Flow => flow !== null);

    return { count: updatedCount, flows: transformedFlows };
  }

  /**
   * Bulk update category references and send SSE event
   * Convenience method for direct API calls (not part of larger operations)
   */
  async updateCategoryReferencesWithEvent(
    pgUserId: string,
    budgetId: string,
    oldCategoryId: string,
    newCategoryId: string,
  ): Promise<{ count: number }> {
    const { count, flows } = await this.updateCategoryReferences(
      pgUserId,
      budgetId,
      oldCategoryId,
      newCategoryId,
    );

    // Send bulk event if flows were updated
    if (flows.length > 0 && this.firebaseUid) {
      const sharedUsers = await this.getBudgetUserIds(pgUserId, budgetId);
      const entities = flows.map((flow) => ({
        id: flow.id,
        data: flow,
      }));

      await this.publishEvent(
        createBulkEvent(
          'flow',
          'updateCategoryReferences',
          budgetId,
          entities,
          { oldCategoryId, newCategoryId },
          this.firebaseUid,
          this.correlationId,
          sharedUsers,
        ),
      );
    }

    return { count };
  }

  /**
   * Delete a flow
   * @param pgUserId - PostgreSQL user ID for RLS verification (NOT Firebase UID)
   */
  async delete(pgUserId: string, budgetId: string, flowId: string) {
    await this.executeInTransaction(async () => {
      // Defense-in-depth: Lock flow with RLS check embedded in WHERE clause
      const [flow] = await this.sqlClient`
        SELECT i.budget_id FROM flows i
        WHERE i.id = ${flowId}
          AND i.budget_id = ${budgetId}
          AND EXISTS (
            SELECT 1 FROM budget_access ba
            WHERE ba.budget_id = i.budget_id
              AND ba.shared_with_user_id = ${pgUserId}::uuid
              AND ba.accepted_at IS NOT NULL
              AND ba.permission IN ('edit', 'owner')
          )
        FOR UPDATE OF i
      `;
      if (!flow) return;

      // Receipt lifecycle hook (receipt plan 1 section 6): the flow delete
      // cascades its schedules away, so unresolved receipts attached to any
      // of them detach in the same transaction (resolved ones are immune,
      // like history rows, which survive via SET NULL).
      // row-security-ignore: flow locked above with RLS; schedules inherit via flow_id
      const flowSchedules = await this.sqlClient<Array<{ id: string }>>`
        SELECT s.id FROM schedules s WHERE s.flow_id = ${flowId}
      `;
      if (flowSchedules.length > 0) {
        const receiptRepository = createReceiptRepository({
          transactionClient: this.transactionClient,
          firebaseUid: this.firebaseUid,
          correlationId: this.correlationId,
          eventQueue: this.eventQueue,
        });
        await receiptRepository.detachReceiptsForSchedules(
          pgUserId,
          flow.budget_id,
          flowSchedules.map((s) => s.id),
        );
      }

      // Delete the flow (CASCADE will handle schedules, monthly_dates, weekdays, etc.)
      // Note: history.flow_id and flow_event_changes.flow_id use SET NULL (not CASCADE)
      // so history records are preserved with flow_id = NULL after flow deletion
      // Defense-in-depth: RLS check embedded in WHERE clause
      // toctou-ignore: DELETE with atomic EXISTS check; SELECT above uses FOR UPDATE
      await this.sqlClient`
        DELETE FROM flows i
        WHERE i.id = ${flowId}
          AND i.budget_id = ${flow.budget_id}
          AND EXISTS (
            SELECT 1 FROM budget_access ba
            WHERE ba.budget_id = i.budget_id
              AND ba.shared_with_user_id = ${pgUserId}::uuid
              AND ba.accepted_at IS NOT NULL
              AND ba.permission IN ('edit', 'owner')
          )
      `;

      this.emit('flow:deleted', { flowId });

      // Get shared users for SSE event distribution
      const sharedUsers = await this.getBudgetUserIds(pgUserId, flow.budget_id);

      // Publish event (will be queued in transaction)
      // MUST use Firebase UID for SSE routing (SSE connections are keyed by Firebase UID)
      if (!this.firebaseUid) {
        throw new Error(
          '[ITEM DELETE] Missing firebaseUid in repository options. SSE events require Firebase UID.',
        );
      }
      await this.publishEvent(
        createFlowEvent(
          'delete',
          this.firebaseUid,
          flow.budget_id,
          flowId,
          {} as Flow,
          this.correlationId,
          sharedUsers,
        ),
      );
    });
  }

  /**
   * Private query methods (moved from query-helpers.ts)
   */
  private async queryFindById(pgUserId: string, id: string, budgetId?: string) {
    // Defense-in-depth: RLS via INNER JOIN budget_access
    const result = await this.sqlClient`
      SELECT i.* FROM flows i
      INNER JOIN budget_access ba ON ba.budget_id = i.budget_id
      WHERE i.id = ${id}
        ${budgetId ? this.sqlClient`AND i.budget_id = ${budgetId}` : this.sqlClient``}
        AND ba.shared_with_user_id = ${pgUserId}::uuid
        AND ba.accepted_at IS NOT NULL
    `;
    return result[0] || null;
  }

  private async queryFindByBudgetId(
    pgUserId: string,
    budgetId: string,
  ): Promise<DbFlow[]> {
    // Defense-in-depth: RLS via INNER JOIN budget_access
    return await this.sqlClient<DbFlow[]>`
      SELECT i.* FROM flows i
      INNER JOIN budget_access ba ON ba.budget_id = i.budget_id
      WHERE i.budget_id = ${budgetId}
        AND ba.shared_with_user_id = ${pgUserId}::uuid
        AND ba.accepted_at IS NOT NULL
      ORDER BY i.sort_order, i.name
    `;
  }

  private async queryFindByPublicBudget(
    pgUserId: string,
    budgetId: string,
  ): Promise<DbFlow[]> {
    // Public budget access: RLS via INNER JOIN public_budget_users
    return await this.sqlClient<DbFlow[]>`
      SELECT i.* FROM flows i
      INNER JOIN budgets b ON b.id = i.budget_id
      INNER JOIN public_budget_users pbu ON pbu.budget_id = i.budget_id
      WHERE i.budget_id = ${budgetId}
        AND b.access_type = ${ACCESS_TYPE.PUBLIC}
        AND pbu.user_id = ${pgUserId}::uuid
      ORDER BY i.sort_order, i.name
    `;
  }

  private async queryFindByAccountId(
    pgUserId: string,
    budgetId: string,
    accountId: string,
  ): Promise<DbFlow[]> {
    // Defense-in-depth: RLS via INNER JOIN budget_access
    return await this.sqlClient<DbFlow[]>`
      SELECT i.* FROM flows i
      INNER JOIN budget_access ba ON ba.budget_id = i.budget_id
      WHERE i.budget_id = ${budgetId} AND i.account_id = ${accountId}
        AND ba.shared_with_user_id = ${pgUserId}::uuid
        AND ba.accepted_at IS NOT NULL
      ORDER BY i.sort_order, i.name
    `;
  }

  // toctou-ignore: Read-only query for display purposes; callers that need atomicity use executeInTransaction()
  private async queryFindByCategoryId(
    pgUserId: string,
    budgetId: string,
    categoryId: string,
  ): Promise<DbFlow[]> {
    // Defense-in-depth: RLS via INNER JOIN budget_access
    return await this.sqlClient<DbFlow[]>`
      SELECT i.* FROM flows i
      INNER JOIN budget_access ba ON ba.budget_id = i.budget_id
      WHERE i.budget_id = ${budgetId} AND i.category_id = ${categoryId}
        AND ba.shared_with_user_id = ${pgUserId}::uuid
        AND ba.accepted_at IS NOT NULL
      ORDER BY i.sort_order, i.name
    `;
  }

  private async queryFindByPublicBudgetAccountId(
    pgUserId: string,
    budgetId: string,
    accountId: string,
  ): Promise<DbFlow[]> {
    // Public budget access: RLS via INNER JOIN public_budget_users
    return await this.sqlClient<DbFlow[]>`
      SELECT i.* FROM flows i
      INNER JOIN budgets b ON b.id = i.budget_id
      INNER JOIN public_budget_users pbu ON pbu.budget_id = i.budget_id
      WHERE i.budget_id = ${budgetId} AND i.account_id = ${accountId}
        AND b.access_type = ${ACCESS_TYPE.PUBLIC}
        AND pbu.user_id = ${pgUserId}::uuid
      ORDER BY i.sort_order, i.name
    `;
  }

  private async queryFindByPublicBudgetCategoryId(
    pgUserId: string,
    budgetId: string,
    categoryId: string,
  ): Promise<DbFlow[]> {
    // Public budget access: RLS via INNER JOIN public_budget_users
    return await this.sqlClient<DbFlow[]>`
      SELECT i.* FROM flows i
      INNER JOIN budgets b ON b.id = i.budget_id
      INNER JOIN public_budget_users pbu ON pbu.budget_id = i.budget_id
      WHERE i.budget_id = ${budgetId} AND i.category_id = ${categoryId}
        AND b.access_type = ${ACCESS_TYPE.PUBLIC}
        AND pbu.user_id = ${pgUserId}::uuid
      ORDER BY i.sort_order, i.name
    `;
  }

  // =========================================================================
  // Schedule-level position methods
  // =========================================================================

  /**
   * Add a resolved position to a schedule.
   *
   * RLS is embedded in the statement: the row is only written when the caller
   * holds an accepted edit/owner grant on the budget that owns the schedule.
   * Mirrors history.repository.ts createHistoryEntry's position writes.
   */
  async addScheduleResolvedPosition(
    pgUserId: string,
    budgetId: string,
    scheduleId: string,
    position: number,
  ) {
    // toctou-ignore: INSERT...SELECT is atomic; budget_access RLS check embedded in same statement
    await this.sqlClient`
      INSERT INTO schedule_resolved_positions (schedule_id, position)
      SELECT ${scheduleId}::uuid, ${position}
      WHERE EXISTS (
        SELECT 1 FROM schedules s
        INNER JOIN flows i ON i.id = s.flow_id
        INNER JOIN budget_access ba ON ba.budget_id = i.budget_id
        WHERE s.id = ${scheduleId}::uuid
          AND i.budget_id = ${budgetId}::uuid
          AND ba.shared_with_user_id = ${pgUserId}::uuid
          AND ba.accepted_at IS NOT NULL
          AND ba.permission IN ('edit', 'owner')
      )
      ON CONFLICT (schedule_id, position) DO NOTHING
    `;
  }

  /**
   * Add a deleted position to a schedule.
   *
   * RLS is embedded in the statement: the row is only written when the caller
   * holds an accepted edit/owner grant on the budget that owns the schedule.
   */
  async addScheduleDeletedPosition(
    pgUserId: string,
    budgetId: string,
    scheduleId: string,
    position: number,
  ) {
    // toctou-ignore: INSERT...SELECT is atomic; budget_access RLS check embedded in same statement
    await this.sqlClient`
      INSERT INTO schedule_deleted_positions (schedule_id, position)
      SELECT ${scheduleId}::uuid, ${position}
      WHERE EXISTS (
        SELECT 1 FROM schedules s
        INNER JOIN flows i ON i.id = s.flow_id
        INNER JOIN budget_access ba ON ba.budget_id = i.budget_id
        WHERE s.id = ${scheduleId}::uuid
          AND i.budget_id = ${budgetId}::uuid
          AND ba.shared_with_user_id = ${pgUserId}::uuid
          AND ba.accepted_at IS NOT NULL
          AND ba.permission IN ('edit', 'owner')
      )
      ON CONFLICT (schedule_id, position) DO NOTHING
    `;
  }

  /**
   * Sync schedule positions (bulk update for Fresh Start vs Preserve Sequence)
   */
  async syncSchedulePositions(
    scheduleId: string,
    resolved: number[],
    deleted: number[],
  ) {
    // Sync resolved positions
    // row-security-ignore: Called after route-level authorization verifies budget access
    if (resolved.length === 0) {
      await this.sqlClient`
        DELETE FROM schedule_resolved_positions WHERE schedule_id = ${scheduleId}
      `;
    } else {
      // Delete positions NOT in the new array
      await this.sqlClient`
        DELETE FROM schedule_resolved_positions
        WHERE schedule_id = ${scheduleId}
          AND position != ALL(${resolved}::int[])
      `;
      // Bulk insert new positions
      await this.sqlClient`
        INSERT INTO schedule_resolved_positions (schedule_id, position)
        SELECT ${scheduleId}, unnest(${resolved}::int[])
        ON CONFLICT (schedule_id, position) DO NOTHING
      `;
    }

    // Sync deleted positions
    // row-security-ignore: Called after route-level authorization verifies budget access
    if (deleted.length === 0) {
      await this.sqlClient`
        DELETE FROM schedule_deleted_positions WHERE schedule_id = ${scheduleId}
      `;
    } else {
      // Delete positions NOT in the new array
      await this.sqlClient`
        DELETE FROM schedule_deleted_positions
        WHERE schedule_id = ${scheduleId}
          AND position != ALL(${deleted}::int[])
      `;
      // Bulk insert new positions
      await this.sqlClient`
        INSERT INTO schedule_deleted_positions (schedule_id, position)
        SELECT ${scheduleId}, unnest(${deleted}::int[])
        ON CONFLICT (schedule_id, position) DO NOTHING
      `;
    }
  }

  /**
   * Fetches and attaches metadata to schedules (monthly dates, week days, res, del).
   * Single source of truth for schedule metadata attachment.
   */
  private async attachScheduleMetadata<T extends { id: string }>(
    schedules: T[],
  ): Promise<
    Array<
      T & {
        monthly_dates: number[];
        week_days: number[];
        res: number[];
        del: number[];
      }
    >
  > {
    if (schedules.length === 0) return [];

    const scheduleIds = schedules.map((s) => s.id);

    // row-security-ignore: scheduleIds come from budget-scoped parent queries; schedule_* tables are children of schedules which are budget-scoped via flows
    const [
      allMonthlyDates,
      allWeekDays,
      allResolvedPositions,
      allDeletedPositions,
    ] = await Promise.all([
      // row-security-ignore: schedule_monthly_dates is child of schedules; scheduleIds from budget-scoped parent data
      this.sqlClient<Array<{ schedule_id: string; day_of_month: number }>>`
        SELECT schedule_id, day_of_month FROM schedule_monthly_dates
        WHERE schedule_id = ANY(${scheduleIds}::uuid[])
        ORDER BY day_of_month
      `,
      // row-security-ignore: schedule_weekdays is child of schedules; scheduleIds from budget-scoped parent data
      this.sqlClient<Array<{ schedule_id: string; day_of_week: number }>>`
        SELECT schedule_id, day_of_week FROM schedule_weekdays
        WHERE schedule_id = ANY(${scheduleIds}::uuid[])
        ORDER BY day_of_week
      `,
      // row-security-ignore: schedule_resolved_positions is child of schedules; scheduleIds from budget-scoped parent data
      this.sqlClient<Array<{ schedule_id: string; position: number }>>`
        SELECT schedule_id, position FROM schedule_resolved_positions
        WHERE schedule_id = ANY(${scheduleIds}::uuid[])
        ORDER BY position
      `,
      // row-security-ignore: schedule_deleted_positions is child of schedules; scheduleIds from budget-scoped parent data
      this.sqlClient<Array<{ schedule_id: string; position: number }>>`
        SELECT schedule_id, position FROM schedule_deleted_positions
        WHERE schedule_id = ANY(${scheduleIds}::uuid[])
        ORDER BY position
      `,
    ]);

    // Build lookup maps for O(1) access
    const monthlyDatesBySchedule = new Map<string, number[]>();
    for (const md of allMonthlyDates) {
      const existing = monthlyDatesBySchedule.get(md.schedule_id) || [];
      existing.push(md.day_of_month);
      monthlyDatesBySchedule.set(md.schedule_id, existing);
    }

    const weekDaysBySchedule = new Map<string, number[]>();
    for (const wd of allWeekDays) {
      const existing = weekDaysBySchedule.get(wd.schedule_id) || [];
      existing.push(wd.day_of_week);
      weekDaysBySchedule.set(wd.schedule_id, existing);
    }

    const resolvedBySchedule = new Map<string, number[]>();
    for (const rp of allResolvedPositions) {
      const existing = resolvedBySchedule.get(rp.schedule_id) || [];
      existing.push(rp.position);
      resolvedBySchedule.set(rp.schedule_id, existing);
    }

    const deletedBySchedule = new Map<string, number[]>();
    for (const dp of allDeletedPositions) {
      const existing = deletedBySchedule.get(dp.schedule_id) || [];
      existing.push(dp.position);
      deletedBySchedule.set(dp.schedule_id, existing);
    }

    // Attach to schedules
    return schedules.map((schedule) => ({
      ...schedule,
      monthly_dates: monthlyDatesBySchedule.get(schedule.id) || [],
      week_days: weekDaysBySchedule.get(schedule.id) || [],
      res: resolvedBySchedule.get(schedule.id) || [],
      del: deletedBySchedule.get(schedule.id) || [],
    }));
  }

  private async findSchedulesByFlowId(flowId: string, budgetId?: string) {
    // When budgetId is provided, verify flow belongs to budget (defense-in-depth)
    // row-security-ignore: schedules are child records of flows; flowId comes from verified budget context at route level; budgetId JOIN provides defense-in-depth
    const schedules = await this.sqlClient<
      Array<{ id: string; flow_id: string } & Record<string, unknown>>
    >`
      SELECT s.* FROM schedules s
      ${
        budgetId
          ? this
              .sqlClient`INNER JOIN flows i ON i.id = s.flow_id AND i.budget_id = ${budgetId}`
          : this.sqlClient``
      }
      WHERE s.flow_id = ${flowId}
      ORDER BY s.created_at
    `;

    return this.attachScheduleMetadata(schedules);
  }

  private async findTransactionHashesByFlowId(
    flowId: string,
    budgetId?: string,
  ) {
    // When budgetId is provided, verify flow belongs to budget (defense-in-depth)
    // row-security-ignore: Called after route-level authorization verifies budget access
    return await this.sqlClient`
      SELECT th.hash, th.processed_date, th.created_at
      FROM transaction_hashes th
      ${
        budgetId
          ? this
              .sqlClient`INNER JOIN flows i ON i.id = th.flow_id AND i.budget_id = ${budgetId}`
          : this.sqlClient``
      }
      WHERE th.flow_id = ${flowId}
      ORDER BY th.created_at DESC
    `;
  }

  /**
   * Fetch multiple flows with all relations using batched queries.
   * Reduces N+1 queries to a constant number of queries.
   * Use this for bulk retrieval operations.
   */
  private async getMultipleFlowsWithRelationsBatched(
    flows: DbFlow[],
  ): Promise<DbFlowWithRelations[]> {
    if (flows.length === 0) return [];

    const flowIds = flows.map((flow) => flow.id);

    // Phase 1: Fetch schedules and other relations in parallel
    // row-security-ignore: flowIds come from budget-scoped parent queries (queryFindByBudgetId, etc.)
    const [allSchedules, allTransactionHashes, allCategories, allAccounts] =
      await Promise.all([
        // Schedules for all flows
        // row-security-ignore: schedules is child of flows; flowIds from budget-scoped parent data
        this.sqlClient<
          Array<DbSchedule & { flow_id: string }>
        >`SELECT * FROM schedules WHERE flow_id = ANY(${flowIds}::uuid[]) ORDER BY created_at`,

        // Transaction hashes for all flows
        // row-security-ignore: transaction_hashes is child of flows; flowIds from budget-scoped parent data
        this.sqlClient<
          Array<{
            flow_id: string;
            id: string;
            hash: string;
            processed_date: Date;
            created_at: Date;
          }>
        >`SELECT flow_id, id, hash, processed_date, created_at
        FROM transaction_hashes
        WHERE flow_id = ANY(${flowIds}::uuid[]) ORDER BY created_at DESC`,

        // All unique categories
        // row-security-ignore: category_ids extracted from budget-scoped flows; categories are budget-scoped
        this.sqlClient<DbCategory[]>`
        SELECT DISTINCT c.* FROM categories c
        WHERE c.id = ANY(${flows.map((i) => i.category_id).filter(Boolean)}::uuid[])`,

        // All unique accounts
        // row-security-ignore: account_ids extracted from budget-scoped flows; accounts are budget-scoped
        this.sqlClient<DbAccount[]>`
        SELECT DISTINCT a.* FROM accounts a
        WHERE a.id = ANY(${flows.map((i) => i.account_id).filter(Boolean)}::uuid[])`,
      ]);

    // Phase 2: Attach schedule metadata using shared helper (eliminates duplicate code)
    const schedulesWithData = await this.attachScheduleMetadata(allSchedules);

    // Build lookup maps for O(1) access
    const schedulesByFlow = new Map<string, DbSchedule[]>();
    for (const schedule of schedulesWithData) {
      const flowId = schedule.flow_id;
      const existing = schedulesByFlow.get(flowId) || [];
      existing.push(schedule as DbSchedule);
      schedulesByFlow.set(flowId, existing);
    }

    const hashesByFlow = new Map<string, DbTransactionHash[]>();
    for (const th of allTransactionHashes) {
      const existing = hashesByFlow.get(th.flow_id) || [];
      existing.push(th as DbTransactionHash);
      hashesByFlow.set(th.flow_id, existing);
    }

    const categoriesById = new Map<string, DbCategory>();
    for (const cat of allCategories) {
      categoriesById.set(cat.id, cat);
    }

    const accountsById = new Map<string, DbAccount>();
    for (const acc of allAccounts) {
      accountsById.set(acc.id, acc);
    }

    // Assemble complete flows with relations
    return flows.map((flow) => ({
      id: flow.id,
      budget_id: flow.budget_id,
      account_id: flow.account_id,
      category_id: flow.category_id,
      transfer_to_account_id: flow.transfer_to_account_id,
      name: flow.name,
      description: flow.description,
      bank_description: flow.bank_description,
      plaid_stream_id: flow.plaid_stream_id,
      show_progress: flow.show_progress,
      spans_period: flow.spans_period,
      auto_pay: flow.auto_pay,
      sort_order: flow.sort_order,
      version: flow.version,
      created_at: flow.created_at,
      updated_at: flow.updated_at,
      schedules: schedulesByFlow.get(flow.id) || [], // Schedules include res and del arrays
      transaction_hashes: hashesByFlow.get(flow.id) || [],
      category: flow.category_id
        ? categoriesById.get(flow.category_id) || null
        : null,
      account: flow.account_id
        ? accountsById.get(flow.account_id) || null
        : null,
    }));
  }

  private async getFlowWithRelationsHelper(
    pgUserId: string,
    flowId: string,
    budgetId?: string,
  ): Promise<DbFlowWithRelations | null> {
    const flow = await this.queryFindById(pgUserId, flowId, budgetId);
    if (!flow) return null;

    // Use flow.budget_id for defense-in-depth on related queries
    const flowBudgetId = budgetId || flow.budget_id;

    // Related data fetch - categories/accounts already RLS protected via flow being RLS verified
    const [schedules, transactionHashes, category, account] = await Promise.all(
      [
        this.findSchedulesByFlowId(flowId, flowBudgetId),
        this.findTransactionHashesByFlowId(flowId, flowBudgetId),
        flow.category_id
          ? // category_id from RLS-verified flow; budget_id filter provides defense-in-depth
            this.sqlClient<
              DbCategory[]
            >`SELECT * FROM categories WHERE id = ${flow.category_id} AND budget_id = ${flowBudgetId}`.then(
              (rows) => rows[0] || null,
            )
          : Promise.resolve(null),
        flow.account_id
          ? // account_id from RLS-verified flow; budget_id filter provides defense-in-depth
            this.sqlClient<
              DbAccount[]
            >`SELECT * FROM accounts WHERE id = ${flow.account_id} AND budget_id = ${flowBudgetId}`.then(
              (rows) => rows[0] || null,
            )
          : Promise.resolve(null),
      ],
    );

    return {
      id: flow.id,
      budget_id: flow.budget_id,
      account_id: flow.account_id,
      category_id: flow.category_id,
      transfer_to_account_id: flow.transfer_to_account_id,
      name: flow.name,
      description: flow.description,
      bank_description: flow.bank_description,
      plaid_stream_id: flow.plaid_stream_id,
      show_progress: flow.show_progress,
      spans_period: flow.spans_period,
      auto_pay: flow.auto_pay,
      sort_order: flow.sort_order,
      version: flow.version,
      created_at: flow.created_at,
      updated_at: flow.updated_at,
      schedules: schedules as unknown as DbSchedule[], // Schedules include res and del arrays
      transaction_hashes: transactionHashes as unknown as DbTransactionHash[],
      category: category as unknown as DbCategory | null,
      account: account as unknown as DbAccount | null,
    };
  }

  /**
   * Transform database flow to frontend format
   */
  private transformToFrontend(flow: DbFlowWithRelations | null): Flow | null {
    if (!flow) return null;

    // CRITICAL: Validate data integrity - fail fast if references are broken
    if (!flow.category) {
      throw new Error(
        `Flow ${flow.id} ("${flow.name}") has invalid category_id: ${flow.category_id}. Database integrity violation.`,
      );
    }
    if (!flow.account) {
      throw new Error(
        `Flow ${flow.id} ("${flow.name}") has invalid account_id: ${flow.account_id}. Database integrity violation.`,
      );
    }

    // Transform schedules (now includes schedule-level positions and starting position)
    const schedules = flow.schedules.map((schedule) => ({
      id: schedule.id,
      amt: schedule.amount,
      rep: schedule.is_repeating,
      weekly: schedule.is_weekly,
      evy: schedule.interval_every,
      on: schedule.one_time_date
        ? this.normalizeDateToNoonUTC(schedule.one_time_date)
        : undefined,
      dts: schedule.monthly_dates || [],
      beg: schedule.start_date
        ? this.normalizeDateToNoonUTC(schedule.start_date)
        : undefined,
      hasEnd: schedule.has_end,
      end: schedule.end_date
        ? this.normalizeDateToNoonUTC(schedule.end_date)
        : undefined,
      dys: schedule.week_days || [],
      // Schedule-level positions (from schedule_resolved_positions and schedule_deleted_positions tables)
      res: schedule.res || [],
      del: schedule.del || [],
      // Starting position for display offset (default 1 if not set)
      startPos: schedule.starting_position || 1,
    }));

    // Transform transaction hashes to frontend format
    // Frontend expects: { h: hash, t: timestamp }
    const txHsh = flow.transaction_hashes.map((hash) => ({
      h: hash.hash,
      t: this.normalizeDateToNoonUTC(hash.processed_date), // Use 't' for timestamp, not 'd'
    }));

    // Transform category and account to frontend format
    // NOTE: No null checks needed here - we validated above
    // NOTE: Colors are now computed dynamically from theme palette, so clr is not included
    const category = {
      id: flow.category.id,
      bgt: flow.category.budget_id,
      nm: flow.category.name,
      icn: flow.category.icon_name,
      typ: flow.category.type,
      sort: Number(flow.category.sort_order),
      par: flow.category.parent_id || undefined, // Parent category ID for subcategories
      upd: flow.category.updated_at.toISOString(),
    };

    const account = {
      id: flow.account.id,
      bgt: flow.account.budget_id,
      nm: flow.account.name,
      des: flow.account.description,
      bal: flow.account.balance,
      icn: flow.account.icon_name,
      sort: Number(flow.account.sort_order),
      upd: flow.account.updated_at.toISOString(),
    };

    const result = {
      id: flow.id,
      bgt: flow.budget_id,
      nm: flow.name,
      des: flow.description,
      act: flow.account_id,
      cat: flow.category_id,
      xfr: flow.transfer_to_account_id || undefined,
      category, // Include full category object
      account, // Include full account object
      auto: flow.auto_pay,
      sort: Number(flow.sort_order),
      bnk: flow.bank_description,
      plaidStreamId: flow.plaid_stream_id || undefined,
      // Transfers are always dated moves between accounts: they never show a
      // progress bar and never span a period, whatever is stored.
      prg: flow.category?.type === 'T' ? false : flow.show_progress,
      rng: flow.category?.type === 'T' ? false : flow.spans_period,
      // NOTE: del and res are now on each schedule in sch[], not on flow
      txHsh: txHsh.length > 0 ? txHsh : undefined,
      sch: schedules,
      upd: flow.updated_at.toISOString(),
      // Version for optimistic locking
      ver: flow.version,
    } as Flow;

    return result;
  }

  // ============================================================================
  // RAW DATA METHODS (for AtomicOperations service - returns DB format, not frontend format)
  // ============================================================================

  /**
   * Find flows by IDs with full details (account, category) in raw DB format
   * Used by AtomicOperations.bulkResolveTransactions for flows without change records
   * @param pgUserId PostgreSQL user ID for RLS verification
   * @param flowIds Flow IDs to find
   * @param budgetId Budget ID
   */
  async findByIdsWithFullDetailsRaw(
    pgUserId: string,
    flowIds: string[],
    budgetId: string,
  ): Promise<
    Array<{
      id: string;
      name: string;
      description: string | null;
      account_id: string | null;
      category_id: string | null;
      transfer_to_account_id: string | null;
      spans_period: boolean;
      account_name: string | null;
      category_name: string | null;
      category_type: string | null;
      icon_name: string | null;
    }>
  > {
    if (flowIds.length === 0) return [];

    // Defense-in-depth: RLS via INNER JOIN budget_access
    return await this.sqlClient`
      SELECT
        i.id,
        i.name,
        i.description,
        i.account_id,
        i.category_id,
        i.transfer_to_account_id,
        i.spans_period,
        a.name as account_name,
        cat.name as category_name,
        cat.type as category_type,
        cat.icon_name
      FROM flows i
      INNER JOIN budget_access ba ON ba.budget_id = i.budget_id
      LEFT JOIN accounts a ON i.account_id = a.id
      LEFT JOIN categories cat ON i.category_id = cat.id
      WHERE i.id = ANY(${flowIds}::uuid[])
        AND i.budget_id = ${budgetId}
        AND ba.shared_with_user_id = ${pgUserId}::uuid
        AND ba.accepted_at IS NOT NULL
    `;
  }

  /**
   * Find schedule amounts for multiple flows
   * Returns the first schedule amount for each flow (used for tracking resolution)
   * @param pgUserId PostgreSQL user ID for RLS verification
   * @param flowIds Flow IDs to find schedule amounts for
   */
  async findScheduleAmountsByFlowIds(
    pgUserId: string,
    flowIds: string[],
  ): Promise<Map<string, number>> {
    if (flowIds.length === 0) return new Map();

    // Defense-in-depth: RLS via INNER JOIN through flows → budget_access
    const schedules = await this.sqlClient<
      Array<{ flow_id: string; amount: string }>
    >`
      SELECT DISTINCT ON (s.flow_id)
        s.flow_id,
        s.amount
      FROM schedules s
      INNER JOIN flows i ON i.id = s.flow_id
      INNER JOIN budget_access ba ON ba.budget_id = i.budget_id
      WHERE s.flow_id = ANY(${flowIds}::uuid[])
        AND ba.shared_with_user_id = ${pgUserId}::uuid
        AND ba.accepted_at IS NOT NULL
      ORDER BY s.flow_id, s.created_at ASC
    `;

    const scheduleMap = new Map<string, number>();
    for (const schedule of schedules) {
      scheduleMap.set(schedule.flow_id, Math.abs(Number(schedule.amount)));
    }
    return scheduleMap;
  }
}

// Factory function to create repository with options
export function createFlowRepository(
  options?: RepositoryOptions,
): FlowRepository {
  return new FlowRepository(options);
}
