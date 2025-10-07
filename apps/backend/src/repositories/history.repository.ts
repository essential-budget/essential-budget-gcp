import { sql } from '../db/config';
import { BaseRepository, RepositoryOptions } from './base.repository';
import { HistoryItem, ItemEventStatus } from '@my-eb-app/shared/types/budget-tracker';
import { createCompositeEvent } from '../types/events';

// Backend-specific types
interface HistoryOptions {
  status?: ItemEventStatus | ItemEventStatus[];
  searchText?: string;
  startDate?: Date;
  endDate?: Date;
  limit?: number;
  offset?: number;
  lastDoc?: string; // For pagination
}

/**
 * HistoryRepository - Backend repository for history operations
 * Returns data in exact frontend format for compatibility
 */
export class HistoryRepository extends BaseRepository<HistoryItem> {
  constructor(options?: RepositoryOptions) {
    super(options);
  }
  /**
   * Load history items with search and pagination
   */
  async loadHistory(budgetId: string, options?: HistoryOptions): Promise<HistoryItem[]> {
    let query = sql`
      SELECT DISTINCT
        h.id,
        h.status as sts,
        h.date as dt,
        h.budget_id as "bgtId",
        h.item_id as "itmId",
        h.position as pos,
        h.due_date as due,
        h.name as nm,
        h.description as des,
        h.amount as amt,
        h.budgeted_amount as "bgtAmt",
        h.paid_date as pd,
        h.account_id as "actId",
        h.account_name as "actNm",
        h.category_id as "catId",
        h.category_type as "catTyp",
        h.category_name as "catNm",
        h.foreground_color as clr,
        h.background_color as bg,
        h.icon_name as icn,
        h.item_hash as "itmHash",
        h.account_hash as "actHash",
        h.category_hash as "catHash",
        h.transaction_hash as "txHsh",
        h.change_id,
        c.id as "chg_id",
        c.budget_id as "chg_budgetId",
        c.item_id as "chg_itemId",
        c.position as "chg_pos",
        c.name as "chg_nm",
        c.description as "chg_des",
        c.amount as "chg_amt",
        c.pay_on_date as "chg_payOn",
        c.paid_date as "chg_pdOn",
        c.sort_order as "chg_sort"
      FROM history h
      LEFT JOIN item_event_changes c ON h.change_id = c.id
    `;

    // Add search join if needed
    if (options?.searchText) {
      const searchTerms = options.searchText.toLowerCase().split(' ').filter(t => t.length > 0);
      query = sql`
        ${query}
        JOIN history_search_terms hst ON h.id = hst.history_id
        WHERE h.budget_id = ${budgetId}
        AND hst.search_term = ANY(${searchTerms})
      `;
    } else {
      query = sql`${query} WHERE h.budget_id = ${budgetId}`;
    }

    // Add status filter
    if (options?.status) {
      const statuses = Array.isArray(options.status) ? options.status : [options.status];
      query = sql`${query} AND h.status = ANY(${statuses})`;
    } else {
      // Default to resolved
      query = sql`${query} AND h.status = ${ItemEventStatus.Resolved}`;
    }

    // Add date filters
    if (options?.startDate) {
      query = sql`${query} AND h.date >= ${options.startDate}`;
    }
    if (options?.endDate) {
      query = sql`${query} AND h.date <= ${options.endDate}`;
    }

    // Add pagination if lastDoc provided
    if (options?.lastDoc) {
      query = sql`${query} AND h.id > ${options.lastDoc}`;
    }

    // Add order, limit, offset
    query = sql`
      ${query}
      ORDER BY h.date DESC, h.id
      LIMIT ${options?.limit || 50}
      ${options?.offset ? sql`OFFSET ${options.offset}` : sql``}
    `;

    const result = await query;

    // Get search terms for each history item
    const historyIds = result.map((h) => h.id);
    const searchTerms = historyIds.length > 0 ? await this.sqlClient`
      SELECT history_id, array_agg(search_term) as terms
      FROM history_search_terms
      WHERE history_id = ANY(${historyIds})
      GROUP BY history_id
    ` : [];

    const searchTermsMap = new Map(searchTerms.map((st) => [st.history_id, st.terms]));

    // Transform results to frontend format
    const items = result.map((h) => {
      // Extract and structure change data if present
      let chg = undefined;
      if (h.chg_id) {
        chg = {
          id: h.chg_id,
          budgetId: h.chg_budgetId,
          itemId: h.chg_itemId,
          pos: h.chg_pos,
          ...(h.chg_nm && { nm: h.chg_nm }),
          ...(h.chg_des && { des: h.chg_des }),
          ...(h.chg_amt && { amt: Number(h.chg_amt) }),
          ...(h.chg_payOn && { payOn: this.normalizeDateToNoonUTC(h.chg_payOn) }),
          ...(h.chg_pdOn && { pdOn: this.normalizeDateToNoonUTC(h.chg_pdOn) }),
          ...(h.chg_sort && { sort: h.chg_sort }),
        };
      }

      const item: HistoryItem = {
        id: h.id,
        sts: h.sts,
        dt: this.normalizeDateToNoonUTC(h.dt),
        ...(h.bgtId && { bgtId: h.bgtId }),
        itmId: h.itmId,
        pos: h.pos,
        due: this.normalizeDateToNoonUTC(h.due),
        nm: h.nm,
        ...(h.des && { des: h.des }),
        amt: Number(h.amt),
        ...(h.pd && { pd: this.normalizeDateToNoonUTC(h.pd) }),
        ...(h.bgtAmt && { bgtAmt: Number(h.bgtAmt) }),
        ...(h.actId && { actId: h.actId }),
        ...(h.actNm && { actNm: h.actNm }),
        catId: h.catId,
        catTyp: h.catTyp,
        catNm: h.catNm,
        ...(h.clr && { clr: h.clr }),
        ...(h.bg && { bg: h.bg }),
        ...(h.icn && { icn: h.icn }),
        ...(h.itmHash && { itmHash: h.itmHash }),
        ...(h.actHash && { actHash: h.actHash }),
        ...(h.catHash && { catHash: h.catHash }),
        ...(h.txHsh && { txHsh: h.txHsh }),
        ...(chg && { chg }),
        fullTextIndex: searchTermsMap.get(h.id) || [],
      };

      return item;
    });

    this.emit('history:loaded', { budgetId, items });
    return items;
  }

