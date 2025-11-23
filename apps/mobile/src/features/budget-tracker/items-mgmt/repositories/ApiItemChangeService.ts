/**
 * ApiItemChangeService - API-based implementation of ItemChangeService
 */

import { ItemChangeService } from './ItemChangeService';
import {
  ItemEventChange,
  GridItemEvent,
  PlannerHeaderType,
  ItemEvent,
  EXPENSE_CATEGORY,
  DateUtils,
} from '@my-eb-app/shared';
import { Observable } from 'rxjs';
import { ApiService } from '@/services/api/ApiService';

export class ApiItemChangeService implements ItemChangeService {
  private apiService: ApiService;

  constructor() {
    this.apiService = ApiService.getInstance();
  }

  public get changes$(): Observable<ItemEventChange[] | null> {
    return this.apiService.changes$;
  }

  async setBudgetId(userId: string, budgetId: string | null): Promise<void> {
    // userId parameter is no longer needed - ApiService uses auth.currentUser
    if (budgetId) {
      await this.apiService.loadChanges();
    }
  }

  generateChangeId(): string {
    const timestamp = Date.now().toString(36);
    const randomStr = Math.random().toString(36).substring(2, 9);
    return `${timestamp}_${randomStr}`;
  }

  async getItemEventChanges(): Promise<ItemEventChange[]> {
    // Return current changes synchronously (no Promise/subscription overhead)
    return Promise.resolve(this.apiService.currentChanges);
  }

  getCurrentChanges(): ItemEventChange[] {
    // Direct synchronous access to current changes
    return this.apiService.currentChanges;
  }

  async getByItemId(itemId: string): Promise<ItemEventChange[]> {
    return this.apiService.getChangesByItemId(itemId);
  }

  async getByPosition(
    itemId: string,
    position: number,
  ): Promise<ItemEventChange | null> {
    return this.apiService.getChangeByPosition(itemId, position);
  }

  async loadChanges(): Promise<void> {
    await this.apiService.loadChanges();
  }

  async saveChange(change: ItemEventChange): Promise<void> {
    await this.apiService.upsertChange(change);
  }

  async deleteChangesForItem(itemId: string): Promise<void> {
    const changes = await this.getByItemId(itemId);
    for (const change of changes) {
      await this.apiService.deleteChange(change.id);
    }
  }

  async deleteChangeForPosition(
    itemId: string,
    position: number,
  ): Promise<void> {
    await this.apiService.deleteChangeByPosition(itemId, position);
  }

  getChangeCount(itemId: string): number {
    // Synchronously get count from current changes (no subscription needed)
    return this.apiService.currentChanges.filter((c) => c.itemId === itemId)
      .length;
  }

