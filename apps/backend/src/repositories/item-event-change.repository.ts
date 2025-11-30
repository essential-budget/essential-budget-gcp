import { sql } from '../db/config';
import { BaseRepository, RepositoryOptions } from './base.repository';
import { ItemEventChange } from '@my-eb-app/shared/types/budget-tracker';
import { createItemEventChangeEvent, BulkChangeEvent } from '../types/events';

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
        c.in_history,
        c.updated_at
      FROM item_event_changes c
      WHERE c.budget_id = ${budgetId}
        ${includeInHistory ? sql`` : sql`AND c.in_history = false`}
      ORDER BY c.item_id, c.position
    `;

    // Get transactions for all changes (join on item_id + position)
    const changeIds = changes.map((c) => c.id);
    const transactions =
      changeIds.length > 0
        ? await this.sqlClient`
      SELECT
        t.id,
        c.id as change_id,
        t.amount,
        t.date,
        t.description
      FROM transactions t
      INNER JOIN item_event_changes c ON t.item_id = c.item_id AND t.position = c.position
      WHERE c.id = ANY(${changeIds})
        AND t.in_history = false
      ORDER BY t.date DESC
    `
        : [];

    // Group transactions by change
    const transactionsByChangeId = new Map();
    for (const tx of transactions) {
      if (!transactionsByChangeId.has(tx.change_id)) {
        transactionsByChangeId.set(tx.change_id, []);
      }
      transactionsByChangeId.get(tx.change_id).push({
        id: tx.id,
        amount: Number(tx.amount),
        date: this.normalizeDateToNoonUTC(tx.date),
        description: tx.description,
      });
    }

    // Transform to frontend format
    const result = changes.map((change) => {
      const transformed = {
        id: change.id,
        budgetId: change.budgetId,
        itemId: change.itemId,
        pos: change.pos,
        ...(change.nm !== null && change.nm !== undefined
          ? { nm: change.nm }
          : {}),
        ...(change.des !== null && change.des !== undefined
          ? { des: change.des }
          : {}),
        ...(change.cat !== null && change.cat !== undefined
          ? { cat: change.cat }
          : {}),
        ...(change.act !== null && change.act !== undefined
          ? { act: change.act }
          : {}),
        ...(change.sort != null ? { sort: Number(change.sort) } : {}),
        ...(change.amt != null ? { amt: Number(change.amt) } : {}),
        ...(change.sts !== null && change.sts !== undefined
          ? { sts: change.sts }
          : {}),
        ...(change.payOn != null
          ? { payOn: this.normalizeDateToNoonUTC(change.payOn) }
          : {}),
        ...(change.pdOn != null
          ? { pdOn: this.normalizeDateToNoonUTC(change.pdOn) }
          : {}),
        upd: (change as { updated_at: Date }).updated_at.toISOString(),
      } as ItemEventChange;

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
  async findByItemId(itemId: string, budgetId: string): Promise<ItemEventChange[]> {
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
        c.updated_at
      FROM item_event_changes c
      WHERE c.item_id = ${itemId}
        AND c.budget_id = ${budgetId}
        AND c.in_history = false
      ORDER BY c.position
    `;

    return changes.map(
      (change) =>
        ({
          id: change.id,
          budgetId: change.budgetId,
          itemId: change.itemId,
          pos: change.pos,
          ...(change.nm !== null && change.nm !== undefined
            ? { nm: change.nm }
            : {}),
          ...(change.des !== null && change.des !== undefined
            ? { des: change.des }
            : {}),
          ...(change.cat !== null && change.cat !== undefined
            ? { cat: change.cat }
            : {}),
          ...(change.act !== null && change.act !== undefined
            ? { act: change.act }
            : {}),
          ...(change.sort != null ? { sort: Number(change.sort) } : {}),
          ...(change.amt != null ? { amt: Number(change.amt) } : {}),
          ...(change.sts !== null && change.sts !== undefined
            ? { sts: change.sts }
            : {}),
          ...(change.payOn != null
            ? { payOn: this.normalizeDateToNoonUTC(change.payOn) }
            : {}),
          ...(change.pdOn != null
            ? { pdOn: this.normalizeDateToNoonUTC(change.pdOn) }
            : {}),
          upd: (change as { updated_at: Date }).updated_at.toISOString(),
        }) as ItemEventChange,
    );
  }

  /**
   * Get a change for a specific item position
   */
  async findByPosition(
    itemId: string,
    position: number,
    budgetId: string,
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
        c.paid_date as "pdOn",
        c.updated_at
      FROM item_event_changes c
      WHERE c.item_id = ${itemId}
        AND c.position = ${position}
        AND c.budget_id = ${budgetId}
        AND c.in_history = false
    `;

    if (!change) return null;

    // Get transactions if any (join on item_id + position)
    const transactions = await this.sqlClient`
      SELECT
        t.id,
        t.amount,
        t.date,
        t.description
      FROM transactions t
      WHERE t.item_id = ${change.itemId}
        AND t.position = ${change.pos}
        AND t.in_history = false
      ORDER BY t.date DESC
    `;

    const result = {
      id: change.id,
      budgetId: change.budgetId,
      itemId: change.itemId,
      pos: change.pos,
      ...(change.nm !== null && change.nm !== undefined
        ? { nm: change.nm }
        : {}),
      ...(change.des !== null && change.des !== undefined
        ? { des: change.des }
        : {}),
      ...(change.cat !== null && change.cat !== undefined
        ? { cat: change.cat }
        : {}),
      ...(change.act !== null && change.act !== undefined
        ? { act: change.act }
        : {}),
      ...(change.sort != null ? { sort: Number(change.sort) } : {}),
      ...(change.amt != null ? { amt: Number(change.amt) } : {}),
      ...(change.sts !== null && change.sts !== undefined
        ? { sts: change.sts }
        : {}),
      ...(change.payOn != null
        ? { payOn: this.normalizeDateToNoonUTC(change.payOn) }
        : {}),
      ...(change.pdOn != null
        ? { pdOn: this.normalizeDateToNoonUTC(change.pdOn) }
        : {}),
      upd: (change as { updated_at: Date }).updated_at.toISOString(),
    } as ItemEventChange;

    if (transactions.length > 0) {
      result.txs = transactions.map((tx) => ({
        id: tx.id,
        amount: Number(tx.amount),
        date: this.normalizeDateToNoonUTC(tx.date)!,
        ...(tx.description !== null && tx.description !== undefined
          ? { description: tx.description }
          : {}),
      }));
    }

    return result;
  }

  /**
   * Create or update a change atomically using ON CONFLICT
   */
  async upsert(
    userId: string,
    change: Omit<ItemEventChange, 'id'> & { id?: string },
    suppressEvent = false,
  ): Promise<ItemEventChange> {
    try {
      // Use atomic INSERT...ON CONFLICT to prevent race conditions
      // Note: sort_order is only set when explicitly reordering items, not for status changes
      const [result] = await this.sqlClient`
        INSERT INTO item_event_changes (
          budget_id,
          item_id,
          position,
          name,
          description,
          category_id,
          account_id,
          transfer_to_account_id,
          sort_order,
          amount,
          status,
          pay_on_date,
          paid_date,
          in_history
        ) VALUES (
          ${change.budgetId},
          ${change.itemId},
          ${change.pos},
          ${change.nm ?? null},
          ${change.des ?? null},
          ${change.cat ?? null},
          ${change.act ?? null},
          ${change.xfr ?? null},
          ${change.sort ?? null},
          ${change.amt ?? null},
          ${change.sts ?? null},
          ${change.payOn ?? null},
          ${change.pdOn ?? null},
          false
        )
        ON CONFLICT (item_id, position) DO UPDATE SET
          name = EXCLUDED.name,
          description = EXCLUDED.description,
          category_id = EXCLUDED.category_id,
          account_id = EXCLUDED.account_id,
          transfer_to_account_id = EXCLUDED.transfer_to_account_id,
          sort_order = EXCLUDED.sort_order,
          amount = EXCLUDED.amount,
          status = EXCLUDED.status,
          pay_on_date = EXCLUDED.pay_on_date,
          paid_date = EXCLUDED.paid_date,
          updated_at = NOW()
        RETURNING *
      `;

      const transformed = {
        id: result.id,
        budgetId: result.budget_id,
        itemId: result.item_id,
        pos: result.position,
        ...(result.name !== null && result.name !== undefined
          ? { nm: result.name }
          : {}),
        ...(result.description !== null && result.description !== undefined
          ? { des: result.description }
          : {}),
        ...(result.category_id !== null && result.category_id !== undefined
          ? { cat: result.category_id }
          : {}),
        ...(result.account_id !== null && result.account_id !== undefined
          ? { act: result.account_id }
          : {}),
        ...(result.transfer_to_account_id !== null && result.transfer_to_account_id !== undefined
          ? { xfr: result.transfer_to_account_id }
          : {}),
        ...(result.sort_order != null
          ? { sort: Number(result.sort_order) }
          : {}),
        ...(result.amount != null ? { amt: Number(result.amount) } : {}),
        ...(result.status !== null && result.status !== undefined
          ? { sts: result.status }
          : {}),
        ...(result.pay_on_date != null
          ? { payOn: this.normalizeDateToNoonUTC(result.pay_on_date) }
          : {}),
        ...(result.paid_date != null
          ? { pdOn: this.normalizeDateToNoonUTC(result.paid_date) }
          : {}),
        upd: result.updated_at.toISOString(),
      } as ItemEventChange;

      this.emit('change:updated', transformed);

      // Get shared users for SSE event distribution
      const sharedUsers = await this.getSharedUserIds(change.budgetId);

      // Publish event (unless suppressed - caller will publish after adding transactions)
      if (!suppressEvent) {
        await this.publishEvent(
          createItemEventChangeEvent(
            'updated',
            transformed.id,
            change.budgetId,
            change.itemId,
            transformed,
            this.firebaseUid || userId, // Use firebaseUid if available, else userId
            sharedUsers,
            this.correlationId,
          ),
        );
      }

      return transformed;
    } catch (error) {
      console.error('SQL Error in upsert:', error);
      console.error('Change data:', change);
      throw error;
    }
  }

  /**
   * Find change by ID
   */
  async findById(changeId: string, budgetId: string): Promise<ItemEventChange | null> {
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
        c.paid_date,
        c.updated_at
      FROM item_event_changes c
      WHERE c.id = ${changeId} AND c.budget_id = ${budgetId}
    `;

    if (!change) return null;

    // Get transactions if any (join on item_id + position)
    const transactions = await this.sqlClient`
      SELECT
        t.id,
        t.amount,
        t.date,
        t.description
      FROM transactions t
      WHERE t.item_id = ${change.item_id}
        AND t.position = ${change.position}
        AND t.in_history = false
      ORDER BY t.date DESC
    `;

    const result = {
      id: change.id,
      budgetId: change.budget_id,
      itemId: change.item_id,
      pos: change.position,
      ...(change.name !== null && change.name !== undefined
        ? { nm: change.name }
        : {}),
      ...(change.description !== null && change.description !== undefined
        ? { des: change.description }
        : {}),
      ...(change.category_id !== null && change.category_id !== undefined
        ? { cat: change.category_id }
        : {}),
      ...(change.account_id !== null && change.account_id !== undefined
        ? { act: change.account_id }
        : {}),
      ...(change.sort_order != null ? { sort: Number(change.sort_order) } : {}),
      ...(change.amount != null ? { amt: Number(change.amount) } : {}),
      ...(change.status !== null && change.status !== undefined
        ? { sts: change.status }
        : {}),
      ...(change.pay_on_date != null
        ? { payOn: this.normalizeDateToNoonUTC(change.pay_on_date) }
        : {}),
      ...(change.paid_date != null
        ? { pdOn: this.normalizeDateToNoonUTC(change.paid_date) }
        : {}),
      upd: change.updated_at.toISOString(),
    } as ItemEventChange;

    if (transactions.length > 0) {
      result.txs = transactions.map((tx) => ({
        id: tx.id,
        amount: Number(tx.amount),
        date: this.normalizeDateToNoonUTC(tx.date)!,
        ...(tx.description !== null && tx.description !== undefined
          ? { description: tx.description }
          : {}),
      }));
    }

    return result;
  }

  /**
   * Delete a change
   */
  async delete(userId: string, budgetId: string, changeId: string): Promise<void> {
    // Get change details before deletion
    const change = await this.findById(changeId, budgetId);
    if (!change) return;

    await this.sqlClient`
      DELETE FROM item_event_changes
      WHERE id = ${changeId} AND budget_id = ${budgetId}
    `;

    this.emit('change:deleted', { changeId });

    // Get shared users for SSE event distribution
    const sharedUsers = await this.getSharedUserIds(budgetId);

    // Publish event
    await this.publishEvent(
      createItemEventChangeEvent(
        'deleted',
        changeId,
        change.budgetId,
        change.itemId,
        {} as ItemEventChange, // Empty data for deletion
        this.firebaseUid || userId, // Use firebaseUid if available, else userId
        sharedUsers,
        this.correlationId,
      ),
    );
  }

  /**
   * Delete changes for an item position
   */
  async deleteByPosition(
    userId: string,
    budgetId: string,
    itemId: string,
    position: number,
  ): Promise<void> {
    // Get change details before deletion
    const change = await this.findByPosition(itemId, position, budgetId);
    if (!change) return;

    await this.sqlClient`
      DELETE FROM item_event_changes
      WHERE item_id = ${itemId} AND position = ${position} AND budget_id = ${budgetId}
    `;

    this.emit('change:deleted', { itemId, position });

    // Get shared users for SSE event distribution
    const sharedUsers = await this.getSharedUserIds(budgetId);

    // Publish event
    await this.publishEvent(
      createItemEventChangeEvent(
        'deleted',
        change.id,
        budgetId,
        itemId,
        {} as ItemEventChange, // Empty data for deletion
        this.firebaseUid || userId, // Use firebaseUid if available, else userId
        sharedUsers,
        this.correlationId,
      ),
    );
  }

  /**
   * Add a transaction to a change
   */
  async addTransaction(
    changeId: string,
    budgetId: string,
    transaction: {
      amount: number;
      date: Date;
      description?: string;
    },
  ): Promise<void> {
    // Get change to find item_id and position
    const change = await this.findById(changeId, budgetId);
    if (!change) throw new Error('Change not found');

    await this.sqlClient`
      INSERT INTO transactions (
        item_id,
        position,
        amount,
        date,
        description,
        source
      ) VALUES (
        ${change.itemId},
        ${change.pos},
        ${transaction.amount},
        ${transaction.date},
        ${transaction.description || null},
        'manual'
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
    budgetId: string,
    itemId: string,
    transactions: Array<{
      date: string;
      description: string;
      amount: number;
      hash?: string;
    }>,
  ): Promise<void> {
    // Get change to find position
    const changeRecord = await this.findById(changeId, budgetId);
    if (!changeRecord) throw new Error('Change not found');

    await this.executeInTransaction(async (tx) => {
      // First, get existing hashes for this change's transactions (if any)
      const existingTransactionHashes = await tx`
        SELECT DISTINCT th.hash
        FROM transaction_hashes th
        WHERE th.item_id = ${changeRecord.itemId}
      `;
      const existingHashSet = new Set(
        existingTransactionHashes.map((h) => h.hash),
      );

      // Clear existing active transactions for this change (by item_id + position)
      // Only delete active transactions, not archived ones (in_history = true)
      await tx`
        DELETE FROM transactions
        WHERE item_id = ${changeRecord.itemId}
          AND position = ${changeRecord.pos}
          AND in_history = false
      `;

      // Insert new transactions into the normalized transactions table
      // Set source based on whether transaction has a hash (bank-reconciled) or not (manual)
      if (transactions.length > 0) {
        await tx`
          INSERT INTO transactions ${tx(
            transactions.map((t) => ({
              item_id: changeRecord.itemId,
              position: changeRecord.pos,
              amount: t.amount,
              date: t.date,
              description: t.description || null,
              source: t.hash ? 'bank-reconciled' : 'manual',
            })),
          )}
        `;
      }

      // Determine which hashes to add and which to remove
      const newHashSet = new Set(
        transactions.filter((t) => t.hash).map((t) => t.hash!),
      );

      // Hashes to remove: exist in DB but not in new transactions
      const hashesToRemove = [...existingHashSet].filter(
        (h) => !newHashSet.has(h),
      );

      // Hashes to add: exist in new transactions but not in DB
      const hashesToAdd = [...newHashSet].filter((h) => !existingHashSet.has(h));

      // Remove orphaned hashes
      if (hashesToRemove.length > 0) {
        await tx`
          DELETE FROM transaction_hashes
          WHERE item_id = ${itemId}
            AND hash = ANY(${hashesToRemove})
        `;
      }

      // Add new hashes
      if (hashesToAdd.length > 0) {
        await tx`
          INSERT INTO transaction_hashes (item_id, hash)
          SELECT * FROM ${tx(hashesToAdd.map((hash) => ({ item_id: itemId, hash })))} /* sql-injection-ignore: postgres.js helper - safe */
        `;
      }
    });

    this.emit('transactions:updated', {
      changeId,
      itemId,
      count: transactions.length,
    });

    // Get change details for event
    const change = await this.findById(changeId, budgetId);
    if (change) {
      // Get shared users for SSE event distribution
      const sharedUsers = await this.getSharedUserIds(budgetId);

      // Publish event
      await this.publishEvent(
        createItemEventChangeEvent(
          'updated',
          changeId,
          budgetId,
          itemId,
          change,
          this.firebaseUid || userId, // Use firebaseUid if available, else userId
          sharedUsers,
          this.correlationId,
        ),
      );
    }
  }

  /**
   * Mark change as in history (when resolved/deleted)
   */
  async markAsInHistory(userId: string, changeId: string, budgetId: string): Promise<void> {
    // Get change details before updating
    const change = await this.findById(changeId, budgetId);
    if (!change) return;

    await this.sqlClient`
      UPDATE item_event_changes
      SET in_history = true
      WHERE id = ${changeId} AND budget_id = ${budgetId}
    `;

    this.emit('change:in-history', { changeId });

    // Get shared users for SSE event distribution
    const sharedUsers = await this.getSharedUserIds(budgetId);

    // Publish event to pub/sub
    await this.publishEvent(
      createItemEventChangeEvent(
        'updated',
        changeId,
        change.budgetId,
        change.itemId,
        change,
        this.firebaseUid || userId, // Use firebaseUid if available, else userId
        sharedUsers,
        this.correlationId,
      ),
    );
  }

  /**
   * Restore change from history (undo)
   */
  async restoreFromHistory(userId: string, changeId: string, budgetId: string): Promise<void> {
    // Get change details before updating
    const change = await this.findById(changeId, budgetId);
    if (!change) return;

    await this.sqlClient`
      UPDATE item_event_changes
      SET in_history = false
      WHERE id = ${changeId} AND budget_id = ${budgetId}
    `;

    this.emit('change:restored', { changeId });

    // Get shared users for SSE event distribution
    const sharedUsers = await this.getSharedUserIds(budgetId);

    // Publish event to pub/sub
    await this.publishEvent(
      createItemEventChangeEvent(
        'updated',
        changeId,
        change.budgetId,
        change.itemId,
        change,
        this.firebaseUid || userId, // Use firebaseUid if available, else userId
        sharedUsers,
        this.correlationId,
      ),
    );
  }

  /**
   * Bulk upsert multiple changes in a single transaction
   * Only publishes a single bulk SSE event
   */
  async bulkUpsert(
    userId: string,
    changes: Array<Omit<ItemEventChange, 'id'> & { id?: string }>,
  ): Promise<ItemEventChange[]> {
    if (changes.length === 0) return [];

    const budgetId = changes[0].budgetId;
    const results: ItemEventChange[] = [];

    await this.executeInTransaction(async (tx) => {
      for (const change of changes) {
        const [result] = await tx`
          INSERT INTO item_event_changes (
            budget_id,
            item_id,
            position,
            name,
            description,
            category_id,
            account_id,
            transfer_to_account_id,
            sort_order,
            amount,
            status,
            pay_on_date,
            paid_date,
            in_history
          ) VALUES (
            ${change.budgetId},
            ${change.itemId},
            ${change.pos},
            ${change.nm ?? null},
            ${change.des ?? null},
            ${change.cat ?? null},
            ${change.act ?? null},
            ${change.xfr ?? null},
            ${change.sort ?? null},
            ${change.amt ?? null},
            ${change.sts ?? null},
            ${change.payOn ?? null},
            ${change.pdOn ?? null},
            false
          )
          ON CONFLICT (item_id, position) DO UPDATE SET
            name = EXCLUDED.name,
            description = EXCLUDED.description,
            category_id = EXCLUDED.category_id,
            account_id = EXCLUDED.account_id,
            transfer_to_account_id = EXCLUDED.transfer_to_account_id,
            sort_order = EXCLUDED.sort_order,
            amount = EXCLUDED.amount,
            status = EXCLUDED.status,
            pay_on_date = EXCLUDED.pay_on_date,
            paid_date = EXCLUDED.paid_date,
            updated_at = NOW()
          RETURNING *
        `;

        const transformed = {
          id: result.id,
          budgetId: result.budget_id,
          itemId: result.item_id,
          pos: result.position,
          ...(result.name !== null && result.name !== undefined
            ? { nm: result.name }
            : {}),
          ...(result.description !== null && result.description !== undefined
            ? { des: result.description }
            : {}),
          ...(result.category_id !== null && result.category_id !== undefined
            ? { cat: result.category_id }
            : {}),
          ...(result.account_id !== null && result.account_id !== undefined
            ? { act: result.account_id }
            : {}),
          ...(result.transfer_to_account_id !== null &&
          result.transfer_to_account_id !== undefined
            ? { xfr: result.transfer_to_account_id }
            : {}),
          ...(result.sort_order != null
            ? { sort: Number(result.sort_order) }
            : {}),
          ...(result.amount != null ? { amt: Number(result.amount) } : {}),
          ...(result.status !== null && result.status !== undefined
            ? { sts: result.status }
            : {}),
          ...(result.pay_on_date != null
            ? { payOn: this.normalizeDateToNoonUTC(result.pay_on_date) }
            : {}),
          ...(result.paid_date != null
            ? { pdOn: this.normalizeDateToNoonUTC(result.paid_date) }
            : {}),
          upd: result.updated_at.toISOString(),
        } as ItemEventChange;

        results.push(transformed);
      }
    });

    // Publish a single bulk event
    // Get shared users for SSE event distribution
    const sharedUsers = await this.getSharedUserIds(budgetId);

    // Construct the bulk event payload expected by the frontend
    const bulkPayload: BulkChangeEvent = {
      eventType: 'bulk',
      operation: 'updated',
      budgetId,
      timestamp: new Date().toISOString(),
      correlationId: this.correlationId,
      userId: this.firebaseUid || userId,
      sharedUserIds: sharedUsers,
      changes: results.map((change) => ({
        entityType: 'item-event' as const,
        entityId: String(change.pos), // Using pos as ID for item-event in bulk handler logic (see ApiService.ts)
        data: change,
      })),
    };

    await this.publishEvent(bulkPayload);

    return results;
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
}

// Export singleton instance

// Factory function to create repository with options
export function createItemEventChangeRepository(
  options?: RepositoryOptions,
): ItemEventChangeRepository {
  return new ItemEventChangeRepository(options);
}