  /**
   * Create a history entry when resolving/deleting an item
   */
  async createHistoryEntry(
    userId: string,
    budgetId: string,
    itemEvent: {
      id: string;
      pos: number;
      dueOn?: Date;
      amt?: number;
      schedule?: {
        amt?: number;
      };
      item: {
        id: string;
        nm?: string;
        des?: string;
        act?: string;
        cat?: string;
      };
      change?: {
        id?: string;
        nm?: string;
        des?: string;
        amt?: number;
        act?: string;
        cat?: string;
        pdOn?: Date;
      };
    },
    status: ItemEventStatus.Resolved | ItemEventStatus.Deleted
  ): Promise<string> {
    const { item, change } = itemEvent;

    return await this.executeInTransaction(async (_tx) => {
      // Get current account and category info
      const [account] = await this.sqlClient`
        SELECT id, name FROM accounts WHERE id = ${change?.act || item.act || null}
      `;

      const [category] = await this.sqlClient`
        SELECT id, name, type, foreground_color, background_color, icon_name
        FROM categories WHERE id = ${change?.cat || item.cat || null}
      `;

      // If there's a change record, mark it as in history
      let changeId = null;
      if (change?.id) {
        await this.sqlClient`
          UPDATE item_event_changes
          SET is_in_history = true
          WHERE id = ${change.id}
        `;
        changeId = change.id;
      }

      // Insert history record
      const [history] = await this.sqlClient`
        INSERT INTO history (
          budget_id,
          item_id,
          position,
          status,
          date,
          due_date,
          name,
          description,
          amount,
          budgeted_amount,
          paid_date,
          account_id,
          account_name,
          category_id,
          category_type,
          category_name,
          foreground_color,
          background_color,
          icon_name,
          change_id
        ) VALUES (
          ${budgetId},
          ${item.id},
          ${itemEvent.pos},
          ${status},
          ${new Date()},
          ${itemEvent.dueOn || null},
          ${change?.nm || item.nm || null},
          ${change?.des || item.des || null},
          ${change?.amt || itemEvent.amt || null},
          ${itemEvent.schedule?.amt || itemEvent.amt || null},
          ${change?.pdOn || null},
          ${account?.id || null},
          ${account?.name || null},
          ${category?.id || null},
          ${category?.type || null},
          ${category?.name || null},
          ${category?.foreground_color || null},
          ${category?.background_color || null},
          ${category?.icon_name || null},
          ${changeId}
        )
        RETURNING id
      `;

      // Update item's resolved/deleted positions
      if (status === ItemEventStatus.Resolved) {
        await this.sqlClient`
          INSERT INTO item_resolved_positions (item_id, position)
          VALUES (${item.id}, ${itemEvent.pos})
          ON CONFLICT (item_id, position) DO NOTHING
        `;
      } else if (status === ItemEventStatus.Deleted) {
        await this.sqlClient`
          INSERT INTO item_deleted_positions (item_id, position)
          VALUES (${item.id}, ${itemEvent.pos})
          ON CONFLICT (item_id, position) DO NOTHING
        `;
      }

      // If resolved, update account balance
      if (status === ItemEventStatus.Resolved && account) {
        const balanceChange = category?.type === 'I' ? (itemEvent.amt || 0) : -(itemEvent.amt || 0);
        await this.sqlClient`
          UPDATE accounts
          SET balance = balance + ${balanceChange}
          WHERE id = ${account.id}
        `;
      }

      // Generate search terms
      const searchTerms = this.generateSearchTerms({
        nm: change?.nm || item.nm || '',
        des: change?.des || item.des || '',
        actNm: account?.name || '',
        catNm: category?.name || '',
      });

      // Insert search terms
      if (searchTerms.length > 0) {
        await this.sqlClient`
          INSERT INTO history_search_terms (history_id, search_term)
          SELECT ${history.id}, unnest(${searchTerms}::text[])
        `;
      }

      this.emit('history:created', { historyId: history.id, status });

      // Publish composite event for resolution/deletion
      await this.publishEvent(createCompositeEvent(
        status === ItemEventStatus.Resolved ? 'itemResolved' : 'itemDeleted',
        [
          { entityType: 'item', entityId: item.id },
          { entityType: 'history', entityId: history.id }
        ],
        budgetId,
        userId,
        this.correlationId
      ));

      return history.id;
    });
  }

