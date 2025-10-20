/**
 * Atomic Operations Service
 * Handles complex multi-step operations with full transaction support
 * Ensures data consistency across multiple tables
 */

import { sql, transaction } from '../db/config';
import {
  createCompositeChangeEvent,
  createBulkChangeEvent,
  HistoryChangeEvent,
  createBaseEvent,
} from '../types/events';

export class AtomicOperations {
  constructor() {}

  /**
   * Resolve an item event atomically
   * This involves:
   * 1. Finding the change record
   * 2. Creating a history entry
   * 3. Updating the item's resolved positions
   * 4. Marking the change as in history
   * 5. Updating account balance if needed
   * 6. Emitting appropriate events
   */
  async resolveItemEvent(
    userId: string,
    budgetId: string,
    itemId: string,
    position: number,
    _correlationId?: string,
  ): Promise<{
    success: boolean;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    historyItem?: any;
    error?: string;
  }> {
    return await transaction(async (tx) => {
      // 1. Find the change record
      const changeResult = await tx`
        SELECT c.*, i.name as item_name, i.account_id, i.category_id
        FROM item_event_changes c
        JOIN items i ON c.item_id = i.id
        WHERE c.item_id = ${itemId} AND c.position = ${position} AND c.budget_id = ${budgetId}
      `;

      if (changeResult.length === 0) {
        return { success: false, error: 'Change record not found' };
      }

      const change = changeResult[0];

      // 2. Create history entry
      const historyItem = {
        id: `${itemId}-${position}-${Date.now()}`,
        budgetId,
        itemId,
        itemName: change.item_name,
        accountId: change.account_id,
        categoryId: change.category_id,
        amount: change.paid_date ? change.amount : 0,
        date:
          change.paid_date || change.pay_on_date || new Date().toISOString(),
        status: 'resolved',
        resolvedAt: new Date().toISOString(),
        resolvedBy: userId,
        changeId: change.id,
        position,
        metadata: {
          originalAmount: change.amount,
          originalDate: change.pay_on_date,
          actualAmount: change.amount,
          actualDate: change.paid_date,
          notes: change.description,
        },
      };

      const historyResult = await tx`
        INSERT INTO history (
          id, budget_id, item_id, item_name, account_id, category_id,
          amount, date, status, resolved_at, resolved_by, change_id,
          position, metadata, created_at
        ) VALUES (
          ${historyItem.id},
          ${historyItem.budgetId},
          ${historyItem.itemId},
          ${historyItem.itemName},
          ${historyItem.accountId},
          ${historyItem.categoryId},
          ${historyItem.amount},
          ${historyItem.date},
          ${historyItem.status},
          ${historyItem.resolvedAt},
          ${historyItem.resolvedBy},
          ${historyItem.changeId},
          ${historyItem.position},
          ${JSON.stringify(historyItem.metadata)},
          NOW()
        )
        RETURNING *
      `;

      // 3. Update item's resolved positions
      await tx`
        UPDATE items
        SET resolved_positions = array_append(COALESCE(resolved_positions, ARRAY[]::INTEGER[]), ${position}::INTEGER),
            updated_at = NOW()
        WHERE id = ${itemId} AND budget_id = ${budgetId}
      `;

      // 4. Mark change as in history
      await tx`
        UPDATE item_event_changes
        SET in_history = true,
            history_id = ${historyItem.id},
            updated_at = NOW()
        WHERE id = ${change.id}
      `;

      // 5. Update account balance if needed
      if (change.account_id && change.amount) {
        await tx`
          UPDATE accounts
          SET balance = balance + ${change.amount},
              updated_at = NOW()
          WHERE id = ${change.account_id} AND budget_id = ${budgetId}
        `;
      }

      // 6. Emit event
      const _event: HistoryChangeEvent = {
        ...createBaseEvent('history', 'created', userId),
        eventType: 'history',
        entityId: historyItem.id,
        budgetId: historyItem.budgetId,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        data: historyItem as any,
      };
      // In a real implementation, emit this event via SSE or event bus

      return {
        success: true,
        historyItem: historyResult[0],
      };
    }).catch((error) => {
      console.error('Error resolving item event:', error);
      return {
        success: false,
        error:
          error instanceof Error ? error.message : 'Unknown error occurred',
      };
    });
  }

