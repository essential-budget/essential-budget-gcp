/**
 * Atomic Operations Service
 * Handles complex multi-step operations with full transaction support
 * Ensures data consistency across multiple tables
 */

import { BaseRepository } from '../repositories/base.repository';
import { createHistoryRepository } from '../repositories/history.repository';
import { createFlowRepository } from '../repositories/flow.repository';
import { createFlowEventChangeRepository } from '../repositories/flow-event-change.repository';
import { createBudgetRepository } from '../repositories/budget.repository';
import { createAccountRepository } from '../repositories/account.repository';
import { createCategoryRepository } from '../repositories/category.repository';
import { createTransactionRepository } from '../repositories/transaction.repository';
import { FlowEventStatus } from '@my-eb-app/shared';
import { createCompositeChangeEvent } from '../types/events';
import {
  buildFromChangeRecord,
  buildFromBulkEventData,
  type ChangeWithFlowData,
  type BulkEventData,
} from './history-builder.service';
import { mapBulkResolveError } from '../utils/bulk-resolve-error';

export class AtomicOperations {
  constructor() {}

  /**
   * Resolve a flow event atomically
   * This involves:
   * 1. Finding the change record
   * 2. Creating a history entry
   * 3. Updating the flow resolved positions
   * 4. Marking the change as in history
   * 5. Updating account balance if needed
   * 6. Emitting appropriate events
   */
  async resolveFlowEvent(
    pgUserId: string,
    budgetId: string,
    flowId: string,
    position: number,
    correlationId?: string,
    firebaseUid?: string, // Firebase UID for SSE routing (connections keyed by Firebase UID, not PostgreSQL user ID)
  ): Promise<{
    success: boolean;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    historyItem?: any;
    error?: string;
  }> {
    // withTransaction threads a shared eventQueue through txOptions so child
    // repository events publish AFTER commit (a direct transaction() left the
    // queue out: history's composite event fired mid-transaction, becoming a
    // phantom on rollback, and without firebaseUid it had no SSE routing).
    return await BaseRepository.withTransaction(
      async (_tx, txOptions) => {
        // 1. Find the change record with all needed data (via repository with RLS)
        const changeRepository = createFlowEventChangeRepository(txOptions);
        const change = await changeRepository.findChangeWithFlowDataRaw(
          pgUserId,
          flowId,
          position,
          budgetId,
        );

        if (!change) {
          return { success: false, error: 'Change record not found' };
        }

        // 2. Use shared createHistoryEntry to avoid code duplication
        const historyRepository = createHistoryRepository(txOptions);

        // Build itemEvent object for createHistoryEntry
        const flowEventData = buildFromChangeRecord(
          change as ChangeWithFlowData,
        );

        await historyRepository.createHistoryEntry(
          pgUserId,
          budgetId,
          flowEventData,
          FlowEventStatus.Resolved,
        );

        return {
          success: true,
          historyItem: { flowId, position }, // Minimal return data
        };
      },
      { correlationId, firebaseUid },
    ).catch((error) => {
      console.error('Error resolving flow event:', error);
      return {
        success: false,
        error:
          error instanceof Error ? error.message : 'Unknown error occurred',
      };
    });
  }

