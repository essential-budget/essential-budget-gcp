import { itemQueries, itemPositionQueries, getItemWithRelations, type DbItemWithRelations, type DbSchedule, type DbCategory, type DbAccount } from '../db/query-helpers';
import { Item } from '@my-eb-app/shared/types/budget-tracker';
import { BaseRepository, RepositoryOptions } from './base.repository';
import { createItemEvent, createBulkEvent } from '../types/events';

// Type alias for item data without runtime fields
type FrontendItemData = Omit<Item, 'id' | 'bgt' | 'category' | 'account'>;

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
    const itemWithRelations = await getItemWithRelations(itemId);
    if (!itemWithRelations) return null;

    // Transform to frontend format
    return this.transformToFrontend(itemWithRelations);
  }

  /**
   * Find items by budget ID and return in frontend format
   */
  async findByBudgetId(budgetId: string) {
    const items = await itemQueries.findByBudgetId(budgetId);

    // Get all relations for each item
    const itemsWithRelations = await Promise.all(
      items.map(item => getItemWithRelations(item.id))
    );

    // Transform to frontend format
    return itemsWithRelations
      .filter(item => item !== null)
      .map(item => this.transformToFrontend(item));
  }

  /**
   * Find items by account ID and return in frontend format
   */
  async findByAccountId(budgetId: string, accountId: string) {
    const items = await itemQueries.findByAccountId(budgetId, accountId);

    // Get all relations for each item
    const itemsWithRelations = await Promise.all(
      items.map(item => getItemWithRelations(item.id))
    );

    // Transform to frontend format
    return itemsWithRelations
      .filter(item => item !== null)
      .map(item => this.transformToFrontend(item));
  }

  /**
   * Find items by category ID and return in frontend format
   */
  async findByCategoryId(budgetId: string, categoryId: string) {
    const items = await itemQueries.findByCategoryId(budgetId, categoryId);

    // Get all relations for each item
    const itemsWithRelations = await Promise.all(
      items.map(item => getItemWithRelations(item.id))
    );

    // Transform to frontend format
    return itemsWithRelations
      .filter(item => item !== null)
      .map(item => this.transformToFrontend(item));
  }

  /**
   * Create a new item with schedules
   */
  async create(userId: string, budgetId: string, data: FrontendItemData) {
    return this.executeInTransaction(async () => {
      // Extract schedules from data
      const { sch, ...itemData } = data;

      // Create the item using this.sqlClient to respect transactions
      const [item] = await this.sqlClient`
        INSERT INTO items (
          budget_id, account_id, category_id, name, description,
          bank_description, track_actuals, auto_pay, sort_order
        ) VALUES (
          ${budgetId}, ${itemData.act || ''}, ${itemData.cat || ''},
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
          const [createdSchedule] = await this.sqlClient`
            INSERT INTO schedules (
              item_id, amount, is_repeating, is_weekly, interval_every,
              one_time_date, start_date, has_end, end_date
            ) VALUES (
              ${item.id}, ${schedule.amt}, ${schedule.rep || false},
              ${Boolean(('wkly' in schedule && schedule.wkly) || schedule.weekly)}, ${schedule.evy || null},
              ${schedule.on || null}, ${schedule.beg || null},
              ${schedule.hasEnd || false}, ${schedule.end || null}
            )
            RETURNING *
          `;

          // Insert monthly dates if provided
          const monthlyDates = schedule.dts || [];
          const monthlyDatesResult: number[] = [];
          for (const dayOfMonth of monthlyDates) {
            await this.sqlClient`
              INSERT INTO schedule_monthly_dates (schedule_id, day_of_month)
              VALUES (${createdSchedule.id}, ${dayOfMonth})
            `;
            monthlyDatesResult.push(dayOfMonth);
          }

          // Insert week days if provided
          const weekDays = schedule.dys || [];
          const weekDaysResult: number[] = [];
          for (const dayOfWeek of weekDays) {
            await this.sqlClient`
              INSERT INTO schedule_weekdays (schedule_id, day_of_week)
              VALUES (${createdSchedule.id}, ${dayOfWeek})
            `;
            weekDaysResult.push(dayOfWeek);
          }

          // Build schedule object with monthly_dates and week_days
          createdSchedules.push({
            ...createdSchedule,
            monthly_dates: monthlyDatesResult,
            week_days: weekDaysResult,
          } as DbSchedule);
        }
      }

      // Fetch category and account within the transaction
      const [category, account] = await Promise.all([
        item.category_id ? this.sqlClient<DbCategory[]>`SELECT * FROM categories WHERE id = ${item.category_id}`.then(rows => rows[0] || null) : Promise.resolve(null),
        item.account_id ? this.sqlClient<DbAccount[]>`SELECT * FROM accounts WHERE id = ${item.account_id}`.then(rows => rows[0] || null) : Promise.resolve(null)
      ]);

      // Build item with relations object directly from created data (transaction-safe)
      const itemWithRelations: DbItemWithRelations = {
        id: item.id,
        budget_id: item.budget_id,
        account_id: item.account_id,
        category_id: item.category_id,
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

      // Transform to frontend format
      const frontendItem = this.transformToFrontend(itemWithRelations);

      // Get shared users for SSE event distribution
      const sharedUsers = await this.getSharedUserIds(budgetId);

      // Publish event (will be queued in transaction)
      // MUST use Firebase UID for SSE routing (SSE connections are keyed by Firebase UID)
      if (!this.firebaseUid) {
        throw new Error(`[ITEM CREATE] Missing firebaseUid! Cannot route SSE events. PostgreSQL ID (${userId}) won't work.`);
      }
      await this.publishEvent(createItemEvent('create', this.firebaseUid, budgetId, item.id, frontendItem as Item, this.correlationId, sharedUsers));

      return frontendItem;
    });
  }

  /**
   * Update an item
   */
  async update(userId: string, itemId: string, data: Partial<FrontendItemData>) {
    const updateData: Record<string, unknown> = {};

    // Map frontend fields to database fields
    if (data.nm !== undefined) updateData.name = data.nm;
    if (data.des !== undefined) updateData.description = data.des;
    if (data.bnk !== undefined) updateData.bank_description = data.bnk;
    if (data.trk !== undefined) updateData.track_actuals = data.trk;
    if (data.auto !== undefined) updateData.auto_pay = data.auto;
    if (data.sort !== undefined) updateData.sort_order = data.sort;

    if (Object.keys(updateData).length === 0) {
      return this.findById(itemId);
    }

    return this.executeInTransaction(async () => {
      const { sql } = await import('../db/config');

      const [updated] = await this.sqlClient`
        UPDATE items
        SET ${sql(updateData)}, updated_at = NOW()
        WHERE id = ${itemId}
        RETURNING *
      `;

      if (!updated) return null;

      // Fetch item with all relations using this.sqlClient within transaction
      const itemWithRelations = await getItemWithRelations(itemId);
      const frontendItem = this.transformToFrontend(itemWithRelations);

      // Get shared users for SSE event distribution
      const sharedUsers = await this.getSharedUserIds(updated.budget_id);

      // Publish event (will be queued in transaction)
      // MUST use Firebase UID for SSE routing (SSE connections are keyed by Firebase UID)
      if (!this.firebaseUid) {
        throw new Error(`[ITEM UPDATE] Missing firebaseUid! Cannot route SSE events. PostgreSQL ID (${userId}) won't work.`);
      }
      await this.publishEvent(createItemEvent('update', this.firebaseUid, updated.budget_id, itemId, frontendItem as Item, this.correlationId, sharedUsers));

      return frontendItem;
    });
  }

  /**
   * Add a deleted position to an item
   */
  async addDeletedPosition(itemId: string, position: number) {
    await itemPositionQueries.addDeletedPosition(itemId, position);
  }

  /**
   * Add a resolved position to an item
   */
  async addResolvedPosition(itemId: string, position: number) {
    await itemPositionQueries.addResolvedPosition(itemId, position);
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
   * Add transaction hash for duplicate detection
   */
  async addTransactionHash(itemId: string, hash: string, date: Date) {
    // Insert transaction hash for duplicate detection
    // Using UPSERT to handle duplicates gracefully
    await this.sqlClient`
      INSERT INTO transaction_hashes (item_id, hash, processed_date)
      VALUES (${itemId}, ${hash}, ${date})
      ON CONFLICT (item_id, hash) DO NOTHING
    `;
  }

  /**
   * Reorder items within a budget
   */
  async reorderItems(budgetId: string, itemOrders: Array<{ id: string; sort: number }>) {
    // Update sort order for multiple items in a transaction
    const promises = itemOrders.map(({ id, sort }) =>
      itemQueries.update(id, { sort_order: sort })
    );
    const results = await Promise.all(promises);
    // Count only successful updates (non-null results)
    const updatedCount = results.filter(result => result !== null).length;

    // Publish bulk event
    if (updatedCount > 0) {
      await this.publishEvent(createBulkEvent(
        'item',
        'reorder',
        budgetId,
        itemOrders.map(o => o.id),
        { itemOrders },
        '',  // userId not available in this context
        this.correlationId || undefined
      ));
    }

    return updatedCount;
  }

  /**
   * Bulk update account references
   */
  async updateAccountReferences(budgetId: string, oldAccountId: string, newAccountId?: string) {
    // Find all items with the old account ID
    const items = await itemQueries.findByAccountId(budgetId, oldAccountId);

    // Update each item with the new account ID (or empty string if removing)
    const promises = items.map(item =>
      itemQueries.update(item.id, { account_id: newAccountId || '' })
    );
    const results = await Promise.all(promises);

    // Count only successful updates (non-null results)
    const updatedCount = results.filter(result => result !== null).length;

    // Publish bulk event
    if (updatedCount > 0) {
      await this.publishEvent(createBulkEvent(
        'item',
        'updateAccountReferences',
        budgetId,
        items.map(i => i.id),
        { oldAccountId, newAccountId },
        '',  // userId not available in this context
        this.correlationId || undefined
      ));
    }

    return updatedCount;
  }

  /**
   * Bulk update category references
   */
  async updateCategoryReferences(budgetId: string, oldCategoryId: string, newCategoryId?: string) {
    // Find all items with the old category ID
    const items = await itemQueries.findByCategoryId(budgetId, oldCategoryId);

    // Update each item with the new category ID (or empty string if removing)
    const promises = items.map(item =>
      itemQueries.update(item.id, { category_id: newCategoryId || '' })
    );
    const results = await Promise.all(promises);

    // Count only successful updates (non-null results)
    const updatedCount = results.filter(result => result !== null).length;

    // Publish bulk event
    if (updatedCount > 0) {
      await this.publishEvent(createBulkEvent(
        'item',
        'updateCategoryReferences',
        budgetId,
        items.map(i => i.id),
        { oldCategoryId, newCategoryId },
        '',  // userId not available in this context
        this.correlationId || undefined
      ));
    }

    return updatedCount;
  }

  /**
   * Delete an item
   */
  async delete(userId: string, itemId: string) {
    // Get item to know budget ID before deletion
    const [item] = await this.sqlClient`
      SELECT budget_id FROM items WHERE id = ${itemId}
    `;
    if (!item) return;

    await this.executeInTransaction(async () => {
      // Delete the item (CASCADE will handle schedules, monthly_dates, weekdays, etc.)
      await this.sqlClient`
        DELETE FROM items WHERE id = ${itemId}
      `;

      this.emit('item:deleted', { itemId });

      // Get shared users for SSE event distribution
      const sharedUsers = await this.getSharedUserIds(item.budget_id);

      // Publish event (will be queued in transaction)
      // MUST use Firebase UID for SSE routing (SSE connections are keyed by Firebase UID)
      if (!this.firebaseUid) {
        throw new Error(`[ITEM DELETE] Missing firebaseUid! Cannot route SSE events. PostgreSQL ID (${userId}) won't work.`);
      }
      await this.publishEvent(createItemEvent('delete', this.firebaseUid, item.budget_id, itemId, {} as Item, this.correlationId, sharedUsers));
    });
  }

  /**
   * Transform database item to frontend format
   */
  private transformToFrontend(item: DbItemWithRelations | null): Item | null {
    if (!item) return null;

    // Transform schedules
    const schedules = item.schedules.map(schedule => ({
      amt: schedule.amount,
      rep: schedule.is_repeating,
      weekly: schedule.is_weekly,
      evy: schedule.interval_every,
      on: schedule.one_time_date ? this.normalizeDateToNoonUTC(schedule.one_time_date) : undefined,
      dts: schedule.monthly_dates || [],
      beg: schedule.start_date ? this.normalizeDateToNoonUTC(schedule.start_date) : undefined,
      hasEnd: schedule.has_end,
      end: schedule.end_date ? this.normalizeDateToNoonUTC(schedule.end_date) : undefined,
      dys: schedule.week_days || [],
    }));

    // Transform transaction hashes to frontend format
    // Frontend expects: { h: hash, t: timestamp }
    const txHsh = item.transaction_hashes.map(hash => ({
      h: hash.hash,
      t: this.normalizeDateToNoonUTC(hash.processed_date), // Use 't' for timestamp, not 'd'
    }));

    // Transform category and account to frontend format
    const category = item.category ? {
      id: item.category.id,
      bgt: item.category.budget_id,
      nm: item.category.name,
      icn: item.category.icon_name,
      clr: item.category.foreground_color,
      bg: item.category.background_color,
      typ: item.category.type,
      sort: Number(item.category.sort_order),
    } : undefined;

    const account = item.account ? {
      id: item.account.id,
      bgt: item.account.budget_id,
      nm: item.account.name,
      des: item.account.description,
      bal: item.account.balance,
      icn: item.account.icon_name,
      clr: item.account.foreground_color,
      bg: item.account.background_color,
      sort: Number(item.account.sort_order),
    } : undefined;

    return {
      id: item.id,
      bgt: item.budget_id,
      nm: item.name,
      des: item.description,
      act: item.account_id,
      cat: item.category_id,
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
    } as Item;
  }

  /**
   * Get list of user IDs that have access to a budget (for event distribution)
   */
  private async getSharedUserIds(budgetId: string): Promise<string[]> {
    const shares = await this.sqlClient<Array<{ shared_with_user_id: string }>>`
      SELECT DISTINCT shared_with_user_id
      FROM budget_shares
      WHERE budget_id = ${budgetId}::uuid
        AND shared_with_user_id IS NOT NULL
        AND accepted_at IS NOT NULL
        AND (expires_at IS NULL OR expires_at > NOW())
    `;

    return shares.map(s => s.shared_with_user_id);
  }
}

export const itemRepository = new ItemRepository();

// Factory function to create repository with options
export function createItemRepository(options?: RepositoryOptions): ItemRepository {
  return new ItemRepository(options);
}