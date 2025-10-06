import { sql } from '../db/config';
import { BaseRepository, RepositoryOptions } from './base.repository';
import { ItemEventChange } from '@my-eb-app/shared/types/budget-tracker';
import { createItemEventChangeEvent } from '../types/events';

/**
 * ItemEventChangeRepository - Backend repository for item event change operations
 * Returns data in exact frontend format for compatibility
 */
export class ItemEventChangeRepository extends BaseRepository<ItemEventChange> {
  constructor(options?: RepositoryOptions) {
    super(options);
  }
  /**
   * Get all changes for a budget
   */
  async findByBudgetId(
    budgetId: string,
    includeInHistory = false,
  ): Promise<ItemEventChange[]> {
    const changes = await this.sqlClient`
      SELECT
        c.id,
        c.budget_id as "budgetId",
        c.item_id as "itemId",
        c.position as pos,
        c.name as nm,
        c.description as des,
        c.category_id as cat,
        c.account_id as act,
        c.sort_order as sort,
        c.amount as amt,
        c.status as sts,
        c.pay_on_date as "payOn",
        c.paid_date as "pdOn",
        c.is_in_history
      FROM item_event_changes c
      WHERE c.budget_id = ${budgetId}
        ${includeInHistory ? sql`` : sql`AND c.is_in_history = false`}
      ORDER BY c.item_id, c.position
    `;

    // Get transactions for all changes
    const changeIds = changes.map((c) => c.id);
    const transactions =
      changeIds.length > 0
        ? await this.sqlClient`
      SELECT
        t.id,
        t.item_event_change_id,
        t.amount,
        t.date,
        t.description
      FROM transactions t
      WHERE t.item_event_change_id = ANY(${changeIds})
      ORDER BY t.date DESC
    `
        : [];

    // Group transactions by change
    const transactionsByChangeId = new Map();
    for (const tx of transactions) {
      if (!transactionsByChangeId.has(tx.item_event_change_id)) {
        transactionsByChangeId.set(tx.item_event_change_id, []);
      }
      transactionsByChangeId.get(tx.item_event_change_id).push({
        id: tx.id,
        amount: Number(tx.amount),
        date: tx.date,
        description: tx.description,
      });
    }

    // Transform to frontend format
    const result = changes.map((change) => {
      const transformed: ItemEventChange = {
        id: change.id,
        budgetId: change.budgetId,
        itemId: change.itemId,
        pos: change.pos,
        ...(change.nm && { nm: change.nm }),
        ...(change.des && { des: change.des }),
        ...(change.cat && { cat: change.cat }),
        ...(change.act && { act: change.act }),
        ...(change.sort != null && { sort: Number(change.sort) }),
        ...(change.amt !== null && { amt: Number(change.amt) }),
        ...(change.sts && { sts: change.sts }),
        ...(change.payOn && { payOn: change.payOn }),
        ...(change.pdOn && { pdOn: change.pdOn }),
      };

      const txs = transactionsByChangeId.get(change.id);
      if (txs && txs.length > 0) {
        transformed.txs = txs;
      }

      return transformed;
    });

    this.emit('changes:loaded', { budgetId, changes: result });
    return result;
  }

  /**
   * Get changes for a specific item
   */
  async findByItemId(itemId: string): Promise<ItemEventChange[]> {
    const changes = await this.sqlClient`
      SELECT
        c.id,
        c.budget_id as "budgetId",
        c.item_id as "itemId",
        c.position as pos,
        c.name as nm,
        c.description as des,
        c.category_id as cat,
        c.account_id as act,
        c.sort_order as sort,
        c.amount as amt,
        c.status as sts,
        c.pay_on_date as "payOn",
        c.paid_date as "pdOn"
      FROM item_event_changes c
      WHERE c.item_id = ${itemId}
        AND c.is_in_history = false
      ORDER BY c.position
    `;

    return changes.map((change) => ({
      id: change.id,
      budgetId: change.budgetId,
      itemId: change.itemId,
      pos: change.pos,
      ...(change.nm && { nm: change.nm }),
      ...(change.des && { des: change.des }),
      ...(change.cat && { cat: change.cat }),
      ...(change.act && { act: change.act }),
      ...(change.sort !== null && { sort: Number(change.sort) }),
      ...(change.amt !== null && { amt: Number(change.amt) }),
      ...(change.sts && { sts: change.sts }),
      ...(change.payOn && { payOn: change.payOn }),
      ...(change.pdOn && { pdOn: change.pdOn }),
    }));
  }