  /**
   * Bulk restore operation - restores budgets, accounts, categories, and flows atomically
   * Expects data in frontend format (with abbreviated field names; the parsed
   * canonical budget-data shape carries the `flows` array key, slice 5.1)
   */
  async bulkRestore(
    pgUserId: string,
    data: {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      budget: any; // Frontend budget format with abbreviated fields
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      accounts: any[]; // Frontend account format
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      categories: any[]; // Frontend category format
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      flows: any[]; // Frontend flow format
    },
    correlationId?: string,
    firebaseUid?: string, // Firebase UID for SSE routing (connections keyed by Firebase UID, not PostgreSQL user ID)
  ): Promise<{
    success: boolean;
    budgetId?: string;
    counts?: {
      accounts: number;
      categories: number;
      flows: number;
    };
    error?: string;
  }> {
    return await BaseRepository.withTransaction(
      async (_tx, txOptions) => {
        // Create repositories sharing the transaction client and event queue
        const budgetRepository = createBudgetRepository(txOptions);
        const accountRepository = createAccountRepository(txOptions);
        const categoryRepository = createCategoryRepository(txOptions);
        const flowRepository = createFlowRepository(txOptions);

        // 1. Create budget - convert from frontend format
        const budgetId = await budgetRepository.createForRestore(pgUserId, {
          name: data.budget.nm || data.budget.name || 'New Budget',
          currency: data.budget.cur || data.budget.currency || 'USD',
          sortOrder: data.budget.so || data.budget.sortOrder || 0,
        });

        // 2. Create accounts - bulk insert for performance
        if (data.accounts.length > 0) {
          await accountRepository.bulkCreate(
            pgUserId,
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
            pgUserId,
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

        if (data.flows.length > 0) {
          const [allAccounts, allCategories] = await Promise.all([
            accountRepository.findIdNamePairs(pgUserId, budgetId),
            categoryRepository.findIdNamePairs(pgUserId, budgetId),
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

        // 5. Create flows - bulk insert with cached lookups
        if (data.flows.length > 0) {
          const itemsToCreate = data.flows.map((item) => {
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
              schedules: JSON.stringify(item.sch || item.schedules || []), // Schedules contain res/del arrays
              trackingMode: item.trk || item.trackingMode || false,
              sortOrder: item.so || item.sortOrder || 0,
            };
          });

          await flowRepository.bulkCreate(pgUserId, budgetId, itemsToCreate);
        }

        // 6. Update totals
        await budgetRepository.updateTotals(budgetId);

        // 7. Queue composite event for SSE broadcast (published after commit).
        // Routing requires the Firebase UID; pgUserId is kept as a fallback for
        // callers that predate the firebaseUid parameter.
        const event = createCompositeChangeEvent(
          'created',
          {
            budgets: [budgetId],
            accounts: data.accounts.map((_, i) => `account-${i}`),
            categories: data.categories.map((_, i) => `category-${i}`),
            flows: data.flows.map((_, i) => `flow-${i}`),
          },
          {
            action: 'backup-restore',
            primaryEntityId: budgetId,
            description: `Restored budget with ${data.accounts.length} accounts, ${data.categories.length} categories, ${data.flows.length} flows`,
          },
          firebaseUid || pgUserId,
          budgetId,
          undefined,
          correlationId,
        );
        txOptions.eventQueue!.push(event);

        return {
          success: true,
          budgetId,
          counts: {
            accounts: data.accounts.length,
            categories: data.categories.length,
            flows: data.flows.length,
          },
        };
      },
      { correlationId, firebaseUid },
    ).catch((error) => {
      console.error('Error in bulk restore:', error);
      return {
        success: false,
        error:
          error instanceof Error ? error.message : 'Unknown error occurred',
      };
    });
  }

  /**
   * Bulk resolve multiple transaction matches atomically
   * Handles both regular flows (always resolve) and tracking flows (resolve only if sum >= budgeted amount)
   *
   * Key behavior:
   * - Groups matches by itemId+eventPos to handle multiple transactions for one event
   * - Creates ONE history record per event (not per transaction)
   * - Archives transactions by setting in_history flag for tracked spending display
   */
  async bulkResolveTransactions(
    pgUserId: string,
    budgetId: string,
    matches: Array<{
      itemId: string;
      scheduleId: string; // Required: identifies which schedule's res/del array to update
      eventPos: number;
      eventDueDate: string; // ISO date string of the scheduled due date
      isTracking: boolean;
      transaction: {
        amount: number;
        date: string;
        description: string;
        hash: string;
        // Optional provenance; defaults preserve the Plaid path. Receipt-itemized
        // posting (Step 3) passes source='manual' + the origin receiptId.
        source?: string;
        receiptId?: string | null;
      };
      matchReason: string;
      confidence: number;
    }>,
    correlationId?: string,
    firebaseUid?: string, // Firebase UID for SSE routing (connections keyed by Firebase UID, not PostgreSQL user ID)
    options?: {
      // Receipt-itemized posting (Step 3) fills the budget EVENT but leaves the
      // account balance to Plaid/manual (matching today's Record mode and
      // avoiding a balance-side double-count). The Plaid path leaves this off and
      // keeps applying balance impact as before.
      skipBalanceImpact?: boolean;
      // Slice 7b / D9: tags the composite event's balance-change signal so the
      // mobile balance-toast hook can attribute the change. Defaults to
      // 'transaction' (manual matching / Plaid-derived resolution); the receipt
      // confirm passes 'receipt'.
      balanceSource?: 'receipt' | 'transaction' | 'plaid';
    },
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
    return await BaseRepository.withTransaction(
      async (tx, txOptions) => {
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
        const groupedMatches = new Map<string, Array<(typeof matches)[0]>>();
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

        // Track account IDs whose balances were touched anywhere in this batch
        // (via per-insert balance impact in Phase 2 or via the no-tx resolve
        // branch in Phase 4). Used by the composite SSE payload below.
        const affectedAccountIds = new Set<string>();
        // Slice 7b / D9: server-authoritative per-account before/after for the
        // balance toast. Keyed by accountId; `before` is captured at the FIRST
        // impact in the batch and `after` at the LAST, so an account touched more
        // than once reports its true net change.
        const balanceChangeMap = new Map<
          string,
          { before: number; after: number }
        >();

        // ============================================================
        // BATCH PHASE 1: Fetch all data upfront (1 query each vs N)
        // ============================================================

        const allItemIds = [...new Set(matches.map((m) => m.itemId))];
        const allEventKeys = [...groupedMatches.keys()];
        const itemIdArray = allEventKeys.map((k) => k.split('|')[0]);
        const positionArray = allEventKeys.map((k) =>
          parseInt(k.split('|')[1]),
        );

        // 1a. Batch fetch ALL change records (via repository with RLS)
        const changeRepository = createFlowEventChangeRepository(txOptions);
        const allChanges = await changeRepository.findChangesWithFullDetailsRaw(
          pgUserId,
          budgetId,
          itemIdArray,
          positionArray,
        );

        // Build lookup map for O(1) access (using '|' separator since UUIDs contain dashes)
        const changeMap = new Map<string, (typeof allChanges)[0]>();
        for (const change of allChanges) {
          const key = `${change.flow_id}|${change.position}`;
          changeMap.set(key, change);
        }

        // 1b. Batch fetch ALL flow data (for flows without changes) via repository
        const flowRepository = createFlowRepository(txOptions);
        const allItems = await flowRepository.findByIdsWithFullDetailsRaw(
          pgUserId,
          allItemIds,
          budgetId,
        );

        const itemMap = new Map<string, (typeof allItems)[0]>();
        for (const item of allItems) {
          itemMap.set(item.id, item);
        }

        // 1c. Batch fetch ALL schedule amounts (1 query instead of N) via repository
        const scheduleMap = await flowRepository.findScheduleAmountsByFlowIds(
          pgUserId,
          allItemIds,
        );

        // 1d. Batch check ALL transaction hashes (1 query instead of N) via repository
        const transactionRepository = createTransactionRepository(txOptions);
        const allHashes = matches.map((m) => m.transaction.hash);
        const allHashItemIds = matches.map((m) => m.itemId);

        const existingHashSet = await transactionRepository.findExistingHashes(
          pgUserId,
          budgetId,
          allHashItemIds,
          allHashes,
        );

        // ============================================================
        // BATCH PHASE 2: Insert all transactions (1 multi-value INSERT)
        // ============================================================

        // Filter out duplicate hashes and build arrays for batch insert
        const txItemIds: string[] = [];
        const txScheduleIds: string[] = [];
        const txPositions: number[] = [];
        const txAmounts: number[] = [];
        const txDates: string[] = [];
        const txDescriptions: string[] = [];
        const txHashes: string[] = [];
        const txSources: string[] = [];
        const txReceiptIds: (string | null)[] = [];

        for (const match of matches) {
          const hashKey = `${match.itemId}-${match.transaction.hash}`;
          if (existingHashSet.has(hashKey)) {
            console.log(
              `>>> [BULK-RESOLVE] DUPLICATE hash skipped: ${match.transaction.hash.slice(0, 12)}...`,
            );
            continue;
          }

          // Security check: Verify item belongs to this budget before inserting
          // Items were fetched with budget_id filter - if not in map, item doesn't belong to this budget
          const eventKey = `${match.itemId}|${match.eventPos}`;
          const change = changeMap.get(eventKey);
          const hasItem = itemMap.has(match.itemId);
          if (!change && !hasItem) {
            console.warn(
              `>>> [BULK-RESOLVE] SECURITY: Skipping flow ${match.itemId} - not in budget ${budgetId}`,
            );
            continue;
          }

          // Use scheduleId from the match (passed by frontend from itemEvent.schId)
          // Fall back to change record for backward compatibility
          const scheduleId = match.scheduleId || change?.schedule_id;
          if (!scheduleId) {
            console.warn(
              `>>> [BULK-RESOLVE] Skipping transaction for ${match.itemId}: no schedule_id`,
            );
            continue;
          }

          // Add to batch arrays
          txItemIds.push(match.itemId);
          txScheduleIds.push(scheduleId);
          txPositions.push(match.eventPos);
          txAmounts.push(match.transaction.amount);
          txDates.push(match.transaction.date);
          txDescriptions.push(match.transaction.description);
          txHashes.push(match.transaction.hash);
          txSources.push(match.transaction.source ?? 'bank-reconciled');
          txReceiptIds.push(match.transaction.receiptId ?? null);

          // Mark as "to be inserted" within this call so we don't re-add the
          // same hash twice in one batch. The cross-call hash dedup is handled by
          // existingHashSet seeded from transaction_hashes; the per-row insert
          // count below reports how many rows actually landed (the unique-key
          // ON CONFLICT may still skip some).
          existingHashSet.add(hashKey);
        }

        // 2a. Batch insert all transactions via repository
        // Include budget_id for partition routing (required after transactions table partitioning)
        if (txItemIds.length > 0) {
          const transactionsToInsert = txItemIds.map((itemId, i) => ({
            flowId: itemId,
            scheduleId: txScheduleIds[i],
            position: txPositions[i],
            amount: txAmounts[i],
            date: txDates[i],
            description: txDescriptions[i],
            hash: txHashes[i],
            source: txSources[i],
            receiptId: txReceiptIds[i],
            // Slice 3c / D8: stamp whether this row's bank-balance impact is
            // applied below, so reversal reverses balance for exactly the rows
            // that moved it (immune to any later receipt-column mutation). Only
            // receipt-posted rows carry the flag; every other path leaves it
            // null. The whole batch shares one skipBalanceImpact, so the apply
            // block below moves balance iff this is true.
            balanceApplied:
              txReceiptIds[i] != null ? !options?.skipBalanceImpact : null,
          }));
          // bulkInsert is idempotent and returns the actually-inserted rows
          // (skipped duplicates count as success — already on file). We use
          // the returned rows below to apply per-account balance impact for
          // the rows that landed (not the ones skipped).
          const insertedTxRows = await transactionRepository.bulkInsert(
            pgUserId,
            budgetId,
            transactionsToInsert,
          );
          transactionsAddedCount += insertedTxRows.length;

          // Apply balance impact for newly-inserted transactions immediately,
          // regardless of whether the event eventually resolves. Sign comes
          // from each item's category type (income +, expense -, transfer
          // source -/dest +). createHistoryEntry no longer applies balance
          // changes when transactions exist on the event, so this is the
          // single source of balance updates for the bulk-resolve path.
          if (insertedTxRows.length > 0 && !options?.skipBalanceImpact) {
            const accountRepository = createAccountRepository(txOptions);
            const impact =
              await accountRepository.applyTransactionBalanceImpact(
                pgUserId,
                budgetId,
                insertedTxRows.map((r) => ({
                  flowId: r.flowId,
                  amount: Math.abs(r.amount),
                })),
              );
            for (const id of impact.affectedAccountIds) {
              affectedAccountIds.add(id);
            }
            // Slice 7b / D9: merge the per-account before/after, keeping the
            // earliest `before` and the latest `after` for the net change.
            for (const bc of impact.balanceChanges) {
              const existing = balanceChangeMap.get(bc.accountId);
              balanceChangeMap.set(bc.accountId, {
                before: existing?.before ?? bc.before,
                after: bc.after,
              });
            }
          }

          // 2b. Batch insert all hashes via repository (RLS via pgUserId)
          const hashesToInsert = txItemIds.map((itemId, i) => ({
            flowId: itemId,
            hash: txHashes[i],
            date: txDates[i],
          }));
          await transactionRepository.bulkInsertHashes(
            pgUserId,
            budgetId,
            hashesToInsert,
          );

          // 2c. Create change records for tracking flows that do not have one
          // This ensures transactions are visible in the UI (frontend joins transactions via flow_event_changes)
          // Build list of tracking flow events that need change records
          const trackingEventsNeedingChanges: Array<{
            itemId: string;
            scheduleId: string;
            pos: number;
          }> = [];
          for (const match of matches) {
            if (!match.isTracking) continue;
            if (!match.scheduleId) continue; // scheduleId required for change records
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
                  scheduleId: match.scheduleId,
                  pos: match.eventPos,
                });
              }
            }
          }

          // Batch insert minimal change records for tracking flows (via repository)
          // This creates the change record so transactions can be joined via schedule_id + position
          if (trackingEventsNeedingChanges.length > 0) {
            console.log(
              `[Bulk Resolution] [${correlationId}] Creating ${trackingEventsNeedingChanges.length} change records for tracking flows`,
            );
            await changeRepository.bulkCreateMinimal(
              pgUserId,
              budgetId,
              trackingEventsNeedingChanges.map((e) => ({
                flowId: e.itemId,
                scheduleId: e.scheduleId,
                position: e.pos,
              })),
            );
          }
        }

        // ============================================================
        // BATCH PHASE 3: Calculate all transaction sums (1 query) via repository
        // ============================================================

        const txSumMap = await transactionRepository.getSumsByFlowPositions(
          pgUserId,
          budgetId,
          itemIdArray,
          positionArray,
        );

        // ============================================================
        // PHASE 4: Process each event using cached data
        // ============================================================

        // Track which events were actually resolved (for SSE event)
        const resolvedEventKeys: string[] = [];
        // Track tracking flows that had transactions added but weren't resolved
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
                error: 'Flow not found',
              });
              continue;
            }

