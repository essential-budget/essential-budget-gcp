import { useApp } from '@/core/features/app/contexts/AppContext';
import { useIonToast } from '@ionic/react';
import { take } from 'rxjs/operators';
import type { ItemResolution } from '../components/TransactionMatcher';
import type { ItemEvent, ItemEventChange } from '@/features/budget-tracker/types';
import { TRANSACTION_LIMITS } from '@/features/budget-tracker/types';
import { Timestamp } from 'firebase/firestore';

export function useTransactionResolver() {
  const { budgetTrackerService } = useApp();
  const [presentToast] = useIonToast();

  /**
   * Handles items with trackSpending enabled by adding transactions to their change records
   */
  const handleTrackingItems = async (
    trackingItems: ItemResolution[],
    itemEvents: ItemEvent[],
    transactions?: any[]
  ) => {
    // Constants for lazy pruning
    const RETENTION_DAYS = 120; // 4 months
    const cutoffDate = new Date();
    cutoffDate.setDate(cutoffDate.getDate() - RETENTION_DAYS);

    // Track statistics for logging
    let skippedDuplicates = 0;
    let prunedHashes = 0;

    // Group tracking items by itemId and position to handle multiple transactions
    const groupedItems = new Map<string, {
      event: ItemEvent;
      resolutions: ItemResolution[];
      transactions: any[];
    }>();

    for (const resolution of trackingItems) {
      const event = itemEvents.find(e =>
        e.item?.id === resolution.itemId && e.pos === resolution.eventPos
      );

      if (!event) continue;

      const key = `${resolution.itemId}-${resolution.eventPos}`;
      if (!groupedItems.has(key)) {
        groupedItems.set(key, {
          event,
          resolutions: [],
          transactions: []
        });
      }

      const group = groupedItems.get(key)!;
      group.resolutions.push(resolution);

      // Find matching transaction - check resolution.transaction first, then fall back to index lookup
      if ((resolution as any).transaction) {
        group.transactions.push((resolution as any).transaction);
      } else if (resolution.transactionIndex !== undefined && transactions?.[resolution.transactionIndex]) {
        group.transactions.push(transactions[resolution.transactionIndex]);
      }
    }

    // Process each grouped item
    for (const [key, { event, transactions: matchedTransactions }] of groupedItems) {
      // Get the item to check for existing transaction hashes
      const item = event.item;

      // Lazy prune old hashes (older than retention period)
      if (item.txHsh) {
        const originalCount = item.txHsh.length;
        item.txHsh = item.txHsh.filter(entry => entry.d.toDate() > cutoffDate);
        prunedHashes += originalCount - item.txHsh.length;

        if (prunedHashes > 0) {
          console.log(`Pruned ${prunedHashes} transaction hashes older than ${RETENTION_DAYS} days`);
        }
      } else {
        item.txHsh = [];
      }

      // Create a Set of existing hashes for O(1) lookup
      const existingHashes = new Set(item.txHsh.map(entry => entry.h));

      // Filter out duplicate transactions
      const uniqueTransactions = matchedTransactions.filter(transaction => {
        // Check if transaction has a hash
        const txHash = transaction.hash || (transaction as any).transactionHash;
        if (!txHash) {
          console.warn('Transaction missing hash, processing anyway:', transaction);
          return true; // Process if no hash (shouldn't happen)
        }

        // Check if hash already exists
        if (existingHashes.has(txHash)) {
          console.log(`Skipping duplicate transaction (hash: ${txHash.substring(0, 8)}...) - already processed`);
          skippedDuplicates++;
          return false; // Skip duplicate
        }

        return true; // Process new transaction
      });

      // If all transactions were duplicates, skip this item
      if (uniqueTransactions.length === 0) {
        console.log(`All ${matchedTransactions.length} transactions for item '${event.item.nm}' were duplicates, skipping`);
        continue;
      }

      // Get or create change record for this event
      let change = await budgetTrackerService.getChangeFromEvent(event);

      if (!change) {
        change = {
          id: '',
          budgetId: event.item.bgt,
          itemId: event.item.id,
          pos: event.pos,
          txs: []
        } as ItemEventChange;
      }

      // Initialize txs array if it doesn't exist
      if (!change.txs) {
        change.txs = [];
      }

      // Track total amount of new transactions for balance update
      let newTransactionTotal = 0;
      const newHashes: { h: string; d: Timestamp }[] = [];

      // Add all unique (non-duplicate) transactions
      for (const transaction of uniqueTransactions) {
        // Check if we've reached the transaction limit
        if (change.txs.length >= TRANSACTION_LIMITS.MAX_TRANSACTIONS_PER_EVENT) {
          console.warn(`Transaction limit reached for item ${event.item.nm}. Maximum ${TRANSACTION_LIMITS.MAX_TRANSACTIONS_PER_EVENT} transactions allowed.`);
          break;
        }

        // Get transaction hash
        const txHash = transaction.hash || (transaction as any).transactionHash;

        // Truncate description if it's too long
        let description = transaction.description || '';
        if (description.length > TRANSACTION_LIMITS.MAX_DESCRIPTION_LENGTH) {
          description = description.substring(0, TRANSACTION_LIMITS.MAX_DESCRIPTION_LENGTH);
        }

        const transactionAmount = Math.abs(transaction.amount * 100); // Convert to cents
        newTransactionTotal += transactionAmount;

        // Add the transaction
        change.txs.push({
          id: `tx_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`,
          amount: transactionAmount,
          date: Timestamp.fromDate(new Date(transaction.date)),
          description
        });

        // Track hash for adding to item.txHsh
        if (txHash) {
          newHashes.push({ h: txHash, d: Timestamp.now() });
        }
      }

      // Calculate total amount including existing transactions
      const existingTotal = change.txs.reduce((sum, tx) => sum + tx.amount, 0);
      const budgetAmount = event.amt;

      // Check if total meets or exceeds budget amount
      const shouldResolve = existingTotal >= budgetAmount;

      if (shouldResolve) {
        // Set the change to resolved status
        change.sts = 'R' as any; // ItemEventStatus.Resolved

        // Use the special method for tracking items that handles resolution and balance
        // This will also update item.txHsh in the atomic batch
        await budgetTrackerService.resolveTrackedItemWithTransactions(
          event.item.id,
          event.pos,
          change,
          newHashes // Pass new hashes to be added to item.txHsh
        );
      } else {
        // Just save the change with the new transactions (not resolved yet)
        await budgetTrackerService.saveItemEventChange(event, change);

        // Also update item.txHsh with new hashes
        if (newHashes.length > 0) {
          await budgetTrackerService.addTransactionHashes(event.item.id, newHashes);
        }
      }

      // Update account balance with the new transaction total
      // This happens regardless of resolution status
      if (newTransactionTotal > 0) {
        const account = event.item.account;
        if (account) {
          const isIncome = event.item.category?.typ === 'I';
          const balanceChange = isIncome ? newTransactionTotal : -newTransactionTotal;

          // Update the account balance
          await budgetTrackerService.saveAccount({
            ...account,
            bal: account.bal + balanceChange
          });
        }
      }
    }

    // Log duplicate detection statistics
    if (skippedDuplicates > 0) {
      console.log(`🛡️ Idempotency: Skipped ${skippedDuplicates} duplicate transactions (already processed)`);
      await presentToast({
        message: `Skipped ${skippedDuplicates} duplicate transaction${skippedDuplicates > 1 ? 's' : ''} (already processed)`,
        color: 'warning',
        duration: 3000,
      });
    }
  };

  const resolveItems = async (
    resolutions: ItemResolution[],
    itemEvents: ItemEvent[],
    transactions?: any[] // Transaction data from AI matching
  ) => {
    // Separate items with trackSpending enabled from regular items
    const trackingItems: typeof resolutions = [];
    const regularItems: typeof resolutions = [];

    for (const resolution of resolutions) {
      const event = itemEvents.find(e =>
        e.item?.id === resolution.itemId && e.pos === resolution.eventPos
      );

      if (event?.item?.trk) {
        trackingItems.push(resolution);
      } else {
        regularItems.push(resolution);
      }
    }

    // Handle trackSpending items first - add transactions to the event change
    if (trackingItems.length > 0) {
      await handleTrackingItems(trackingItems, itemEvents, transactions);
    }

    // Handle regular items - resolve immediately
    if (regularItems.length === 0) {
      return { successCount: trackingItems.length, errorCount: 0, errors: [] };
    }

    // Prepare resolutions for batch processing
    const batchResolutions = regularItems.map(({ itemId, eventPos }) => {
      // eventPos from AI is the actual 'pos' field value, not an array index
      // We just need to validate that the item exists with that position
      const event = itemEvents.find(e =>
        e.item?.id === itemId && e.pos === eventPos
      );

      if (!event) {
        console.warn(`Invalid resolution: no event found for itemId ${itemId} with position ${eventPos}`);
        // Try to find by itemId only as fallback
        const eventByItemId = itemEvents.find(e => e.item?.id === itemId);
        if (eventByItemId) {
          console.log(`Found event by itemId only for ${itemId}, using pos ${eventByItemId.pos} instead of ${eventPos}`);
          return {
            itemId,
            position: eventByItemId.pos
          };
        }
        return null;
      }

      return {
        itemId,
        position: eventPos  // Use the eventPos directly since it's the actual position value
      };
    }).filter((r): r is { itemId: string; position: number } => r !== null);

    // Use the new batch resolution method
    const { successCount, errorCount, errors } = await budgetTrackerService.batchResolveItems(
      batchResolutions,
      false // Don't update balance for transaction matches (already reflected in accounts)
    );

    // Combine results from both tracking and regular items
    const totalSuccess = successCount + trackingItems.length;
    const totalErrors = errorCount;

    // Show result toast
    if (totalSuccess > 0 && totalErrors === 0) {
      const trackingMessage = trackingItems.length > 0
        ? ` (${trackingItems.length} added to tracking)`
        : '';
      await presentToast({
        message: `Successfully processed ${totalSuccess} transaction${totalSuccess > 1 ? 's' : ''}${trackingMessage}`,
        color: 'success',
        duration: 3000,
      });
    } else if (totalSuccess > 0 && totalErrors > 0) {
      await presentToast({
        message: `Processed ${totalSuccess} transaction${totalSuccess > 1 ? 's' : ''}, ${totalErrors} failed`,
        color: 'warning',
        duration: 4000,
      });
    } else if (totalErrors > 0) {
      await presentToast({
        message: `Failed to process transactions: ${errors[0]}`,
        color: 'danger',
        duration: 4000,
      });
    }

    return { successCount: totalSuccess, errorCount: totalErrors, errors };
  };

  const updateItemSchedule = async (
    itemId: string,
    updates: {
      scheduleAmount?: number;
      frequency?: string;
      nextDate?: string;
    }
  ) => {
    try {
      // Get the current item
      const items = await budgetTrackerService.items$.pipe(take(1)).toPromise();
      const item = items?.find(i => i.id === itemId);
      
      if (!item) {
        throw new Error('Item not found');
      }

      // Update the schedule
      const updatedSchedules = [...item.sch];
      if (updatedSchedules[0]) {
        if (updates.scheduleAmount !== undefined) {
          updatedSchedules[0].amt = updates.scheduleAmount;
        }
        
        // Handle frequency change
        if (updates.frequency) {
          switch (updates.frequency) {
            case 'weekly':
              updatedSchedules[0].weekly = true;
              updatedSchedules[0].evy = 1;
              break;
            case 'bi-weekly':
              updatedSchedules[0].weekly = true;
              updatedSchedules[0].evy = 2;
              break;
            case 'monthly':
              updatedSchedules[0].weekly = false;
              updatedSchedules[0].evy = 1;
              break;
            // Add more frequency types as needed
          }
        }

        // Handle date change
        if (updates.nextDate) {
          // This would need to update the schedule's start date or next occurrence
          // Implementation depends on your schedule structure
        }
      }

      // Save the updated item
      await budgetTrackerService.saveItem({
        ...item,
        sch: updatedSchedules
      });

      await presentToast({
        message: 'Schedule updated successfully',
        color: 'success',
        duration: 2000,
      });
    } catch (error) {
      console.error('Error updating item schedule:', error);
      await presentToast({
        message: 'Failed to update schedule',
        color: 'danger',
        duration: 3000,
      });
    }
  };

  return { 
    resolveItems,
    updateItemSchedule
  };
}