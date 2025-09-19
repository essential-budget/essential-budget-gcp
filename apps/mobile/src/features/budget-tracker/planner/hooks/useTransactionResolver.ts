import { useApp } from '@/core/features/app/contexts/AppContext';
import { useIonToast } from '@ionic/react';
import { take } from 'rxjs/operators';
import type { ItemResolution } from '../components/TransactionMatcher';
import type { ItemEvent } from '@/features/budget-tracker/types';

export function useTransactionResolver() {
  const { budgetTrackerService } = useApp();
  const [presentToast] = useIonToast();

  const resolveItems = async (
    resolutions: ItemResolution[],
    itemEvents: ItemEvent[]
  ) => {
    // Prepare resolutions for batch processing
    const batchResolutions = resolutions.map(({ itemId, eventPos }) => {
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