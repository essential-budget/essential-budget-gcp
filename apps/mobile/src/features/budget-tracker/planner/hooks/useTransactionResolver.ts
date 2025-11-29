import { useApp } from '@/core/features/app/contexts/AppContext';
import { useIonToast } from '@ionic/react';
import { take } from 'rxjs/operators';
import { auth } from '@/core/config/firebase-config';
import { buildApiUrl } from '@/config/api';

import type { ItemEvent } from '@my-eb-app/shared/types/budget-tracker';
import { BulkResolveTransactionsSchema, type BulkResolveResponse } from '@my-eb-app/shared';

export function useTransactionResolver() {
  const { budgetTrackerService } = useApp();
  const [presentToast] = useIonToast();

  const resolveItems = async (
    resolutions: any[], // Matches with isTracking and transaction fields
    itemEvents: ItemEvent[],
  ) => {
    // Get current user token
    const currentUser = auth.currentUser;
    if (!currentUser) {
      throw new Error('User not authenticated');
    }
    const token = await currentUser.getIdToken();

    // Get current budget ID
    const budgetId = budgetTrackerService.getCurrentBudgetId();
    if (!budgetId) {
      throw new Error('No budget selected');
    }

    // Prepare request data with full transaction objects
    // Note: budgetId goes in URL path, not request body (matches REST pattern)
    const requestData = {
      matches: resolutions.map(resolution => {
        // Find the matching item event to get the effective due date
        const itemEvent = itemEvents.find(
          e => e.item?.id === resolution.itemId && e.pos === resolution.eventPos
        );
        // payOn is the effective date (dueOn if no change, or the overridden date if changed)
        // This matches what users see in the PlannerGrid's "Due" column
        const eventDueDate = itemEvent?.payOn
          ? new Date(itemEvent.payOn).toISOString()
          : resolution.transaction.date; // Fallback to transaction date if not found

        return {
          itemId: resolution.itemId,
          eventPos: resolution.eventPos,
          eventDueDate, // Pass the effective due date (what user sees in grid) to backend
          isTracking: resolution.isTracking, // Must be included in resolution data
          transaction: resolution.transaction, // Full transaction object
          matchReason: resolution.matchReason,
          confidence: resolution.confidence,
        };
      }),
    };

    // FRONTEND VALIDATION - validate before sending
    // Validate the full schema including budgetId for completeness
    const validationResult = BulkResolveTransactionsSchema.safeParse({
      budgetId,
      ...requestData,
    });

    if (!validationResult.success) {
      console.error('[useTransactionResolver] Validation failed:', validationResult.error);
      await presentToast({
        message: `Validation error: ${validationResult.error.issues[0].message}`,
        color: 'danger',
        duration: 4000,
      });
      throw new Error('Invalid transaction data');
    }

    console.log('[useTransactionResolver] Sending to backend:',
      validationResult.data.matches.map(m => ({
        itemId: m.itemId,
        eventPos: m.eventPos,
        isTracking: m.isTracking,
        matchReason: m.matchReason,
        transactionAmount: m.transaction.amount,
      }))
    );

    // Call NEW bulk resolution endpoint (budgetId in URL path)
    const response = await fetch(buildApiUrl(`/api/budgets/${budgetId}/bulk-resolve-transactions`), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(requestData),
    });

    if (!response.ok) {
      const errorData = await response.json();
      console.error('[useTransactionResolver] Backend returned error:', errorData);
      throw new Error(errorData.error || 'Failed to resolve matches');
    }

    const result: BulkResolveResponse = await response.json();

    console.log('[useTransactionResolver] Backend response:', {
      resolvedCount: result.resolvedCount,
      transactionsAddedCount: result.transactionsAddedCount,
      failedCount: result.failedCount,
      failures: result.failures,
    });

    const totalResolved = result.resolvedCount || 0;
    const totalAdded = result.transactionsAddedCount || 0;
    const totalErrors = result.failedCount || 0;
    const errors = result.failures?.map(f => f.error) || [];

    // Show result toast
    if (totalResolved > 0 && totalErrors === 0) {
      await presentToast({
        message: `Successfully resolved ${totalResolved} transaction${totalResolved > 1 ? 's' : ''}${
          totalAdded > totalResolved ? `, added ${totalAdded - totalResolved} to tracking items` : ''
        }`,
        color: 'success',
        duration: 3000,
      });
    } else if (totalResolved > 0 && totalErrors > 0) {
      await presentToast({
        message: `Resolved ${totalResolved}, ${totalErrors} failed`,
        color: 'warning',
        duration: 4000,
      });
    } else if (totalAdded > 0 && totalResolved === 0 && totalErrors === 0) {
      await presentToast({
        message: `Added ${totalAdded} transaction${totalAdded > 1 ? 's' : ''} to tracking items`,
        color: 'success',
        duration: 3000,
      });
    } else if (totalErrors > 0) {
      await presentToast({
        message: `Failed to process transactions: ${errors[0]}`,
        color: 'danger',
        duration: 4000,
      });
    }

    return {
      successCount: totalResolved,
      errorCount: totalErrors,
      errors,
      transactionsAdded: totalAdded,
    };
  };

  const updateItemSchedule = async (
    itemId: string,
    updates: {
      scheduleAmount?: number;
      frequency?: string;
      nextDate?: string;
    },
  ) => {
    try {
      // Get the current item
      const items = await budgetTrackerService.items$.pipe(take(1)).toPromise();
      const item = items?.find((i) => i.id === itemId);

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
        sch: updatedSchedules,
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
    updateItemSchedule,
  };
}
