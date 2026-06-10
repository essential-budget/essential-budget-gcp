/**
 * ItemChangeService interface defines operations for managing changes to individual item events.
 * Changes represent modifications to specific occurrences of items and support:
 * - Amount overrides
 * - Date adjustments
 * - Status changes (paid, resolved)
 * - Description modifications
 * - Account/category reassignments
 *
 * Key Features:
 * - Per-occurrence modifications
 * - Status tracking (paid/resolved)
 * - Payment date adjustments
 * - Amount overrides
 * - Reference changes
 *
 * @remarks
 * Path: users/{userId}/budgets/{budgetId}/changes/{changeId}
 * Changes are tied to specific positions in an item's schedule.
 * Multiple changes can exist for different positions of the same item.
 */

import { Repository } from '@/core/repositories/Repository';
import {
  GridItemEvent,
  ItemEventChange,
} from '@my-eb-app/shared/types/budget-tracker';
import { Observable } from 'rxjs';
import type { ApiCallOptions } from '@/core/hooks/useApiRequest';

export interface ItemChangeService extends Repository<ItemEventChange> {
  /**
   * Stream of all changes for the current budget
   * Will be null until changes are loaded from the backend
   */
  changes$: Observable<ItemEventChange[] | null>;

  setBudgetId(userId: string, budgetId: string | null): Promise<void>;

  generateChangeId(): string;

  /**
   * Gets changes for a specific budget
   */
  getItemEventChanges(): Promise<ItemEventChange[]>;

  /**
   * Gets current changes synchronously (no Promise overhead)
   */
  getCurrentChanges(): ItemEventChange[];

  /**
   * Gets changes for a specific item
   * @param itemId Item ID
   */
  getByItemId(itemId: string): Promise<ItemEventChange[]>;

  /**
   * Gets a change for a specific item position
   * @param itemId Item ID
   * @param position Position in the item's schedule
   */
  getByPosition(
    itemId: string,
    position: number,
  ): Promise<ItemEventChange | null>;

  /**
   * Loads changes for a specific budget into the observable stream
   */
  loadChanges(): Promise<void>;

  /**
   * Creates or updates a change
   * @param change Change to save
   * @param opts API call options (correlation ID for SSE tracking)
   */
  saveChange(change: ItemEventChange, opts?: ApiCallOptions): Promise<void>;

  /**
   * Deletes all changes for a specific item
   * @param itemId Item ID
   * @param opts API call options (correlation ID for SSE tracking)
   */
  deleteChangesForItem(itemId: string, opts?: ApiCallOptions): Promise<void>;

  /**
   * Deletes a specific change
   * @param itemId Item ID
   * @param position Position in the item's schedule
   * @param opts API call options (correlation ID for SSE tracking)
   */
  deleteChangeForPosition(
    itemId: string,
    position: number,
    opts?: ApiCallOptions,
  ): Promise<void>;

  /**
   * Gets the number of changes for an item
   * @param itemId Item ID
   */
  getChangeCount(itemId: string): number;

  /**
   * Gets all changes for a specific schedule
   * @param scheduleId Schedule ID
   */
  getChangesForSchedule(scheduleId: string): ItemEventChange[];

  /**
   * Deletes all changes for a specific schedule
   * @param scheduleId Schedule ID
   * @param opts API call options (correlation ID for SSE tracking)
   */
  deleteChangesForSchedule(
    scheduleId: string,
    opts?: ApiCallOptions,
  ): Promise<void>;

  /**
   * Reorders an item event by creating or updating ItemEventChanges
   * to reflect the new position and date context.
   *
   * @param eventId The ID of the dragged event (format: 'itemId-position')
   * @param toIndex The target index position in the events array
   * @param currentEvents The current array of events to work with
   * @returns Promise that resolves when all changes are saved
   */
  reorderItemEvent(
    eventId: string,
    toIndex: number,
    currentEvents: GridItemEvent[],
  ): Promise<void>;

  /**
   * Bulk upsert changes with immediate optimistic update.
   * Used for drag-and-drop operations that need instant visual feedback.
   * @param changes Array of changes to upsert
   * @param opts API call options (correlation ID for SSE tracking)
   */
  bulkUpsertChanges(
    changes: ItemEventChange[],
    opts?: ApiCallOptions,
  ): Promise<void>;

  /**
   * Releases resources
   */
  dispose(): void;
}
