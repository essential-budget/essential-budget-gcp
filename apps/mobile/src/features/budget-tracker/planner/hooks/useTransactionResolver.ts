import { useApp } from '@/core/features/app/contexts/AppContext';
import { useIonToast } from '@ionic/react';
import { take } from 'rxjs/operators';

import type { ItemEvent } from '@my-eb-app/shared/types/budget-tracker';
import z from 'zod';

// Zod schema for AI response validation
export const ItemResolutionSchema = z.object({
  itemId: z.string().describe('The ID of the budget item to resolve'),
  eventPos: z
    .number()
    .describe('The position in the planner events array (0-indexed)'),
  transactionIndex: z
    .number()
    .describe('Index of matched transaction in bank transactions array'),
  confidence: z.number().min(0).max(100).describe('Confidence score 0-100'),
  matchReason: z.enum([
    'exact_name',
    'bank_name',
    'amount_date',
    'fuzzy',
    'bank_name_amount',
    'category_date',
    'name_amount',
    'category_amount',
    'name_date',
    'exact_match',
  ]),
  discrepancies: z
    .array(
      z.object({
        type: z.enum(['amount', 'date', 'frequency']),
        expected: z.union([z.string(), z.number()]),
        actual: z.union([z.string(), z.number()]),
        variance: z.string().describe('e.g., "+15%" or "-3 days"'),
        severity: z.enum(['low', 'medium', 'high']),
        suggestion: z.string(),
      }),
    )
    .optional()
    .describe('Discrepancies that require user attention'),
});

export type ItemResolution = z.infer<typeof ItemResolutionSchema>;

export function useTransactionResolver() {
  const { budgetTrackerService } = useApp();
  const [presentToast] = useIonToast();

  const resolveItems = async (
    resolutions: ItemResolution[],
    itemEvents: ItemEvent[],
    transactions?: any[], // Transaction data from AI matching
  ) => {
    // Prepare tracking and regular item data for unified batch processing
    const trackingResolutions: Array<{
      itemId: string;
      position: number;
      transactions: any[];
      event: ItemEvent;
    }> = [];

    const regularResolutions: Array<{
      itemId: string;
      position: number;
      transactionHash?: string;
    }> = [];

    // Group tracking items by itemId and position
    const trackingGroups = new Map<
      string,
      {
        event: ItemEvent;
        resolutions: ItemResolution[];
        transactions: any[];
      }
    >();

    for (const resolution of resolutions) {
      const event = itemEvents.find(
        (e) =>
          e.item?.id === resolution.itemId && e.pos === resolution.eventPos,
      );

      if (!event) continue;

      if (event.item?.trk) {
        // Tracking item - group by key
        const key = `${resolution.itemId}-${resolution.eventPos}`;
        if (!trackingGroups.has(key)) {
          trackingGroups.set(key, {
            event,
            resolutions: [],
            transactions: [],
          });
        }

        const group = trackingGroups.get(key)!;
        group.resolutions.push(resolution);

        // Get transaction data
        if ((resolution as any).transaction) {
          group.transactions.push((resolution as any).transaction);
        } else if (
          resolution.transactionIndex !== undefined &&
          transactions?.[resolution.transactionIndex]
        ) {
          group.transactions.push(transactions[resolution.transactionIndex]);
        }
      } else {
        // Regular item
        regularResolutions.push({
          itemId: resolution.itemId,
          position: resolution.eventPos,
          transactionHash: (resolution as any).transaction?.hash,
        });
      }
    }

    // Convert tracking groups to resolution array
    for (const [
      key,
      { event, transactions: groupTransactions },
    ] of trackingGroups) {
      trackingResolutions.push({
        itemId: event.item.id,
        position: event.pos,
        transactions: groupTransactions,
        event,
      });
    }

    // Use the unified batch resolution method - single batch for everything
    const { successCount, errorCount, errors } =
      await budgetTrackerService.batchResolveAllItems(
        trackingResolutions,
        regularResolutions,
      );

    const totalSuccess = successCount;
    const totalErrors = errorCount;

    // Show result toast
    if (totalSuccess > 0 && totalErrors === 0) {
      // Count actual transactions for tracking items
      const trackingTransactionCount = trackingResolutions.reduce(
        (sum, res) => sum + res.transactions.length,
        0,
      );
      const trackingMessage =
        trackingTransactionCount > 0
          ? ` (${trackingTransactionCount} added to tracking item${trackingResolutions.length > 1 ? 's' : ''})`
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