  /**
   * Bulk restore operation - restores budgets, accounts, categories, and items atomically
   * Expects data in frontend format (with abbreviated field names)
   */
  async bulkRestore(
    userId: string,
    data: {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      budget: any; // Frontend budget format with abbreviated fields
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      accounts: any[]; // Frontend account format
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      categories: any[]; // Frontend category format
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      items: any[]; // Frontend item format
    },
    _correlationId?: string,
  ): Promise<{
    success: boolean;
    budgetId?: string;
    counts?: {
      accounts: number;
      categories: number;
      items: number;
    };
    error?: string;
  }> {
    return await transaction(async (tx) => {
      // 1. Create budget - convert from frontend format
      const budgetResult = await tx`
        INSERT INTO budgets (
          user_id, name, currency, sort_order
        ) VALUES (
          ${userId},
          ${data.budget.nm || data.budget.name || 'New Budget'},
          ${data.budget.cur || data.budget.currency || 'USD'},
          ${data.budget.so || data.budget.sortOrder || 0}
        )
        RETURNING id
      `;

      const budgetId = budgetResult[0].id;

      // 2. Create accounts - convert from frontend format
      for (const account of data.accounts) {
        await tx`
          INSERT INTO accounts (
            budget_id, name, type, balance, sort_order
          ) VALUES (
            ${budgetId},
            ${account.nm || account.name},
            ${account.typ || account.type || 'checking'},
            ${account.bal || account.balance || 0},
            ${account.so || account.sortOrder || 0}
          )
        `;
      }

      // 3. Create categories - convert from frontend format
      for (const category of data.categories) {
        await tx`
          INSERT INTO categories (
            budget_id, name, type, sort_order
          ) VALUES (
            ${budgetId},
            ${category.nm || category.name},
            ${category.typ || category.type || 'expense'},
            ${category.so || category.sortOrder || 0}
          )
        `;
      }

      // 4. Create items - convert from frontend format
      for (const item of data.items) {
        // Get account and category IDs if provided
        let accountId = null;
        let categoryId = null;

        if (item.act || item.accountId || item.account) {
          const accountKey = item.act || item.accountId || item.account;
          const accountResult = await tx`
            SELECT id FROM accounts
            WHERE budget_id = ${budgetId}
              AND (id = ${accountKey} OR name = ${accountKey})
            LIMIT 1
          `;
          accountId = accountResult[0]?.id || null;
        }

        if (item.cat || item.categoryId || item.category) {
          const categoryKey = item.cat || item.categoryId || item.category;
          const categoryResult = await tx`
            SELECT id FROM categories
            WHERE budget_id = ${budgetId}
              AND (id = ${categoryKey} OR name = ${categoryKey})
            LIMIT 1
          `;
          categoryId = categoryResult[0]?.id || null;
        }

        await tx`
          INSERT INTO items (
            budget_id, account_id, category_id, name, schedules,
            tracking_mode, sort_order, resolved_positions
          ) VALUES (
            ${budgetId},
            ${accountId},
            ${categoryId},
            ${item.nm || item.name},
            ${JSON.stringify(item.sch || item.schedules || [])},
            ${item.trk || item.trackingMode || false},
            ${item.so || item.sortOrder || 0},
            ${item.res || item.resolvedPositions || []}
          )
        `;
      }

      // 5. Update totals
      await tx`
        UPDATE budgets
        SET
          total_accounts = (SELECT COUNT(*) FROM accounts WHERE budget_id = ${budgetId}),
          total_categories = (SELECT COUNT(*) FROM categories WHERE budget_id = ${budgetId}),
          total_items = (SELECT COUNT(*) FROM items WHERE budget_id = ${budgetId}),
          updated_at = NOW()
        WHERE id = ${budgetId}
      `;

      // 6. Emit composite event
      const _event = createCompositeChangeEvent(
        'created',
        {
          budgets: [budgetId],
          accounts: data.accounts.map((_, i) => `account-${i}`),
          categories: data.categories.map((_, i) => `category-${i}`),
          items: data.items.map((_, i) => `item-${i}`),
        },
        {
          action: 'backup-restore',
          primaryEntityId: budgetId,
          description: `Restored budget with ${data.accounts.length} accounts, ${data.categories.length} categories, ${data.items.length} items`,
        },
        userId,
        budgetId,
        undefined,
        _correlationId,
      );

      return {
        success: true,
        budgetId,
        counts: {
          accounts: data.accounts.length,
          categories: data.categories.length,
          items: data.items.length,
        },
      };
    }).catch((error) => {
      console.error('Error in bulk restore:', error);
      return {
        success: false,
        error:
          error instanceof Error ? error.message : 'Unknown error occurred',
      };
    });
  }

