/**
 * Atomic Operations Service
 * Handles complex multi-step operations with full transaction support
 * Ensures data consistency across multiple tables
 */

import { transaction } from '../db/config';
import { createHistoryRepository } from '../repositories/history.repository';
import { createItemRepository } from '../repositories/item.repository';
import { ItemEventStatus } from '@my-eb-app/shared';
import {
  createCompositeChangeEvent,
  createBulkChangeEvent,
} from '../types/events';
import { redisService } from './redis';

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
    correlationId?: string,
  ): Promise<{
    success: boolean;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    historyItem?: any;
    error?: string;
  }> {
    return await transaction(async (tx) => {
      // 1. Find the change record with all needed data
      const changeResult = await tx`
        SELECT
          c.*,
          i.name as item_name,
          i.description as item_description,
          i.account_id,
          i.category_id
        FROM item_event_changes c
        JOIN items i ON c.item_id = i.id
        WHERE c.item_id = ${itemId}
          AND c.position = ${position}
          AND c.budget_id = ${budgetId}
      `;

      if (changeResult.length === 0) {
        return { success: false, error: 'Change record not found' };
      }

      const change = changeResult[0];

      // 2. Use shared createHistoryEntry to avoid code duplication
      const historyRepository = createHistoryRepository({
        transactionClient: tx,
        correlationId,
      });

      // Construct itemEvent object for createHistoryEntry
      // pay_on_date is the effective date the user sees in the grid
      const effectiveDate = change.pay_on_date || new Date();
      const effectiveDescription = change.description || change.item_description || undefined;

      const itemEventData = {
        id: itemId,
        pos: position,
        dueOn: effectiveDate, // Use pay_on_date as the effective due date
        amt: change.amount || 0,
        schedule: { amt: change.amount || 0 },
        item: {
          id: itemId,
          nm: change.name || change.item_name,
          des: effectiveDescription,
          act: change.account_id || undefined,
          cat: change.category_id || undefined,
          xfr: undefined,
        },
        change: {
          id: change.id,
          nm: change.name || undefined,
          des: effectiveDescription,
          amt: change.amount || undefined,
          act: change.account_id || undefined,
          cat: change.category_id || undefined,
          xfr: undefined,
          pdOn: change.paid_date ? new Date(change.paid_date) : undefined,
        },
      };

      await historyRepository.createHistoryEntry(
        userId,
        budgetId,
        itemEventData,
        ItemEventStatus.Resolved,
      );

      return {
        success: true,
        historyItem: { itemId, position }, // Minimal return data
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
    correlationId?: string,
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

      // 2. Create accounts - bulk insert for performance
      if (data.accounts.length > 0) {
        const accountNames = data.accounts.map((a) => a.nm || a.name);
        const accountTypes = data.accounts.map(
          (a) => a.typ || a.type || 'checking',
        );
        const accountBalances = data.accounts.map(
          (a) => a.bal || a.balance || 0,
        );
        const accountSortOrders = data.accounts.map(
          (a) => a.so || a.sortOrder || 0,
        );

        await tx`
          INSERT INTO accounts (budget_id, name, type, balance, sort_order)
          SELECT
            ${budgetId}::uuid,
            unnest(${accountNames}::text[]),
            unnest(${accountTypes}::text[]),
            unnest(${accountBalances}::numeric[]),
            unnest(${accountSortOrders}::int[])
        `;
      }

      // 3. Create categories - bulk insert for performance
      if (data.categories.length > 0) {
        const categoryNames = data.categories.map((c) => c.nm || c.name);
        const categoryTypes = data.categories.map(
          (c) => c.typ || c.type || 'expense',
        );
        const categorySortOrders = data.categories.map(
          (c) => c.so || c.sortOrder || 0,
        );

        await tx`
          INSERT INTO categories (budget_id, name, type, sort_order)
          SELECT
            ${budgetId}::uuid,
            unnest(${categoryNames}::text[]),
            unnest(${categoryTypes}::text[]),
            unnest(${categorySortOrders}::int[])
        `;
      }

      // 4. Build lookup maps for account/category resolution (2 queries vs N*2)
      const accountLookup = new Map<string, string>();
      const categoryLookup = new Map<string, string>();

      if (data.items.length > 0) {
        const [allAccounts, allCategories] = await Promise.all([
          tx<Array<{ id: string; name: string }>>`
            SELECT id, name FROM accounts WHERE budget_id = ${budgetId}
          `,
          tx<Array<{ id: string; name: string }>>`
            SELECT id, name FROM categories WHERE budget_id = ${budgetId}
          `,
        ]);

        // Map by both id and name (case-insensitive for names)
        for (const acc of allAccounts) {
          accountLookup.set(acc.id, acc.id);
          accountLookup.set(acc.name.toLowerCase(), acc.id);
        }
        for (const cat of allCategories) {
          categoryLookup.set(cat.id, cat.id);
          categoryLookup.set(cat.name.toLowerCase(), cat.id);
        }
      }

      // 5. Create items - bulk insert with cached lookups
      if (data.items.length > 0) {
        const itemAccountIds: (string | null)[] = [];
        const itemCategoryIds: (string | null)[] = [];
        const itemNames: string[] = [];
        const itemSchedules: string[] = [];
        const itemTrackingModes: boolean[] = [];
        const itemSortOrders: number[] = [];
        const itemResolvedPositions: number[][] = [];

        for (const item of data.items) {
          // Resolve account using cached lookup (O(1) vs O(query))
          let accountId: string | null = null;
          const accountKey = item.act || item.accountId || item.account;
          if (accountKey) {
            accountId =
              accountLookup.get(accountKey) ||
              accountLookup.get(String(accountKey).toLowerCase()) ||
              null;
          }

          // Resolve category using cached lookup (O(1) vs O(query))
          let categoryId: string | null = null;
          const categoryKey = item.cat || item.categoryId || item.category;
          if (categoryKey) {
            categoryId =
              categoryLookup.get(categoryKey) ||
              categoryLookup.get(String(categoryKey).toLowerCase()) ||
              null;
          }

          itemAccountIds.push(accountId);
          itemCategoryIds.push(categoryId);
          itemNames.push(item.nm || item.name);
          itemSchedules.push(JSON.stringify(item.sch || item.schedules || []));
          itemTrackingModes.push(item.trk || item.trackingMode || false);
          itemSortOrders.push(item.so || item.sortOrder || 0);
          itemResolvedPositions.push(item.res || item.resolvedPositions || []);
        }

        // Bulk insert all items in a single query
        await tx`
          INSERT INTO items (
            budget_id, account_id, category_id, name, schedules,
            tracking_mode, sort_order, resolved_positions
          )
          SELECT
            ${budgetId}::uuid,
            unnest(${itemAccountIds}::uuid[]),
            unnest(${itemCategoryIds}::uuid[]),
            unnest(${itemNames}::text[]),
            unnest(${itemSchedules}::jsonb[]),
            unnest(${itemTrackingModes}::boolean[]),
            unnest(${itemSortOrders}::int[]),
            unnest(${itemResolvedPositions}::int[][])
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

      // 6. Publish composite event for SSE broadcast
      const event = createCompositeChangeEvent(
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
        correlationId,
      );

      // Publish to Redis (non-blocking)
      redisService.publish('data-changes', event).catch((error) => {
        console.error('Failed to publish restore event:', error);
      });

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
    correlationId?: string,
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

      // Batch fetch ALL change records in a single query (1 query vs N)
      const itemIds = resolutions.map((r) => r.itemId);
      const positions = resolutions.map((r) => r.position);

      const allChanges = await tx`
        SELECT
          c.*,
          i.name as item_name,
          i.description as item_description,
          i.account_id,
          i.category_id
        FROM item_event_changes c
        JOIN items i ON c.item_id = i.id
        WHERE c.budget_id = ${budgetId}
          AND c.in_history = false
          AND (c.item_id, c.position) IN (
            SELECT unnest(${itemIds}::uuid[]), unnest(${positions}::int[])
          )
      `;

      // Build lookup map for O(1) access
      const changeMap = new Map<string, (typeof allChanges)[0]>();
      for (const change of allChanges) {
        const key = `${change.item_id}-${change.position}`;
        changeMap.set(key, change);
      }

      for (const resolution of resolutions) {
        try {
          // Use cached lookup (O(1) vs O(query))
          const key = `${resolution.itemId}-${resolution.position}`;
          const change = changeMap.get(key);

          if (!change) {
            failed++;
            errors.push(
              `Change not found for item ${resolution.itemId} at position ${resolution.position}`,
            );
            continue;
          }

          // Use shared createHistoryEntry to avoid code duplication
          const historyRepository = createHistoryRepository({
            transactionClient: tx,
            correlationId,
          });

          // pay_on_date is the effective date the user sees in the grid
          const effectiveDate = change.pay_on_date || new Date();
          const effectiveDescription = resolution.notes || change.description || change.item_description || undefined;

          const itemEventData = {
            id: resolution.itemId,
            pos: resolution.position,
            dueOn: effectiveDate, // Use pay_on_date as the effective due date
            amt: resolution.actualAmount || change.amount || 0,
            actualAmount: resolution.actualAmount, // For tracked spending
            schedule: { amt: change.amount || 0 },
            item: {
              id: resolution.itemId,
              nm: change.name || change.item_name,
              des: effectiveDescription,
              act: change.account_id || undefined,
              cat: change.category_id || undefined,
              xfr: undefined,
            },
            change: {
              id: change.id,
              nm: change.name || undefined,
              des: effectiveDescription,
              amt: change.amount || undefined,
              act: change.account_id || undefined,
              cat: change.category_id || undefined,
              xfr: undefined,
              pdOn: resolution.actualDate
                ? new Date(resolution.actualDate)
                : change.paid_date
                  ? new Date(change.paid_date)
                  : undefined,
            },
          };

          await historyRepository.createHistoryEntry(
            userId,
            budgetId,
            itemEventData,
            ItemEventStatus.Resolved,
            { skipSSE: true }, // Batch operation - caller publishes consolidated SSE event
          );

          resolved++;
        } catch (error) {
          failed++;
          errors.push(`Failed to resolve item ${resolution.itemId}: ${error}`);
        }
      }

      // Publish bulk change event for SSE broadcast
      if (resolved > 0) {
        const event = createBulkChangeEvent(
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
          correlationId,
        );

        // Publish to Redis (non-blocking)
        redisService.publish('data-changes', event).catch((error) => {
          console.error('Failed to publish batch resolve event:', error);
        });
      }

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
   * Bulk resolve multiple transaction matches atomically
   * Handles both regular items (always resolve) and tracking items (resolve only if sum >= budgeted amount)
   *
   * Key behavior:
   * - Groups matches by itemId+eventPos to handle multiple transactions for one event
   * - Creates ONE history record per event (not per transaction)
   * - Archives transactions by setting in_history flag for tracked spending display
   */
  async bulkResolveTransactions(
    userId: string,
    budgetId: string,
    matches: Array<{
      itemId: string;
      eventPos: number;
      eventDueDate: string; // ISO date string of the scheduled due date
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
    firebaseUid?: string, // Firebase UID for SSE routing (connections keyed by Firebase UID, not PostgreSQL user ID)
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

      // Step 1: Group matches by itemId+eventPos
      // Multiple transactions for the same event should be processed together
      // Use '|' as separator since UUIDs contain dashes
      const groupedMatches = new Map<
        string,
        Array<(typeof matches)[0]>
      >();
      for (const match of matches) {
        const key = `${match.itemId}|${match.eventPos}`;
        if (!groupedMatches.has(key)) {
          groupedMatches.set(key, []);
        }
        groupedMatches.get(key)!.push(match);
      }

      console.log(
        `[Bulk Resolution] [${correlationId}] Grouped ${matches.length} matches into ${groupedMatches.size} events`,
      );

      // ============================================================
      // BATCH PHASE 1: Fetch all data upfront (1 query each vs N)
      // ============================================================

      const allItemIds = [...new Set(matches.map((m) => m.itemId))];
      const allEventKeys = [...groupedMatches.keys()];
      const itemIdArray = allEventKeys.map((k) => k.split('|')[0]);
      const positionArray = allEventKeys.map((k) => parseInt(k.split('|')[1]));

      // 1a. Batch fetch ALL change records (1 query instead of N)
      const allChanges = await tx`
        SELECT
          c.*,
          i.name as item_name,
          i.description as item_description,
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
        FROM item_event_changes c
        JOIN items i ON c.item_id = i.id
        LEFT JOIN accounts a ON i.account_id = a.id
        LEFT JOIN categories cat ON i.category_id = cat.id
        WHERE c.budget_id = ${budgetId}
          AND c.in_history = false
          AND (c.item_id, c.position) IN (
            SELECT unnest(${itemIdArray}::uuid[]), unnest(${positionArray}::int[])
          )
      `;

      // Build lookup map for O(1) access (using '|' separator since UUIDs contain dashes)
      const changeMap = new Map<string, (typeof allChanges)[0]>();
      for (const change of allChanges) {
        const key = `${change.item_id}|${change.position}`;
        changeMap.set(key, change);
      }

      // 1b. Batch fetch ALL item data (for items without changes)
      const allItems = await tx`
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
        WHERE i.id = ANY(${allItemIds}::uuid[])
          AND i.budget_id = ${budgetId}
      `;

      const itemMap = new Map<string, (typeof allItems)[0]>();
      for (const item of allItems) {
        itemMap.set(item.id, item);
      }

      // 1c. Batch fetch ALL schedule amounts (1 query instead of N)
      const allSchedules = await tx`
        SELECT DISTINCT ON (item_id)
          item_id,
          amount
        FROM schedules
        WHERE item_id = ANY(${allItemIds}::uuid[])
        ORDER BY item_id, created_at ASC
      `;

      const scheduleMap = new Map<string, number>();
      for (const schedule of allSchedules) {
        scheduleMap.set(schedule.item_id, Math.abs(Number(schedule.amount)));
      }

      // 1d. Batch check ALL transaction hashes (1 query instead of N)
      const allHashes = matches.map((m) => m.transaction.hash);
      const allHashItemIds = matches.map((m) => m.itemId);

      const existingHashes = await tx`
        SELECT item_id, hash
        FROM transaction_hashes
        WHERE (item_id, hash) IN (
          SELECT unnest(${allHashItemIds}::uuid[]), unnest(${allHashes}::text[])
        )
      `;

      const existingHashSet = new Set<string>();
      for (const row of existingHashes) {
        existingHashSet.add(`${row.item_id}-${row.hash}`);
      }

      // ============================================================
      // BATCH PHASE 2: Insert all transactions (1 multi-value INSERT)
      // ============================================================

      // Filter out duplicate hashes and build arrays for batch insert
      const txItemIds: string[] = [];
      const txPositions: number[] = [];
      const txAmounts: number[] = [];
      const txDates: string[] = [];
      const txDescriptions: string[] = [];
      const txHashes: string[] = [];

      for (const match of matches) {
        const hashKey = `${match.itemId}-${match.transaction.hash}`;
        if (existingHashSet.has(hashKey)) {
          console.log(`>>> [BULK-RESOLVE] DUPLICATE hash skipped: ${match.transaction.hash.slice(0, 12)}...`);
          continue;
        }

        // Add to batch arrays
        txItemIds.push(match.itemId);
        txPositions.push(match.eventPos);
        txAmounts.push(match.transaction.amount);
        txDates.push(match.transaction.date);
        txDescriptions.push(match.transaction.description);
        txHashes.push(match.transaction.hash);

        // Mark as "to be inserted" so we don't re-add
        existingHashSet.add(hashKey);
        transactionsAddedCount++;
      }

      // 2a. Batch insert all transactions
      if (txItemIds.length > 0) {
        await tx`
          INSERT INTO transactions (
            item_id, position, amount, date, description, source, hash
          )
          SELECT
            unnest(${txItemIds}::uuid[]),
            unnest(${txPositions}::int[]),
            unnest(${txAmounts}::numeric[]),
            unnest(${txDates}::date[]),
            unnest(${txDescriptions}::text[]),
            'bank-reconciled',
            unnest(${txHashes}::text[])
        `;

        // 2b. Batch insert all hashes
        await tx`
          INSERT INTO transaction_hashes (item_id, hash, processed_date)
          SELECT
            unnest(${txItemIds}::uuid[]),
            unnest(${txHashes}::text[]),
            unnest(${txDates}::date[])
          ON CONFLICT (item_id, hash) DO NOTHING
        `;

        // 2c. Create change records for tracking items that don't have one
        // This ensures transactions are visible in the UI (frontend joins transactions via item_event_changes)
        // Build list of tracking item events that need change records
        const trackingEventsNeedingChanges: Array<{ itemId: string; pos: number }> = [];
        for (const match of matches) {
          if (!match.isTracking) continue;
          const eventKey = `${match.itemId}|${match.eventPos}`;
          // If no existing change record, we need to create one
          if (!changeMap.has(eventKey)) {
            // Avoid duplicates in our list
            const alreadyAdded = trackingEventsNeedingChanges.some(
              (e) => e.itemId === match.itemId && e.pos === match.eventPos,
            );
            if (!alreadyAdded) {
              trackingEventsNeedingChanges.push({
                itemId: match.itemId,
                pos: match.eventPos,
              });
            }
          }
        }

        // Batch insert minimal change records for tracking items
        if (trackingEventsNeedingChanges.length > 0) {
          const changeItemIds = trackingEventsNeedingChanges.map((e) => e.itemId);
          const changePositions = trackingEventsNeedingChanges.map((e) => e.pos);

          await tx`
            INSERT INTO item_event_changes (budget_id, item_id, position, in_history)
            SELECT
              ${budgetId},
              unnest(${changeItemIds}::uuid[]),
              unnest(${changePositions}::int[]),
              false
            ON CONFLICT (item_id, position) WHERE in_history = false DO NOTHING
          `;

          console.log(
            `[Bulk Resolution] [${correlationId}] Created ${trackingEventsNeedingChanges.length} change records for tracking items`,
          );
        }
      }

      // ============================================================
      // BATCH PHASE 3: Calculate all transaction sums (1 query)
      // ============================================================

      const txSums = await tx`
        SELECT
          item_id,
          position,
          COALESCE(SUM(ABS(amount)), 0)::INTEGER as total_spent
        FROM transactions
        WHERE (item_id, position) IN (
          SELECT unnest(${itemIdArray}::uuid[]), unnest(${positionArray}::int[])
        )
          AND in_history = false
        GROUP BY item_id, position
      `;

      const txSumMap = new Map<string, number>();
      for (const row of txSums) {
        const key = `${row.item_id}|${row.position}`;
        txSumMap.set(key, row.total_spent);
      }

      // ============================================================
      // PHASE 4: Process each event using cached data
      // ============================================================

      // Track which events were actually resolved (for SSE event)
      const resolvedEventKeys: string[] = [];

      for (const [eventKey, eventMatches] of groupedMatches) {
        const firstMatch = eventMatches[0];
        const { itemId, eventPos } = firstMatch;

        try {
          // Get event data from cache
          const change = changeMap.get(eventKey);
          const item = itemMap.get(itemId);

          if (!change && !item) {
            failedCount++;
            failures.push({
              itemId,
              eventPos,
              error: 'Item not found',
            });
            continue;
          }

          let eventData;
          let changeId = null;
          let scheduledAmount = scheduleMap.get(itemId) || 0;

          if (!change) {
            // No change record - use item data
            eventData = {
              item_name: item!.name,
              account_id: item!.account_id,
              category_id: item!.category_id,
              transfer_to_account_id: item!.transfer_to_account_id,
              track_actuals: item!.track_actuals,
              account_name: item!.account_name,
              category_name: item!.category_name,
              category_type: item!.category_type,
              foreground_color: item!.foreground_color,
              background_color: item!.background_color,
              icon_name: item!.icon_name,
              amt: scheduledAmount,
              pay_on_date: null,
              name: null,
              description: item!.description,
            };
          } else {
            // Change record exists - use it
            eventData = change;
            changeId = change.id;

            // For scheduled amount, prefer change.amt if set, otherwise use schedule
            if (change.amt != null) {
              scheduledAmount = Math.abs(change.amt);
            }
          }

          const isTrackingItem = eventData.track_actuals === true;
          const totalSpent = txSumMap.get(eventKey) || 0;
          const budgetedAmount = scheduledAmount;

          console.log(`>>> [BULK-RESOLVE] Processing event ${eventKey}: isTracking=${isTrackingItem}, totalSpent=${totalSpent}, budgeted=${budgetedAmount}`);

          // For tracking items, check if we should resolve
          if (isTrackingItem && totalSpent < budgetedAmount) {
            console.log(`>>> [BULK-RESOLVE] NOT resolving: spent (${totalSpent}) < budgeted (${budgetedAmount})`);
            continue; // Skip resolution, transactions were added
          }

          console.log(`>>> [BULK-RESOLVE] RESOLVING event ${eventKey}: ${eventMatches.length} txs, total=${totalSpent}`);

          // Determine due date and paid date
          const earliestTransactionDate = eventMatches.reduce(
            (earliest, m) =>
              !earliest || m.transaction.date < earliest
                ? m.transaction.date
                : earliest,
            '' as string,
          );

          const dueDate = firstMatch.eventDueDate;

          // Use shared createHistoryEntry
          const historyRepository = createHistoryRepository({
            transactionClient: tx,
            correlationId,
          });

          const effectiveDescription = eventData.description || eventData.item_description || undefined;

          const itemEventData = {
            id: itemId,
            pos: eventPos,
            dueOn: new Date(dueDate),
            amt: budgetedAmount,
            actualAmount: totalSpent,
            schedule: { amt: budgetedAmount },
            item: {
              id: itemId,
              nm: eventData.name || eventData.item_name,
              des: effectiveDescription,
              act: eventData.account_id || undefined,
              cat: eventData.category_id || undefined,
              xfr: eventData.transfer_to_account_id || undefined,
            },
            change: changeId
              ? {
                  id: changeId,
                  nm: eventData.name || undefined,
                  des: effectiveDescription,
                  amt: eventData.amt || undefined,
                  act: eventData.account_id || undefined,
                  cat: eventData.category_id || undefined,
                  xfr: eventData.transfer_to_account_id || undefined,
                  pdOn: earliestTransactionDate
                    ? new Date(earliestTransactionDate)
                    : undefined,
                }
              : undefined,
          };

          await historyRepository.createHistoryEntry(
            userId,
            budgetId,
            itemEventData,
            ItemEventStatus.Resolved,
            { skipSSE: true }, // Bulk operation - caller publishes consolidated SSE event
          );

          resolvedCount++;
          resolvedEventKeys.push(eventKey); // Track for SSE event
        } catch (error) {
          failedCount++;
          failures.push({
            itemId,
            eventPos,
            error: error instanceof Error ? error.message : 'Unknown error',
          });
          console.error(
            `[Bulk Resolution] [${correlationId}] Failed to resolve event ${eventKey}:`,
            error,
          );
        }
      }

      console.log(`[Bulk Resolution] [${correlationId}] Final results:`, {
        resolvedCount,
        transactionsAddedCount,
        failedCount,
      });

      // Publish composite SSE event with FULL DATA (scalable - no client refetch needed)
      if (resolvedEventKeys.length > 0) {
        // Get unique item IDs from resolved events
        const resolvedItemIds = [...new Set(resolvedEventKeys.map(key => key.split('|')[0]))];

        // Fetch updated items with full category/account data
        // This happens inside the transaction so we get the updated res arrays
        const itemRepository = createItemRepository({ transactionClient: tx, correlationId });
        const updatedItems = await Promise.all(
          resolvedItemIds.map(itemId => itemRepository.findById(itemId))
        );
        const validItems = updatedItems.filter(Boolean);

        // Create composite event with full data
        // IMPORTANT: Use firebaseUid for SSE routing (connections keyed by Firebase UID, not PostgreSQL user ID)
        const sseUserId = firebaseUid || userId; // Fallback to userId if firebaseUid not provided
        const event = createCompositeChangeEvent(
          'updated',
          {
            items: resolvedItemIds,
            // changeRecords format: "itemId|pos" - frontend removes these from changesSubject
            changeRecords: resolvedEventKeys,
          },
          {
            action: 'batch-resolve',
            primaryEntityId: budgetId,
            description: `Bulk resolved ${resolvedCount} events from ${transactionsAddedCount} transactions`,
          },
          sseUserId,
          budgetId,
          undefined,
          correlationId,
        );

        // Add full item data to the event (CRITICAL for scalability)
        (event as typeof event & { data: { items: unknown[] } }).data = {
          items: validItems,
        };

        // Publish to Redis (non-blocking)
        redisService.publish('data-changes', event).catch((error) => {
          console.error('Failed to publish bulk resolve transactions event:', error);
        });

        console.log(`[Bulk Resolution] [${correlationId}] SSE event published with ${validItems.length} items`);
      }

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
