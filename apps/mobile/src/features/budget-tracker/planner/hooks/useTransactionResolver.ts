import { useApp } from '@/core/features/app/contexts/AppContext';
import { useIonToast } from '@ionic/react';
import { take } from 'rxjs/operators';
import { auth } from '@/core/config/firebase-config';
import { buildApiUrl } from '@/config/api';

import type { ItemEvent } from '@my-eb-app/shared/types/budget-tracker';
import { ItemResolutionSchema, type ItemResolution } from '@my-eb-app/shared';

// Export for backwards compatibility
export { ItemResolutionSchema, type ItemResolution };

export function useTransactionResolver() {
  const { budgetTrackerService } = useApp();
  const [presentToast] = useIonToast();

  const resolveItems = async (
    resolutions: ItemResolution[],
    itemEvents: ItemEvent[],
    transactions?: any[], // Transaction data from AI matching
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

    // Prepare matches for backend API
    const matchesToConfirm = resolutions.map(resolution => ({
      itemId: resolution.itemId,
      eventPos: resolution.eventPos,
      transactionIndex: resolution.transactionIndex,
      confidence: resolution.confidence,
      matchReason: resolution.matchReason,
    }));

    console.log('[useTransactionResolver] Sending to backend:', matchesToConfirm.map(m => ({
      itemId: m.itemId,
      eventPos: m.eventPos,
      matchReason: m.matchReason,
    })));

    // Call backend API to resolve all matches atomically
    const response = await fetch(buildApiUrl('/api/budgets/match-transactions'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        budgetId,
        matchesToConfirm,
      }),
    });

    if (!response.ok) {
      const errorData = await response.json();
      console.error('[useTransactionResolver] Backend returned error:', errorData);
      throw new Error(errorData.error || 'Failed to resolve matches');
    }

    const result = await response.json();
    console.log('[useTransactionResolver] Backend response:', {
      resolvedCount: result.resolvedCount,
      failedCount: result.failedCount,
      failures: result.failures,
    });

    const totalSuccess = result.resolvedCount || 0;
    const totalErrors = result.failedCount || 0;
    const errors = result.failures?.map((f: any) => f.error) || [];

    // Show result toast
    if (totalSuccess > 0 && totalErrors === 0) {
      await presentToast({
        message: `Successfully resolved ${totalSuccess} transaction${totalSuccess > 1 ? 's' : ''}`,
        color: 'success',
        duration: 3000,
      });
    } else if (totalSuccess > 0 && totalErrors > 0) {
      await presentToast({
        message: `Resolved ${totalSuccess} transaction${totalSuccess > 1 ? 's' : ''}, ${totalErrors} failed`,
        color: 'warning',
        duration: 4000,
      });
    } else if (totalErrors > 0) {
      await presentToast({
        message: `Failed to resolve transactions: ${errors[0]}`,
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
