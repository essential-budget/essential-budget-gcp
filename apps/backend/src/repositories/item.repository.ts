import { Item } from '@my-eb-app/shared/types/budget-tracker';
import type { UpdateItem } from '@my-eb-app/shared';
import { BaseRepository, RepositoryOptions } from './base.repository';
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
  track_actuals: boolean;
  auto_pay: boolean;
  sort_order: number;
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
   * @param itemId Item ID to find
   * @param budgetId Optional budget ID for defense-in-depth filtering
   */
  async findById(itemId: string, budgetId?: string) {
    const itemWithRelations = await this.getItemWithRelationsHelper(itemId, budgetId);
    if (!itemWithRelations) return null;

    // Transform to frontend format
    return this.transformToFrontend(itemWithRelations);
  }

  /**
   * Find items by budget ID and return in frontend format
   * Uses batched queries for O(1) query complexity regardless of item count.
   */
  async findByBudgetId(budgetId: string) {
    const items = await this.queryFindByBudgetId(budgetId);
    if (items.length === 0) return [];

    // Get all relations using batched queries (8 queries total vs N*7)
    const itemsWithRelations =
      await this.getMultipleItemsWithRelationsBatched(items);

    // Transform to frontend format
    return itemsWithRelations.map((item) => this.transformToFrontend(item));
  }

  /**
   * Find items by account ID and return in frontend format
   * Uses batched queries for O(1) query complexity regardless of item count.
   */
  async findByAccountId(budgetId: string, accountId: string) {
    const items = await this.queryFindByAccountId(budgetId, accountId);
    if (items.length === 0) return [];

    // Get all relations using batched queries (8 queries total vs N*7)
    const itemsWithRelations =
      await this.getMultipleItemsWithRelationsBatched(items);

    // Transform to frontend format
    return itemsWithRelations.map((item) => this.transformToFrontend(item));
  }

  /**
   * Find items by category ID and return in frontend format
   * Uses batched queries for O(1) query complexity regardless of item count.
   */
  async findByCategoryId(budgetId: string, categoryId: string) {
    const items = await this.queryFindByCategoryId(budgetId, categoryId);
    if (items.length === 0) return [];

    // Get all relations using batched queries (8 queries total vs N*7)
    const itemsWithRelations =
      await this.getMultipleItemsWithRelationsBatched(items);

    // Transform to frontend format
    return itemsWithRelations.map((item) => this.transformToFrontend(item));
  }

  /**
   * Create a new item with schedules
   */
  async create(userId: string, budgetId: string, data: FrontendItemData) {
    return this.executeInTransaction(async () => {
      // Extract schedules from data
      const { sch, ...itemData } = data;

      // Create the item using this.sqlClient to respect transactions
      // row-security-ignore: INSERT with explicit budget_id parameter
      const [item] = await this.sqlClient`
        INSERT INTO items (
          budget_id, account_id, category_id, transfer_to_account_id, name, description,
          bank_description, track_actuals, auto_pay, sort_order
        ) VALUES (
          ${budgetId}, ${itemData.act || ''}, ${itemData.cat || ''},
          ${itemData.xfr || null},
          ${itemData.nm}, ${itemData.des || null},
          ${itemData.bnk || null}, ${itemData.trk || false},
          ${itemData.auto || false}, ${itemData.sort || 100}
        )
        RETURNING *
      `;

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
          // row-security-ignore: category_id from item just inserted with verified budget_id above
          ? this.sqlClient<
              DbCategory[]
            >`SELECT * FROM categories WHERE id = ${item.category_id}`.then(
              (rows) => rows[0] || null,
            )
          : Promise.resolve(null),
        item.account_id
          // row-security-ignore: account_id from item just inserted with verified budget_id above
          ? this.sqlClient<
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
      const sharedUsers = await this.getSharedUserIds(budgetId);

      // Publish event (will be queued in transaction)
      // MUST use Firebase UID for SSE routing (SSE connections are keyed by Firebase UID)
      if (!this.firebaseUid) {
        throw new Error(
          `[ITEM CREATE] Missing firebaseUid! Cannot route SSE events. PostgreSQL ID (${userId}) won't work.`,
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
  }

  /**
   * Update an item
   */
  async update(userId: string, itemId: string, data: UpdateItem) {
    const updateData: Record<string, unknown> = {};

    // Map frontend fields to database fields
    if (data.nm !== undefined) updateData.name = data.nm;
    if (data.des !== undefined) updateData.description = data.des;
    if (data.act !== undefined) updateData.account_id = data.act;
    if (data.cat !== undefined) updateData.category_id = data.cat;
    if (data.xfr !== undefined) updateData.transfer_to_account_id = data.xfr;
    if (data.bnk !== undefined) updateData.bank_description = data.bnk;
    if (data.trk !== undefined) updateData.track_actuals = data.trk;
    if (data.auto !== undefined) updateData.auto_pay = data.auto;
    if (data.sort !== undefined) updateData.sort_order = data.sort;

    // Check if schedules are being updated
    const schedulesChanged = data.sch !== undefined;

    if (Object.keys(updateData).length === 0 && !schedulesChanged) {
      return this.findById(itemId);
    }

    return this.executeInTransaction(async () => {
      // Get item's budget_id and lock the row for the duration of the transaction
      // FOR UPDATE prevents TOCTOU race condition where item could be modified/deleted
      // row-security-ignore: Called after route-level authorization verifies budget access
      const [existingItem] = await this.sqlClient<Array<{ budget_id: string }>>`
        SELECT budget_id FROM items WHERE id = ${itemId}
        FOR UPDATE
      `;
      if (!existingItem) {
        throw new Error('Item not found');
      }
      const budgetId = existingItem.budget_id;

      // CRITICAL CASCADE RULE: If schedules are changing, DELETE ALL RELATED DATA
      // Reason: Schedule changes cause position recalculation, making old data point to wrong events
      if (schedulesChanged) {
        console.log(
          `[Item Update] Schedules changed for item ${itemId}, cascading delete of all transactions and item_event_changes`,
        );
        
        // Get IDs of changes to be deleted for SSE notification
        // row-security-ignore: Called after route-level authorization verifies budget access
        const changesToDelete = await this.sqlClient<Array<{ id: string }>>`
          SELECT id FROM item_event_changes
          WHERE item_id = ${itemId} AND budget_id = ${budgetId}
        `;
        
        // row-security-ignore: transactions constrained by verified item_id
        // Only delete active transactions - archived ones are linked to history records
        // toctou-ignore: Item row is locked with FOR UPDATE above; all deletes are within executeInTransaction() providing ACID guarantees
        await this.sqlClient`
          DELETE FROM transactions
          WHERE item_id = ${itemId}
            AND in_history = false
        `;
        // Clean up transaction hashes so these bank transactions can be re-matched
        // Must be in same transaction to ensure atomicity
        // row-security-ignore: transaction_hashes constrained by verified item_id
        await this.sqlClient`
          DELETE FROM transaction_hashes
          WHERE item_id = ${itemId}
        `;
        // row-security-ignore: Called after route-level authorization verifies budget access
        await this.sqlClient`
          DELETE FROM item_event_changes
          WHERE item_id = ${itemId} AND budget_id = ${budgetId}
        `;

        // Publish delete event for changes if any were deleted
        if (changesToDelete.length > 0 && this.firebaseUid) {
          const changeIds = changesToDelete.map(c => c.id);
          const sharedUsers = await this.getSharedUserIds(budgetId);
          
          await this.publishEvent(
            createCompositeEvent(
              'deleted',
              changeIds.map(id => ({ entityType: 'item-event', entityId: id })),
              budgetId,
              this.firebaseUid,
              this.correlationId,
              undefined,
              sharedUsers
            )
          );
        }
      }

      // Update item fields if any
      if (Object.keys(updateData).length > 0) {
        const { sql } = await import('../db/config');
        // row-security-ignore: Called after route-level authorization verifies budget access
        const [updated] = await this.sqlClient`
          UPDATE items
          SET ${sql(
            updateData,
          )}, updated_at = NOW() /* sql-injection-ignore: postgres.js helper - safe */
          WHERE id = ${itemId} AND budget_id = ${budgetId}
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
        const scheduleIdsToKeep = schedulesToUpdate.map((s) => s.id as string);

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
                  AND ba.shared_with_user_id = ${userId}::uuid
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
                  AND ba.shared_with_user_id = ${userId}::uuid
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
      const itemWithRelations = await this.getItemWithRelationsHelper(itemId, budgetId);
      const frontendItem = this.transformToFrontend(itemWithRelations);

      // Get shared users for SSE event distribution
      const sharedUsers = await this.getSharedUserIds(
        itemWithRelations!.budget_id,
      );

      // Publish event (will be queued in transaction)
      // MUST use Firebase UID for SSE routing (SSE connections are keyed by Firebase UID)
      if (!this.firebaseUid) {
        throw new Error(
          `[ITEM UPDATE] Missing firebaseUid! Cannot route SSE events. PostgreSQL ID (${userId}) won't work.`,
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
  }

  /**
   * Mark schedule position as resolved
   */
  async markScheduleResolved(scheduleId: string, position: number) {
    await this.addScheduleResolvedPosition(scheduleId, position);
  }

  /**
   * Mark schedule position as deleted
   */
  async markScheduleDeleted(scheduleId: string, position: number) {
    await this.addScheduleDeletedPosition(scheduleId, position);
  }

  /**
   * Reorder items within a budget
   */
  async reorderItems(
    budgetId: string,
    itemOrders: Array<{ id: string; sort: number }>,
  ) {
    if (itemOrders.length === 0) return 0;

    // Bulk UPDATE using unnest for performance (1 query instead of N)
    // row-security-ignore: budget_id verified at route level
    const itemIds = itemOrders.map((o) => o.id);
    const sortOrders = itemOrders.map((o) => o.sort);

    // row-security-ignore: Called after route-level authorization verifies budget access
    const result = await this.sqlClient`
      UPDATE items
      SET sort_order = bulk.sort_order, updated_at = NOW()
      FROM (
        SELECT unnest(${itemIds}::uuid[]) AS id, unnest(${sortOrders}::int[]) AS sort_order
      ) AS bulk
      WHERE items.id = bulk.id AND items.budget_id = ${budgetId}
      RETURNING items.id
    `;
    const updatedCount = result.length;

    // Fetch updated items with full relations using batched queries and send bulk event
    if (updatedCount > 0 && this.firebaseUid) {
      // Fetch the raw items that were updated
      // row-security-ignore: Called after route-level authorization verifies budget access
      const rawItems = await this.sqlClient<DbItem[]>`
        SELECT * FROM items WHERE id = ANY(${itemIds}::uuid[])
      `;

      // Use batched fetch for all relations (8 queries total vs N*7)
      const updatedItems =
        await this.getMultipleItemsWithRelationsBatched(rawItems);

      // Get shared users for SSE event distribution
      const sharedUsers = await this.getSharedUserIds(budgetId);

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
    budgetId: string,
    oldAccountId: string,
    newAccountId?: string,
  ) {
    // Bulk update all items with the old account ID in a SINGLE query
    // row-security-ignore: Called after route-level authorization verifies budget access
    const accountUpdated = await this.sqlClient<Array<{ id: string }>>`
      UPDATE items
      SET account_id = ${newAccountId || null}, updated_at = NOW()
      WHERE budget_id = ${budgetId} AND account_id = ${oldAccountId}
      RETURNING id
    `;

    // Bulk update items where this account is the transfer destination in a SINGLE query
    // row-security-ignore: Called after route-level authorization verifies budget access
    const transferUpdated = await this.sqlClient<Array<{ id: string }>>`
      UPDATE items
      SET transfer_to_account_id = ${newAccountId || null}, updated_at = NOW()
      WHERE budget_id = ${budgetId} AND transfer_to_account_id = ${oldAccountId}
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

      // Fetch raw items that were updated
      // row-security-ignore: Called after route-level authorization verifies budget access
      const rawItems = await this.sqlClient<DbItem[]>`
        SELECT * FROM items WHERE id = ANY(${allItemIds}::uuid[])
      `;

      // Use batched fetch for all relations (8 queries total vs N*7)
      const updatedItems =
        await this.getMultipleItemsWithRelationsBatched(rawItems);

      // Get shared users for SSE event distribution
      const sharedUsers = await this.getSharedUserIds(budgetId);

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
    budgetId: string,
    accountId: string,
  ): Promise<number> {
    // First, get all item IDs that will be deleted
    // row-security-ignore: Called after route-level authorization verifies budget access
    const itemsToDelete = await this.sqlClient<Array<{ id: string }>>`
      SELECT id FROM items
      WHERE budget_id = ${budgetId} AND (account_id = ${accountId} OR transfer_to_account_id = ${accountId})
    `;

    if (itemsToDelete.length === 0) {
      return 0;
    }

    const itemIds = itemsToDelete.map((item) => item.id);

    // Delete all items in a single query (CASCADE will handle schedules, monthly_dates, etc.)
    // row-security-ignore: Called after route-level authorization verifies budget access
    await this.sqlClient`
      DELETE FROM items
      WHERE budget_id = ${budgetId} AND (account_id = ${accountId} OR transfer_to_account_id = ${accountId})
    `;

    // Send composite delete event if we have items and firebaseUid
    if (itemIds.length > 0 && this.firebaseUid) {
      // Get shared users for SSE event distribution
      const sharedUsers = await this.getSharedUserIds(budgetId);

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

    return itemsToDelete.length;
  }

  /**
   * Bulk delete all items associated with a category
   * Sends a composite delete SSE event
   */
  async bulkDeleteByCategoryId(
    budgetId: string,
    categoryId: string,
  ): Promise<number> {
    // First, get all item IDs that will be deleted
    // row-security-ignore: Called after route-level authorization verifies budget access
    const itemsToDelete = await this.sqlClient<Array<{ id: string }>>`
      SELECT id FROM items
      WHERE budget_id = ${budgetId} AND category_id = ${categoryId}
    `;

    if (itemsToDelete.length === 0) {
      return 0;
    }

    const itemIds = itemsToDelete.map((item) => item.id);

    // Delete all items in a single query (CASCADE will handle schedules, monthly_dates, etc.)
    // row-security-ignore: Called after route-level authorization verifies budget access
    await this.sqlClient`
      DELETE FROM items
      WHERE budget_id = ${budgetId} AND category_id = ${categoryId}
    `;

    // Send composite delete event if we have items and firebaseUid
    if (itemIds.length > 0 && this.firebaseUid) {
      // Get shared users for SSE event distribution
      const sharedUsers = await this.getSharedUserIds(budgetId);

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

    return itemsToDelete.length;
  }

  /**
   * Bulk update category references
   * Uses a single SQL UPDATE for all items (fast!)
   */
  async updateCategoryReferences(
    budgetId: string,
    oldCategoryId: string,
    newCategoryId?: string,
  ) {
    // Bulk update all items with the old category ID in a SINGLE query
    // row-security-ignore: Called after route-level authorization verifies budget access
    const updated = await this.sqlClient<Array<{ id: string }>>`
      UPDATE items
      SET category_id = ${newCategoryId || ''}, updated_at = NOW()
      WHERE budget_id = ${budgetId} AND category_id = ${oldCategoryId}
      RETURNING id
    `;

    const updatedCount = updated.length;

    // Fetch updated items with full relations using batched queries and send bulk event
    if (updatedCount > 0 && this.firebaseUid) {
      const itemIds = updated.map((i) => i.id);

      // Fetch raw items that were updated
      // row-security-ignore: Called after route-level authorization verifies budget access
      const rawItems = await this.sqlClient<DbItem[]>`
        SELECT * FROM items WHERE id = ANY(${itemIds}::uuid[])
      `;

      // Use batched fetch for all relations (8 queries total vs N*7)
      const updatedItems =
        await this.getMultipleItemsWithRelationsBatched(rawItems);

      // Get shared users for SSE event distribution
      const sharedUsers = await this.getSharedUserIds(budgetId);

      // Transform to frontend format and prepare entities array
      const entities = updatedItems.map((item) => ({
        id: item.id,
        data: this.transformToFrontend(item),
      }));

      // Send ONE bulk event with all full entities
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

    return updatedCount;
  }

  /**
   * Delete an item
   */
  async delete(userId: string, budgetId: string, itemId: string) {
    await this.executeInTransaction(async () => {
      // Lock the item row and verify it belongs to the specified budget
      // FOR UPDATE prevents TOCTOU race condition
      // row-security-ignore: Called after route-level authorization verifies budget access
      const [item] = await this.sqlClient`
        SELECT budget_id FROM items WHERE id = ${itemId} AND budget_id = ${budgetId}
        FOR UPDATE
      `;
      if (!item) return;

      // Delete the item (CASCADE will handle schedules, monthly_dates, weekdays, etc.)
      // row-security-ignore: Called after route-level authorization verifies budget access
      await this.sqlClient`
        DELETE FROM items WHERE id = ${itemId} AND budget_id = ${item.budget_id}
      `;

      this.emit('item:deleted', { itemId });

      // Get shared users for SSE event distribution
      const sharedUsers = await this.getSharedUserIds(item.budget_id);

      // Publish event (will be queued in transaction)
      // MUST use Firebase UID for SSE routing (SSE connections are keyed by Firebase UID)
      if (!this.firebaseUid) {
        throw new Error(
          `[ITEM DELETE] Missing firebaseUid! Cannot route SSE events. PostgreSQL ID (${userId}) won't work.`,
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
  private async queryFindById(id: string, budgetId?: string) {
    // When budgetId is provided, filter by it for defense-in-depth
    // row-security-ignore: Called after route-level authorization verifies budget access
    const result = await this.sqlClient`
      SELECT * FROM items
      WHERE id = ${id}
      ${budgetId ? this.sqlClient`AND budget_id = ${budgetId}` : this.sqlClient``}
    `;
    return result[0] || null;
  }

  private async queryFindByBudgetId(budgetId: string): Promise<DbItem[]> {
    // row-security-ignore: Called after route-level authorization verifies budget access
    return await this.sqlClient<DbItem[]>`
      SELECT * FROM items
      WHERE budget_id = ${budgetId}
      ORDER BY sort_order, name
    `;
  }

  private async queryFindByAccountId(
    budgetId: string,
    accountId: string,
  ): Promise<DbItem[]> {
    // row-security-ignore: Called after route-level authorization verifies budget access
    return await this.sqlClient<DbItem[]>`
      SELECT * FROM items
      WHERE budget_id = ${budgetId} AND account_id = ${accountId}
      ORDER BY sort_order, name
    `;
  }

  // toctou-ignore: Read-only query for display purposes; callers that need atomicity use executeInTransaction()
  private async queryFindByCategoryId(
    budgetId: string,
    categoryId: string,
  ): Promise<DbItem[]> {
    // row-security-ignore: Called after route-level authorization verifies budget access
    return await this.sqlClient<DbItem[]>`
      SELECT * FROM items
      WHERE budget_id = ${budgetId} AND category_id = ${categoryId}
      ORDER BY sort_order, name
    `;
  }

  // =========================================================================
  // Schedule-level position methods
  // =========================================================================

  /**
   * Add a resolved position to a schedule
   */
  async addScheduleResolvedPosition(scheduleId: string, position: number) {
    // row-security-ignore: scheduleId comes from verified item/budget context at route level; schedules table is a child of items which are budget-scoped
    await this.sqlClient`
      INSERT INTO schedule_resolved_positions (schedule_id, position)
      VALUES (${scheduleId}, ${position})
      ON CONFLICT DO NOTHING
    `;
  }

  /**
   * Add a deleted position to a schedule
   */
  async addScheduleDeletedPosition(scheduleId: string, position: number) {
    // row-security-ignore: Called after route-level authorization verifies budget access
    await this.sqlClient`
      INSERT INTO schedule_deleted_positions (schedule_id, position)
      VALUES (${scheduleId}, ${position})
      ON CONFLICT DO NOTHING
    `;
  }

  /**
   * Remove a resolved position from a schedule (for undo)
   */
  async removeScheduleResolvedPosition(scheduleId: string, position: number) {
    // row-security-ignore: Called after route-level authorization verifies budget access
    await this.sqlClient`
      DELETE FROM schedule_resolved_positions
      WHERE schedule_id = ${scheduleId} AND position = ${position}
    `;
  }

  /**
   * Remove a deleted position from a schedule (for undo)
   */
  async removeScheduleDeletedPosition(scheduleId: string, position: number) {
    // row-security-ignore: Called after route-level authorization verifies budget access
    await this.sqlClient`
      DELETE FROM schedule_deleted_positions
      WHERE schedule_id = ${scheduleId} AND position = ${position}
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
  ): Promise<Array<T & { monthly_dates: number[]; week_days: number[]; res: number[]; del: number[] }>> {
    if (schedules.length === 0) return [];

    const scheduleIds = schedules.map((s) => s.id);

    // row-security-ignore: scheduleIds come from budget-scoped parent queries; schedule_* tables are children of schedules which are budget-scoped via items
    const [allMonthlyDates, allWeekDays, allResolvedPositions, allDeletedPositions] = await Promise.all([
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
      ${budgetId
        ? this.sqlClient`INNER JOIN items i ON i.id = s.item_id AND i.budget_id = ${budgetId}`
        : this.sqlClient``
      }
      WHERE s.item_id = ${itemId}
      ORDER BY s.created_at
    `;

    return this.attachScheduleMetadata(schedules);
  }

  private async findTransactionHashesByItemId(itemId: string, budgetId?: string) {
    // When budgetId is provided, verify item belongs to budget (defense-in-depth)
    // row-security-ignore: Called after route-level authorization verifies budget access
    return await this.sqlClient`
      SELECT th.hash, th.processed_date, th.created_at
      FROM transaction_hashes th
      ${budgetId
        ? this.sqlClient`INNER JOIN items i ON i.id = th.item_id AND i.budget_id = ${budgetId}`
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
    const [
      allSchedules,
      allTransactionHashes,
      allCategories,
      allAccounts,
    ] = await Promise.all([
      // Schedules for all items
      // row-security-ignore: schedules is child of items; itemIds from budget-scoped parent data
      this.sqlClient<
        Array<DbSchedule & { item_id: string }>
      >`SELECT * FROM schedules WHERE item_id = ANY(${itemIds}::uuid[]) ORDER BY created_at`,

      // Transaction hashes for all items
      // row-security-ignore: transaction_hashes is child of items; itemIds from budget-scoped parent data
      this.sqlClient<
        Array<{ item_id: string; id: string; hash: string; processed_date: Date; created_at: Date }>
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
      track_actuals: item.track_actuals,
      auto_pay: item.auto_pay,
      sort_order: item.sort_order,
      created_at: item.created_at,
      updated_at: item.updated_at,
      schedules: schedulesByItem.get(item.id) || [], // Schedules include res and del arrays
      transaction_hashes: hashesByItem.get(item.id) || [],
      category: item.category_id ? categoriesById.get(item.category_id) || null : null,
      account: item.account_id ? accountsById.get(item.account_id) || null : null,
    }));
  }

  private async getItemWithRelationsHelper(
    itemId: string,
    budgetId?: string,
  ): Promise<DbItemWithRelations | null> {
    const item = await this.queryFindById(itemId, budgetId);
    if (!item) return null;

    // Use item.budget_id for defense-in-depth on related queries
    const itemBudgetId = budgetId || item.budget_id;

    // row-security-ignore: Called after route-level authorization verifies budget access
    const [
      schedules,
      transactionHashes,
      category,
      account,
    ] = await Promise.all([
      this.findSchedulesByItemId(itemId, itemBudgetId),
      this.findTransactionHashesByItemId(itemId, itemBudgetId),
      item.category_id
        // row-security-ignore: category_id from budget-scoped item; budget_id filter provides defense-in-depth
        ? this.sqlClient<
            DbCategory[]
          >`SELECT * FROM categories WHERE id = ${item.category_id} AND budget_id = ${itemBudgetId}`.then(
            (rows) => rows[0] || null,
          )
        : Promise.resolve(null),
      item.account_id
        // row-security-ignore: account_id from budget-scoped item; budget_id filter provides defense-in-depth
        ? this.sqlClient<
            DbAccount[]
          >`SELECT * FROM accounts WHERE id = ${item.account_id} AND budget_id = ${itemBudgetId}`.then(
            (rows) => rows[0] || null,
          )
        : Promise.resolve(null),
    ]);

    return {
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
      // Transfers cannot have transaction tracking - ignore trk if category is transfer
      trk: item.category?.type === 'T' ? false : item.track_actuals,
      // NOTE: del and res are now on each schedule in sch[], not on item
      txHsh: txHsh.length > 0 ? txHsh : undefined,
      sch: schedules,
      upd: item.updated_at.toISOString(),
    } as Item;

    return result;
  }

  // ============================================================================
  // RAW DATA METHODS (for AtomicOperations service - returns DB format, not frontend format)
  // ============================================================================

  /**
   * Find items by IDs with full details (account, category) in raw DB format
   * Used by AtomicOperations.bulkResolveTransactions for items without change records
   */
  async findByIdsWithFullDetailsRaw(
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

    // row-security-ignore: Called after route-level authorization verifies budget access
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
      LEFT JOIN accounts a ON i.account_id = a.id
      LEFT JOIN categories cat ON i.category_id = cat.id
      WHERE i.id = ANY(${itemIds}::uuid[])
        AND i.budget_id = ${budgetId}
    `;
  }

  /**
   * Get list of user IDs that have access to a budget (for event distribution)
   */
  private async getSharedUserIds(budgetId: string): Promise<string[]> {
    // row-security-ignore: Called after route-level authorization verifies budget access
    const shares = await this.sqlClient<Array<{ firebase_uid: string }>>`
      SELECT DISTINCT u.firebase_uid
      FROM budget_access ba
      INNER JOIN users u ON u.id = ba.shared_with_user_id
      WHERE ba.budget_id = ${budgetId}::uuid
        AND ba.shared_with_user_id IS NOT NULL
        AND ba.accepted_at IS NOT NULL
        AND (ba.expires_at IS NULL OR ba.expires_at > NOW())
    `;

    return shares.map((s) => s.firebase_uid);
  }

  // ============================================================================
  // BULK RESTORE METHODS (for AtomicOperations service - no SSE events)
  // ============================================================================

  /**
   * Bulk create items for restore operations
   * Does not emit SSE events - caller handles event publishing
   * Note: Positions (res/del) are stored per-schedule in the schedules JSON
   */
  async bulkCreate(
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

    // row-security-ignore: INSERT with explicit budget_id parameter (verified at route level)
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
    `;
  }

  /**
   * Find schedule amounts for multiple items
   * Returns the first schedule amount for each item (used for tracking item resolution)
   */
  async findScheduleAmountsByItemIds(
    itemIds: string[],
  ): Promise<Map<string, number>> {
    if (itemIds.length === 0) return new Map();

    // row-security-ignore: Called after route-level authorization verifies budget access
    const schedules = await this.sqlClient<
      Array<{ item_id: string; amount: string }>
    >`
      SELECT DISTINCT ON (item_id)
        item_id,
        amount
      FROM schedules
      WHERE item_id = ANY(${itemIds}::uuid[])
      ORDER BY item_id, created_at ASC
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