  /**
   * Get a change for a specific item position
   */
  async findByPosition(
    itemId: string,
    position: number,
  ): Promise<ItemEventChange | null> {
    const [change] = await this.sqlClient`
      SELECT
        c.id,
        c.budget_id as "budgetId",
        c.item_id as "itemId",
        c.position as pos,
        c.name as nm,
        c.description as des,
        c.category_id as cat,
        c.account_id as act,
        c.sort_order as sort,
        c.amount as amt,
        c.status as sts,
        c.pay_on_date as "payOn",
        c.paid_date as "pdOn"
      FROM item_event_changes c
      WHERE c.item_id = ${itemId}
        AND c.position = ${position}
        AND c.is_in_history = false
    `;

    if (!change) return null;

    // Get transactions if any
    const transactions = await this.sqlClient`
      SELECT
        t.id,
        t.amount,
        t.date,
        t.description
      FROM transactions t
      WHERE t.item_event_change_id = ${change.id}
      ORDER BY t.date DESC
    `;

    const result: ItemEventChange = {
      id: change.id,
      budgetId: change.budgetId,
      itemId: change.itemId,
      pos: change.pos,
      ...(change.nm && { nm: change.nm }),
      ...(change.des && { des: change.des }),
      ...(change.cat && { cat: change.cat }),
      ...(change.act && { act: change.act }),
      ...(change.sort !== null && { sort: Number(change.sort) }),
      ...(change.amt !== null && { amt: Number(change.amt) }),
      ...(change.sts && { sts: change.sts }),
      ...(change.payOn && { payOn: change.payOn }),
      ...(change.pdOn && { pdOn: change.pdOn }),
    };

    if (transactions.length > 0) {
      result.txs = transactions.map((tx) => ({
        id: tx.id,
        amount: Number(tx.amount),
        date: tx.date,
        ...(tx.description && { description: tx.description }),
      }));
    }

    return result;
  }

  /**
   * Create or update a change
   */
  async upsert(
    userId: string,
    change: Omit<ItemEventChange, 'id'> & { id?: string },
  ): Promise<ItemEventChange> {
    // Check if change exists
    const existing = change.id
      ? await this.findById(change.id)
      : await this.findByPosition(change.itemId, change.pos);

    if (existing) {
      // Update existing
      const updates: Record<string, unknown> = {};
      if (change.nm !== undefined) updates.name = change.nm;
      if (change.des !== undefined) updates.description = change.des;
      if (change.cat !== undefined) updates.category_id = change.cat;
      if (change.act !== undefined) updates.account_id = change.act;
      if (change.sort !== undefined) updates.sort_order = change.sort;
      if (change.amt !== undefined) updates.amount = change.amt;
      if (change.sts !== undefined) updates.status = change.sts;
      if (change.payOn !== undefined) updates.pay_on_date = change.payOn;
      if (change.pdOn !== undefined) updates.paid_date = change.pdOn;

      console.log('[ItemEventChangeRepository] Updating change:', {
        id: existing.id,
        itemId: change.itemId,
        pos: change.pos,
        updates,
        changeSort: change.sort,
        existingSort: existing.sort
      });

      const [updated] = await this.sqlClient`
        UPDATE item_event_changes
        SET ${sql(updates)}, updated_at = NOW()
        WHERE id = ${existing.id}
        RETURNING *
      `;

      console.log('[ItemEventChangeRepository] Update result:', {
        id: updated.id,
        sort_order: updated.sort_order,
        pay_on_date: updated.pay_on_date
      });

      const result: ItemEventChange = {
        id: updated.id,
        budgetId: updated.budget_id,
        itemId: updated.item_id,
        pos: updated.position,
        ...(updated.name && { nm: updated.name }),
        ...(updated.description && { des: updated.description }),
        ...(updated.category_id && { cat: updated.category_id }),
        ...(updated.account_id && { act: updated.account_id }),
        ...(updated.sort_order != null && { sort: Number(updated.sort_order) }),
        ...(updated.amount !== null && { amt: Number(updated.amount) }),
        ...(updated.status && { sts: updated.status }),
        ...(updated.pay_on_date && { payOn: updated.pay_on_date }),
        ...(updated.paid_date && { pdOn: updated.paid_date }),
      };

      this.emit('change:updated', result);

      // Publish event
      await this.publishEvent(
        createItemEventChangeEvent(
          'updated',
          result.id,
          change.budgetId,
          change.itemId,
          result,
          userId,
          undefined, // sharedUserIds
          this.correlationId,
        ),
      );

      return result;
    } else {
      // Create new
      const [created] = await this.sqlClient`
        INSERT INTO item_event_changes (
          budget_id,
          item_id,
          position,
          name,
          description,
          category_id,
          account_id,
          sort_order,
          amount,
          status,
          pay_on_date,
          paid_date,
          is_in_history
        ) VALUES (
          ${change.budgetId},
          ${change.itemId},
          ${change.pos},
          ${change.nm || null},
          ${change.des || null},
          ${change.cat || null},
          ${change.act || null},
          ${change.sort ?? null},
          ${change.amt || null},
          ${change.sts || null},
          ${change.payOn || null},
          ${change.pdOn || null},
          false
        )
        RETURNING *
      `;

      const result: ItemEventChange = {
        id: created.id,
        budgetId: created.budget_id,
        itemId: created.item_id,
        pos: created.position,
        ...(created.name && { nm: created.name }),
        ...(created.description && { des: created.description }),
        ...(created.category_id && { cat: created.category_id }),
        ...(created.account_id && { act: created.account_id }),
        ...(created.sort_order != null && { sort: Number(created.sort_order) }),
        ...(created.amount !== null && { amt: Number(created.amount) }),
        ...(created.status && { sts: created.status }),
        ...(created.pay_on_date && { payOn: created.pay_on_date }),
        ...(created.paid_date && { pdOn: created.paid_date }),
      };

      this.emit('change:created', result);

      // Publish event
      await this.publishEvent(
        createItemEventChangeEvent(
          'created',
          result.id,
          result.budgetId,
          result.itemId,
          result,
          userId,
          undefined, // sharedUserIds
          this.correlationId,
        ),
      );

      return result;
    }
  }