  /**
   * Batch resolve multiple items in a single transaction
   */
  async batchResolve(
    userId: string,
    budgetId: string,
    resolutions: Array<{
      itemId: string;
      position: number;
      actualAmount?: number;
      actualDate?: string;
      notes?: string;
    }>,
    _correlationId?: string,
  ): Promise<{
    success: boolean;
    resolved: number;
    failed: number;
    errors: string[];
  }> {
    return await transaction(async (tx) => {
      let resolved = 0;
      let failed = 0;
      const errors: string[] = [];

      for (const resolution of resolutions) {
        try {
          // Find the change record
          const changeResult = await tx`
            SELECT c.*, i.name as item_name, i.account_id, i.category_id
            FROM item_event_changes c
            JOIN items i ON c.item_id = i.id
            WHERE c.item_id = ${resolution.itemId}
              AND c.position = ${resolution.position}
              AND c.budget_id = ${budgetId}
              AND c.in_history = false
          `;

          if (changeResult.length === 0) {
            failed++;
            errors.push(
              `Change not found for item ${resolution.itemId} at position ${resolution.position}`,
            );
            continue;
          }

          const change = changeResult[0];

          // Create history entry
          const historyId = `${resolution.itemId}-${resolution.position}-${Date.now()}`;

          await tx`
            INSERT INTO history (
              id, budget_id, item_id, item_name, account_id, category_id,
              amount, date, status, resolved_at, resolved_by, change_id,
              position, metadata, created_at
            ) VALUES (
              ${historyId},
              ${budgetId},
              ${resolution.itemId},
              ${change.item_name},
              ${change.account_id},
              ${change.category_id},
              ${resolution.actualAmount || change.amount || 0},
              ${resolution.actualDate || change.paid_date || change.pay_on_date || new Date().toISOString()},
              'resolved',
              NOW(),
              ${userId},
              ${change.id},
              ${resolution.position},
              ${JSON.stringify({
                originalAmount: change.amount,
                originalDate: change.pay_on_date,
                actualAmount: resolution.actualAmount || change.amount,
                actualDate: resolution.actualDate || change.paid_date,
                notes: resolution.notes || change.notes,
              })},
              NOW()
            )
          `;

          // Update item's resolved positions
          await tx`
            UPDATE items
            SET resolved_positions = array_append(
                  COALESCE(resolved_positions, ARRAY[]::INTEGER[]),
                  ${resolution.position}::INTEGER
                ),
                updated_at = NOW()
            WHERE id = ${resolution.itemId} AND budget_id = ${budgetId}
          `;

          // Mark change as in history
          await tx`
            UPDATE item_event_changes
            SET in_history = true,
                history_id = ${historyId},
                updated_at = NOW()
            WHERE id = ${change.id}
          `;

          // Update account balance if needed
          if (
            change.account_id &&
            (resolution.actualAmount || change.act_amt)
          ) {
            const amount = resolution.actualAmount || change.act_amt;
            await tx`
              UPDATE accounts
              SET balance = balance + ${amount},
                  updated_at = NOW()
              WHERE id = ${change.account_id} AND budget_id = ${budgetId}
            `;
          }

          resolved++;
        } catch (error) {
          failed++;
          errors.push(`Failed to resolve item ${resolution.itemId}: ${error}`);
        }
      }

      // Emit bulk change event
      const _event = createBulkChangeEvent(
        resolutions.map((r) => ({
          entityType: 'item' as const,
          entityId: r.itemId,
          data: null,
        })),
        {
          action: 'batch-edit' as const,
          description: `Batch resolved ${resolved} items, ${failed} failed`,
        },
        budgetId,
        userId,
        undefined,
        _correlationId,
      );

      return {
        success: resolved > 0,
        resolved,
        failed,
        errors,
      };
    }).catch((error) => {
      console.error('Error in batch resolve:', error);
      return {
        success: false,
        resolved: 0,
        failed: resolutions.length,
        errors: [
          error instanceof Error ? error.message : 'Unknown error occurred',
        ],
      };
    });
  }