  async reorderItemEvent(
    eventId: string,
    toIndex: number,
    currentEvents: GridItemEvent[],
    headerType: PlannerHeaderType | undefined,
  ): Promise<void> {
    try {
      // Ensure we have events to work with
      if (!currentEvents || currentEvents.length === 0) {
        throw new Error('No events provided for reordering');
      }

      // Find the dragged event
      const fromIndex = currentEvents.findIndex(
        (event) => event.id === eventId,
      );
      if (fromIndex === -1 || currentEvents[fromIndex].header) {
        throw new Error(`Event with ID ${eventId} not found or is a header`);
      }

      // Get the dragged event (must be ItemEvent not a header)
      const draggedEvent = currentEvents[fromIndex] as ItemEvent;

      // Create a working copy of events to manipulate
      const newEvents = [...currentEvents];

      // Remove the dragged event from its original position
      newEvents.splice(fromIndex, 1);

      // Insert the event at the new position
      newEvents.splice(toIndex, 0, draggedEvent);

      // Determine the new payOn date based on surrounding events
      let newPayOn = draggedEvent.payOn;
      const isMovingUp = toIndex < fromIndex;

      // Find closest non-header event for new payOn
      // Key insight: If there's a header immediately adjacent, DON'T cross it
      let closestEvent: ItemEvent | null = null;

      // Check if there's a header immediately adjacent
      const hasHeaderAbove = toIndex > 0 && newEvents[toIndex - 1]?.header;
      const hasHeaderBelow =
        toIndex < newEvents.length - 1 && newEvents[toIndex + 1]?.header;

      if (isMovingUp) {
        // Moving up - check for header below first
        if (hasHeaderBelow) {
          // Header below means we're at the end of a date group - look above only
          for (let i = toIndex - 1; i >= 0; i--) {
            if (!newEvents[i].header) {
              closestEvent = newEvents[i] as ItemEvent;
              break;
            }
          }
        } else {
          // No header below - look below first, then above
          for (let i = toIndex + 1; i < newEvents.length; i++) {
            if (!newEvents[i].header) {
              closestEvent = newEvents[i] as ItemEvent;
              break;
            }
          }
          if (!closestEvent) {
            for (let i = toIndex - 1; i >= 0; i--) {
              if (!newEvents[i].header) {
                closestEvent = newEvents[i] as ItemEvent;
                break;
              }
            }
          }
        }
      } else {
        // Moving down - check for header above first
        if (hasHeaderAbove) {
          // Header above means we're at the start of a date group - look below only
          for (let i = toIndex + 1; i < newEvents.length; i++) {
            if (!newEvents[i].header) {
              closestEvent = newEvents[i] as ItemEvent;
              break;
            }
          }
        } else {
          // No header above - look above first, then below
          for (let i = toIndex - 1; i >= 0; i--) {
            if (!newEvents[i].header) {
              closestEvent = newEvents[i] as ItemEvent;
              break;
            }
          }
          if (!closestEvent) {
            for (let i = toIndex + 1; i < newEvents.length; i++) {
              if (!newEvents[i].header) {
                closestEvent = newEvents[i] as ItemEvent;
                break;
              }
            }
          }
        }
      }

      // Update payOn if we found a reference event
      if (closestEvent) {
        newPayOn = closestEvent.payOn;
      }

      // CRITICAL: Temporarily update the dragged event's payOn to the new date
      // so it's included when we filter for events on the target date
      draggedEvent.payOn = newPayOn;

      // Find all events on the target date, sorted by their CURRENT sort values
      // (not their positions in newEvents, which may be out of order)
      const eventsOnTargetDateSorted = newEvents
        .filter(e => !e.header && this.compareDatesByDay((e as ItemEvent).payOn, newPayOn) === 0)
        .map(e => e as ItemEvent)
        .sort((a, b) => a.sort - b.sort);

      // Find where we want to insert the dragged event based on newEvents position
      // Get the desired position in the visual order (newEvents order)
      const eventsOnTargetDateInVisualOrder = newEvents
        .filter(e => !e.header && this.compareDatesByDay((e as ItemEvent).payOn, newPayOn) === 0)
        .map(e => e as ItemEvent);

      const draggedVisualPosition = eventsOnTargetDateInVisualOrder.findIndex(e => e.id === draggedEvent.id);

      // CRITICAL: Events are grouped by category type (Income vs Expense) and then sorted within each group
      // So we need to find neighbors within the SAME CATEGORY, not just any visual neighbors
      const draggedCategory = draggedEvent.item.category.typ;

      // Get events in the same category, in visual order
      const sameCategoryEvents = eventsOnTargetDateInVisualOrder.filter(
        e => e.item.category.typ === draggedCategory
      );

      // Find the dragged event's position within its category
      const positionInCategory = sameCategoryEvents.findIndex(e => e.id === draggedEvent.id);

      // Get OTHER events in the same category (excluding dragged event)
      const otherSameCategoryEvents = sameCategoryEvents.filter(e => e.id !== draggedEvent.id);

      // Now figure out where to insert the dragged event within its category
      let eventBefore: ItemEvent | null = null;
      let eventAfter: ItemEvent | null = null;

      if (positionInCategory === 0) {
        // First event in its category
        eventBefore = null;
        eventAfter = otherSameCategoryEvents[0] || null;
      } else if (positionInCategory >= otherSameCategoryEvents.length) {
        // Last event in its category
        eventBefore = otherSameCategoryEvents[otherSameCategoryEvents.length - 1] || null;
        eventAfter = null;
      } else {
        // Between two events in the same category
        eventBefore = otherSameCategoryEvents[positionInCategory - 1];
        eventAfter = otherSameCategoryEvents[positionInCategory];
      }

      console.log('[REORDER] Drag operation:', JSON.stringify({
        draggedEventName: draggedEvent.displayName,
        draggedEventCategory: draggedEvent.item.category.typ,
        fromIndex,
        toIndex,
        oldDate: draggedEvent.payOn,
        newDate: newPayOn,
        dateChanged: this.compareDatesByDay(draggedEvent.payOn, newPayOn) !== 0,
        eventsInVisualOrder: eventsOnTargetDateInVisualOrder.map(e => ({
          name: e.displayName,
          sort: e.sort,
          category: e.item.category.typ,
          isDragged: e.id === draggedEvent.id
        })),
        sameCategoryEvents: sameCategoryEvents.map(e => ({
          name: e.displayName,
          sort: e.sort,
          category: e.item.category.typ,
          isDragged: e.id === draggedEvent.id
        })),
        positionInCategory,
        draggedVisualPosition,
        eventBefore: eventBefore ? { name: eventBefore.displayName, sort: eventBefore.sort, category: eventBefore.item.category.typ } : null,
        eventAfter: eventAfter ? { name: eventAfter.displayName, sort: eventAfter.sort, category: eventAfter.item.category.typ } : null,
      }, null, 2));

      // Handle collisions and sort distribution for ALL events on the target date
      // This fixes issues where existing items might have identical sort values (collisions)
      const newSorts = this.resolveSortCollisions(
        eventsOnTargetDateInVisualOrder,
        draggedEvent.id,
      );

      // Create changes array for batch update
      const changes: ItemEventChange[] = eventsOnTargetDateInVisualOrder.map(
        (event) =>
          ({
            // Copy existing change fields or create minimal required object
            ...(event.change ?? {}),

            // Ensure required fields
            id: event.change?.id ?? this.generateChangeId(),

            budgetId: event.item.bgt,
            itemId: event.item.id,
            pos: event.pos,

            // All affected events have the same payOn date
            payOn: newPayOn,

            sort: newSorts.get(event.id),
          }) as ItemEventChange,
      );

      // For single event changes on same date, check if position actually changed
      // by looking at events immediately above and below that DON'T have sort changes
      // (to determine the natural sort order)
      const positionActuallyChanged = new Map<string, boolean>();

      // Only run the position check optimization if we are truly just moving one item (dragged)
      // and no other sorts were adjusted.
      const otherItemsChanged = eventsOnTargetDateInVisualOrder.some(
        (e) =>
          e.id !== draggedEvent.id &&
          newSorts.has(e.id) &&
          Math.abs(e.sort - newSorts.get(e.id)!) > Number.EPSILON,
      );

      if (!otherItemsChanged) {
        const draggedNewSort = newSorts.get(draggedEvent.id)!;

        // Get current payOn (either from existing change or original dueOn)
        const currentPayOn = draggedEvent.change?.payOn
          ? draggedEvent.change.payOn
          : draggedEvent.dueOn;

        // Only do position check if staying on the SAME date
        // If date changes, position always changes
        if (this.compareDatesByDay(newPayOn, currentPayOn) !== 0) {
          positionActuallyChanged.set(draggedEvent.id, true);
        } else {
          const eventsWithNaturalSort = currentEvents
            .filter((e) => {
              if (e.header) return false;
              if (e.id === draggedEvent.id) return false;
              const evt = e as ItemEvent;
              if (this.compareDatesByDay(evt.payOn, newPayOn) !== 0)
                return false;
              return true;
            })
            .map((e) => e as ItemEvent)
            .sort((a, b) => a.sort - b.sort);

          if (eventsWithNaturalSort.length === 0) {
            positionActuallyChanged.set(draggedEvent.id, true);
          } else {
            // Determine which sort to compare against:
            // - If on ORIGINAL date: compare against item.sort (to see if we need to store any change)
            // - If on DIFFERENT date: compare against change.sort (current position on that date)
            const isOnOriginalDate =
              this.compareDatesByDay(currentPayOn, draggedEvent.dueOn) === 0;
            const compareSort = isOnOriginalDate
              ? draggedEvent.item.sort
              : draggedEvent.change?.sort ?? draggedEvent.item.sort;

            let comparePosition = 0;
            let newPosition = 0;
            for (const evt of eventsWithNaturalSort) {
              if (compareSort > evt.sort) comparePosition++;
              if (draggedNewSort > evt.sort) newPosition++;
            }

            const posChanged = comparePosition !== newPosition;

            positionActuallyChanged.set(draggedEvent.id, posChanged);
          }
        }
      }

      // Clean up and batch update all affected events
      // Check each change against original values and delete if no actual changes
      const upserts: ItemEventChange[] = [];
      const deletes: string[] = [];
      
      // If more than 1 item was updated, we triggered a healing/re-sort operation.
      // In this case, we MUST force the sort order to be persisted to maintain the sequence,
      // even if an item's new sort happens to match its base sort.
      const isHealing = newSorts.size > 1;

      await Promise.all(
        changes.map(async (change, index) => {
          const event = eventsOnTargetDateInVisualOrder[index];
          const didPositionChange =
            positionActuallyChanged.get(event.id) ?? true;
          const cleanedChange = await this.cleanupChange(
            change,
            event,
            didPositionChange,
            isHealing, // Pass forceSort flag
          );

          if (cleanedChange === null) {
            // No actual changes - delete the change record if it was previously persisted
            // Only delete if this event already had a persisted change
            if (event.change?.id) {
              deletes.push(event.change.id);
            }
          } else {
            // Has changes - add to upsert batch
            upserts.push(cleanedChange);
          }
        }),
      );

      // Execute batch operations
      const promises: Promise<void>[] = [];

      if (upserts.length > 0) {
        promises.push(this.apiService.bulkUpsertChanges(upserts));
      }

      if (deletes.length > 0) {
        // Deletes are still individual for now, but parallelized
        deletes.forEach((id) => {
          promises.push(this.apiService.deleteChange(id));
        });
      }

      await Promise.all(promises);
    } catch (error) {
      console.error('Error in reorderItemEvent:', error);
      throw error;
    }
  }

