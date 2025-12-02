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
  foreground_color?: string | null;
  background_color?: string | null;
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
  foreground_color?: string | null;
  background_color?: string | null;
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
  schedules: DbSchedule[];
  deleted_positions: number[];
  resolved_positions: number[];
  transaction_hashes: DbTransactionHash[];
  category: DbCategory | null;
  account: DbAccount | null;
}

/**
 * Item repository that transforms between database format and frontend format
 */
export class ItemRepository extends BaseRepository<Item> {
  constructor(options?: RepositoryOptions) {
    super(options);
  }
  /**
   * Find item by ID and return in frontend format
   */
  async findById(itemId: string) {
    const itemWithRelations = await this.getItemWithRelationsHelper(itemId);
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
              one_time_date, start_date, has_end, end_date
            ) VALUES (
              ${item.id}, ${schedule.amt}, ${schedule.rep || false},
              ${Boolean(
                ('wkly' in schedule && schedule.wkly) || schedule.weekly,
              )}, ${schedule.evy || null},
              ${schedule.on || null}, ${schedule.beg || null},
              ${schedule.hasEnd || false}, ${schedule.end || null}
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

      // Fetch category and account within the transaction
      const [category, account] = await Promise.all([
        item.category_id
          ? this.sqlClient<
              DbCategory[]
            >`SELECT * FROM categories WHERE id = ${item.category_id}`.then(
              (rows) => rows[0] || null,
            )
          : Promise.resolve(null),
        item.account_id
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
        schedules: createdSchedules,
        deleted_positions: [],
        resolved_positions: [],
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
      // Get item's budget_id for security verification
      const [existingItem] = await this.sqlClient<Array<{ budget_id: string }>>`
        SELECT budget_id FROM items WHERE id = ${itemId}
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
        const changesToDelete = await this.sqlClient<Array<{ id: string }>>`
          SELECT id FROM item_event_changes
          WHERE item_id = ${itemId} AND budget_id = ${budgetId}
        `;
        
        // row-security-ignore: transactions constrained by verified item_id
        // Only delete active transactions - archived ones are linked to history records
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

        // Delete existing schedules (CASCADE will delete monthly_dates and weekdays)
        // row-security-ignore: schedules constrained by verified item_id
        await this.sqlClient`
          DELETE FROM schedules WHERE item_id = ${itemId}
        `;

        // Create new schedules (same logic as create method)
        for (const schedule of data.sch) {
          // row-security-ignore: INSERT with verified item_id
          const [createdSchedule] = await this.sqlClient`
            INSERT INTO schedules (
              item_id, amount, is_repeating, is_weekly, interval_every,
              one_time_date, start_date, has_end, end_date
            ) VALUES (
              ${itemId}, ${schedule.amt}, ${schedule.rep || false},
              ${Boolean(
                ('wkly' in schedule && schedule.wkly) || schedule.weekly,
              )}, ${schedule.evy || null},
              ${schedule.on || null}, ${schedule.beg || null},
              ${schedule.hasEnd || false}, ${schedule.end || null}
            )
            RETURNING *
          `;

          // Insert monthly dates (bulk insert for performance)
          const monthlyDates = schedule.dts || [];
          if (monthlyDates.length > 0) {
            // row-security-ignore: INSERT with schedule_id from verified schedule
            await this.sqlClient`
              INSERT INTO schedule_monthly_dates (schedule_id, day_of_month)
              SELECT ${createdSchedule.id}::uuid, unnest(${monthlyDates}::int[])
            `;
          }

          // Insert week days (bulk insert for performance)
          const weekDays = schedule.dys || [];
          if (weekDays.length > 0) {
            await this.sqlClient`
              INSERT INTO schedule_weekdays (schedule_id, day_of_week)
              SELECT ${createdSchedule.id}::uuid, unnest(${weekDays}::int[])
            `;
          }
        }
      }

      // Update resolved positions if provided (supports Fresh Start vs Preserve Sequence)
      // Uses bulk operations for scalability (5M MAU)
      if (data.res !== undefined) {
        console.log(
          `[Item Update] Updating resolved positions for item ${itemId}:`,
          data.res,
        );

        if (data.res.length === 0) {
          // Fresh Start: Delete all positions
          await this.sqlClient`
            DELETE FROM item_resolved_positions WHERE item_id = ${itemId}
          `;
        } else {
          // Preserve Sequence: Sync to new array (bulk operations)
          // Delete positions NOT in the new array
          await this.sqlClient`
            DELETE FROM item_resolved_positions
            WHERE item_id = ${itemId}
              AND position != ALL(${data.res}::int[])
          `;

          // Bulk insert new positions (ON CONFLICT ignores existing)
          await this.sqlClient`
            INSERT INTO item_resolved_positions (item_id, position)
            SELECT ${itemId}, unnest(${data.res}::int[])
            ON CONFLICT (item_id, position) DO NOTHING
          `;
        }
      }

      // Update deleted positions if provided (supports Fresh Start vs Preserve Sequence)
      // Uses bulk operations for scalability (5M MAU)
      if (data.del !== undefined) {
        console.log(
          `[Item Update] Updating deleted positions for item ${itemId}:`,
          data.del,
        );

        if (data.del.length === 0) {
          // Fresh Start: Delete all positions
          // row-security-ignore: item_deleted_positions constrained by verified item_id
          await this.sqlClient`
            DELETE FROM item_deleted_positions WHERE item_id = ${itemId}
          `;
        } else {
          // Preserve Sequence: Sync to new array (bulk operations)
          // Delete positions NOT in the new array
          // row-security-ignore: item_deleted_positions constrained by verified item_id
          await this.sqlClient`
            DELETE FROM item_deleted_positions
            WHERE item_id = ${itemId}
              AND position != ALL(${data.del}::int[])
          `;

          // Bulk insert new positions (ON CONFLICT ignores existing)
          // row-security-ignore: INSERT with verified item_id
          await this.sqlClient`
            INSERT INTO item_deleted_positions (item_id, position)
            SELECT ${itemId}, unnest(${data.del}::int[])
            ON CONFLICT (item_id, position) DO NOTHING
          `;
        }
      }

      // Fetch item with all relations using this.sqlClient within transaction
      const itemWithRelations = await this.getItemWithRelationsHelper(itemId);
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
   * Add a deleted position to an item
   */
  async addDeletedPosition(itemId: string, position: number) {
    await this.addDeletedPositionQuery(itemId, position);
  }

  /**
   * Add a resolved position to an item
   */
  async addResolvedPosition(itemId: string, position: number) {
    await this.addResolvedPositionQuery(itemId, position);
  }

  /**
   * Mark item position as resolved
   */
  async markResolved(itemId: string, position: number) {
    await this.addResolvedPosition(itemId, position);
  }

  /**
   * Mark item position as deleted
   */
  async markDeleted(itemId: string, position: number) {
    await this.addDeletedPosition(itemId, position);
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
    const accountUpdated = await this.sqlClient<Array<{ id: string }>>`
      UPDATE items
      SET account_id = ${newAccountId || null}, updated_at = NOW()
      WHERE budget_id = ${budgetId} AND account_id = ${oldAccountId}
      RETURNING id
    `;

    // Bulk update items where this account is the transfer destination in a SINGLE query
    const transferUpdated = await this.sqlClient<Array<{ id: string }>>`
      UPDATE items
      SET transfer_to_account_id = ${newAccountId || null}, updated_at = NOW()
      WHERE budget_id = ${budgetId} AND transfer_to_account_id = ${oldAccountId}
      RETURNING id
    `;

    const totalUpdatedCount = accountUpdated.length + transferUpdated.length;

    // Fetch updated items with full relations using batched queries and send bulk event
    if (totalUpdatedCount > 0 && this.firebaseUid) {
      const allItemIds = [
        ...accountUpdated.map((i) => i.id),
        ...transferUpdated.map((i) => i.id),
      ];

      // Fetch raw items that were updated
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
    const itemsToDelete = await this.sqlClient<Array<{ id: string }>>`
      SELECT id FROM items
      WHERE budget_id = ${budgetId} AND (account_id = ${accountId} OR transfer_to_account_id = ${accountId})
    `;

    if (itemsToDelete.length === 0) {
      return 0;
    }

    const itemIds = itemsToDelete.map((item) => item.id);

    // Delete all items in a single query (CASCADE will handle schedules, monthly_dates, etc.)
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
    const itemsToDelete = await this.sqlClient<Array<{ id: string }>>`
      SELECT id FROM items
      WHERE budget_id = ${budgetId} AND category_id = ${categoryId}
    `;

    if (itemsToDelete.length === 0) {
      return 0;
    }

    const itemIds = itemsToDelete.map((item) => item.id);

    // Delete all items in a single query (CASCADE will handle schedules, monthly_dates, etc.)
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
    // Get item to know budget ID and verify it belongs to the specified budget
    const [item] = await this.sqlClient`
      SELECT budget_id FROM items WHERE id = ${itemId} AND budget_id = ${budgetId}
    `;
    if (!item) return;

    await this.executeInTransaction(async () => {
      // Delete the item (CASCADE will handle schedules, monthly_dates, weekdays, etc.)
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
  private async queryFindById(id: string) {
    // row-security-ignore: Private helper - id verified at route level via requireBudgetAccess
    const result = await this.sqlClient`
      SELECT * FROM items WHERE id = ${id}
    `;
    return result[0] || null;
  }

  private async queryFindByBudgetId(budgetId: string): Promise<DbItem[]> {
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
    return await this.sqlClient<DbItem[]>`
      SELECT * FROM items
      WHERE budget_id = ${budgetId} AND account_id = ${accountId}
      ORDER BY sort_order, name
    `;
  }

  private async queryFindByCategoryId(
    budgetId: string,
    categoryId: string,
  ): Promise<DbItem[]> {
    return await this.sqlClient<DbItem[]>`
      SELECT * FROM items
      WHERE budget_id = ${budgetId} AND category_id = ${categoryId}
      ORDER BY sort_order, name
    `;
  }

  private async queryUpdate(
    id: string,
    data: Partial<{
      name: string;
      description: string;
      bank_description: string;
      track_actuals: boolean;
      auto_pay: boolean;
      sort_order: number;
      account_id: string;
      category_id: string;
      transfer_to_account_id: string | null;
    }>,
  ) {
    const setClauses: string[] = [];
    const values: Array<string | number | boolean | null> = [id];
    let paramIndex = 2;

    Object.entries(data).forEach(([key, value]) => {
      if (value !== undefined) {
        setClauses.push(`${key} = $${paramIndex++}`);
        values.push(value);
      }
    });

    if (setClauses.length === 0) return null;

    setClauses.push('updated_at = NOW()');

    const queryText = `
      UPDATE items
      SET ${setClauses.join(', ')}
      WHERE id = $1
      RETURNING *
    `;

    const { sql } = await import('../db/config');
    // sql-injection-ignore: queryText uses $1, $2 placeholders built above; values properly parameterized
    const result = await sql.unsafe(queryText, values);
    return result[0] || null;
  }

  private async getDeletedPositions(itemId: string) {
    // row-security-ignore: Private helper - item_id verified at route level
    const result = await this.sqlClient`
      SELECT position FROM item_deleted_positions
      WHERE item_id = ${itemId}
      ORDER BY position
    `;
    return result.map((r) => (r as { position: number }).position);
  }

  private async getResolvedPositions(itemId: string) {
    // row-security-ignore: Private helper - item_id verified at route level
    const result = await this.sqlClient`
      SELECT position FROM item_resolved_positions
      WHERE item_id = ${itemId}
      ORDER BY position
    `;
    return result.map((r) => (r as { position: number }).position);
  }

  private async addDeletedPositionQuery(itemId: string, position: number) {
    // row-security-ignore: INSERT with verified item_id
    await this.sqlClient`
      INSERT INTO item_deleted_positions (item_id, position)
      VALUES (${itemId}, ${position})
      ON CONFLICT DO NOTHING
    `;
  }

  private async addResolvedPositionQuery(itemId: string, position: number) {
    await this.sqlClient`
      INSERT INTO item_resolved_positions (item_id, position)
      VALUES (${itemId}, ${position})
      ON CONFLICT DO NOTHING
    `;
  }

  private async findSchedulesByItemId(itemId: string) {
    // row-security-ignore: Private helper - item_id verified at route level
    const schedules = await this.sqlClient<
      Array<{ id: string; item_id: string } & Record<string, unknown>>
    >`
      SELECT * FROM schedules
      WHERE item_id = ${itemId}
      ORDER BY created_at
    `;

    if (schedules.length === 0) return schedules;

    // Batch fetch all monthly dates and week days (3 queries total vs 1 + 2N)
    const scheduleIds = schedules.map((s) => s.id);

    const [allMonthlyDates, allWeekDays] = await Promise.all([
      this.sqlClient<Array<{ schedule_id: string; day_of_month: number }>>`
        SELECT schedule_id, day_of_month FROM schedule_monthly_dates
        WHERE schedule_id = ANY(${scheduleIds}::uuid[])
        ORDER BY day_of_month
      `,
      this.sqlClient<Array<{ schedule_id: string; day_of_week: number }>>`
        SELECT schedule_id, day_of_week FROM schedule_weekdays
        WHERE schedule_id = ANY(${scheduleIds}::uuid[])
        ORDER BY day_of_week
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

    // Attach dates to schedules
    for (const schedule of schedules) {
      schedule.monthly_dates = monthlyDatesBySchedule.get(schedule.id) || [];
      schedule.week_days = weekDaysBySchedule.get(schedule.id) || [];
    }

    return schedules;
  }

  private async findTransactionHashesByItemId(itemId: string) {
    // row-security-ignore: Private helper - item_id verified at route level
    return await this.sqlClient`
      SELECT hash, processed_date, created_at
      FROM transaction_hashes
      WHERE item_id = ${itemId}
      ORDER BY created_at DESC
    `;
  }

  /**
   * Fetch multiple items with all relations using batched queries.
   * Reduces N+1 queries to a constant number of queries (8 total).
   * Use this for bulk retrieval operations.
   */
  private async getMultipleItemsWithRelationsBatched(
    items: DbItem[],
  ): Promise<DbItemWithRelations[]> {
    if (items.length === 0) return [];

    const itemIds = items.map((item) => item.id);

    // Batch fetch all relations in parallel (7 queries total, regardless of item count)
    const [
      allSchedules,
      allMonthlyDates,
      allWeekDays,
      allDeletedPositions,
      allResolvedPositions,
      allTransactionHashes,
      allCategories,
      allAccounts,
    ] = await Promise.all([
      // Schedules for all items
      this.sqlClient<
        Array<DbSchedule & { item_id: string }>
      >`SELECT * FROM schedules WHERE item_id = ANY(${itemIds}::uuid[]) ORDER BY created_at`,

      // Monthly dates for all schedules (we'll filter by schedule_id after)
      this.sqlClient<
        Array<{ schedule_id: string; day_of_month: number }>
      >`SELECT smd.schedule_id, smd.day_of_month
        FROM schedule_monthly_dates smd
        INNER JOIN schedules s ON s.id = smd.schedule_id
        WHERE s.item_id = ANY(${itemIds}::uuid[])
        ORDER BY smd.day_of_month`,

      // Week days for all schedules
      this.sqlClient<
        Array<{ schedule_id: string; day_of_week: number }>
      >`SELECT sw.schedule_id, sw.day_of_week
        FROM schedule_weekdays sw
        INNER JOIN schedules s ON s.id = sw.schedule_id
        WHERE s.item_id = ANY(${itemIds}::uuid[])
        ORDER BY sw.day_of_week`,

      // Deleted positions for all items
      this.sqlClient<
        Array<{ item_id: string; position: number }>
      >`SELECT item_id, position FROM item_deleted_positions
        WHERE item_id = ANY(${itemIds}::uuid[]) ORDER BY position`,

      // Resolved positions for all items
      this.sqlClient<
        Array<{ item_id: string; position: number }>
      >`SELECT item_id, position FROM item_resolved_positions
        WHERE item_id = ANY(${itemIds}::uuid[]) ORDER BY position`,

      // Transaction hashes for all items
      this.sqlClient<
        Array<{ item_id: string; id: string; hash: string; processed_date: Date; created_at: Date }>
      >`SELECT item_id, id, hash, processed_date, created_at
        FROM transaction_hashes
        WHERE item_id = ANY(${itemIds}::uuid[]) ORDER BY created_at DESC`,

      // All unique categories
      this.sqlClient<DbCategory[]>`
        SELECT DISTINCT c.* FROM categories c
        WHERE c.id = ANY(${items.map((i) => i.category_id).filter(Boolean)}::uuid[])`,

      // All unique accounts
      this.sqlClient<DbAccount[]>`
        SELECT DISTINCT a.* FROM accounts a
        WHERE a.id = ANY(${items.map((i) => i.account_id).filter(Boolean)}::uuid[])`,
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

    // Attach monthly_dates and week_days to schedules
    const schedulesWithDates = allSchedules.map((schedule) => ({
      ...schedule,
      monthly_dates: monthlyDatesBySchedule.get(schedule.id) || [],
      week_days: weekDaysBySchedule.get(schedule.id) || [],
    }));

    const schedulesByItem = new Map<string, DbSchedule[]>();
    for (const schedule of schedulesWithDates) {
      const itemId = schedule.item_id;
      const existing = schedulesByItem.get(itemId) || [];
      existing.push(schedule as DbSchedule);
      schedulesByItem.set(itemId, existing);
    }

    const deletedByItem = new Map<string, number[]>();
    for (const dp of allDeletedPositions) {
      const existing = deletedByItem.get(dp.item_id) || [];
      existing.push(dp.position);
      deletedByItem.set(dp.item_id, existing);
    }

    const resolvedByItem = new Map<string, number[]>();
    for (const rp of allResolvedPositions) {
      const existing = resolvedByItem.get(rp.item_id) || [];
      existing.push(rp.position);
      resolvedByItem.set(rp.item_id, existing);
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
      schedules: schedulesByItem.get(item.id) || [],
      deleted_positions: deletedByItem.get(item.id) || [],
      resolved_positions: resolvedByItem.get(item.id) || [],
      transaction_hashes: hashesByItem.get(item.id) || [],
      category: item.category_id ? categoriesById.get(item.category_id) || null : null,
      account: item.account_id ? accountsById.get(item.account_id) || null : null,
    }));
  }

  private async getItemWithRelationsHelper(
    itemId: string,
  ): Promise<DbItemWithRelations | null> {
    // row-security-ignore: Private helper - item_id verified at route level
    const item = await this.queryFindById(itemId);
    if (!item) return null;

    const [
      schedules,
      deletedPositions,
      resolvedPositions,
      transactionHashes,
      category,
      account,
    ] = await Promise.all([
      this.findSchedulesByItemId(itemId),
      this.getDeletedPositions(itemId),
      this.getResolvedPositions(itemId),
      this.findTransactionHashesByItemId(itemId),
      item.category_id
        ? this.sqlClient<
            DbCategory[]
          >`SELECT * FROM categories WHERE id = ${item.category_id}`.then(
            (rows) => rows[0] || null,
          )
        : Promise.resolve(null),
      item.account_id
        ? this.sqlClient<
            DbAccount[]
          >`SELECT * FROM accounts WHERE id = ${item.account_id}`.then(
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
      schedules: schedules as unknown as DbSchedule[],
      deleted_positions: deletedPositions,
      resolved_positions: resolvedPositions,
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

    // Transform schedules
    const schedules = item.schedules.map((schedule) => ({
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
    }));

    // Transform transaction hashes to frontend format
    // Frontend expects: { h: hash, t: timestamp }
    const txHsh = item.transaction_hashes.map((hash) => ({
      h: hash.hash,
      t: this.normalizeDateToNoonUTC(hash.processed_date), // Use 't' for timestamp, not 'd'
    }));

    // Transform category and account to frontend format
    // NOTE: No null checks needed here - we validated above
    const category = {
      id: item.category.id,
      bgt: item.category.budget_id,
      nm: item.category.name,
      icn: item.category.icon_name,
      clr: item.category.foreground_color,
      bg: item.category.background_color,
      typ: item.category.type,
      sort: Number(item.category.sort_order),
      upd: item.category.updated_at.toISOString(),
    };

    const account = {
      id: item.account.id,
      bgt: item.account.budget_id,
      nm: item.account.name,
      des: item.account.description,
      bal: item.account.balance,
      icn: item.account.icon_name,
      clr: item.account.foreground_color,
      bg: item.account.background_color,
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
      trk: item.track_actuals,
      del: item.deleted_positions || [],
      res: item.resolved_positions || [],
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
      foreground_color: string | null;
      background_color: string | null;
      icon_name: string | null;
    }>
  > {
    if (itemIds.length === 0) return [];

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
        cat.foreground_color,
        cat.background_color,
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
   */
  async bulkCreate(
    budgetId: string,
    items: Array<{
      accountId: string | null;
      categoryId: string | null;
      name: string;
      schedules: string; // JSON string
      trackingMode: boolean;
      sortOrder: number;
      resolvedPositions: number[];
    }>,
  ): Promise<void> {
    if (items.length === 0) return;

    const accountIds = items.map((i) => i.accountId);
    const categoryIds = items.map((i) => i.categoryId);
    const names = items.map((i) => i.name);
    const schedules = items.map((i) => i.schedules);
    const trackingModes = items.map((i) => i.trackingMode);
    const sortOrders = items.map((i) => i.sortOrder);
    const resolvedPositions = items.map((i) => i.resolvedPositions);

    // row-security-ignore: INSERT with explicit budget_id parameter (verified at route level)
    await this.sqlClient`
      INSERT INTO items (
        budget_id, account_id, category_id, name, schedules,
        tracking_mode, sort_order, resolved_positions
      )
      SELECT
        ${budgetId}::uuid,
        unnest(${accountIds}::uuid[]),
        unnest(${categoryIds}::uuid[]),
        unnest(${names}::text[]),
        unnest(${schedules}::jsonb[]),
        unnest(${trackingModes}::boolean[]),
        unnest(${sortOrders}::int[]),
        unnest(${resolvedPositions}::int[][])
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
