import { Item } from '@my-eb-app/shared/types/budget-tracker';
import type { UpdateItem } from '@my-eb-app/shared';
import { hasSignificantScheduleChange, ACCESS_TYPE } from '@my-eb-app/shared';
import { BaseRepository, RepositoryOptions } from './base.repository';
import { VersionConflictError } from '../errors/version-conflict.error';
import {
  createItemEvent,
  createBulkEvent,
  createCompositeEvent,
} from '../types/events';

// Type alias for item data without runtime fields
type FrontendItemData = Omit<Item, 'id' | 'bgt' | 'category' | 'account'>;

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
  item_id: string;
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
  item_id: string;
  hash: string;
  processed_date: Date;
  created_at: Date;
}

// Raw item from database (without relations)
interface DbItem {
  id: string;
  budget_id: string;
  account_id: string;
  category_id: string;
  transfer_to_account_id?: string | null;
  name: string;
  description?: string | null;
  bank_description?: string | null;
  plaid_stream_id?: string | null;
  track_actuals: boolean;
  auto_pay: boolean;
  sort_order: number;
  version: number;
  created_at: Date;
  updated_at: Date;
}

interface DbItemWithRelations extends DbItem {
  schedules: DbSchedule[]; // Schedules now include res and del arrays
  transaction_hashes: DbTransactionHash[];
  category: DbCategory | null;
  account: DbAccount | null;
}

/**
 * Item repository that transforms between database format and frontend format
 *
 * SECURITY MODEL:
 * Authorization is enforced at the route level via requireBudgetAccess middleware.
 * Repository methods operate on data for which access has already been verified.
 * Methods receive budgetId/itemId from authorized context.
 *
 * row-security-ignore: All queries operate on budget-scoped data after route-level authorization
 */
export class ItemRepository extends BaseRepository<Item> {
  constructor(options?: RepositoryOptions) {
    super(options);
  }
  /**
   * Find item by ID and return in frontend format
   * @param pgUserId PostgreSQL user ID for RLS verification
   * @param itemId Item ID to find
   * @param budgetId Optional budget ID for defense-in-depth filtering
   */
  async findById(pgUserId: string, itemId: string, budgetId?: string) {
    const itemWithRelations = await this.getItemWithRelationsHelper(
      pgUserId,
      itemId,
      budgetId,
    );
    if (!itemWithRelations) return null;

    // Transform to frontend format
    return this.transformToFrontend(itemWithRelations);
  }

  /**
   * Find items by budget ID and return in frontend format (shared budget access via budget_access)
   * Uses batched queries for O(1) query complexity regardless of item count.
   * @param pgUserId PostgreSQL user ID for RLS verification
   * @param budgetId Budget ID to find items for
   */
  async findByBudgetId(pgUserId: string, budgetId: string) {
    const items = await this.queryFindByBudgetId(pgUserId, budgetId);
    if (items.length === 0) return [];

    // Get all relations using batched queries (8 queries total vs N*7)
    const itemsWithRelations =
      await this.getMultipleItemsWithRelationsBatched(items);

    // Transform to frontend format
    return itemsWithRelations.map((item) => this.transformToFrontend(item));
  }

  /**
   * Find items for a PUBLIC budget (access via public_budget_users)
   * Used when a user has added a public budget to their list but doesn't have budget_access
   * Legal requirement: Public budget data is read-only, bank descriptions will be stripped by caller
   * @param pgUserId PostgreSQL user ID for RLS verification
   * @param budgetId Budget ID to find items for
   */
  async findByPublicBudget(pgUserId: string, budgetId: string) {
    const items = await this.queryFindByPublicBudget(pgUserId, budgetId);
    if (items.length === 0) return [];

    // Get all relations using batched queries (8 queries total vs N*7)
    const itemsWithRelations =
      await this.getMultipleItemsWithRelationsBatched(items);

    // Transform to frontend format
    return itemsWithRelations.map((item) => this.transformToFrontend(item));
  }

  /**
   * Find items by account ID and return in frontend format (shared budget access)
   * Uses batched queries for O(1) query complexity regardless of item count.
   * @param pgUserId PostgreSQL user ID for RLS verification
   * @param budgetId Budget ID
   * @param accountId Account ID to find items for
   */
  async findByAccountId(pgUserId: string, budgetId: string, accountId: string) {
    const items = await this.queryFindByAccountId(
      pgUserId,
      budgetId,
      accountId,
    );
    if (items.length === 0) return [];

    // Get all relations using batched queries (8 queries total vs N*7)
    const itemsWithRelations =
      await this.getMultipleItemsWithRelationsBatched(items);

    // Transform to frontend format
    return itemsWithRelations.map((item) => this.transformToFrontend(item));
  }

  /**
   * Find items by account ID for a PUBLIC budget (access via public_budget_users)
   * @param pgUserId PostgreSQL user ID for RLS verification
   * @param budgetId Budget ID
   * @param accountId Account ID to find items for
   */
  async findByPublicBudgetAccountId(
    pgUserId: string,
    budgetId: string,
    accountId: string,
  ) {
    const items = await this.queryFindByPublicBudgetAccountId(
      pgUserId,
      budgetId,
      accountId,
    );
    if (items.length === 0) return [];

    const itemsWithRelations =
      await this.getMultipleItemsWithRelationsBatched(items);

    return itemsWithRelations.map((item) => this.transformToFrontend(item));
  }

  /**
   * Find items by category ID and return in frontend format (shared budget access)
   * Uses batched queries for O(1) query complexity regardless of item count.
   * @param pgUserId PostgreSQL user ID for RLS verification
   * @param budgetId Budget ID
   * @param categoryId Category ID to find items for
   */
  async findByCategoryId(
    pgUserId: string,
    budgetId: string,
    categoryId: string,
  ) {
    const items = await this.queryFindByCategoryId(
      pgUserId,
      budgetId,
      categoryId,
    );
    if (items.length === 0) return [];

    // Get all relations using batched queries (8 queries total vs N*7)
    const itemsWithRelations =
      await this.getMultipleItemsWithRelationsBatched(items);

    // Transform to frontend format
    return itemsWithRelations.map((item) => this.transformToFrontend(item));
  }

  /**
   * Find items by category ID for a PUBLIC budget (access via public_budget_users)
   * @param pgUserId PostgreSQL user ID for RLS verification
   * @param budgetId Budget ID
   * @param categoryId Category ID to find items for
   */
  async findByPublicBudgetCategoryId(
    pgUserId: string,
    budgetId: string,
    categoryId: string,
  ) {
    const items = await this.queryFindByPublicBudgetCategoryId(
      pgUserId,
      budgetId,
      categoryId,
    );
    if (items.length === 0) return [];

    const itemsWithRelations =
      await this.getMultipleItemsWithRelationsBatched(items);

    return itemsWithRelations.map((item) => this.transformToFrontend(item));
  }