  /**
   * Resolves sort collisions and calculates new sort values for a list of events.
   * Uses a "lazy healing" strategy: tries to update only the dragged item first.
   * Only falls back to re-sorting neighbors if a collision or precision issue is detected.
   *
   * @param affectedEvents - List of events in their desired visual order
   * @param draggedEventId - ID of the event that was dragged
   * @returns Map of event IDs to their new sort values
   */
  private resolveSortCollisions(
    affectedEvents: ItemEvent[],
    draggedEventId: string,
  ): Map<string, number> {
    const newSorts = new Map<string, number>();
    const MIN_SPACING = 0.0001; // Minimum sort difference to consider "safe"
    const DEFAULT_SPACING = 1.0;

    const draggedIndex = affectedEvents.findIndex(
      (e) => e.id === draggedEventId,
    );
    if (draggedIndex === -1) return newSorts; // Should not happen

    const prevEvent = draggedIndex > 0 ? affectedEvents[draggedIndex - 1] : null;
    const nextEvent =
      draggedIndex < affectedEvents.length - 1
        ? affectedEvents[draggedIndex + 1]
        : null;

    let proposedSort: number;

    if (!prevEvent && !nextEvent) {
      // Case 1: Only item in list
      proposedSort = 1.0;
    } else if (!prevEvent) {
      // Case 2: Moved to start
      proposedSort = nextEvent!.sort - DEFAULT_SPACING;
    } else if (!nextEvent) {
      // Case 3: Moved to end
      proposedSort = prevEvent!.sort + DEFAULT_SPACING;
    } else {
      // Case 4: Between two items
      proposedSort = (prevEvent!.sort + nextEvent!.sort) / 2;
    }

    // Check for collisions or precision exhaustion
    const isCollision =
      (prevEvent && Math.abs(proposedSort - prevEvent.sort) < MIN_SPACING) ||
      (nextEvent && Math.abs(nextEvent.sort - proposedSort) < MIN_SPACING);

    // Optimization: Check if the list is ALREADY broken (existing collisions)
    // If so, we must heal it regardless of where we dropped.
    // CRITICAL: We must ignore the dragged item itself in this check, as it is
    // expected to be out of order (since we just moved it visually).
    let listIsBroken = false;
    let lastSort = -Infinity;

    for (let i = 0; i < affectedEvents.length; i++) {
      const event = affectedEvents[i];
      // Skip the dragged item for sequential integrity check
      if (event.id === draggedEventId) continue;

      if (event.sort <= lastSort + MIN_SPACING) {
        listIsBroken = true;
        break;
      }
      lastSort = event.sort;
    }

    if (!isCollision && !listIsBroken) {
      // HAPPY PATH: Simple update is safe. Only update the dragged item.
      newSorts.set(draggedEventId, proposedSort);
      return newSorts;
    }

    // FALLBACK: Heal the list (re-sort everything from scratch)
    // This handles the rare cases of collision, precision loss, or pre-existing bad data
    console.log('[REORDER] Collision/Precision issue detected or list broken. Healing sort order...');
    
    let currentSortVal = -Infinity;
    
    for (let i = 0; i < affectedEvents.length; i++) {
      const event = affectedEvents[i];
      let sort = event.sort;

      // For the dragged item (or if list is broken), we might need to force a new value
      // If we are in "healing" mode, we basically re-assign everything to be sequential
      // but we try to respect existing values if they are valid to minimize churn
      
      // Simple healing logic: Ensure strict ascending order with min spacing
      // If the current item's sort is not > previous + spacing, push it forward
      if (i === 0) {
         // Start at 1.0 if the first item is < 1.0 or undefined, otherwise keep it
         // unless it's the dragged item, which we place relative to next if possible
         if (event.id === draggedEventId && affectedEvents.length > 1) {
             // If dragged is first, try to be before second
             sort = affectedEvents[1].sort - DEFAULT_SPACING;
         } else if (!sort) {
             sort = 1.0;
         }
      } else {
         // Ensure strictly greater than previous
         if (sort <= currentSortVal + MIN_SPACING) {
             sort = currentSortVal + DEFAULT_SPACING;
         }
         // Special case: If this is the dragged item, put it exactly between if possible
         if (event.id === draggedEventId) {
             const next = i < affectedEvents.length - 1 ? affectedEvents[i+1] : null;
             if (next && next.sort > currentSortVal + 2 * MIN_SPACING) {
                 sort = (currentSortVal + next.sort) / 2;
             } else {
                 sort = currentSortVal + DEFAULT_SPACING;
             }
         }
      }
      
      // Safety check: Ensure we really are increasing
      if (sort <= currentSortVal) {
          sort = currentSortVal + MIN_SPACING;
      }

      currentSortVal = sort;
      newSorts.set(event.id, sort);
    }

    return newSorts;
  }