  /**
   * Delete a history entry
   */
  async deleteHistoryEntry(historyId: string): Promise<void> {
    await this.executeInTransaction(async (_tx) => {
      // Delete search terms first
      await this.sqlClient`
        DELETE FROM history_search_terms WHERE history_id = ${historyId}
      `;

      // Delete the history entry
      await this.sqlClient`
        DELETE FROM history WHERE id = ${historyId}
      `;
    });

    this.emit('history:deleted', { historyId });

    // Note: We don't publish an event here as this is typically part of an undo operation
  }

  /**
   * Undo a history item (restore from resolved/deleted)
   */
  async undoHistoryItem(userId: string, historyId: string): Promise<{
    success: boolean;
    itemId: string;
    position: number;
    changeRestored: boolean;
  }> {
    return await this.executeInTransaction(async (_tx) => {
      // Get the history record
      const [history] = await this.sqlClient`
        SELECT * FROM history WHERE id = ${historyId}
      `;

      if (!history) {
        throw new Error('History item not found');
      }

      // If there's an associated change, mark it as not in history
      if (history.change_id) {
        await this.sqlClient`
          UPDATE item_event_changes
          SET is_in_history = false
          WHERE id = ${history.change_id}
        `;
      }

      // Remove from resolved/deleted positions
      if (history.status === ItemEventStatus.Resolved) {
        await this.sqlClient`
          DELETE FROM item_resolved_positions
          WHERE item_id = ${history.item_id} AND position = ${history.position}
        `;

        // Reverse the account balance change
        if (history.account_id) {
          const balanceChange = history.category_type === 'I'
            ? -history.amount
            : history.amount;

          await this.sqlClient`
            UPDATE accounts
            SET balance = balance + ${balanceChange}
            WHERE id = ${history.account_id}
          `;
        }
      } else if (history.status === ItemEventStatus.Deleted) {
        await this.sqlClient`
          DELETE FROM item_deleted_positions
          WHERE item_id = ${history.item_id} AND position = ${history.position}
        `;
      }

      // Remove transaction hash if exists
      if (history.transaction_hash) {
        await this.sqlClient`
          DELETE FROM transaction_hashes
          WHERE item_id = ${history.item_id} AND hash = ${history.transaction_hash}
        `;
      }

      // Delete search terms
      await this.sqlClient`
        DELETE FROM history_search_terms WHERE history_id = ${historyId}
      `;

      // Delete the history record
      await this.sqlClient`
        DELETE FROM history WHERE id = ${historyId}
      `;

      const result = {
        success: true,
        itemId: history.item_id,
        position: history.position,
        changeRestored: !!history.change_id
      };

      this.emit('history:undone', result);

      // Publish composite event for undo
      await this.publishEvent(createCompositeEvent(
        'historyUndone',
        [
          { entityType: 'history', entityId: historyId },
          { entityType: 'item', entityId: history.item_id }
        ],
        history.budget_id,
        userId,
        this.correlationId
      ));

      return result;
    });
  }