  /**
   * Find change by ID
   */
  async findById(changeId: string): Promise<ItemEventChange | null> {
    const [change] = await this.sqlClient`
      SELECT
        c.id,
        c.budget_id,
        c.item_id,
        c.position,
        c.name,
        c.description,
        c.category_id,
        c.account_id,
        c.sort_order,
        c.amount,
        c.status,
        c.pay_on_date,
        c.paid_date
      FROM item_event_changes c
      WHERE c.id = ${changeId}
    `;

    if (!change) return null;

    return {
      id: change.id,
      budgetId: change.budget_id,
      itemId: change.item_id,
      pos: change.position,
      ...(change.name && { nm: change.name }),
      ...(change.description && { des: change.description }),
      ...(change.category_id && { cat: change.category_id }),
      ...(change.account_id && { act: change.account_id }),
      ...(change.sort_order !== null && { sort: Number(change.sort_order) }),
      ...(change.amount !== null && { amt: Number(change.amount) }),
      ...(change.status && { sts: change.status }),
      ...(change.pay_on_date && { payOn: change.pay_on_date }),
      ...(change.paid_date && { pdOn: change.paid_date }),
    };
  }

  /**
   * Delete a change
   */
  async delete(userId: string, changeId: string): Promise<void> {
    // Get change details before deletion
    const change = await this.findById(changeId);
    if (!change) return;

    await this.sqlClient`
      DELETE FROM item_event_changes
      WHERE id = ${changeId}
    `;

    this.emit('change:deleted', { changeId });

    // Publish event
    await this.publishEvent(
      createItemEventChangeEvent(
        'deleted',
        changeId,
        change.budgetId,
        change.itemId,
        {} as ItemEventChange, // Empty data for deletion
        userId,
        undefined, // sharedUserIds
        this.correlationId,
      ),
    );
  }

  /**
   * Delete changes for an item position
   */
  async deleteByPosition(
    userId: string,
    itemId: string,
    position: number,
  ): Promise<void> {
    // Get change details before deletion
    const change = await this.findByPosition(itemId, position);
    if (!change) return;

    await this.sqlClient`
      DELETE FROM item_event_changes
      WHERE item_id = ${itemId} AND position = ${position}
    `;

    this.emit('change:deleted', { itemId, position });

    // Publish event
    await this.publishEvent(
      createItemEventChangeEvent(
        'deleted',
        change.id,
        change.budgetId,
        itemId,
        {} as ItemEventChange, // Empty data for deletion
        userId,
        undefined, // sharedUserIds
        this.correlationId,
      ),
    );
  }

