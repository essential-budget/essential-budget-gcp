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

  public get changes$(): Observable<ItemEventChange[]> {
    return this.apiService.changes$;
  }

  async setBudgetId(userId: string, budgetId: string | null): Promise<void> {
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
    // Get from ApiService observable
    return new Promise((resolve) => {
      const sub = this.apiService.changes$.subscribe((changes) => {
        resolve(changes);
        sub.unsubscribe();
      });
    });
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
    // Synchronously get count from current observable value
    let count = 0;
    const sub = this.apiService.changes$.subscribe((changes) => {
      count = changes.filter((c) => c.itemId === itemId).length;
    });
    sub.unsubscribe();
    return count;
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

      // Find closest header event for new payOn (may be a header)
      let closestEvent: ItemEvent | null = null;
      if (isMovingUp) {
        // Moving up - look at event below first, then above
        closestEvent = newEvents[toIndex + 1] as ItemEvent;
        if (!closestEvent) {
          // No event below, look above
          closestEvent = newEvents[toIndex - 1] as ItemEvent;
        }
      } else {
        // Moving down - look at event above first, then below
        closestEvent = newEvents[toIndex - 1] as ItemEvent;
        if (!closestEvent) {
          // No event above, look below
          closestEvent = newEvents[toIndex + 1] as ItemEvent;
        }
      }

      // Update payOn if we found a reference event
      if (closestEvent) {
        newPayOn = closestEvent.payOn;
      }

      // Find all events within same payOn date that need sort updates
      const affectedEvents: ItemEvent[] = [draggedEvent];

      // Determine the new sort value based on surrounding events
      let startSort: number = 0;
      let endSort: number | null = null;

      // Check if an expense item was dragged just below a Pay Period Header
      // If so, it needs to be moved below the income item which is always the
      // first item below a Pay Period Header
      if (
        headerType === PlannerHeaderType.PayPeriod &&
        draggedEvent.item.category.typ === EXPENSE_CATEGORY &&
        newEvents[toIndex - 1]?.header
      ) {
        // Use the sort of the item (the pay item) below the Pay Period Header as the
        // startSort. That way the item is sorted below the pay item and stays under
        // the same header.
        const payItem = newEvents[toIndex + 1] as ItemEvent;
        newPayOn = payItem.payOn;
        startSort = payItem.sort;

        // Walk down from insertion point until different date or sort
        for (let i = toIndex + 1 + 1; i < newEvents.length; i++) {
          const event = newEvents[i];
          if (event.header) continue;
          const itemEvent = event as ItemEvent;
          if (this.compareDatesByDay(itemEvent.payOn, newPayOn) !== 0) {
            break;
          } else if (itemEvent.sort !== draggedEvent.sort) {
            endSort = itemEvent.sort;
            break;
          }
          affectedEvents.push(itemEvent); // Add to end to maintain original order
        }
      } else {
        // Walk up from insertion point until different date or sort
        for (let i = toIndex - 1; i >= 0; i--) {
          const event = newEvents[i];
          if (event.header) continue;
          const itemEvent = event as ItemEvent;
          if (this.compareDatesByDay(itemEvent.payOn, newPayOn) !== 0) {
            break;
          } else if (itemEvent.sort !== draggedEvent.sort) {
            startSort = itemEvent.sort;
            break;
          }
          affectedEvents.unshift(itemEvent); // Add to start to maintain original order
        }

        // Walk down from insertion point until different date or sort
        for (let i = toIndex + 1; i < newEvents.length; i++) {
          const event = newEvents[i];
          if (event.header) continue;
          const itemEvent = event as ItemEvent;
          if (this.compareDatesByDay(itemEvent.payOn, newPayOn) !== 0) {
            break;
          } else if (itemEvent.sort !== draggedEvent.sort) {
            endSort = itemEvent.sort;
            break;
          }
          affectedEvents.push(itemEvent); // Add to end to maintain original order
        }
      }

      // Convert to numbers (defensive - backend should return numbers but handle cached string data)
      startSort = typeof startSort === 'string' ? Number(startSort) : startSort;
      endSort = endSort !== null ? (typeof endSort === 'string' ? Number(endSort) : endSort) : null;

      // Ensure that endSort is always greater than startSort
      if (!endSort || endSort <= startSort) {
        endSort = startSort + 1;
      }

      // Generate evenly distributed sort values for affected events
      const sortValues = this.generateSortValues(
        affectedEvents.length,
        startSort,
        endSort,
      );

      // Create changes array for batch update
      const changes: ItemEventChange[] = affectedEvents.map(
        (event, index) =>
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

            sort: sortValues[index],
          }) as ItemEventChange,
      );

      // Batch update all affected events
      // TODO: Optimize to use bulk update API when available
      await Promise.all(
        changes.map((change) => this.apiService.upsertChange(change))
      );
    } catch (error) {
      console.error('Error in reorderItemEvent:', error);
      throw error;
    }
  }

  /**
   * Compares two dates by day only (ignoring time components)
   * Returns 0 if same day, negative if date1 < date2, positive if date1 > date2
   * This matches the Firestore DateUtils.compareTimestampDates behavior
   */
  private compareDatesByDay(date1: Date, date2: Date): number {
    // Normalize both dates to start of day for comparison
    const d1 = DateUtils.toDateAtNoonUTC(date1);
    const d2 = DateUtils.toDateAtNoonUTC(date2);

    // Compare the normalized dates
    return d1.getTime() - d2.getTime();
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

  async update(
    item: Partial<ItemEventChange> & { id: string },
  ): Promise<void> {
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