  /**
   * Compares two dates by day only (ignoring time components)
   * Returns 0 if same day, negative if date1 < date2, positive if date1 > date2
   */
  private compareDatesByDay(date1: Date, date2: Date): number {
    // Normalize both dates to start of day for comparison
    const d1 = DateUtils.toDateAtNoon(date1);
    const d2 = DateUtils.toDateAtNoon(date2);

    // Compare the normalized dates
    return d1.getTime() - d2.getTime();
  }

  /**
   * Checks if a change record has any actual changes (non-undefined changeable fields)
   * @param change The change record to check
   * @returns true if there are any changes, false if all changeable fields are undefined
   */
  private hasAnyChanges(change: ItemEventChange): boolean {
    // Changeable fields: payOn, sort, amt, sts
    return (
      change.payOn !== undefined ||
      change.sort !== undefined ||
      change.amt !== undefined ||
      change.sts !== undefined
    );
  }

  /**
   * Compares a change against the original item values and sets matching fields to undefined
   * Also compares against the item's original scheduled date for this position
   * @param change The change to clean up
   * @param itemEvent The original item event with item data
   * @param positionActuallyChanged Whether the sort change results in a different position
   * @returns The cleaned change, or null if the change should be deleted
   */
  private async cleanupChange(
    change: ItemEventChange,
    itemEvent: ItemEvent,
    positionActuallyChanged: boolean = true,
    forceSort: boolean = false,
  ): Promise<ItemEventChange | null> {
    const cleanedChange = { ...change };
    let hasChanges = false;

    // Compare amt against item.amt
    if (
      cleanedChange.amt !== undefined &&
      cleanedChange.amt === itemEvent.item.amt
    ) {
      cleanedChange.amt = undefined;
    } else if (cleanedChange.amt !== undefined) {
      hasChanges = true;
    }

    // Check payOn - compare against ORIGINAL dueOn (item schedule date)
    if (cleanedChange.payOn !== undefined) {
      const normalizedOriginal = DateUtils.toDateAtNoon(itemEvent.dueOn);
      const normalizedNew = DateUtils.toDateAtNoon(cleanedChange.payOn);

      // Only clear if new matches ORIGINAL due date
      if (normalizedNew.getTime() === normalizedOriginal.getTime()) {
        cleanedChange.payOn = undefined;
      } else {
        hasChanges = true;
      }
    }

    // Check sort - but only keep it if the position actually changed OR if we are forcing a re-sort (healing)
    if (cleanedChange.sort !== undefined) {
      if (!positionActuallyChanged && !forceSort) {
        cleanedChange.sort = undefined;
      } else {
        hasChanges = true;
      }
    }

    // Compare sts against default status
    // If no change exists on the original event, the default status is implied (usually 'U' for unpaid)
    // If sts matches the item's default, clear it
    if (cleanedChange.sts !== undefined) {
      // If the original event has no change, we assume default status
      // For now, keep sts if it's defined (more complex logic needed to determine true default)
      hasChanges = true;
    }

    // If no changes remain, return null to indicate the change should be deleted
    if (!hasChanges && !this.hasAnyChanges(cleanedChange)) {
      return null;
    }

    return cleanedChange;
  }

