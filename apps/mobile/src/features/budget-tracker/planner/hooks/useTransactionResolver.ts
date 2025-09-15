import { useApp } from '@/core/features/app/contexts/AppContext';
import { useIonToast } from '@ionic/react';
import { take } from 'rxjs/operators';
import type { ItemResolution } from '../components/TransactionMatcher';

interface PlannerItemEvent {
  pos: number;
  itemId: string;
  itemName: string;
  bnk?: string;
  amount: number;
  date: string;
  frequency: string;
  isResolved: boolean;
}

export function useTransactionResolver() {
  const { budgetTrackerService } = useApp();
  const [presentToast] = useIonToast();

  const resolveItems = async (
    resolutions: ItemResolution[], 
    plannerEvents: PlannerItemEvent[]
  ) => {
    let successCount = 0;
    let errorCount = 0;
    const errors: string[] = [];

    for (const resolution of resolutions) {
      const { itemId, eventPos } = resolution;

      try {
        // Get event from planner array using the position
        const event = plannerEvents[eventPos];

        // Validate match
        if (!event) {
          errors.push(`Invalid resolution: no event at position ${eventPos}`);
          errorCount++;
          continue;
        }

        if (event.itemId !== itemId) {
          errors.push(
            `Item mismatch at position ${eventPos}: expected ${itemId}, found ${event.itemId}`
          );
          errorCount++;
          continue;
        }

        // Use the BudgetTrackerService's new method to resolve the item
        // Don't update balance since these are matched transactions (already happened)
        await budgetTrackerService.resolveItemByIdAndPosition(
          itemId,
          event.pos,
          false // Don't update balance for transaction matches
        );
        
        successCount++;
      } catch (error) {
        console.error(`Error resolving item ${itemId} at position ${eventPos}:`, error);
        errors.push(`Failed to resolve ${itemId}`);
        errorCount++;
      }
    }

    // Show result toast
    if (successCount > 0 && errorCount === 0) {
      await presentToast({
        message: `Successfully resolved ${successCount} transaction${successCount > 1 ? 's' : ''}`,
        color: 'success',
        duration: 3000,
      });
    } else if (successCount > 0 && errorCount > 0) {
      await presentToast({
        message: `Resolved ${successCount} transaction${successCount > 1 ? 's' : ''}, ${errorCount} failed`,
        color: 'warning',
        duration: 4000,
      });
    } else if (errorCount > 0) {
      await presentToast({
        message: `Failed to resolve transactions: ${errors[0]}`,
        color: 'danger',
        duration: 4000,
      });
    }

    return { successCount, errorCount, errors };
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