            let eventData;
            let changeId = null;
            let scheduledAmount = scheduleMap.get(itemId) || 0;

            if (!change) {
              // No change record - use item data
              eventData = {
                flow_name: item!.name,
                account_id: item!.account_id,
                category_id: item!.category_id,
                transfer_to_account_id: item!.transfer_to_account_id,
                track_actuals: item!.track_actuals,
                account_name: item!.account_name,
                category_name: item!.category_name,
                category_type: item!.category_type,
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

            console.log(
              `>>> [BULK-RESOLVE] Processing event ${eventKey}: isTracking=${isTrackingItem}, totalSpent=${totalSpent}, budgeted=${budgetedAmount}`,
            );

            // For tracking flows, check if we should resolve
            if (isTrackingItem && totalSpent < budgetedAmount) {
              console.log(
                `>>> [BULK-RESOLVE] NOT resolving: spent (${totalSpent}) < budgeted (${budgetedAmount})`,
              );
              // Track this event for SSE update - transactions were added but not resolved
              updatedTrackingEventKeys.push(eventKey);
              continue; // Skip resolution, transactions were added
            }

            console.log(
              `>>> [BULK-RESOLVE] RESOLVING event ${eventKey}: ${eventMatches.length} txs, total=${totalSpent}`,
            );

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
            const historyRepository = createHistoryRepository(txOptions);

            // Use scheduleId from the match (passed by frontend from itemEvent.schId)
            // Fall back to change record for backward compatibility
            const scheduleId = firstMatch.scheduleId || change?.schedule_id;
            if (!scheduleId) {
              console.log(
                `>>> [BULK-RESOLVE] SKIPPING event ${eventKey}: no schedule_id`,
              );
              failedCount++;
              failures.push({
                itemId,
                eventPos,
                error: 'Cannot resolve: missing schedule_id',
              });
              continue;
            }

            // Build itemEvent object for createHistoryEntry
            const flowEventData = buildFromBulkEventData(
              itemId,
              scheduleId,
              eventPos,
              dueDate,
              budgetedAmount,
              totalSpent,
              eventData as BulkEventData,
              changeId,
              earliestTransactionDate,
            );

            const historyId = await historyRepository.createHistoryEntry(
              pgUserId,
              budgetId,
              flowEventData,
              FlowEventStatus.Resolved,
              { skipSSE: true }, // Bulk operation - caller publishes consolidated SSE event
            );

            resolvedCount++;
            resolvedEventKeys.push(eventKey); // Track for SSE event
            createdHistoryIds.push(historyId); // Track history for SSE event
            // Note: balance was already applied for this event's transactions
            // at insert time in Phase 2 (see applyTransactionBalanceImpact).
            // createHistoryEntry skips its balance update when transactions
            // exist, so no further account changes happen here.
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
        // Include both resolved events AND tracking flows that had transactions added
        const allAffectedEventKeys = [
          ...resolvedEventKeys,
          ...updatedTrackingEventKeys,
        ];

        if (allAffectedEventKeys.length > 0 || createdHistoryIds.length > 0) {
          // Get unique item IDs from all affected events
          const affectedItemIds = [
            ...new Set(allAffectedEventKeys.map((key) => key.split('|')[0])),
          ];

          // Fetch updated flows with full category/account data
          // This happens inside the transaction so we get the updated res arrays
          const flowRepository = createFlowRepository(txOptions);
          const updatedItems = await Promise.all(
            affectedItemIds.map((itemId) =>
              flowRepository.findById(pgUserId, itemId, budgetId),
            ),
          );
          const validItems = updatedItems.filter(Boolean);

          // Fetch change records for tracking flows that need UI updates
          // These have new transactions but aren't resolved yet
          let changeRecordsData: unknown[] = [];
          if (updatedTrackingEventKeys.length > 0) {
            const changeRecordIds = updatedTrackingEventKeys.map((key) => {
              const [flowId, pos] = key.split('|');
              return { flowId, position: parseInt(pos, 10) };
            });
            changeRecordsData = await changeRepository.findByFlowPositions(
              pgUserId,
              budgetId,
              changeRecordIds,
            );
          }

          // Fetch post-update balances for every account touched by this batch.
          // createHistoryEntry runs `UPDATE accounts SET balance = balance + delta`
          // per resolve, but it suppresses its own SSE (skipSSE above) so the
          // frontend won't re-render until we surface the new balances here.
          let accountsData: unknown[] = [];
          if (affectedAccountIds.size > 0) {
            const accountRepository = createAccountRepository(txOptions);
            const fetched = await Promise.all(
              [...affectedAccountIds].map((id) =>
                accountRepository.findById(pgUserId, id),
              ),
            );
            accountsData = fetched.filter(Boolean);
          }

          // Fetch history records for resolved events (critical for real-time sync)
          let historyRecordsData: unknown[] = [];
          if (createdHistoryIds.length > 0) {
            const historyRecords = await tx`
            SELECT
              h.id,
              h.status as sts,
              h.created_at as dt,
              h.flow_id as "flowId",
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
              h.icon_name as icn
            FROM history h
            WHERE h.id = ANY(${createdHistoryIds}) AND h.budget_id = ${budgetId}
          `;

            historyRecordsData = historyRecords.map((h) => ({
              id: h.id,
              sts: h.sts,
              dt: h.dt instanceof Date ? h.dt.toISOString() : h.dt,
              flowId: h.flowId,
              pos: h.pos,
              due: h.due instanceof Date ? h.due.toISOString() : h.due,
              nm: h.nm,
              ...(h.des && { des: h.des }),
              amt: Number(h.amt),
              ...(h.pd && {
                pd: h.pd instanceof Date ? h.pd.toISOString() : h.pd,
              }),
              ...(h.bgtAmt && { bgtAmt: Number(h.bgtAmt) }),
              ...(h.actNm && { actNm: h.actNm }),
              catId: h.catId || '',
              catTyp: h.catTyp,
              catNm: h.catNm,
              ...(h.icn && { icn: h.icn }),
              upd: (h.dt instanceof Date
                ? h.dt
                : new Date(h.dt as string)
              ).toISOString(),
            }));
          }

          // Create composite event with full data
          // IMPORTANT: Use firebaseUid for SSE routing (connections keyed by Firebase UID, not PostgreSQL user ID)
          const sseUserId = firebaseUid || pgUserId; // Fallback to pgUserId if firebaseUid not provided (SSE may not work correctly)
          const event = createCompositeChangeEvent(
            'updated',
            {
              flows: affectedItemIds,
              // changeRecords format: "itemId|pos" - frontend removes resolved ones from changesSubject
              changeRecords: resolvedEventKeys,
              // Include history IDs so frontend knows to update history grid
              history: createdHistoryIds,
            },
            {
              action: 'batch-resolve',
              primaryEntityId: budgetId,
              description: `Bulk resolved ${resolvedCount} events across ${accountsData.length} accounts, added transactions to ${updatedTrackingEventKeys.length} tracking items`, // sql-injection-ignore: log message, not SQL
            },
            sseUserId,
            budgetId,
            undefined,
            correlationId,
          );

          // Add full flow, change record, history, and account data to the event
          // (CRITICAL for scalability — frontend updates its subjects from this
          // payload, no refetch). `accounts` carries post-update balances for
          // every account whose balance was touched by this batch resolve.
          (
            event as typeof event & {
              data: {
                flows: unknown[];
                updatedChangeRecords?: unknown[];
                history?: unknown[];
                accounts?: unknown[];
                balanceChanges?: Array<{
                  accountId: string;
                  before: number;
                  after: number;
                }>;
                source?: 'receipt' | 'transaction' | 'plaid';
              };
            }
          ).data = {
            flows: validItems,
            updatedChangeRecords: changeRecordsData,
            history: historyRecordsData,
            accounts: accountsData,
            // Slice 7b / D9: per-account before/after + the source tag for the
            // mobile balance-toast hook. The event already carries correlationId
            // (own-action filter). Empty when nothing moved a balance (e.g. a
            // bank-matched receipt) so the hook shows no toast for a zero-net.
            balanceChanges: [...balanceChangeMap].map(([accountId, v]) => ({
              accountId,
              before: v.before,
              after: v.after,
            })),
            source: options?.balanceSource ?? 'transaction',
          };

          // Queue for publish after commit (a mid-transaction publish would be
          // a phantom event if the transaction rolls back)
          txOptions.eventQueue!.push(event);

          console.log(
            `[Bulk Resolution] [${correlationId}] SSE event queued with ${validItems.length} items, ${changeRecordsData.length} change records, ${historyRecordsData.length} history records, ${accountsData.length} accounts`,
          );
        }

        return {
          success: resolvedCount > 0 || transactionsAddedCount > 0,
          resolvedCount,
          transactionsAddedCount,
          failedCount,
          failures,
        };
      },
      { correlationId, firebaseUid },
    ).catch((error) => {
      console.error('[Bulk Resolution] Transaction failed:', error);
      const code = mapBulkResolveError(error);
      return {
        success: false,
        resolvedCount: 0,
        transactionsAddedCount: 0,
        failedCount: matches.length,
        failures: matches.map((m) => ({
          itemId: m.itemId,
          eventPos: m.eventPos,
          error: code,
        })),
      };
    });
  }
}

// Export singleton instance
export const atomicOperations = new AtomicOperations();
