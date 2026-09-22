/**
 * Atomic Operations Service
 * Handles complex multi-step operations with full transaction support
 * Ensures data consistency across multiple tables
 */

import { BaseRepository } from '../repositories/base.repository';
import { createHistoryRepository } from '../repositories/history.repository';
import { createFlowRepository } from '../repositories/flow.repository';
import { createFlowEventChangeRepository } from '../repositories/flow-event-change.repository';
import { createAccountRepository } from '../repositories/account.repository';
import { createTransactionRepository } from '../repositories/transaction.repository';

/**
 * Injectable repo factories (P.6a/P.9b deps-holder pattern): read at CALL
 * time so the unit suite stubs them here instead of mock.module-ing the
 * repository modules, which is load-order dependent under bun's
 * process-global mocks (D-035).
 */
export const atomicOperationsDeps = {
  createHistoryRepository,
  createFlowRepository,
  createFlowEventChangeRepository,
  createAccountRepository,
  createTransactionRepository,
};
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
        const changeRepository =
          atomicOperationsDeps.createFlowEventChangeRepository(txOptions);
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
        const historyRepository =
          atomicOperationsDeps.createHistoryRepository(txOptions);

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
      /** Review row: keep the transaction already on the event, or add the
       * bank charge as its own transaction (omitted = add). */
      recorded?: 'keep' | 'add';
      /** Set when recorded is keep and the existing transaction is a receipt.
       * The server confirms that receipt posted on this event, then runs
       * settlement (hash, dismissal, alias, deferred balance). */
      existingReceiptId?: string;
    }>,
    correlationId?: string,
    firebaseUid?: string, // Firebase UID for SSE routing (connections keyed by Firebase UID, not PostgreSQL user ID)
    options?: {
      // Receipt-itemized posting (Step 3) fills the budget EVENT but leaves the
      // account balance to Plaid/manual (matching today's Record mode and
      // avoiding a balance-side double-count). The Plaid path leaves this off and
      // keeps applying balance impact as before.
      skipBalanceImpact?: boolean;
      // Live receipt confirm posts the rows and leaves the balance for the
      // bank charge ("Don't add again") or for Resolve Event. Sync and a
      // txHash match pass skipBalanceImpact instead and must NOT set this:
      // those rows are inert forever.
      deferBalance?: boolean;
      // Receipt confirm and sync post transactions without the engine's
      // dated-bill / over-plan resolve. Sync still resolves past periods
      // itself after this call.
      skipResolve?: boolean;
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
        let keptCount = 0;
        const keptEventKeys: string[] = [];
        let failedCount = 0;
        const failures: Array<{
          itemId: string;
          eventPos: number;
          error: string;
        }> = [];

        const keepMatches = matches.filter(
          (match) => match.recorded === 'keep',
        );
        const liveMatches = matches.filter(
          (match) => match.recorded !== 'keep',
        );

        // Step 1: Group matches by itemId+eventPos
        // Multiple transactions for the same event should be processed together
        // Use '|' as separator since UUIDs contain dashes
        const groupedMatches = new Map<
          string,
          Array<(typeof liveMatches)[0]>
        >();
        for (const match of liveMatches) {
          const key = `${match.itemId}|${match.eventPos}`;
          if (!groupedMatches.has(key)) {
            groupedMatches.set(key, []);
          }
          groupedMatches.get(key)!.push(match);
        }

        console.log(
          `[Bulk Resolution] [${correlationId}] Grouped ${liveMatches.length} matches into ${groupedMatches.size} events`,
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

        const allItemIds = [...new Set(liveMatches.map((m) => m.itemId))];
        const allEventKeys = [...groupedMatches.keys()];
        const itemIdArray = allEventKeys.map((k) => k.split('|')[0]);
        const positionArray = allEventKeys.map((k) =>
          parseInt(k.split('|')[1]),
        );

        // 1a. Batch fetch ALL change records (via repository with RLS)
        const changeRepository =
          atomicOperationsDeps.createFlowEventChangeRepository(txOptions);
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
        const flowRepository =
          atomicOperationsDeps.createFlowRepository(txOptions);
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
        const transactionRepository =
          atomicOperationsDeps.createTransactionRepository(txOptions);

        if (keepMatches.length > 0) {
          const { createReceiptRepository } = await import(
            '../repositories/receipt.repository'
          );
          for (const match of keepMatches) {
            if (!match.existingReceiptId) {
              await transactionRepository.bulkInsertHashes(pgUserId, budgetId, [
                {
                  flowId: match.itemId,
                  hash: match.transaction.hash,
                  date: match.transaction.date,
                },
              ]);
              keptCount += 1;
              continue;
            }
            const hash = match.transaction.hash;
            if (!hash) {
              failedCount += 1;
              failures.push({
                itemId: match.itemId,
                eventPos: match.eventPos,
                error: 'Bank charge has no hash',
              });
              continue;
            }
            // The client names the receipt. Prove it posted a transaction on
            // this event before settlement dismisses the bank charge.
            const [onEvent] = await tx<{ ok: number }[]>`
              SELECT 1 AS ok
              FROM transactions t
              WHERE t.budget_id = ${budgetId}::uuid
                AND t.receipt_id = ${match.existingReceiptId}::uuid
                AND t.flow_id = ${match.itemId}::uuid
                AND t.position = ${match.eventPos}
                AND t.in_history = false
                AND EXISTS (
                  SELECT 1 FROM budget_access ba
                  WHERE ba.budget_id = t.budget_id
                    AND ba.shared_with_user_id = ${pgUserId}::uuid
                    AND ba.accepted_at IS NOT NULL
                    AND ba.permission IN ('edit', 'owner')
                )
              LIMIT 1
            `;
            if (!onEvent) {
              failedCount += 1;
              failures.push({
                itemId: match.itemId,
                eventPos: match.eventPos,
                error: 'Receipt is not on this event',
              });
              continue;
            }
            const receiptRepository = createReceiptRepository({
              transactionClient: tx,
              firebaseUid,
              correlationId,
              eventQueue: txOptions.eventQueue,
            });
            const settled = await receiptRepository.applySettlement(
              pgUserId,
              budgetId,
              match.existingReceiptId,
              {
                hash,
                date: match.transaction.date,
                description: match.transaction.description,
                amount: match.transaction.amount,
                flowId: match.itemId,
              },
            );
            if (!settled) {
              failedCount += 1;
              failures.push({
                itemId: match.itemId,
                eventPos: match.eventPos,
                error: 'Receipt is not on this budget',
              });
              continue;
            }
            keptCount += 1;
            keptEventKeys.push(`${match.itemId}|${match.eventPos}`);
          }
        }

        const allHashes = liveMatches.map((m) => m.transaction.hash);
        const allHashItemIds = liveMatches.map((m) => m.itemId);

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

        for (const match of liveMatches) {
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
              txReceiptIds[i] != null
                ? options?.deferBalance
                  ? false
                  : !options?.skipBalanceImpact
                : null,
            balanceDeferred:
              txReceiptIds[i] != null &&
              !!options?.deferBalance &&
              !options?.skipBalanceImpact,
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
          if (
            insertedTxRows.length > 0 &&
            !options?.skipBalanceImpact &&
            !options?.deferBalance
          ) {
            const accountRepository =
              atomicOperationsDeps.createAccountRepository(txOptions);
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
          // Every flow event holds transactions (tracking retired), so every
          // matched event needs a change record for its transactions to hang
          // off, not just the period-accumulating ones.
          const trackingEventsNeedingChanges: Array<{
            itemId: string;
            scheduleId: string;
            pos: number;
          }> = [];
          for (const match of liveMatches) {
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
                spans_period: item!.spans_period,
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

            // Receipt confirm and sync leave the event open. Sync resolves
            // past periods in its own loop after this call.
            if (options?.skipResolve) {
              updatedTrackingEventKeys.push(eventKey);
              continue;
            }

            // A flow due over a date range accumulates: it resolves only
            // once its transactions reach the planned amount. A dated bill
            // resolves on its first match.
            const spansPeriod = eventData.spans_period === true;
            const totalSpent = txSumMap.get(eventKey) || 0;
            const budgetedAmount = scheduledAmount;

            console.log(
              `>>> [BULK-RESOLVE] Processing event ${eventKey}: spansPeriod=${spansPeriod}, totalSpent=${totalSpent}, budgeted=${budgetedAmount}`,
            );

            if (spansPeriod && totalSpent < budgetedAmount) {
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
            const historyRepository =
              atomicOperationsDeps.createHistoryRepository(txOptions);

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
          ...keptEventKeys,
        ];

        if (allAffectedEventKeys.length > 0 || createdHistoryIds.length > 0) {
          // Get unique item IDs from all affected events
          const affectedItemIds = [
            ...new Set(allAffectedEventKeys.map((key) => key.split('|')[0])),
          ];

          // Fetch updated flows with full category/account data
          // This happens inside the transaction so we get the updated res arrays
          const flowRepository =
            atomicOperationsDeps.createFlowRepository(txOptions);
          const updatedItems = await Promise.all(
            affectedItemIds.map((itemId) =>
              flowRepository.findById(pgUserId, itemId, budgetId),
            ),
          );
          const validItems = updatedItems.filter(Boolean);

          // Fetch change records for tracking flows that need UI updates
          // These have new transactions but aren't resolved yet
          let changeRecordsData: unknown[] = [];
          const openEventKeys = [...updatedTrackingEventKeys, ...keptEventKeys];
          if (openEventKeys.length > 0) {
            const changeRecordIds = openEventKeys.map((key) => {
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
            const accountRepository =
              atomicOperationsDeps.createAccountRepository(txOptions);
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
          success:
            resolvedCount > 0 || transactionsAddedCount > 0 || keptCount > 0,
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