  /**
   * Clone a budget with all its data
   */
  async cloneBudget(
    userId: string,
    sourceBudgetId: string,
    newBudgetName: string,
    options: {
      includeHistory?: boolean;
      includeResolved?: boolean;
      includeChanges?: boolean;
    } = {},
    _correlationId?: string,
  ): Promise<{
    success: boolean;
    newBudgetId?: string;
    error?: string;
  }> {
    return await transaction(async (tx) => {
      // 1. Verify source budget exists and user has access
      const sourceBudget = await tx`
        SELECT * FROM budgets
        WHERE id = ${sourceBudgetId}
          AND user_id = ${userId}
      `;

      if (sourceBudget.length === 0) {
        return {
          success: false,
          error: 'Source budget not found or access denied',
        };
      }

      // 2. Create new budget
      const newBudgetResult = await tx`
        INSERT INTO budgets (
          user_id, name, currency, sort_order
        ) VALUES (
          ${userId},
          ${newBudgetName},
          ${sourceBudget[0].currency},
          ${sourceBudget[0].sort_order}
        )
        RETURNING id
      `;

      const newBudgetId = newBudgetResult[0].id;

      // 3. Clone accounts (creating mapping for foreign keys)
      const accountMap = new Map<string, string>();

      const accounts = await tx`
        SELECT * FROM accounts
        WHERE budget_id = ${sourceBudgetId}
      `;

      for (const account of accounts) {
        const newAccount = await tx`
          INSERT INTO accounts (
            budget_id, name, type, balance, sort_order
          ) VALUES (
            ${newBudgetId},
            ${account.name},
            ${account.type},
            ${account.balance},
            ${account.sort_order}
          )
          RETURNING id
        `;
        accountMap.set(account.id, newAccount[0].id);
      }

      // 4. Clone categories (creating mapping for foreign keys)
      const categoryMap = new Map<string, string>();

      const categories = await tx`
        SELECT * FROM categories
        WHERE budget_id = ${sourceBudgetId}
      `;

      for (const category of categories) {
        const newCategory = await tx`
          INSERT INTO categories (
            budget_id, name, type, sort_order
          ) VALUES (
            ${newBudgetId},
            ${category.name},
            ${category.type},
            ${category.sort_order}
          )
          RETURNING id
        `;
        categoryMap.set(category.id, newCategory[0].id);
      }

      // 5. Clone items
      const itemMap = new Map<string, string>();

      const items = await tx`
        SELECT * FROM items
        WHERE budget_id = ${sourceBudgetId}
      `;

      for (const item of items) {
        const newItem = await tx`
          INSERT INTO items (
            budget_id, account_id, category_id, name, schedules,
            tracking_mode, sort_order, resolved_positions
          ) VALUES (
            ${newBudgetId},
            ${item.account_id ? accountMap.get(item.account_id) || null : null},
            ${item.category_id ? categoryMap.get(item.category_id) || null : null},
            ${item.name},
            ${item.schedules},
            ${item.tracking_mode},
            ${item.sort_order},
            ${options.includeResolved ? item.resolved_positions : []}
          )
          RETURNING id
        `;
        itemMap.set(item.id, newItem[0].id);
      }

      // 6. Optionally clone changes
      if (options.includeChanges) {
        const changes = await tx`
          SELECT * FROM item_event_changes
          WHERE budget_id = ${sourceBudgetId}
            ${options.includeResolved ? sql`` : sql`AND in_history = false`}
        `;

        for (const change of changes) {
          const newItemId = itemMap.get(change.item_id);
          if (newItemId) {
            await tx`
              INSERT INTO item_event_changes (
                budget_id, item_id, pos, dt, amt, act_dt, act_amt,
                notes, in_history, history_id, created_at
              ) VALUES (
                ${newBudgetId},
                ${newItemId},
                ${change.pos},
                ${change.dt},
                ${change.amt},
                ${change.act_dt},
                ${change.act_amt},
                ${change.notes},
                ${options.includeHistory ? change.in_history : false},
                ${options.includeHistory ? change.history_id : null},
                NOW()
              )
            `;
          }
        }
      }

      // 7. Optionally clone history
      if (options.includeHistory) {
        const history = await tx`
          SELECT * FROM history
          WHERE budget_id = ${sourceBudgetId}
        `;

        for (const entry of history) {
          const newItemId = itemMap.get(entry.item_id);
          const newAccountId = entry.account_id
            ? accountMap.get(entry.account_id) || null
            : null;
          const newCategoryId = entry.category_id
            ? categoryMap.get(entry.category_id) || null
            : null;

          if (newItemId) {
            await tx`
              INSERT INTO history (
                budget_id, item_id, item_name, account_id, category_id,
                amount, date, status, resolved_at, resolved_by, change_id,
                position, metadata, created_at
              ) VALUES (
                ${newBudgetId},
                ${newItemId},
                ${entry.item_name},
                ${newAccountId || null},
                ${newCategoryId || null},
                ${entry.amount},
                ${entry.date},
                ${entry.status},
                ${entry.resolved_at},
                ${entry.resolved_by},
                ${entry.change_id},
                ${entry.position},
                ${entry.metadata},
                NOW()
              )
            `;
          }
        }
      }

      // 8. Update totals
      await tx`
        UPDATE budgets
        SET
          total_accounts = (SELECT COUNT(*) FROM accounts WHERE budget_id = ${newBudgetId}),
          total_categories = (SELECT COUNT(*) FROM categories WHERE budget_id = ${newBudgetId}),
          total_items = (SELECT COUNT(*) FROM items WHERE budget_id = ${newBudgetId}),
          updated_at = NOW()
        WHERE id = ${newBudgetId}
      `;

      return {
        success: true,
        newBudgetId,
      };
    }).catch((error) => {
      console.error('Error cloning budget:', error);
      return {
        success: false,
        error:
          error instanceof Error ? error.message : 'Unknown error occurred',
      };
    });
  }