  /**
   * Create a new item with schedules
   * @param pgUserId - PostgreSQL user ID for RLS verification (NOT Firebase UID)
   */
  async create(pgUserId: string, budgetId: string, data: FrontendItemData) {
    try {
      return await this.executeInTransaction(async () => {
        // Extract schedules from data
        const { sch, ...itemData } = data;

        // Atomic INSERT with RLS check AND resource limit check in WHERE clause
        // This prevents TOCTOU race conditions - both checks happen atomically
        const [item] = await this.sqlClient`
        INSERT INTO items (
          budget_id, account_id, category_id, transfer_to_account_id, name, description,
          bank_description, plaid_stream_id, track_actuals, auto_pay, sort_order
        )
        SELECT
          ${budgetId}, ${itemData.act || ''}, ${itemData.cat || ''},
          ${itemData.xfr || null},
          ${itemData.nm}, ${itemData.des || null},
          ${itemData.bnk || null}, ${itemData.plaidStreamId || null}, ${itemData.trk || false},
          ${itemData.auto || false}, ${itemData.sort || 100}
        WHERE EXISTS (
          SELECT 1 FROM budget_access ba
          WHERE ba.budget_id = ${budgetId}::uuid
            AND ba.shared_with_user_id = ${pgUserId}::uuid
            AND ba.accepted_at IS NOT NULL
            AND ba.permission IN ('edit', 'owner')
        )
        AND (SELECT COUNT(*) FROM items WHERE budget_id = ${budgetId}::uuid) < 250
        RETURNING *
      `;

        if (!item) {
          // Permission was verified by requireBudgetAccess middleware, so this must be limit
          throw new Error('Item limit reached (250 per budget).');
        }

        // Create schedules if provided and collect them
        const createdSchedules: DbSchedule[] = [];
        if (sch && Array.isArray(sch)) {
          for (const schedule of sch) {
            // Create schedule using this.sqlClient to respect transactions
            // row-security-ignore: INSERT with item_id from verified item
            const [createdSchedule] = await this.sqlClient`
            INSERT INTO schedules (
              item_id, amount, is_repeating, is_weekly, interval_every,
              one_time_date, start_date, has_end, end_date, starting_position
            ) VALUES (
              ${item.id}, ${schedule.amt}, ${schedule.rep || false},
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
          item.category_id
            ? // row-security-ignore: category_id from item just inserted with verified budget_id above
              this.sqlClient<
                DbCategory[]
              >`SELECT * FROM categories WHERE id = ${item.category_id}`.then(
                (rows) => rows[0] || null,
              )
            : Promise.resolve(null),
          item.account_id
            ? // row-security-ignore: account_id from item just inserted with verified budget_id above
              this.sqlClient<
                DbAccount[]
              >`SELECT * FROM accounts WHERE id = ${item.account_id}`.then(
                (rows) => rows[0] || null,
              )
            : Promise.resolve(null),
        ]);

        console.log('*** ItemRepository.create: Item returned from DB:', {
          id: item.id,
          name: item.name,
          transfer_to_account_id: item.transfer_to_account_id,
          account_id: item.account_id,
        });

        // Build item with relations object directly from created data (transaction-safe)
        const itemWithRelations: DbItemWithRelations = {
          id: item.id,
          budget_id: item.budget_id,
          account_id: item.account_id,
          category_id: item.category_id,
          transfer_to_account_id: item.transfer_to_account_id,
          name: item.name,
          description: item.description,
          bank_description: item.bank_description,
          track_actuals: item.track_actuals,
          auto_pay: item.auto_pay,
          sort_order: item.sort_order,
          version: item.version ?? 1, // New items start at version 1
          created_at: item.created_at,
          updated_at: item.updated_at,
          schedules: createdSchedules, // New schedules have empty res and del arrays
          transaction_hashes: [],
          category: category as DbCategory | null,
          account: account as DbAccount | null,
        };

        console.log('*** ItemRepository.create: itemWithRelations built:', {
          id: itemWithRelations.id,
          transfer_to_account_id: itemWithRelations.transfer_to_account_id,
        });

        // Transform to frontend format
        const frontendItem = this.transformToFrontend(itemWithRelations);

        console.log('*** ItemRepository.create: Frontend item transformed:', {
          id: frontendItem?.id,
          nm: frontendItem?.nm,
          xfr: frontendItem?.xfr,
          act: frontendItem?.act,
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
          createItemEvent(
            'create',
            this.firebaseUid,
            budgetId,
            item.id,
            frontendItem as Item,
            this.correlationId,
            sharedUsers,
          ),
        );

        return frontendItem;
      });
    } catch (error: unknown) {
      // Handle unique constraint violation for item name
      if (
        error &&
        typeof error === 'object' &&
        'code' in error &&
        error.code === '23505'
      ) {
        throw new Error(
          `An item named "${data.nm}" already exists in this budget`,
        );
      }
      throw error;
    }
  }

  /**
   * Update an item
   * @param pgUserId - PostgreSQL user ID for RLS verification (NOT Firebase UID)
   */
  async update(pgUserId: string, itemId: string, data: UpdateItem) {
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
    if (data.trk !== undefined) updateData.track_actuals = data.trk;
    if (data.auto !== undefined) updateData.auto_pay = data.auto;
    if (data.sort !== undefined) updateData.sort_order = data.sort;

    // Check if schedules are being updated
    const schedulesChanged = data.sch !== undefined;

    if (Object.keys(updateData).length === 0 && !schedulesChanged) {
      return this.findById(pgUserId, itemId);
    }

    try {
      return await this.executeInTransaction(async () => {
        // Defense-in-depth: Lock item with RLS check embedded in WHERE clause
        // Also fetch version for optimistic locking check
        const [existingItem] = await this.sqlClient<
          Array<{ budget_id: string; version: number }>
        >`
        SELECT i.budget_id, i.version FROM items i
        WHERE i.id = ${itemId}
          AND EXISTS (
            SELECT 1 FROM budget_access ba
            WHERE ba.budget_id = i.budget_id
              AND ba.shared_with_user_id = ${pgUserId}::uuid
              AND ba.accepted_at IS NOT NULL
              AND ba.permission IN ('edit', 'owner')
          )
        FOR UPDATE OF i
      `;
        if (!existingItem) {
          throw new Error('Item not found or access denied');
        }

        // Optimistic locking: verify version matches if provided
        if (
          expectedVersion !== undefined &&
          existingItem.version !== expectedVersion
        ) {
          // Fetch current item data for conflict response
          const currentItem = await this.findById(pgUserId, itemId);
          throw new VersionConflictError(
            'Item was modified by another user. Please refresh and try again.',
            existingItem.version,
            currentItem,
          );
        }

        const budgetId = existingItem.budget_id;

        // SMART CASCADE: Only delete related data for schedules with TIMING changes
        // Non-timing changes (like amount-only) preserve customizations
        if (schedulesChanged && data.sch) {
          // Fetch existing schedules to compare timing
          // row-security-ignore: item already verified with RLS at line 433-444; schedules inherit via item_id
          const existingSchedules = await this.sqlClient<
            Array<{
              id: string;
              is_repeating: boolean;
              is_weekly: boolean;
              interval_every: number | null;
              one_time_date: Date | null;
              start_date: Date | null;
              end_date: Date | null;
            }>
          >`
          SELECT s.id, s.is_repeating, s.is_weekly, s.interval_every,
                 s.one_time_date, s.start_date, s.end_date
          FROM schedules s
          WHERE s.item_id = ${itemId}
        `;

          // Also get monthly_dates and week_days for existing schedules
          // row-security-ignore: item already verified with RLS at line 433-444; schedules inherit via item_id
          const existingMonthlyDates = await this.sqlClient<
            Array<{ schedule_id: string; day_of_month: number }>
          >`
          SELECT smd.schedule_id, smd.day_of_month
          FROM schedule_monthly_dates smd
          INNER JOIN schedules s ON s.id = smd.schedule_id
          WHERE s.item_id = ${itemId}
        `;
          // row-security-ignore: item already verified with RLS at line 433-444; schedules inherit via item_id
          const existingWeekDays = await this.sqlClient<
            Array<{ schedule_id: string; day_of_week: number }>
          >`
          SELECT sw.schedule_id, sw.day_of_week
          FROM schedule_weekdays sw
          INNER JOIN schedules s ON s.id = sw.schedule_id
          WHERE s.item_id = ${itemId}
        `;

          // Build map of existing schedules with their timing data
          const existingScheduleMap = new Map<
            string,
            {
              amt: number;
              rep: boolean;
              weekly: boolean;
              evy: number;
              on?: Date;
              beg?: Date;
              end?: Date;
              dts: number[];
              dys: number[];
            }
          >();

          for (const sch of existingSchedules) {
            const dts = existingMonthlyDates
              .filter((d) => d.schedule_id === sch.id)
              .map((d) => d.day_of_month)
              .sort((a, b) => a - b);
            const dys = existingWeekDays
              .filter((d) => d.schedule_id === sch.id)
              .map((d) => d.day_of_week)
              .sort((a, b) => a - b);

            existingScheduleMap.set(sch.id, {
              amt: 0, // Not used for timing comparison
              rep: sch.is_repeating ?? false, // Coerce NULL to false for comparison
              weekly: sch.is_weekly ?? false, // Coerce NULL to false for comparison
              evy: sch.interval_every ?? 1,
              on: sch.one_time_date ?? undefined,
              beg: sch.start_date ?? undefined,
              end: sch.end_date ?? undefined,
              dts,
              dys,
            });
          }

          // Identify schedules with timing changes or being deleted
          const scheduleIdsWithTimingChanges: string[] = [];
          const incomingScheduleIds = new Set(
            data.sch.filter((s) => s.id).map((s) => s.id as string),
          );

          // Check for deleted schedules (exist in DB but not in incoming)
          for (const existingId of existingScheduleMap.keys()) {
            if (!incomingScheduleIds.has(existingId)) {
              scheduleIdsWithTimingChanges.push(existingId);
            }
          }

          // Check for timing changes in updated schedules
          for (const newSch of data.sch) {
            if (!newSch.id) continue; // New schedules don't have existing data to clear
            const existing = existingScheduleMap.get(newSch.id);
            if (!existing) continue;

            // Normalize incoming schedule for comparison
            // Note: amt is required by the type but not used for timing comparison
            const normalizedNew = {
              amt: newSch.amt ?? 0,
              rep: newSch.rep ?? false,
              weekly: Boolean(
                ('wkly' in newSch && newSch.wkly) || newSch.weekly,
              ),
              evy: newSch.evy ?? 1,
              on: newSch.on,
              beg: newSch.beg,
              end: newSch.end,
              dts: (newSch.dts ?? []).sort((a, b) => a - b),
              dys: (newSch.dys ?? []).sort((a, b) => a - b),
            };

            if (hasSignificantScheduleChange(existing, normalizedNew)) {
              scheduleIdsWithTimingChanges.push(newSch.id);
            }
          }

          // Only cascade delete for schedules with timing changes
          if (scheduleIdsWithTimingChanges.length > 0) {
            console.log(
              `[Item Update] ${scheduleIdsWithTimingChanges.length} schedule(s) have timing changes for item ${itemId}, cascading delete`,
            );

            // Get IDs of changes to be deleted for SSE notification
            const changesToDelete = await this.sqlClient<Array<{ id: string }>>`
            SELECT iec.id FROM item_event_changes iec
            INNER JOIN budget_access ba ON ba.budget_id = iec.budget_id
            WHERE iec.schedule_id = ANY(${scheduleIdsWithTimingChanges}::uuid[])
              AND iec.budget_id = ${budgetId}
              AND ba.shared_with_user_id = ${pgUserId}::uuid
              AND ba.accepted_at IS NOT NULL
          `;

            // Only delete active transactions for affected schedules
            // toctou-ignore: DELETE with atomic EXISTS check embedded
            await this.sqlClient`
            DELETE FROM transactions t
            WHERE t.schedule_id = ANY(${scheduleIdsWithTimingChanges}::uuid[])
              AND t.in_history = false
              AND EXISTS (
                SELECT 1 FROM items i
                INNER JOIN budget_access ba ON ba.budget_id = i.budget_id
                WHERE i.id = t.item_id
                  AND ba.shared_with_user_id = ${pgUserId}::uuid
                  AND ba.accepted_at IS NOT NULL
                  AND ba.permission IN ('edit', 'owner')
              )
          `;

            // Clean up transaction hashes for affected schedules
            // toctou-ignore: DELETE with atomic EXISTS check embedded
            await this.sqlClient`
            DELETE FROM transaction_hashes th
            WHERE th.item_id = ${itemId}
              AND EXISTS (
                SELECT 1 FROM items i
                INNER JOIN budget_access ba ON ba.budget_id = i.budget_id
                WHERE i.id = th.item_id
                  AND ba.shared_with_user_id = ${pgUserId}::uuid
                  AND ba.accepted_at IS NOT NULL
                  AND ba.permission IN ('edit', 'owner')
              )
          `;

            // Delete item_event_changes for affected schedules
            // toctou-ignore: DELETE with atomic EXISTS check embedded
            await this.sqlClient`
            DELETE FROM item_event_changes iec
            WHERE iec.schedule_id = ANY(${scheduleIdsWithTimingChanges}::uuid[])
              AND iec.budget_id = ${budgetId}
              AND EXISTS (
                SELECT 1 FROM budget_access ba
                WHERE ba.budget_id = iec.budget_id
                  AND ba.shared_with_user_id = ${pgUserId}::uuid
                  AND ba.accepted_at IS NOT NULL
                  AND ba.permission IN ('edit', 'owner')
              )
          `;

            // Publish delete event for changes if any were deleted
            if (changesToDelete.length > 0 && this.firebaseUid) {
              const changeIds = changesToDelete.map((c) => c.id);
              const sharedUsers = await this.getBudgetUserIds(
                pgUserId,
                budgetId,
              );

              await this.publishEvent(
                createCompositeEvent(
                  'deleted',
                  changeIds.map((id) => ({
                    entityType: 'item-event',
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
          } else {
            console.log(
              `[Item Update] No timing changes detected for item ${itemId}, preserving customizations`,
            );
          }
        }

        // Update item fields if any
        if (Object.keys(updateData).length > 0) {
          const { sql } = await import('../db/config');
          // Defense-in-depth: RLS check embedded in WHERE clause
          // toctou-ignore: UPDATE with atomic EXISTS check embedded
          const [updated] = await this.sqlClient`
          UPDATE items i
          SET ${sql(
            updateData,
          )}, updated_at = NOW() /* sql-injection-ignore: postgres.js helper - safe */
          WHERE i.id = ${itemId}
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
          console.log(`[Item Update] Updating schedules for item ${itemId}`);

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
            WHERE s.item_id = ${itemId}
              AND s.id != ALL(${scheduleIdsToKeep}::uuid[])
              AND EXISTS (
                SELECT 1 FROM items i
                INNER JOIN budget_access ba ON ba.budget_id = i.budget_id
                WHERE i.id = s.item_id
                  AND ba.shared_with_user_id = ${pgUserId}::uuid
                  AND ba.permission IN ('owner', 'edit')
              )
          `;
          } else {
            // No existing schedules to keep - delete all (user removed them or sent empty array)
            // toctou-ignore: authorization check is embedded in the DELETE WHERE clause
            await this.sqlClient`
            DELETE FROM schedules s
            WHERE s.item_id = ${itemId}
              AND EXISTS (
                SELECT 1 FROM items i
                INNER JOIN budget_access ba ON ba.budget_id = i.budget_id
                WHERE i.id = s.item_id
                  AND ba.shared_with_user_id = ${pgUserId}::uuid
                  AND ba.permission IN ('owner', 'edit')
              )
          `;
          }

          // Update existing schedules in place (preserves ID, res, del)
          for (const schedule of schedulesToUpdate) {
            // schedule.id is guaranteed to exist (filtered above)
            const scheduleId = schedule.id as string;

            // Update the schedule - item_id check ensures schedule belongs to this item
            // row-security-ignore: schedule ownership verified by item_id constraint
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
            WHERE id = ${scheduleId} AND item_id = ${itemId}
            RETURNING id
          `;

            // Skip child table updates if schedule doesn't belong to this item
            if (!updatedSchedule) {
              console.warn(
                `[Item Update] Schedule ${scheduleId} not found for item ${itemId} - skipping`,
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
              // toctou-ignore: Delete-then-insert is within executeInTransaction(); item row locked with FOR UPDATE at start of update()
              await this.sqlClient`
              INSERT INTO schedule_weekdays (schedule_id, day_of_week)
              SELECT ${scheduleId}::uuid, unnest(${weekDays}::int[])
            `;
            }

            // Sync positions if provided (res/del arrays)
            const hasResolvedUpdate = schedule.res !== undefined;
            const hasDeletedUpdate = schedule.del !== undefined;
            if (hasResolvedUpdate || hasDeletedUpdate) {
              await this.syncSchedulePositions(
                scheduleId,
                schedule.res || [],
                schedule.del || [],
              );
            }
          }

          // Create new schedules (no ID provided)
          for (const schedule of schedulesToCreate) {
            // row-security-ignore: INSERT with verified item_id
            const [createdSchedule] = await this.sqlClient`
            INSERT INTO schedules (
              item_id, amount, is_repeating, is_weekly, interval_every,
              one_time_date, start_date, has_end, end_date, starting_position
            ) VALUES (
              ${itemId}, ${schedule.amt}, ${schedule.rep || false},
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
              // row-security-ignore: schedule_id from INSERT above (owned by verified item_id)
              await this.sqlClient`
              INSERT INTO schedule_monthly_dates (schedule_id, day_of_month)
              SELECT ${createdSchedule.id}::uuid, unnest(${monthlyDates}::int[])
            `;
            }

            const weekDays = schedule.dys || [];
            if (weekDays.length > 0) {
              // row-security-ignore: schedule_id from INSERT above (owned by verified item_id)
              await this.sqlClient`
              INSERT INTO schedule_weekdays (schedule_id, day_of_week)
              SELECT ${createdSchedule.id}::uuid, unnest(${weekDays}::int[])
            `;
            }
          }
        }

        // Fetch item with all relations using this.sqlClient within transaction
        const itemWithRelations = await this.getItemWithRelationsHelper(
          pgUserId,
          itemId,
          budgetId,
        );
        const frontendItem = this.transformToFrontend(itemWithRelations);

        // Get shared users for SSE event distribution
        const sharedUsers = await this.getBudgetUserIds(
          pgUserId,
          itemWithRelations!.budget_id,
        );

        // Publish event (will be queued in transaction)
        // MUST use Firebase UID for SSE routing (SSE connections are keyed by Firebase UID)
        if (!this.firebaseUid) {
          throw new Error(
            '[ITEM UPDATE] Missing firebaseUid in repository options. SSE events require Firebase UID.',
          );
        }
        await this.publishEvent(
          createItemEvent(
            'update',
            this.firebaseUid,
            itemWithRelations!.budget_id,
            itemId,
            frontendItem as Item,
            this.correlationId,
            sharedUsers,
          ),
        );

        return frontendItem;
      });
    } catch (error: unknown) {
      // Handle unique constraint violation for item name
      if (
        error &&
        typeof error === 'object' &&
        'code' in error &&
        error.code === '23505'
      ) {
        throw new Error(
          `An item named "${data.nm}" already exists in this budget`,
        );
      }
      throw error;
    }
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
    await this.addScheduleDeletedPosition(
      pgUserId,
      budgetId,
      scheduleId,
      position,
    );
  }

  /**
   * Reorder items within a budget
   * @param pgUserId PostgreSQL user ID for RLS verification
   * @param budgetId Budget ID
   * @param itemOrders Array of item ID and sort order pairs
   */
  async reorderItems(
    pgUserId: string,
    budgetId: string,
    itemOrders: Array<{ id: string; sort: number }>,
  ) {
    if (itemOrders.length === 0) return 0;

    // Bulk UPDATE using unnest for performance (1 query instead of N)
    const itemIds = itemOrders.map((o) => o.id);
    const sortOrders = itemOrders.map((o) => o.sort);

    // Defense-in-depth: Atomic UPDATE with RLS check in WHERE clause
    // toctou-ignore: UPDATE with atomic EXISTS check embedded
    const result = await this.sqlClient`
      UPDATE items i
      SET sort_order = bulk.sort_order, updated_at = NOW()
      FROM (
        SELECT unnest(${itemIds}::uuid[]) AS id, unnest(${sortOrders}::int[]) AS sort_order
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

    // Fetch updated items with full relations using batched queries and send bulk event
    if (updatedCount > 0 && this.firebaseUid) {
      // Fetch the raw items that were updated (with RLS)
      const rawItems = await this.sqlClient<DbItem[]>`
        SELECT i.* FROM items i
        INNER JOIN budget_access ba ON ba.budget_id = i.budget_id
        WHERE i.id = ANY(${itemIds}::uuid[])
          AND ba.shared_with_user_id = ${pgUserId}::uuid
          AND ba.accepted_at IS NOT NULL
      `;

      // Use batched fetch for all relations (8 queries total vs N*7)
      const updatedItems =
        await this.getMultipleItemsWithRelationsBatched(rawItems);

      // Get shared users for SSE event distribution
      const sharedUsers = await this.getBudgetUserIds(pgUserId, budgetId);

      // Transform to frontend format and prepare entities array
      const entities = updatedItems.map((item) => ({
        id: item.id,
        data: this.transformToFrontend(item),
      }));

      // Send ONE bulk event with all full entities
      await this.publishEvent(
        createBulkEvent(
          'item',
          'reorder',
          budgetId,
          entities,
          { itemOrders },
          this.firebaseUid,
          this.correlationId,
          sharedUsers,
        ),
      );
    }

    return updatedCount;
  }

  /**
   * Bulk update account references
   * Uses a single SQL UPDATE for all items (fast!)
   */
  async updateAccountReferences(
    pgUserId: string,
    budgetId: string,
    oldAccountId: string,
    newAccountId?: string,
  ) {
    // Defense-in-depth: Atomic UPDATE with RLS check in WHERE clause
    // toctou-ignore: UPDATE with atomic EXISTS check embedded
    const accountUpdated = await this.sqlClient<Array<{ id: string }>>`
      UPDATE items i
      SET account_id = ${newAccountId || null}, updated_at = NOW()
      WHERE i.budget_id = ${budgetId} AND i.account_id = ${oldAccountId}
        AND EXISTS (
          SELECT 1 FROM budget_access ba
          WHERE ba.budget_id = i.budget_id
            AND ba.shared_with_user_id = ${pgUserId}::uuid
            AND ba.accepted_at IS NOT NULL
            AND ba.permission IN ('edit', 'owner')
        )
      RETURNING id
    `;

    // Defense-in-depth: Atomic UPDATE with RLS check in WHERE clause
    // toctou-ignore: UPDATE with atomic EXISTS check embedded
    const transferUpdated = await this.sqlClient<Array<{ id: string }>>`
      UPDATE items i
      SET transfer_to_account_id = ${newAccountId || null}, updated_at = NOW()
      WHERE i.budget_id = ${budgetId} AND i.transfer_to_account_id = ${oldAccountId}
        AND EXISTS (
          SELECT 1 FROM budget_access ba
          WHERE ba.budget_id = i.budget_id
            AND ba.shared_with_user_id = ${pgUserId}::uuid
            AND ba.accepted_at IS NOT NULL
            AND ba.permission IN ('edit', 'owner')
        )
      RETURNING id
    `;

    const totalUpdatedCount = accountUpdated.length + transferUpdated.length;

    // Fetch updated items with full relations using batched queries and send bulk event
    // toctou-ignore: UPDATEs above are atomic with RETURNING; subsequent SELECT is for SSE event data where slightly newer data is acceptable
    if (totalUpdatedCount > 0 && this.firebaseUid) {
      const allItemIds = [
        ...accountUpdated.map((i) => i.id),
        ...transferUpdated.map((i) => i.id),
      ];

      // Fetch raw items that were updated (with RLS)
      const rawItems = await this.sqlClient<DbItem[]>`
        SELECT i.* FROM items i
        INNER JOIN budget_access ba ON ba.budget_id = i.budget_id
        WHERE i.id = ANY(${allItemIds}::uuid[])
          AND ba.shared_with_user_id = ${pgUserId}::uuid
          AND ba.accepted_at IS NOT NULL
      `;

      // Use batched fetch for all relations (8 queries total vs N*7)
      const updatedItems =
        await this.getMultipleItemsWithRelationsBatched(rawItems);

      // Get shared users for SSE event distribution
      const sharedUsers = await this.getBudgetUserIds(pgUserId, budgetId);

      // Transform to frontend format and prepare entities array
      const entities = updatedItems.map((item) => ({
        id: item.id,
        data: this.transformToFrontend(item),
      }));

      // Send ONE bulk event with all full entities
      await this.publishEvent(
        createBulkEvent(
          'item',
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
   * Bulk delete all items associated with an account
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
    const deletedItems = await this.sqlClient<Array<{ id: string }>>`
      DELETE FROM items i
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

    if (deletedItems.length === 0) {
      return 0;
    }

    const itemIds = deletedItems.map((item) => item.id);

    // Send composite delete event if we have items and firebaseUid
    if (itemIds.length > 0 && this.firebaseUid) {
      // Get shared users for SSE event distribution
      const sharedUsers = await this.getBudgetUserIds(pgUserId, budgetId);

      // Send composite event for bulk item deletion
      const event = createCompositeEvent(
        'deleted',
        itemIds.map((id) => ({ entityType: 'item', entityId: id })),
        budgetId,
        this.firebaseUid,
        this.correlationId,
        undefined, // No entity data for deletes
      );
      event.context = {
        action: 'batch-edit' as const,
        primaryEntityId: accountId,
        description: `Bulk deleted ${itemIds.length} items for account deletion`,
      };

      // Add shared users
      if (sharedUsers.length > 0) {
        event.sharedUserIds = sharedUsers;
      }

      await this.publishEvent(event);
    }

    return deletedItems.length;
  }

  /**
   * Bulk delete all items associated with a category
   * Sends a composite delete SSE event
   */
  async bulkDeleteByCategoryId(
    pgUserId: string,
    budgetId: string,
    categoryId: string,
  ): Promise<number> {
    // Defense-in-depth: Atomic DELETE with RLS check in WHERE clause
    // Returns deleted IDs for SSE event
    // toctou-ignore: DELETE with atomic EXISTS check embedded
    const deletedItems = await this.sqlClient<Array<{ id: string }>>`
      DELETE FROM items i
      WHERE i.budget_id = ${budgetId} AND i.category_id = ${categoryId}
        AND EXISTS (
          SELECT 1 FROM budget_access ba
          WHERE ba.budget_id = i.budget_id
            AND ba.shared_with_user_id = ${pgUserId}::uuid
            AND ba.accepted_at IS NOT NULL
            AND ba.permission IN ('edit', 'owner')
        )
      RETURNING id
    `;

    if (deletedItems.length === 0) {
      return 0;
    }

    const itemIds = deletedItems.map((item) => item.id);

    // Send composite delete event if we have items and firebaseUid
    if (itemIds.length > 0 && this.firebaseUid) {
      // Get shared users for SSE event distribution
      const sharedUsers = await this.getBudgetUserIds(pgUserId, budgetId);

      // Send composite event for bulk item deletion
      const event = createCompositeEvent(
        'deleted',
        itemIds.map((id) => ({ entityType: 'item', entityId: id })),
        budgetId,
        this.firebaseUid,
        this.correlationId,
        undefined, // No entity data for deletes
      );
      event.context = {
        action: 'batch-edit' as const,
        primaryEntityId: categoryId,
        description: `Bulk deleted ${itemIds.length} items for category deletion`,
      };

      // Add shared users
      if (sharedUsers.length > 0) {
        event.sharedUserIds = sharedUsers;
      }

      await this.publishEvent(event);
    }

    return deletedItems.length;
  }

  /**
   * Bulk update category references (DB work only - caller sends SSE event)
   * Uses a single SQL UPDATE for all items (fast!)
   * @returns Object with count and the updated items data for SSE events
   */
  async updateCategoryReferences(
    pgUserId: string,
    budgetId: string,
    oldCategoryId: string,
    newCategoryId?: string,
  ): Promise<{ count: number; items: Item[] }> {
    // Defense-in-depth: Atomic UPDATE with RLS check in WHERE clause
    // toctou-ignore: UPDATE with atomic EXISTS check embedded
    const updated = await this.sqlClient<Array<{ id: string }>>`
      UPDATE items i
      SET category_id = ${newCategoryId || ''}, updated_at = NOW()
      WHERE i.budget_id = ${budgetId} AND i.category_id = ${oldCategoryId}
        AND EXISTS (
          SELECT 1 FROM budget_access ba
          WHERE ba.budget_id = i.budget_id
            AND ba.shared_with_user_id = ${pgUserId}::uuid
            AND ba.accepted_at IS NOT NULL
            AND ba.permission IN ('edit', 'owner')
        )
      RETURNING id
    `;

    const updatedCount = updated.length;

    if (updatedCount === 0) {
      return { count: 0, items: [] };
    }

    const itemIds = updated.map((i) => i.id);

    // Fetch raw items that were updated (with RLS)
    const rawItems = await this.sqlClient<DbItem[]>`
      SELECT i.* FROM items i
      INNER JOIN budget_access ba ON ba.budget_id = i.budget_id
      WHERE i.id = ANY(${itemIds}::uuid[])
        AND ba.shared_with_user_id = ${pgUserId}::uuid
        AND ba.accepted_at IS NOT NULL
    `;

    // Use batched fetch for all relations (8 queries total vs N*7)
    const updatedItems =
      await this.getMultipleItemsWithRelationsBatched(rawItems);

    // Transform to frontend format (filter out nulls from invalid items)
    const transformedItems = updatedItems
      .map((item) => this.transformToFrontend(item))
      .filter((item): item is Item => item !== null);

    return { count: updatedCount, items: transformedItems };
  }

  /**
   * Bulk update category references and send SSE event
   * Convenience method for direct API calls (not part of larger operations)
   */
  async updateCategoryReferencesWithEvent(
    pgUserId: string,
    budgetId: string,
    oldCategoryId: string,
    newCategoryId?: string,
  ): Promise<{ count: number }> {
    const { count, items } = await this.updateCategoryReferences(
      pgUserId,
      budgetId,
      oldCategoryId,
      newCategoryId,
    );

    // Send bulk event if items were updated
    if (items.length > 0 && this.firebaseUid) {
      const sharedUsers = await this.getBudgetUserIds(pgUserId, budgetId);
      const entities = items.map((item) => ({
        id: item.id,
        data: item,
      }));

      await this.publishEvent(
        createBulkEvent(
          'item',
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
   * Delete an item
   * @param pgUserId - PostgreSQL user ID for RLS verification (NOT Firebase UID)
   */
  async delete(pgUserId: string, budgetId: string, itemId: string) {
    await this.executeInTransaction(async () => {
      // Defense-in-depth: Lock item with RLS check embedded in WHERE clause
      const [item] = await this.sqlClient`
        SELECT i.budget_id FROM items i
        WHERE i.id = ${itemId}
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
      if (!item) return;

      // Delete the item (CASCADE will handle schedules, monthly_dates, weekdays, etc.)
      // Note: history.item_id and item_event_changes.item_id use SET NULL (not CASCADE)
      // so history records are preserved with item_id = NULL after item deletion
      // Defense-in-depth: RLS check embedded in WHERE clause
      // toctou-ignore: DELETE with atomic EXISTS check; SELECT above uses FOR UPDATE
      await this.sqlClient`
        DELETE FROM items i
        WHERE i.id = ${itemId}
          AND i.budget_id = ${item.budget_id}
          AND EXISTS (
            SELECT 1 FROM budget_access ba
            WHERE ba.budget_id = i.budget_id
              AND ba.shared_with_user_id = ${pgUserId}::uuid
              AND ba.accepted_at IS NOT NULL
              AND ba.permission IN ('edit', 'owner')
          )
      `;

      this.emit('item:deleted', { itemId });

      // Get shared users for SSE event distribution
      const sharedUsers = await this.getBudgetUserIds(pgUserId, item.budget_id);

      // Publish event (will be queued in transaction)
      // MUST use Firebase UID for SSE routing (SSE connections are keyed by Firebase UID)
      if (!this.firebaseUid) {
        throw new Error(
          '[ITEM DELETE] Missing firebaseUid in repository options. SSE events require Firebase UID.',
        );
      }
      await this.publishEvent(
        createItemEvent(
          'delete',
          this.firebaseUid,
          item.budget_id,
          itemId,
          {} as Item,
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
      SELECT i.* FROM items i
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
  ): Promise<DbItem[]> {
    // Defense-in-depth: RLS via INNER JOIN budget_access
    return await this.sqlClient<DbItem[]>`
      SELECT i.* FROM items i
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
  ): Promise<DbItem[]> {
    // Public budget access: RLS via INNER JOIN public_budget_users
    return await this.sqlClient<DbItem[]>`
      SELECT i.* FROM items i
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
  ): Promise<DbItem[]> {
    // Defense-in-depth: RLS via INNER JOIN budget_access
    return await this.sqlClient<DbItem[]>`
      SELECT i.* FROM items i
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
  ): Promise<DbItem[]> {
    // Defense-in-depth: RLS via INNER JOIN budget_access
    return await this.sqlClient<DbItem[]>`
      SELECT i.* FROM items i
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
  ): Promise<DbItem[]> {
    // Public budget access: RLS via INNER JOIN public_budget_users
    return await this.sqlClient<DbItem[]>`
      SELECT i.* FROM items i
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
  ): Promise<DbItem[]> {
    // Public budget access: RLS via INNER JOIN public_budget_users
    return await this.sqlClient<DbItem[]>`
      SELECT i.* FROM items i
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
        INNER JOIN items i ON i.id = s.item_id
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
        INNER JOIN items i ON i.id = s.item_id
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

    // row-security-ignore: scheduleIds come from budget-scoped parent queries; schedule_* tables are children of schedules which are budget-scoped via items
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

  private async findSchedulesByItemId(itemId: string, budgetId?: string) {
    // When budgetId is provided, verify item belongs to budget (defense-in-depth)
    // row-security-ignore: schedules are child records of items; itemId comes from verified budget context at route level; budgetId JOIN provides defense-in-depth
    const schedules = await this.sqlClient<
      Array<{ id: string; item_id: string } & Record<string, unknown>>
    >`
      SELECT s.* FROM schedules s
      ${
        budgetId
          ? this
              .sqlClient`INNER JOIN items i ON i.id = s.item_id AND i.budget_id = ${budgetId}`
          : this.sqlClient``
      }
      WHERE s.item_id = ${itemId}
      ORDER BY s.created_at
    `;

    return this.attachScheduleMetadata(schedules);
  }

  private async findTransactionHashesByItemId(
    itemId: string,
    budgetId?: string,
  ) {
    // When budgetId is provided, verify item belongs to budget (defense-in-depth)
    // row-security-ignore: Called after route-level authorization verifies budget access
    return await this.sqlClient`
      SELECT th.hash, th.processed_date, th.created_at
      FROM transaction_hashes th
      ${
        budgetId
          ? this
              .sqlClient`INNER JOIN items i ON i.id = th.item_id AND i.budget_id = ${budgetId}`
          : this.sqlClient``
      }
      WHERE th.item_id = ${itemId}
      ORDER BY th.created_at DESC
    `;
  }

  /**
   * Fetch multiple items with all relations using batched queries.
   * Reduces N+1 queries to a constant number of queries.
   * Use this for bulk retrieval operations.
   */
  private async getMultipleItemsWithRelationsBatched(
    items: DbItem[],
  ): Promise<DbItemWithRelations[]> {
    if (items.length === 0) return [];

    const itemIds = items.map((item) => item.id);

    // Phase 1: Fetch schedules and other relations in parallel
    // row-security-ignore: itemIds come from budget-scoped parent queries (queryFindByBudgetId, etc.)
    const [allSchedules, allTransactionHashes, allCategories, allAccounts] =
      await Promise.all([
        // Schedules for all items
        // row-security-ignore: schedules is child of items; itemIds from budget-scoped parent data
        this.sqlClient<
          Array<DbSchedule & { item_id: string }>
        >`SELECT * FROM schedules WHERE item_id = ANY(${itemIds}::uuid[]) ORDER BY created_at`,

        // Transaction hashes for all items
        // row-security-ignore: transaction_hashes is child of items; itemIds from budget-scoped parent data
        this.sqlClient<
          Array<{
            item_id: string;
            id: string;
            hash: string;
            processed_date: Date;
            created_at: Date;
          }>
        >`SELECT item_id, id, hash, processed_date, created_at
        FROM transaction_hashes
        WHERE item_id = ANY(${itemIds}::uuid[]) ORDER BY created_at DESC`,

        // All unique categories
        // row-security-ignore: category_ids extracted from budget-scoped items; categories are budget-scoped
        this.sqlClient<DbCategory[]>`
        SELECT DISTINCT c.* FROM categories c
        WHERE c.id = ANY(${items.map((i) => i.category_id).filter(Boolean)}::uuid[])`,

        // All unique accounts
        // row-security-ignore: account_ids extracted from budget-scoped items; accounts are budget-scoped
        this.sqlClient<DbAccount[]>`
        SELECT DISTINCT a.* FROM accounts a
        WHERE a.id = ANY(${items.map((i) => i.account_id).filter(Boolean)}::uuid[])`,
      ]);

    // Phase 2: Attach schedule metadata using shared helper (eliminates duplicate code)
    const schedulesWithData = await this.attachScheduleMetadata(allSchedules);

    // Build lookup maps for O(1) access
    const schedulesByItem = new Map<string, DbSchedule[]>();
    for (const schedule of schedulesWithData) {
      const itemId = schedule.item_id;
      const existing = schedulesByItem.get(itemId) || [];
      existing.push(schedule as DbSchedule);
      schedulesByItem.set(itemId, existing);
    }

    const hashesByItem = new Map<string, DbTransactionHash[]>();
    for (const th of allTransactionHashes) {
      const existing = hashesByItem.get(th.item_id) || [];
      existing.push(th as DbTransactionHash);
      hashesByItem.set(th.item_id, existing);
    }

    const categoriesById = new Map<string, DbCategory>();
    for (const cat of allCategories) {
      categoriesById.set(cat.id, cat);
    }

    const accountsById = new Map<string, DbAccount>();
    for (const acc of allAccounts) {
      accountsById.set(acc.id, acc);
    }

    // Assemble complete items with relations
    return items.map((item) => ({
      id: item.id,
      budget_id: item.budget_id,
      account_id: item.account_id,
      category_id: item.category_id,
      transfer_to_account_id: item.transfer_to_account_id,
      name: item.name,
      description: item.description,
      bank_description: item.bank_description,
      plaid_stream_id: item.plaid_stream_id,
      track_actuals: item.track_actuals,
      auto_pay: item.auto_pay,
      sort_order: item.sort_order,
      version: item.version,
      created_at: item.created_at,
      updated_at: item.updated_at,
      schedules: schedulesByItem.get(item.id) || [], // Schedules include res and del arrays
      transaction_hashes: hashesByItem.get(item.id) || [],
      category: item.category_id
        ? categoriesById.get(item.category_id) || null
        : null,
      account: item.account_id
        ? accountsById.get(item.account_id) || null
        : null,
    }));
  }

  private async getItemWithRelationsHelper(
    pgUserId: string,
    itemId: string,
    budgetId?: string,
  ): Promise<DbItemWithRelations | null> {
    const item = await this.queryFindById(pgUserId, itemId, budgetId);
    if (!item) return null;

    // Use item.budget_id for defense-in-depth on related queries
    const itemBudgetId = budgetId || item.budget_id;

    // Related data fetch - categories/accounts already RLS protected via item being RLS verified
    const [schedules, transactionHashes, category, account] = await Promise.all(
      [
        this.findSchedulesByItemId(itemId, itemBudgetId),
        this.findTransactionHashesByItemId(itemId, itemBudgetId),
        item.category_id
          ? // category_id from RLS-verified item; budget_id filter provides defense-in-depth
            this.sqlClient<
              DbCategory[]
            >`SELECT * FROM categories WHERE id = ${item.category_id} AND budget_id = ${itemBudgetId}`.then(
              (rows) => rows[0] || null,
            )
          : Promise.resolve(null),
        item.account_id
          ? // account_id from RLS-verified item; budget_id filter provides defense-in-depth
            this.sqlClient<
              DbAccount[]
            >`SELECT * FROM accounts WHERE id = ${item.account_id} AND budget_id = ${itemBudgetId}`.then(
              (rows) => rows[0] || null,
            )
          : Promise.resolve(null),
      ],
    );

    return {
      id: item.id,
      budget_id: item.budget_id,
      account_id: item.account_id,
      category_id: item.category_id,
      transfer_to_account_id: item.transfer_to_account_id,
      name: item.name,
      description: item.description,
      bank_description: item.bank_description,
      plaid_stream_id: item.plaid_stream_id,
      track_actuals: item.track_actuals,
      auto_pay: item.auto_pay,
      sort_order: item.sort_order,
      version: item.version,
      created_at: item.created_at,
      updated_at: item.updated_at,
      schedules: schedules as unknown as DbSchedule[], // Schedules include res and del arrays
      transaction_hashes: transactionHashes as unknown as DbTransactionHash[],
      category: category as unknown as DbCategory | null,
      account: account as unknown as DbAccount | null,
    };
  }

  /**
   * Transform database item to frontend format
   */
  private transformToFrontend(item: DbItemWithRelations | null): Item | null {
    if (!item) return null;

    // CRITICAL: Validate data integrity - fail fast if references are broken
    if (!item.category) {
      throw new Error(
        `Item ${item.id} ("${item.name}") has invalid category_id: ${item.category_id}. Database integrity violation.`,
      );
    }
    if (!item.account) {
      throw new Error(
        `Item ${item.id} ("${item.name}") has invalid account_id: ${item.account_id}. Database integrity violation.`,
      );
    }

    // Transform schedules (now includes schedule-level positions and starting position)
    const schedules = item.schedules.map((schedule) => ({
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
    const txHsh = item.transaction_hashes.map((hash) => ({
      h: hash.hash,
      t: this.normalizeDateToNoonUTC(hash.processed_date), // Use 't' for timestamp, not 'd'
    }));

    // Transform category and account to frontend format
    // NOTE: No null checks needed here - we validated above
    // NOTE: Colors are now computed dynamically from theme palette, so clr is not included
    const category = {
      id: item.category.id,
      bgt: item.category.budget_id,
      nm: item.category.name,
      icn: item.category.icon_name,
      typ: item.category.type,
      sort: Number(item.category.sort_order),
      par: item.category.parent_id || undefined, // Parent category ID for subcategories
      upd: item.category.updated_at.toISOString(),
    };

    const account = {
      id: item.account.id,
      bgt: item.account.budget_id,
      nm: item.account.name,
      des: item.account.description,
      bal: item.account.balance,
      icn: item.account.icon_name,
      sort: Number(item.account.sort_order),
      upd: item.account.updated_at.toISOString(),
    };

    const result = {
      id: item.id,
      bgt: item.budget_id,
      nm: item.name,
      des: item.description,
      act: item.account_id,
      cat: item.category_id,
      xfr: item.transfer_to_account_id || undefined,
      category, // Include full category object
      account, // Include full account object
      auto: item.auto_pay,
      sort: Number(item.sort_order),
      bnk: item.bank_description,
      plaidStreamId: item.plaid_stream_id || undefined,
      // Transfers cannot have transaction tracking - ignore trk if category is transfer
      trk: item.category?.type === 'T' ? false : item.track_actuals,
      // NOTE: del and res are now on each schedule in sch[], not on item
      txHsh: txHsh.length > 0 ? txHsh : undefined,
      sch: schedules,
      upd: item.updated_at.toISOString(),
      // Version for optimistic locking
      ver: item.version,
    } as Item;

    return result;
  }

  // ============================================================================
  // RAW DATA METHODS (for AtomicOperations service - returns DB format, not frontend format)
  // ============================================================================

  /**
   * Find items by IDs with full details (account, category) in raw DB format
   * Used by AtomicOperations.bulkResolveTransactions for items without change records
   * @param pgUserId PostgreSQL user ID for RLS verification
   * @param itemIds Item IDs to find
   * @param budgetId Budget ID
   */
  async findByIdsWithFullDetailsRaw(
    pgUserId: string,
    itemIds: string[],
    budgetId: string,
  ): Promise<
    Array<{
      id: string;
      name: string;
      description: string | null;
      account_id: string | null;
      category_id: string | null;
      transfer_to_account_id: string | null;
      track_actuals: boolean;
      account_name: string | null;
      category_name: string | null;
      category_type: string | null;
      icon_name: string | null;
    }>
  > {
    if (itemIds.length === 0) return [];

    // Defense-in-depth: RLS via INNER JOIN budget_access
    return await this.sqlClient`
      SELECT
        i.id,
        i.name,
        i.description,
        i.account_id,
        i.category_id,
        i.transfer_to_account_id,
        i.track_actuals,
        a.name as account_name,
        cat.name as category_name,
        cat.type as category_type,
        cat.icon_name
      FROM items i
      INNER JOIN budget_access ba ON ba.budget_id = i.budget_id
      LEFT JOIN accounts a ON i.account_id = a.id
      LEFT JOIN categories cat ON i.category_id = cat.id
      WHERE i.id = ANY(${itemIds}::uuid[])
        AND i.budget_id = ${budgetId}
        AND ba.shared_with_user_id = ${pgUserId}::uuid
        AND ba.accepted_at IS NOT NULL
    `;
  }

  /**
   * Get list of Firebase UIDs for ALL users who should receive SSE events for a budget.
   * - For private/shared budgets: returns budget_access users (owners + shared users)
   * - For public budgets: returns budget_access users (owner) + public_budget_users (subscribers)
   * Defense-in-depth: Verifies caller has access before revealing shared users list
   * @param pgUserId - PostgreSQL user ID to verify caller access
   * @param budgetId - Budget ID to get users for
   */
  private async getBudgetUserIds(
    pgUserId: string,
    budgetId: string,
  ): Promise<string[]> {
    // Check if budget is public (with RLS verification that caller has access)
    const [budget] = await this.sqlClient<Array<{ access_type: number }>>`
      SELECT b.access_type FROM budgets b
      WHERE b.id = ${budgetId}::uuid
        AND (
          EXISTS (
            SELECT 1 FROM budget_access ba
            WHERE ba.budget_id = b.id
              AND ba.shared_with_user_id = ${pgUserId}::uuid
              AND ba.accepted_at IS NOT NULL
          )
          OR EXISTS (
            SELECT 1 FROM public_budget_users pbu
            WHERE pbu.budget_id = b.id
              AND pbu.user_id = ${pgUserId}::uuid
          )
        )
    `;

    // If caller doesn't have access, return empty array
    if (!budget) {
      return [];
    }

    if (budget.access_type === ACCESS_TYPE.PUBLIC) {
      // Public budget: owner (from budget_access) + subscribers (from public_budget_users)
      // row-security-ignore: Caller access already verified above; this query returns users who legitimately have budget access
      const users = await this.sqlClient<Array<{ firebase_uid: string }>>`
        SELECT DISTINCT u.firebase_uid
        FROM budget_access ba
        INNER JOIN users u ON u.id = ba.shared_with_user_id
        WHERE ba.budget_id = ${budgetId}::uuid
          AND ba.shared_with_user_id IS NOT NULL
          AND ba.accepted_at IS NOT NULL
          AND (ba.expires_at IS NULL OR ba.expires_at > NOW())

        UNION

        SELECT DISTINCT u.firebase_uid
        FROM public_budget_users pbu
        INNER JOIN users u ON u.id = pbu.user_id
        WHERE pbu.budget_id = ${budgetId}::uuid
      `;
      return users.map((u) => u.firebase_uid);
    } else {
      // Private/shared budget: only budget_access users
      // row-security-ignore: Caller access already verified above; this query returns users who legitimately have budget access
      const users = await this.sqlClient<Array<{ firebase_uid: string }>>`
        SELECT DISTINCT u.firebase_uid
        FROM budget_access ba
        INNER JOIN users u ON u.id = ba.shared_with_user_id
        WHERE ba.budget_id = ${budgetId}::uuid
          AND ba.shared_with_user_id IS NOT NULL
          AND ba.accepted_at IS NOT NULL
          AND (ba.expires_at IS NULL OR ba.expires_at > NOW())
      `;
      return users.map((u) => u.firebase_uid);
    }
  }

  // ============================================================================
  // BULK RESTORE METHODS (for AtomicOperations service - no SSE events)
  // ============================================================================

  /**
   * Bulk create items for restore operations
   * Does not emit SSE events - caller handles event publishing
   * Note: Positions (res/del) are stored per-schedule in the schedules JSON
   * @param pgUserId PostgreSQL user ID for RLS verification
   * @param budgetId Budget ID
   * @param items Items to create
   */
  async bulkCreate(
    pgUserId: string,
    budgetId: string,
    items: Array<{
      accountId: string | null;
      categoryId: string | null;
      name: string;
      schedules: string; // JSON string with schedule-level res/del arrays
      trackingMode: boolean;
      sortOrder: number;
    }>,
  ): Promise<void> {
    if (items.length === 0) return;

    const accountIds = items.map((i) => i.accountId);
    const categoryIds = items.map((i) => i.categoryId);
    const names = items.map((i) => i.name);
    const schedules = items.map((i) => i.schedules);
    const trackingModes = items.map((i) => i.trackingMode);
    const sortOrders = items.map((i) => i.sortOrder);

    // Defense-in-depth: Atomic INSERT with RLS check
    await this.sqlClient`
      INSERT INTO items (
        budget_id, account_id, category_id, name, schedules,
        tracking_mode, sort_order
      )
      SELECT
        ${budgetId}::uuid,
        unnest(${accountIds}::uuid[]),
        unnest(${categoryIds}::uuid[]),
        unnest(${names}::text[]),
        unnest(${schedules}::jsonb[]),
        unnest(${trackingModes}::boolean[]),
        unnest(${sortOrders}::int[])
      WHERE EXISTS (
        SELECT 1 FROM budget_access ba
        WHERE ba.budget_id = ${budgetId}::uuid
          AND ba.shared_with_user_id = ${pgUserId}::uuid
          AND ba.accepted_at IS NOT NULL
          AND ba.permission IN ('edit', 'owner')
      )
    `;
  }

  /**
   * Find schedule amounts for multiple items
   * Returns the first schedule amount for each item (used for tracking item resolution)
   * @param pgUserId PostgreSQL user ID for RLS verification
   * @param itemIds Item IDs to find schedule amounts for
   */
  async findScheduleAmountsByItemIds(
    pgUserId: string,
    itemIds: string[],
  ): Promise<Map<string, number>> {
    if (itemIds.length === 0) return new Map();

    // Defense-in-depth: RLS via INNER JOIN through items → budget_access
    const schedules = await this.sqlClient<
      Array<{ item_id: string; amount: string }>
    >`
      SELECT DISTINCT ON (s.item_id)
        s.item_id,
        s.amount
      FROM schedules s
      INNER JOIN items i ON i.id = s.item_id
      INNER JOIN budget_access ba ON ba.budget_id = i.budget_id
      WHERE s.item_id = ANY(${itemIds}::uuid[])
        AND ba.shared_with_user_id = ${pgUserId}::uuid
        AND ba.accepted_at IS NOT NULL
      ORDER BY s.item_id, s.created_at ASC
    `;

    const scheduleMap = new Map<string, number>();
    for (const schedule of schedules) {
      scheduleMap.set(schedule.item_id, Math.abs(Number(schedule.amount)));
    }
    return scheduleMap;
  }
}

// Factory function to create repository with options
export function createItemRepository(
  options?: RepositoryOptions,
): ItemRepository {
  return new ItemRepository(options);
}