  /**
   * Get history items for a specific item
   */
  async findByItemId(itemId: string): Promise<HistoryItem[]> {
    const result = await this.sqlClient`
      SELECT
        h.id,
        h.status as sts,
        h.date as dt,
        h.position as pos,
        h.due_date as due,
        h.name as nm,
        h.description as des,
        h.amount as amt,
        h.budgeted_amount as "bgtAmt",
        h.paid_date as pd,
        h.account_name as "actNm",
        h.category_name as "catNm",
        h.category_type as "catTyp"
      FROM history h
      WHERE h.item_id = ${itemId}
      ORDER BY h.date DESC
    `;

    return result.map((h) => ({
      id: h.id,
      sts: h.sts,
      dt: this.normalizeDateToNoonUTC(h.dt),
      itmId: itemId,
      pos: h.pos,
      due: this.normalizeDateToNoonUTC(h.due),
      nm: h.nm,
      ...(h.des && { des: h.des }),
      amt: Number(h.amt),
      ...(h.pd && { pd: this.normalizeDateToNoonUTC(h.pd) }),
      ...(h.bgtAmt && { bgtAmt: Number(h.bgtAmt) }),
      ...(h.actNm && { actNm: h.actNm }),
      catId: '', // Not available in this query
      catTyp: h.catTyp,
      catNm: h.catNm,
    }));
  }

  /**
   * Get resolved history for date range (for charts)
   */
  async getResolvedForDateRange(
    budgetId: string,
    startDate: Date,
    endDate: Date
  ): Promise<HistoryItem[]> {
    const result = await this.sqlClient`
      SELECT
        h.id,
        h.item_id as "itmId",
        h.position as pos,
        h.due_date as due,
        h.name as nm,
        h.amount as amt,
        h.budgeted_amount as "bgtAmt",
        h.category_id as "catId",
        h.category_type as "catTyp",
        h.category_name as "catNm"
      FROM history h
      WHERE h.budget_id = ${budgetId}
        AND h.status = ${ItemEventStatus.Resolved}
        AND h.due_date >= ${startDate}
        AND h.due_date < ${endDate}
      ORDER BY h.due_date ASC
    `;

    return result.map((h) => ({
      id: h.id,
      sts: ItemEventStatus.Resolved,
      dt: new Date(),
      itmId: h.itmId,
      pos: h.pos,
      due: this.normalizeDateToNoonUTC(h.due),
      nm: h.nm,
      amt: Number(h.amt),
      ...(h.bgtAmt && { bgtAmt: Number(h.bgtAmt) }),
      catId: h.catId,
      catTyp: h.catTyp,
      catNm: h.catNm,
    }));
  }

  /**
   * Generate search terms for full text search
   */
  private generateSearchTerms(data: {
    nm?: string;
    des?: string;
    actNm?: string;
    catNm?: string;
  }): string[] {
    const terms = new Set<string>();

    // Add individual words from each field
    const fields = [data.nm, data.des, data.actNm, data.catNm];
    for (const field of fields) {
      if (field) {
        const words = field.toLowerCase().split(/\s+/).filter(w => w.length > 0);
        words.forEach(word => terms.add(word));
      }
    }

    return Array.from(terms);
  }
}

// Export singleton instance
export const historyRepository = new HistoryRepository();

// Factory function to create repository with options
export function createHistoryRepository(options?: RepositoryOptions): HistoryRepository {
  return new HistoryRepository(options);
}