  /**
   * Bulk resolve multiple transaction matches atomically
   * Handles both regular items (always resolve) and tracking items (resolve only if sum >= budgeted amount)
   */
  async bulkResolveTransactions(
    userId: string,
    budgetId: string,
    matches: Array<{
      itemId: string;
      eventPos: number;
      isTracking: boolean;
      transaction: {
        amount: number;
        date: string;
        description: string;
        hash: string;
      };
      matchReason: string;
      confidence: number;
    }>,
    correlationId?: string,
  ): Promise<{
    success: boolean;
    resolvedCount: number;
    transactionsAddedCount: number;
    failedCount: number;
    failures: Array<{
      itemId: string;
      eventPos: number;
      error: string;
    }>;
  }> {
    return await transaction(async (tx) => {
      let resolvedCount = 0;
      let transactionsAddedCount = 0;
      let failedCount = 0;
      const failures: Array<{
        itemId: string;
        eventPos: number;
        error: string;
      }> = [];

      for (const match of matches) {
        try {
          // Step 1: Try to find a change record (may or may not exist)
          const changeResult = await tx`
            SELECT
              c.*,
              i.name as item_name,
              i.account_id,
              i.category_id,
              i.track_actuals,
              a.name as account_name,
              cat.name as category_name,
              cat.type as category_type,
              cat.foreground_color,
              cat.background_color,
              cat.icon_name
            FROM item_event_changes c
            JOIN items i ON c.item_id = i.id
            LEFT JOIN accounts a ON i.account_id = a.id
            LEFT JOIN categories cat ON i.category_id = cat.id
            WHERE c.item_id = ${match.itemId}
              AND c.position = ${match.eventPos}
              AND c.budget_id = ${budgetId}
              AND c.in_history = false
          `;

          let eventData;
          let changeId = null;

          if (changeResult.length === 0) {
            // No change record - fetch item data directly and use scheduled event
            // First, check if item exists in ANY budget for debugging
            const debugResult = await tx`
              SELECT i.id, i.budget_id, i.name
              FROM items i
              WHERE i.id = ${match.itemId}
            `;

            console.log(
              `[Bulk Resolution] [${correlationId}] Debug - Item ${match.itemId}:`,
              debugResult.length === 0
                ? 'NOT FOUND in any budget'
                : `Found in budget ${debugResult[0].budget_id}, name: ${debugResult[0].name}`,
            );
            console.log(
              `[Bulk Resolution] [${correlationId}] Expected budget: ${budgetId}`,
            );

            const itemResult = await tx`
              SELECT
                i.name,
                i.account_id,
                i.category_id,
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
              WHERE i.id = ${match.itemId}
                AND i.budget_id = ${budgetId}
            `;

            if (itemResult.length === 0) {
              failedCount++;
              const errorMsg =
                debugResult.length === 0
                  ? 'Item not found in any budget (may have been deleted)'
                  : `Item belongs to different budget (${debugResult[0].budget_id})`;
              failures.push({
                itemId: match.itemId,
                eventPos: match.eventPos,
                error: errorMsg,
              });
              continue;
            }

            // Use scheduled event data (no change record exists)
            eventData = {
              item_name: itemResult[0].name,
              account_id: itemResult[0].account_id,
              category_id: itemResult[0].category_id,
              track_actuals: itemResult[0].track_actuals,
              account_name: itemResult[0].account_name,
              category_name: itemResult[0].category_name,
              category_type: itemResult[0].category_type,
              foreground_color: itemResult[0].foreground_color,
              background_color: itemResult[0].background_color,
              icon_name: itemResult[0].icon_name,
              // For unmodified scheduled events, use transaction amount as budgeted amount
              amt: Math.abs(match.transaction.amount),
              pay_on_date: match.transaction.date,
              name: null,
              description: null,
            };
          } else {
            // Change record exists - use it
            eventData = changeResult[0];
            changeId = changeResult[0].id;
          }

          const isTrackingItem = eventData.track_actuals === true;

          // Step 2: If tracking item, add transaction first
          if (isTrackingItem) {
            // Check if hash already exists (idempotency)
            const hashExists = await tx`
              SELECT 1 FROM transaction_hashes
              WHERE item_id = ${match.itemId} AND hash = ${match.transaction.hash}
            `;

            if (hashExists.length === 0) {
              // Insert transaction (links to ephemeral event by item_id + position)
              // Mark as bank-reconciled since it comes from bank statement matching
              await tx`
                INSERT INTO transactions (
                  item_id,
                  position,
                  amount,
                  date,
                  description,
                  source
                ) VALUES (
                  ${match.itemId},
                  ${match.eventPos},
                  ${match.transaction.amount},
                  ${match.transaction.date},
                  ${match.transaction.description},
                  'bank-reconciled'
                )
              `;

              // Insert hash for deduplication
              await tx`
                INSERT INTO transaction_hashes (
                  item_id,
                  hash,
                  processed_date
                ) VALUES (
                  ${match.itemId},
                  ${match.transaction.hash},
                  ${match.transaction.date}
                )
                ON CONFLICT (item_id, hash) DO NOTHING
              `;

              transactionsAddedCount++;
            }

            // Step 3: Check if total transactions >= budgeted amount
            const transactionSumResult = await tx`
              SELECT COALESCE(SUM(ABS(amount)), 0)::INTEGER as total
              FROM transactions
              WHERE item_id = ${match.itemId} AND position = ${match.eventPos}
            `;

            const totalSpent = transactionSumResult[0].total;
            const budgetedAmount = Math.abs(eventData.amt || 0);

            // Only resolve if sum meets or exceeds budgeted amount
            if (totalSpent < budgetedAmount) {
              console.log(
                `[Bulk Resolution] [${correlationId}] Item ${match.itemId} pos ${match.eventPos}: ` +
                  `Transaction added but not resolving (${totalSpent} < ${budgetedAmount})`,
              );
              continue; // Skip resolution, only transaction was added
            }

            console.log(
              `[Bulk Resolution] [${correlationId}] Item ${match.itemId} pos ${match.eventPos}: ` +
                `Resolving (${totalSpent} >= ${budgetedAmount})`,
            );
          }

          // Step 4: Resolve the event (for regular items always, for tracking items only if threshold met)
          // Create history entry (let database generate UUID)
          const historyResult = await tx`
            INSERT INTO history (
              budget_id,
              item_id,
              position,
              status,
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
              transaction_hash,
              change_id,
              created_at
            ) VALUES (
              ${budgetId},
              ${match.itemId},
              ${match.eventPos},
              'R',
              ${eventData.pay_on_date || new Date().toISOString()},
              ${eventData.name || eventData.item_name},
              ${eventData.description || null},
              ${match.transaction.amount},
              ${eventData.amt || match.transaction.amount},
              ${match.transaction.date},
              ${eventData.account_id},
              ${eventData.account_name || null},
              ${eventData.category_id},
              ${eventData.category_type || null},
              ${eventData.category_name || null},
              ${eventData.foreground_color || null},
              ${eventData.background_color || null},
              ${eventData.icon_name || null},
              ${match.transaction.hash},
              ${changeId},
              NOW()
            )
            RETURNING id
          `;

          const historyId = historyResult[0].id;

          // Insert into item_resolved_positions
          await tx`
            INSERT INTO item_resolved_positions (
              item_id,
              position,
              resolved_at
            ) VALUES (
              ${match.itemId},
              ${match.eventPos},
              NOW()
            )
            ON CONFLICT (item_id, position) DO NOTHING
          `;

          // Mark change as in history (only if change record exists)
          if (changeId) {
            await tx`
              UPDATE item_event_changes
              SET in_history = true,
                  history_id = ${historyId},
                  updated_at = NOW()
              WHERE id = ${changeId}
            `;
          }

          // Update account balance
          if (eventData.account_id && match.transaction.amount) {
            await tx`
              UPDATE accounts
              SET balance = balance + ${match.transaction.amount},
                  updated_at = NOW()
              WHERE id = ${eventData.account_id} AND budget_id = ${budgetId}
            `;
          }

          resolvedCount++;
        } catch (error) {
          failedCount++;
          failures.push({
            itemId: match.itemId,
            eventPos: match.eventPos,
            error: error instanceof Error ? error.message : 'Unknown error',
          });
          console.error(
            `[Bulk Resolution] [${correlationId}] Failed to resolve item ${match.itemId} pos ${match.eventPos}:`,
            error,
          );
        }
      }

      console.log(`[Bulk Resolution] [${correlationId}] Final results:`, {
        resolvedCount,
        transactionsAddedCount,
        failedCount,
      });

      return {
        success: resolvedCount > 0 || transactionsAddedCount > 0,
        resolvedCount,
        transactionsAddedCount,
        failedCount,
        failures,
      };
    }).catch((error) => {
      console.error('[Bulk Resolution] Transaction failed:', error);
      return {
        success: false,
        resolvedCount: 0,
        transactionsAddedCount: 0,
        failedCount: matches.length,
        failures: matches.map((m) => ({
          itemId: m.itemId,
          eventPos: m.eventPos,
          error: error instanceof Error ? error.message : 'Transaction failed',
        })),
      };
    });
  }
}

// Export singleton instance
export const atomicOperations = new AtomicOperations();