  /**
   * Generate evenly distributed sort values between start and end
   */
  private generateSortValues(
    count: number,
    startSort: number,
    endSort: number,
  ): number[] {
    if (count === 0) return [];
    if (count === 1) return [(startSort + endSort) / 2];

    const step = (endSort - startSort) / (count + 1);
    const values: number[] = [];

    for (let i = 1; i <= count; i++) {
      values.push(startSort + step * i);
    }

    return values;
  }

  // ============= REPOSITORY INTERFACE METHODS =============

  generateId(): string {
    return this.generateChangeId();
  }

  async getAll(): Promise<ItemEventChange[]> {
    return this.getItemEventChanges();
  }

  async getById(id: string): Promise<ItemEventChange | null> {
    const changes = await this.getItemEventChanges();
    return changes.find((c) => c.id === id) || null;
  }

  async create(item: ItemEventChange): Promise<void> {
    await this.saveChange(item);
  }

  async update(item: Partial<ItemEventChange> & { id: string }): Promise<void> {
    const existing = await this.getById(item.id);
    if (existing) {
      await this.saveChange({ ...existing, ...item });
    }
  }

  async delete(id: string): Promise<void> {
    await this.apiService.deleteChange(id);
  }

  dispose(): void {
    // ApiService is a singleton, don't dispose it
  }
}
