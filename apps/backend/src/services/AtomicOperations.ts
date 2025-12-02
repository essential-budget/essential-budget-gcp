/**
 * Atomic Operations Service
 * Handles complex multi-step operations with full transaction support
 * Ensures data consistency across multiple tables
 */

import { transaction } from '../db/config';
import { createHistoryRepository } from '../repositories/history.repository';
import { createItemRepository } from '../repositories/item.repository';
import { createItemEventChangeRepository } from '../repositories/item-event-change.repository';
import { createBudgetRepository } from '../repositories/budget.repository';
import { createAccountRepository } from '../repositories/account.repository';
import { createCategoryRepository } from '../repositories/category.repository';
import { createTransactionRepository } from '../repositories/transaction.repository';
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
      // 1. Find the change record with all needed data (via repository)
      const changeRepository = createItemEventChangeRepository({
        transactionClient: tx,
        correlationId,
      });
      const change = await changeRepository.findChangeWithItemDataRaw(
        itemId,
        position,
        budgetId,
      );

      if (!change) {
        return { success: false, error: 'Change record not found' };
      }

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
      // Create repositories with transaction client
      const budgetRepository = createBudgetRepository({
        transactionClient: tx,
        correlationId,
      });
      const accountRepository = createAccountRepository({
        transactionClient: tx,
        correlationId,
      });
      const categoryRepository = createCategoryRepository({
        transactionClient: tx,
        correlationId,
      });
      const itemRepository = createItemRepository({
        transactionClient: tx,
        correlationId,
      });

      // 1. Create budget - convert from frontend format
      const budgetId = await budgetRepository.createForRestore(userId, {
        name: data.budget.nm || data.budget.name || 'New Budget',
        currency: data.budget.cur || data.budget.currency || 'USD',
        sortOrder: data.budget.so || data.budget.sortOrder || 0,
      });

      // 2. Create accounts - bulk insert for performance
      if (data.accounts.length > 0) {
        await accountRepository.bulkCreate(
          budgetId,
          data.accounts.map((a) => ({
            name: a.nm || a.name,
            type: a.typ || a.type || 'checking',
            balance: a.bal || a.balance || 0,
            sortOrder: a.so || a.sortOrder || 0,
          })),
        );
      }

      // 3. Create categories - bulk insert for performance
      if (data.categories.length > 0) {
        await categoryRepository.bulkCreate(
          budgetId,
          data.categories.map((c) => ({
            name: c.nm || c.name,
            type: c.typ || c.type || 'expense',
            sortOrder: c.so || c.sortOrder || 0,
          })),
        );
      }

      // 4. Build lookup maps for account/category resolution (2 queries vs N*2)
      const accountLookup = new Map<string, string>();
      const categoryLookup = new Map<string, string>();

      if (data.items.length > 0) {
        const [allAccounts, allCategories] = await Promise.all([
          accountRepository.findIdNamePairs(budgetId),
          categoryRepository.findIdNamePairs(budgetId),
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
        const itemsToCreate = data.items.map((item) => {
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

          return {
            accountId,
            categoryId,
            name: item.nm || item.name,
            schedules: JSON.stringify(item.sch || item.schedules || []),
            trackingMode: item.trk || item.trackingMode || false,
            sortOrder: item.so || item.sortOrder || 0,
            resolvedPositions: item.res || item.resolvedPositions || [],
          };
        });

        await itemRepository.bulkCreate(budgetId, itemsToCreate);
      }

      // 6. Update totals
      await budgetRepository.updateTotals(budgetId);

      // 7. Publish composite event for SSE broadcast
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

      // Batch fetch ALL change records in a single query (via repository)
      const itemIds = resolutions.map((r) => r.itemId);
      const positions = resolutions.map((r) => r.position);

      const changeRepository = createItemEventChangeRepository({
        transactionClient: tx,
        correlationId,
      });
      const allChanges = await changeRepository.findChangesWithItemDataRaw(
        budgetId,
        itemIds,
        positions,
      );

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

      // 1a. Batch fetch ALL change records (via repository)
      const changeRepository = createItemEventChangeRepository({
        transactionClient: tx,
        correlationId,
      });
      const allChanges = await changeRepository.findChangesWithFullDetailsRaw(
        budgetId,
        itemIdArray,
        positionArray,
      );

      // Build lookup map for O(1) access (using '|' separator since UUIDs contain dashes)
      const changeMap = new Map<string, (typeof allChanges)[0]>();
      for (const change of allChanges) {
        const key = `${change.item_id}|${change.position}`;
        changeMap.set(key, change);
      }

      // 1b. Batch fetch ALL item data (for items without changes) via repository
      const itemRepository = createItemRepository({
        transactionClient: tx,
        correlationId,
      });
      const allItems = await itemRepository.findByIdsWithFullDetailsRaw(
        allItemIds,
        budgetId,
      );

      const itemMap = new Map<string, (typeof allItems)[0]>();
      for (const item of allItems) {
        itemMap.set(item.id, item);
      }

      // 1c. Batch fetch ALL schedule amounts (1 query instead of N) via repository
      const scheduleMap = await itemRepository.findScheduleAmountsByItemIds(allItemIds);

      // 1d. Batch check ALL transaction hashes (1 query instead of N) via repository
      const transactionRepository = createTransactionRepository({
        transactionClient: tx,
        correlationId,
      });
      const allHashes = matches.map((m) => m.transaction.hash);
      const allHashItemIds = matches.map((m) => m.itemId);

      const existingHashSet = await transactionRepository.findExistingHashes(
        allHashItemIds,
        allHashes,
      );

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

        // Security check: Verify item belongs to this budget before inserting
        // Items were fetched with budget_id filter - if not in map, item doesn't belong to this budget
        const eventKey = `${match.itemId}|${match.eventPos}`;
        const hasChange = changeMap.has(eventKey);
        const hasItem = itemMap.has(match.itemId);
        if (!hasChange && !hasItem) {
          console.warn(`>>> [BULK-RESOLVE] SECURITY: Skipping item ${match.itemId} - not in budget ${budgetId}`);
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

      // 2a. Batch insert all transactions via repository
      // Include budget_id for partition routing (required after transactions table partitioning)
      if (txItemIds.length > 0) {
        const transactionsToInsert = txItemIds.map((itemId, i) => ({
          itemId,
          position: txPositions[i],
          amount: txAmounts[i],
          date: txDates[i],
          description: txDescriptions[i],
          hash: txHashes[i],
        }));
        await transactionRepository.bulkInsert(budgetId, transactionsToInsert);

        // 2b. Batch insert all hashes via repository
        const hashesToInsert = txItemIds.map((itemId, i) => ({
          itemId,
          hash: txHashes[i],
          date: txDates[i],
        }));
        await transactionRepository.bulkInsertHashes(hashesToInsert);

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

        // Batch insert minimal change records for tracking items (via repository)
        if (trackingEventsNeedingChanges.length > 0) {
          await changeRepository.bulkCreateMinimal(
            budgetId,
            trackingEventsNeedingChanges.map((e) => ({
              itemId: e.itemId,
              position: e.pos,
            })),
          );

          console.log(
            `[Bulk Resolution] [${correlationId}] Created ${trackingEventsNeedingChanges.length} change records for tracking items`,
          );
        }
      }

      // ============================================================
      // BATCH PHASE 3: Calculate all transaction sums (1 query) via repository
      // ============================================================

      const txSumMap = await transactionRepository.getSumsByItemPositions(
        budgetId,
        itemIdArray,
        positionArray,
      );

      // ============================================================
      // PHASE 4: Process each event using cached data
      // ============================================================

      // Track which events were actually resolved (for SSE event)
      const resolvedEventKeys: string[] = [];
      // Track tracking items that had transactions added but weren't resolved
      const updatedTrackingEventKeys: string[] = [];
      // Track created history IDs for SSE event
      const createdHistoryIds: string[] = [];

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
            // Track this event for SSE update - transactions were added but not resolved
            updatedTrackingEventKeys.push(eventKey);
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

          const historyId = await historyRepository.createHistoryEntry(
            userId,
            budgetId,
            itemEventData,
            ItemEventStatus.Resolved,
            { skipSSE: true }, // Bulk operation - caller publishes consolidated SSE event
          );

          resolvedCount++;
          resolvedEventKeys.push(eventKey); // Track for SSE event
          createdHistoryIds.push(historyId); // Track history for SSE event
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
      // Include both resolved events AND tracking items that had transactions added
      const allAffectedEventKeys = [...resolvedEventKeys, ...updatedTrackingEventKeys];

      if (allAffectedEventKeys.length > 0 || createdHistoryIds.length > 0) {
        // Get unique item IDs from all affected events
        const affectedItemIds = [...new Set(allAffectedEventKeys.map(key => key.split('|')[0]))];

        // Fetch updated items with full category/account data
        // This happens inside the transaction so we get the updated res arrays
        const itemRepository = createItemRepository({ transactionClient: tx, correlationId });
        const updatedItems = await Promise.all(
          affectedItemIds.map(itemId => itemRepository.findById(itemId))
        );
        const validItems = updatedItems.filter(Boolean);

        // Fetch change records for tracking items that need UI updates
        // These have new transactions but aren't resolved yet
        let changeRecordsData: unknown[] = [];
        if (updatedTrackingEventKeys.length > 0) {
          const changeRecordIds = updatedTrackingEventKeys.map(key => {
            const [itemId, pos] = key.split('|');
            return { itemId, position: parseInt(pos, 10) };
          });
          changeRecordsData = await changeRepository.findByItemPositions(
            budgetId,
            changeRecordIds,
          );
        }

        // Fetch history records for resolved events (critical for real-time sync)
        let historyRecordsData: unknown[] = [];
        if (createdHistoryIds.length > 0) {
          const historyRecords = await tx`
            SELECT
              h.id,
              h.status as sts,
              h.created_at as dt,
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
              c.foreground_color as clr,
              c.background_color as bg,
              c.icon_name as icn
            FROM history h
            LEFT JOIN categories c ON h.category_id = c.id
            WHERE h.id = ANY(${createdHistoryIds}) AND h.budget_id = ${budgetId}
          `;

          historyRecordsData = historyRecords.map((h) => ({
            id: h.id,
            sts: h.sts,
            dt: h.dt instanceof Date ? h.dt.toISOString() : h.dt,
            itmId: h.itmId,
            pos: h.pos,
            due: h.due instanceof Date ? h.due.toISOString() : h.due,
            nm: h.nm,
            ...(h.des && { des: h.des }),
            amt: Number(h.amt),
            ...(h.pd && { pd: h.pd instanceof Date ? h.pd.toISOString() : h.pd }),
            ...(h.bgtAmt && { bgtAmt: Number(h.bgtAmt) }),
            ...(h.actNm && { actNm: h.actNm }),
            catId: h.catId || '',
            catTyp: h.catTyp,
            catNm: h.catNm,
            ...(h.icn && { icn: h.icn }),
            ...(h.clr && { clr: h.clr }),
            ...(h.bg && { bg: h.bg }),
            upd: (h.dt instanceof Date ? h.dt : new Date(h.dt as string)).toISOString(),
          }));
        }

        // Create composite event with full data
        // IMPORTANT: Use firebaseUid for SSE routing (connections keyed by Firebase UID, not PostgreSQL user ID)
        const sseUserId = firebaseUid || userId; // Fallback to userId if firebaseUid not provided
        const event = createCompositeChangeEvent(
          'updated',
          {
            items: affectedItemIds,
            // changeRecords format: "itemId|pos" - frontend removes resolved ones from changesSubject
            changeRecords: resolvedEventKeys,
            // Include history IDs so frontend knows to update history grid
            history: createdHistoryIds,
          },
          {
            action: 'batch-resolve',
            primaryEntityId: budgetId,
            description: `Bulk resolved ${resolvedCount} events, added transactions to ${updatedTrackingEventKeys.length} tracking items`, // sql-injection-ignore: log message, not SQL
          },
          sseUserId,
          budgetId,
          undefined,
          correlationId,
        );

        // Add full item, change record, and history data to the event (CRITICAL for scalability)
        // changeRecordsData contains tracking items that had transactions added but weren't resolved
        // historyRecordsData contains new history entries for resolved events
        // The frontend should update these in its subjects
        (event as typeof event & { data: { items: unknown[]; updatedChangeRecords?: unknown[]; history?: unknown[] } }).data = {
          items: validItems,
          updatedChangeRecords: changeRecordsData,
          history: historyRecordsData,
        };

        // Publish to Redis (non-blocking)
        redisService.publish('data-changes', event).catch((error) => {
          console.error('Failed to publish bulk resolve transactions event:', error);
        });

        console.log(`[Bulk Resolution] [${correlationId}] SSE event published with ${validItems.length} items, ${changeRecordsData.length} change records, ${historyRecordsData.length} history records`);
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