  /**
   * Add a transaction to a change
   */
  async addTransaction(
    changeId: string,
    transaction: {
      amount: number;
      date: Date;
      description?: string;
    },
  ): Promise<void> {
    await this.sqlClient`
      INSERT INTO transactions (
        item_event_change_id,
        amount,
        date,
        description
      ) VALUES (
        ${changeId},
        ${transaction.amount},
        ${transaction.date},
        ${transaction.description || null}
      )
    `;

    this.emit('transaction:added', { changeId, transaction });
  }

  /**
   * Update transactions for a change and update item hash registry
   * Uses normalized database structure - transactions in separate table
   */
  async updateTransactions(
    userId: string,
    changeId: string,
    itemId: string,
    transactions: Array<{
      date: string;
      description: string;
      amount: number;
      hash?: string;
    }>,
  ): Promise<void> {
    await this.executeInTransaction(async (tx) => {
      // First, clear existing transactions for this change
      await tx`
        DELETE FROM transactions
        WHERE item_event_change_id = ${changeId}
      `;

      // Insert new transactions into the normalized transactions table
      if (transactions.length > 0) {
        const transactionRows = transactions.map((t) => ({
          item_event_change_id: changeId,
          amount: t.amount,
          date: t.date,
          description: t.description || null,
        }));

        await tx`
          INSERT INTO transactions (item_event_change_id, amount, date, description)
          SELECT * FROM ${tx(transactionRows)}
        `;
      }

      // Update item hash registry if hashes are provided
      const hashesToAdd = transactions
        .filter((t) => t.hash)
        .map((t) => ({
          item_id: itemId,
          hash: t.hash!,
          created_at: new Date(),
        }));

      if (hashesToAdd.length > 0) {
        // Check which hashes already exist
        const existingHashes = await tx`
          SELECT hash
          FROM transaction_hashes
          WHERE item_id = ${itemId}
            AND hash = ANY(${hashesToAdd.map((h) => h.hash)})
        `;

        const existingHashSet = new Set(existingHashes.map((h) => h.hash));

        // Only insert new hashes that don't already exist
        const newHashes = hashesToAdd.filter(
          (h) => !existingHashSet.has(h.hash),
        );

        if (newHashes.length > 0) {
          await tx`
            INSERT INTO transaction_hashes (item_id, hash)
            SELECT * FROM ${tx(newHashes.map((h) => ({ item_id: h.item_id, hash: h.hash })))}
          `;
        }

        // No need to update items table - transaction_hashes table is the source of truth
        // The item repository handles assembling txHsh from the transaction_hashes table
      }
    });

    this.emit('transactions:updated', {
      changeId,
      itemId,
      count: transactions.length,
    });

    // Get change details for event
    const change = await this.findById(changeId);
    if (change) {
      // Publish event
      await this.publishEvent(
        createItemEventChangeEvent(
          'updated',
          changeId,
          change.budgetId,
          itemId,
          change,
          userId,
          undefined, // sharedUserIds
          this.correlationId,
        ),
      );
    }
  }

  /**
   * Mark change as in history (when resolved/deleted)
   */
  async markAsInHistory(userId: string, changeId: string): Promise<void> {
    // Get change details before updating
    const change = await this.findById(changeId);
    if (!change) return;

    await this.sqlClient`
      UPDATE item_event_changes
      SET is_in_history = true
      WHERE id = ${changeId}
    `;

    this.emit('change:in-history', { changeId });

    // Publish event to pub/sub
    await this.publishEvent(
      createItemEventChangeEvent(
        'updated',
        changeId,
        change.budgetId,
        change.itemId,
        change,
        userId,
        undefined, // sharedUserIds
        this.correlationId,
      ),
    );
  }

  /**
   * Restore change from history (undo)
   */
  async restoreFromHistory(userId: string, changeId: string): Promise<void> {
    // Get change details before updating
    const change = await this.findById(changeId);
    if (!change) return;

    await this.sqlClient`
      UPDATE item_event_changes
      SET is_in_history = false
      WHERE id = ${changeId}
    `;

    this.emit('change:restored', { changeId });

    // Publish event to pub/sub
    await this.publishEvent(
      createItemEventChangeEvent(
        'updated',
        changeId,
        change.budgetId,
        change.itemId,
        change,
        userId,
        undefined, // sharedUserIds
        this.correlationId,
      ),
    );
  }
}

// Export singleton instance
export const itemEventChangeRepository = new ItemEventChangeRepository();

// Factory function to create repository with options
export function createItemEventChangeRepository(
  options?: RepositoryOptions,
): ItemEventChangeRepository {
  return new ItemEventChangeRepository(options);
}
