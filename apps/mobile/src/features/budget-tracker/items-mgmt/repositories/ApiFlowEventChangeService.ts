/**
 * ApiFlowEventChangeService - API-based implementation of FlowEventChangeService
 * (historically ApiItemChangeService; renamed in the Item -> Flow terminology
 * migration, slice 1.3; the parent-flavored member names moved to Flow
 * vocabulary with the budget parent in slice 2.1). The FlowEventChange
 * `itemId` FIELD is an unchanged wire contract.
 */

import { FlowEventChangeService } from './FlowEventChangeService';
import {
  FlowEventChange,
  GridFlowEvent,
  FlowEvent,
  DateUtils,
  INCOME_CATEGORY,
  TRANSFER_CATEGORY,
} from '@my-eb-app/shared';
import { Observable } from 'rxjs';
import { ApiService } from '@/services/api/ApiService';
import type { ApiCallOptions } from '@/core/hooks/useApiRequest';

export class ApiFlowEventChangeService implements FlowEventChangeService {
  private apiService: ApiService;

  constructor() {
    this.apiService = ApiService.getInstance();
  }

  public get changes$(): Observable<FlowEventChange[] | null> {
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

  async getFlowEventChanges(): Promise<FlowEventChange[]> {
    // Return current changes synchronously (no Promise/subscription overhead)
    return Promise.resolve(this.apiService.currentChanges);
  }

  getCurrentChanges(): FlowEventChange[] {
    // Direct synchronous access to current changes
    return this.apiService.currentChanges;
  }

  async getByFlowId(flowId: string): Promise<FlowEventChange[]> {
    return this.apiService.getChangesByFlowId(flowId);
  }

  async getByPosition(
    flowId: string,
    position: number,
  ): Promise<FlowEventChange | null> {
    return this.apiService.getChangeByPosition(flowId, position);
  }

  async loadChanges(): Promise<void> {
    await this.apiService.loadChanges();
  }

  async saveChange(
    change: FlowEventChange,
    opts?: ApiCallOptions,
  ): Promise<void> {
    await this.apiService.upsertChange(change, opts);
  }

  async deleteChangesForFlow(
    flowId: string,
    opts?: ApiCallOptions,
  ): Promise<void> {
    const changes = await this.getByFlowId(flowId);
    for (const change of changes) {
      await this.apiService.deleteChange(change.id, opts);
    }
  }

  async deleteChangeForPosition(
    flowId: string,
    position: number,
    opts?: ApiCallOptions,
  ): Promise<void> {
    await this.apiService.deleteChangeByPosition(flowId, position, opts);
  }

  getChangeCount(flowId: string): number {
    // Synchronously get count from current changes (no subscription needed)
    return this.apiService.currentChanges.filter((c) => c.itemId === flowId)
      .length;
  }

  getChangesForSchedule(scheduleId: string): FlowEventChange[] {
    // Synchronously get changes for a specific schedule
    return this.apiService.currentChanges.filter((c) => c.schId === scheduleId);
  }

  async deleteChangesForSchedule(
    scheduleId: string,
    opts?: ApiCallOptions,
  ): Promise<void> {
    const changes = this.getChangesForSchedule(scheduleId);
    for (const change of changes) {
      await this.apiService.deleteChange(change.id, opts);
    }
  }

  async reorderFlowEvent(
    eventId: string,
    toIndex: number,
    currentEvents: GridFlowEvent[],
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

      // Get the dragged event (must be FlowEvent not a header)
      const draggedEvent = currentEvents[fromIndex] as FlowEvent;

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
      let closestEvent: FlowEvent | null = null;

      // Check if there's a header immediately adjacent
      const hasHeaderAbove = toIndex > 0 && newEvents[toIndex - 1]?.header;
      const hasHeaderBelow =
        toIndex < newEvents.length - 1 && newEvents[toIndex + 1]?.header;

      // One scan helper replaces four duplicated directional loops (the old
      // copies drifted only by direction/fallback; behavior is identical).
      const scanForFlowEvent = (
        start: number,
        step: -1 | 1,
      ): FlowEvent | null => {
        for (let i = start; i >= 0 && i < newEvents.length; i += step) {
          if (!newEvents[i].header) return newEvents[i] as FlowEvent;
        }
        return null;
      };
      const above = () => scanForFlowEvent(toIndex - 1, -1);
      const below = () => scanForFlowEvent(toIndex + 1, 1);

      if (isMovingUp) {
        // Moving up: an adjacent header below means we're at the end of a
        // date group - look above only. Otherwise look below first, then above.
        closestEvent = hasHeaderBelow ? above() : (below() ?? above());
      } else {
        // Moving down: an adjacent header above means we're at the start of a
        // date group - look below only. Otherwise look above first, then below.
        closestEvent = hasHeaderAbove ? below() : (above() ?? below());
      }

      // Update payOn if we found a reference event
      if (closestEvent) {
        newPayOn = closestEvent.payOn;
      }

      // Normalize to noon UTC to ensure consistency
      newPayOn = DateUtils.toDateAtNoon(newPayOn);

      // CRITICAL: Temporarily update the dragged event's payOn to the new date
      draggedEvent.payOn = newPayOn;

      // Get the desired position in the visual order (newEvents order)
      const eventsOnTargetDateInVisualOrder = newEvents
        .filter(
          (e) =>
            !e.header &&
            this.compareDatesByDay((e as FlowEvent).payOn, newPayOn) === 0,
        )
        .map((e) => e as FlowEvent);

      // Helper to get priority (matches FlowEventCalculator and Calendar logic)
      const getPriority = (type: string | undefined) => {
        if (type === INCOME_CATEGORY) return 0;
        if (type === TRANSFER_CATEGORY) return 1;
        return 2; // Expense and others
      };

      const draggedPriority = getPriority(draggedEvent.item.category.typ);

      // Filter to only process events of the same priority group
      // This prevents "Income Priority" skewing and correctly groups Expenses with other non-Income/Transfer types
      const sameTypeEvents = eventsOnTargetDateInVisualOrder.filter(
        (e) => getPriority(e.item.category.typ) === draggedPriority,
      );

      // Handle collisions and sort distribution for ALL events on the target date
      // This fixes issues where existing items might have identical sort values (collisions)
      const newSorts = this.resolveSortCollisions(
        sameTypeEvents,
        draggedEvent.id,
      );

      // Create changes array for batch update
      // Only include flows that have a new sort value assigned (in newSorts map)
      const changes: FlowEventChange[] = sameTypeEvents // Use sameTypeEvents here too
        .filter((event) => newSorts.has(event.id))
        .map(
          (event) =>
            ({
              // Copy existing change fields or create minimal required object
              ...(event.change ?? {}),

              // Ensure required fields
              id: event.change?.id ?? this.generateChangeId(),

              budgetId: event.item.bgt,
              itemId: event.item.id,
              schId: event.schId, // Schedule ID - required for schedule-level positions
              pos: event.pos,

              // All affected events have the same payOn date
              payOn: newPayOn,

              sort: newSorts.get(event.id),
            }) as FlowEventChange,
        );

      // For single event changes on same date, check if position actually changed
      // by looking at events immediately above and below that DON'T have sort changes
      // (to determine the natural sort order)
      const positionActuallyChanged = new Map<string, boolean>();

      // Only run the position check optimization if we are truly just moving one item (dragged)
      // and no other sorts were adjusted.
      const otherItemsChanged = sameTypeEvents.some(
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
              const evt = e as FlowEvent;
              // Filter by date AND priority type
              if (this.compareDatesByDay(evt.payOn, newPayOn) !== 0)
                return false;
              if (getPriority(evt.item.category.typ) !== draggedPriority)
                return false;
              return true;
            })
            .map((e) => e as FlowEvent)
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
              : (draggedEvent.change?.sort ?? draggedEvent.item.sort);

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
      const upserts: FlowEventChange[] = [];

      // CRITICAL: We always force the sort order to be persisted during drag-and-drop.
      // This ensures the visual order is maintained even if the new sort happens to match the base sort.
      // We do not want to delete change records here as it can cause items to "jump" if they revert to base sort
      // while their neighbors have overridden sorts.
      const forcePersist = true;

      await Promise.all(
        changes.map(async (change) => {
          // Note: changes array aligns with sameTypeEvents filtered by newSorts presence.
          // We need to access the correct event object.
          // Since we mapped sameTypeEvents to create changes, we can't use index directly
          // if we filtered inside the map. But here we filtered first.
          // Wait, 'changes' length might differ from 'sameTypeEvents'.
          // We need to look up the event by ID or rethink the loop.

          // Safer approach:
          const event = sameTypeEvents.find(
            (e) => e.item.id === change.itemId && e.pos === change.pos,
          )!;

          const didPositionChange =
            positionActuallyChanged.get(event.id) ?? true;
          const cleanedChange = await this.cleanupChange(
            change,
            event,
            didPositionChange,
            forcePersist,
          );

          if (cleanedChange) {
            upserts.push(cleanedChange);
          }
        }),
      );

      // Execute batch operations - only upserts
      if (upserts.length > 0) {
        await this.apiService.bulkUpsertChanges(upserts);
      }
    } catch (error) {
      // Log but don't re-throw - optimistic update already happened
      console.error('Error in reorderFlowEvent:', error);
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
    affectedEvents: FlowEvent[],
    draggedEventId: string,
  ): Map<string, number> {
    const newSorts = new Map<string, number>();
    const MIN_SPACING = 0.0001; // Minimum sort difference to consider "safe"
    const DEFAULT_SPACING = 1.0;

    const draggedIndex = affectedEvents.findIndex(
      (e) => e.id === draggedEventId,
    );

    if (draggedIndex === -1) return newSorts; // Should not happen

    const prevEvent =
      draggedIndex > 0 ? affectedEvents[draggedIndex - 1] : null;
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

    // Optimization: Removed the "listIsBroken" check that scans the entire list.
    // We now strictly only care about whether the *dragged item* can fit in its new spot.
    // If the rest of the list has issues (e.g. collisions further down), we ignore them
    // to prevent "healing" updates from touching unrelated items.
    if (!isCollision) {
      // HAPPY PATH: Simple update is safe. Only update the dragged item.
      newSorts.set(draggedEventId, proposedSort);
      return newSorts;
    }

    // FALLBACK: Heal the list (re-sort everything from scratch)
    // This handles the rare cases of collision, precision loss, or pre-existing bad data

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
          const next =
            i < affectedEvents.length - 1 ? affectedEvents[i + 1] : null;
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
  private hasAnyChanges(change: FlowEventChange): boolean {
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
   * Also compares against the flow's original scheduled date for this position
   * @param change The change to clean up
   * @param flowEvent The original flow event with item data
   * @param positionActuallyChanged Whether the sort change results in a different position
   * @returns The cleaned change, or null if the change should be deleted
   */
  private async cleanupChange(
    change: FlowEventChange,
    flowEvent: FlowEvent,
    positionActuallyChanged: boolean = true,
    forcePersist: boolean = false,
  ): Promise<FlowEventChange | null> {
    const cleanedChange = { ...change };
    let hasChanges = false;

    // Compare amt against item.amt
    if (
      cleanedChange.amt !== undefined &&
      cleanedChange.amt === flowEvent.item.amt
    ) {
      cleanedChange.amt = undefined;
    } else if (cleanedChange.amt !== undefined) {
      hasChanges = true;
    }

    // Check payOn - compare against ORIGINAL dueOn (item schedule date)
    if (cleanedChange.payOn !== undefined) {
      const normalizedOriginal = DateUtils.toDateAtNoon(flowEvent.dueOn);
      const normalizedNew = DateUtils.toDateAtNoon(cleanedChange.payOn);

      // Only clear if new matches ORIGINAL due date AND we are not forcing persistence
      if (
        normalizedNew.getTime() === normalizedOriginal.getTime() &&
        !forcePersist
      ) {
        cleanedChange.payOn = undefined;
      } else {
        hasChanges = true;
      }
    }

    // Check sort - but only keep it if the position actually changed OR if we are forcing persistence
    if (cleanedChange.sort !== undefined) {
      if (!positionActuallyChanged && !forcePersist) {
        cleanedChange.sort = undefined;
      } else {
        hasChanges = true;
      }
    }

    // Compare sts against default status
    // If no change exists on the original event, the default status is implied (usually 'U' for unpaid)
    // If sts matches the flow's default, clear it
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

  async getAll(): Promise<FlowEventChange[]> {
    return this.getFlowEventChanges();
  }

  async getById(id: string): Promise<FlowEventChange | null> {
    const changes = await this.getFlowEventChanges();
    return changes.find((c) => c.id === id) || null;
  }

  async create(item: FlowEventChange): Promise<void> {
    await this.saveChange(item);
  }

  async update(item: Partial<FlowEventChange> & { id: string }): Promise<void> {
    const existing = await this.getById(item.id);
    if (existing) {
      await this.saveChange({ ...existing, ...item });
    }
  }

  async delete(id: string): Promise<void> {
    await this.apiService.deleteChange(id);
  }

  async bulkUpsertChanges(
    changes: FlowEventChange[],
    opts?: ApiCallOptions,
  ): Promise<void> {
    await this.apiService.bulkUpsertChanges(changes, opts);
  }

  dispose(): void {
    // ApiService is a singleton, don't dispose it
  }
}
