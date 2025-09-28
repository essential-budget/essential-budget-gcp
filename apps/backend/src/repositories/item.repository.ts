import { itemQueries, scheduleQueries, itemPositionQueries, getItemWithRelations } from '../db/query-helpers';
import { Item } from '@my-eb-app/shared/types/budget-tracker';

// Type alias for item data without runtime fields
type FrontendItemData = Omit<Item, 'id' | 'bgt' | 'category' | 'account'>;

/**
 * Item repository that transforms between database format and frontend format
 */
export class ItemRepository {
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
   * Create a new item with schedules
   */
  async create(budgetId: string, data: FrontendItemData) {
    // Extract schedules from data
    const { sch, ...itemData } = data;

    // Create the item
    const item = await itemQueries.create({
      budget_id: budgetId,
      account_id: itemData.act || '',
      category_id: itemData.cat || '', // Use empty string as default
      name: itemData.nm,
      description: itemData.des,
      bank_description: itemData.bnk,
      track_actuals: itemData.trk || false,
      auto_pay: itemData.auto || false,
      sort_order: itemData.sort || 0,
    });

    // Create schedules if provided
    if (sch && Array.isArray(sch)) {
      for (const schedule of sch) {
        await scheduleQueries.create(item.id, {
          amount: schedule.amt,
          is_repeating: schedule.rep || false,
          is_weekly: Boolean(('wkly' in schedule && schedule.wkly) || schedule.weekly), // Support both wkly and weekly
          interval_every: schedule.evy,
          one_time_date: schedule.on,
          start_date: schedule.beg,
          has_end: schedule.hasEnd || false,
          end_date: schedule.end,
          monthly_dates: schedule.dts || [],
          week_days: schedule.dys || [],
        });
      }
    }

    // Return complete item in frontend format
    const itemWithRelations = await getItemWithRelations(item.id);
    return this.transformToFrontend(itemWithRelations);
  }

  /**
   * Update an item
   */
  async update(itemId: string, data: Partial<FrontendItemData>) {
    const updateData: Record<string, unknown> = {};

    // Map frontend fields to database fields
    if (data.nm !== undefined) updateData.name = data.nm;
    if (data.des !== undefined) updateData.description = data.des;
    if (data.bnk !== undefined) updateData.bank_description = data.bnk;
    if (data.trk !== undefined) updateData.track_actuals = data.trk;
    if (data.auto !== undefined) updateData.auto_pay = data.auto;
    if (data.sort !== undefined) updateData.sort_order = data.sort;

    const updated = await itemQueries.update(itemId, updateData);
    if (!updated) return null;

    const itemWithRelations = await getItemWithRelations(itemId);
    return this.transformToFrontend(itemWithRelations);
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
  async addTransactionHash(_itemId: string, _hash: string, _date: Date) {
    // This would need to be implemented in query-helpers
    // For now, using direct SQL would be needed
    // await itemQueries.addTransactionHash(itemId, hash, date);
  }

  /**
   * Delete an item
   */
  async delete(itemId: string) {
    await itemQueries.delete(itemId);
  }

  /**
   * Transform database item to frontend format
   */
  private transformToFrontend(item: Record<string, unknown> | null) {
    if (!item) return null;

    // Transform schedules
    const schedules = ((item.schedules as Array<Record<string, unknown>>) || []).map(schedule => ({
      amt: schedule.amount,
      rep: schedule.is_repeating,
      weekly: schedule.is_weekly,
      evy: schedule.interval_every,
      on: schedule.one_time_date,
      dts: schedule.monthly_dates || [],
      beg: schedule.start_date,
      hasEnd: schedule.has_end,
      end: schedule.end_date,
      dys: schedule.week_days || [],
    }));

    // Transform transaction hashes to frontend format
    // Frontend expects: { h: hash, t: timestamp }
    const txHsh = ((item.transaction_hashes as Array<Record<string, unknown>>) || []).map(hash => ({
      h: hash.hash,
      t: hash.processed_date, // Use 't' for timestamp, not 'd'
    }));

    return {
      id: item.id,
      bgt: item.budget_id,
      nm: item.name,
      des: item.description,
      act: item.account_id,
      cat: item.category_id,
      auto: item.auto_pay,
      sort: item.sort_order,
      bnk: item.bank_description,
      trk: item.track_actuals,
      del: item.deleted_positions || [],
      res: item.resolved_positions || [],
      txHsh: txHsh.length > 0 ? txHsh : undefined,
      sch: schedules,
    };
  }
}

export const itemRepository = new ItemRepository();