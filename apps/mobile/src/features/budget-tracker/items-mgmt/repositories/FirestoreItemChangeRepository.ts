/**
 * Firestore implementation of ItemChangeRepository.
 * Manages item event changes in Firestore with the following features:
 * - Path: users/{userId}/budgets/{budgetId}/changes/{changeId}
 * - Real-time updates via snapshot listeners
 * - Position-based change tracking
 * - Timestamp handling for payment dates
 * - Batch operation support
 *
 * @remarks
 * Uses Firestore collection queries with:
 * - Filter by itemId for item-specific changes
 * - Compound queries for position-specific lookups
 * Uses server timestamps for all date fields via DateUtils
 */

import { FirestoreRepository } from '@/core/repositories/FirestoreRepository';
import { ItemChangeRepository } from './ItemChangeRepository';
import {
  ItemEvent,
  ItemEventChange,
  GridItemEvent,
  PlannerHeaderType,
  EXPENSE_CATEGORY,
} from '@/features/budget-tracker/types';
import {
  Firestore,
  WriteBatch,
  doc,
  query,
  where,
  getDocs,
  setDoc,
  onSnapshot,
  writeBatch,
  DocumentSnapshot,
  deleteDoc,
  and,
} from 'firebase/firestore';
import { BehaviorSubject } from 'rxjs';

import { DateUtils } from '@/core/utils/DateUtils';
import { NumberUtils } from '@/core/utils/NumberUtils';
import { removeUndefined } from '@/core/utils/ObjectUtils';

export class FirestoreItemChangeRepository
  extends FirestoreRepository<ItemEventChange>
  implements ItemChangeRepository
{
  private userId?: string;
  private budgetId?: string;
  private changesSubject = new BehaviorSubject<ItemEventChange[]>([]);
  private unsubscribeChanges?: () => void;

  public readonly changes$ = this.changesSubject.asObservable();

  constructor(protected readonly firestore: Firestore) {
    super(firestore);
  }

  private initialize(): void {
    this.userId = '';
    this.budgetId = '';
    this.changesSubject.next([]);
  }

  protected getCollectionPath(): string {
    if (!this.userId) {
      throw new Error('User ID not set.');
    }
    if (!this.budgetId) {
      throw new Error('Budget ID not set.');
    }
    return `users/${this.userId}/budgets/${this.budgetId}/changes`;
  }

  async setBudgetId(userId: string, budgetId: string | null): Promise<void> {
    this.initialize();
    this.userId = userId;
    if (budgetId) {
      this.budgetId = budgetId;
      await this.loadChanges().catch(console.error);
    }
  }

  generateChangeId(): string {
    return doc(this.getCollectionRef()).id;
  }

  /**
   * Gets changes for a specific budget
   */
  async getItemEventChanges(): Promise<ItemEventChange[]> {
    const snapshot = await getDocs(this.getCollectionRef());
    return snapshot.docs
      .map((doc) => this.deserializeDoc(doc))
      .filter((change): change is ItemEventChange => change !== null);
  }

  /**
   * Gets changes for a specific item
   */
  async getByItemId(itemId: string): Promise<ItemEventChange[]> {
    if (!this.budgetId) {
      throw new Error('Budget ID not set. Call setBudgetId first.');
    }

    const changesQuery = query(
      this.getCollectionRef(),
      where('itemId', '==', itemId),
    );

    const snapshot = await getDocs(changesQuery);
    return snapshot.docs
      .map((doc) => this.deserializeDoc(doc))
      .filter((change): change is ItemEventChange => change !== null);
  }

  /**
   * Gets a change for a specific item position
   */
  async getByPosition(
    itemId: string,
    position: number,
  ): Promise<ItemEventChange | null> {
    if (!this.budgetId) {
      throw new Error('Budget ID not set. Call setBudgetId first.');
    }

    const changesQuery = query(
      this.getCollectionRef(),
      and(where('itemId', '==', itemId), where('pos', '==', position)),
    );

    const snapshot = await getDocs(changesQuery);
    if (snapshot.empty) return null;

    return this.deserializeDoc(snapshot.docs[0]);
  }

  /**
   * Loads and subscribes to changes for a budget
   */
  async loadChanges(): Promise<void> {
    if (!this.budgetId) {
      throw new Error('Budget ID not set. Call setBudgetId first.');
    }

    this.unsubscribeChanges?.();

    const changesQuery = query(this.getCollectionRef());

    this.unsubscribeChanges = onSnapshot(
      changesQuery,
      (snapshot) => {
        const changes = snapshot.docs
          .map((doc) => this.deserializeDoc(doc))
          .filter((change): change is ItemEventChange => change !== null);

        this.changesSubject.next(changes);
      },
      (error) => {
        console.error('Changes subscription error:', error);
        this.changesSubject.next([]);
      },
    );
  }

  /**
   * Creates or updates a change
   *
   * @param change - The change to save
   * @param batch - Optional WriteBatch for transaction operations
   *
   * Note: For batch operations, the calling code is responsible for checking
   * for existing changes at the same position and providing the correct ID.
   * This is handled in BudgetTrackerService.batchUpdateItemEventChanges()
   * which does all position lookups before creating the batch.
   */
  async saveChange(change: ItemEventChange, batch?: WriteBatch): Promise<void> {
    if (!this.budgetId) {
      throw new Error('Budget ID not set. Call setBudgetId first.');
    }

    // For non-batch operations, check if a change already exists at this position
    // This ensures we don't create duplicate changes for the same position
    if (!batch) {
      const existingChange = await this.getByPosition(
        change.itemId,
        change.pos,
      );
      if (existingChange) {
        // Update the existing change instead of creating a new one
        change.id = existingChange.id;
      }
    }

    // Ensure we have an ID
    if (!change.id) {
      change.id = this.generateChangeId();
    }

    // Serialize and clean up the change object
    const serializedChange = this.serialize(change);
    removeUndefined(serializedChange);

    // We need to use setDoc directly here because the inherited update method
    // expects the object type, but we need to save the serialized version
    const document = doc(this.getCollectionRef(), change.id);

    if (batch) {
      batch.set(document, serializedChange, { merge: true });
    } else {
      await setDoc(document, serializedChange, { merge: true });
    }
  }

  /**
   * Deletes all changes for a specific item
   */
  async deleteChangesForItem(itemId: string): Promise<void> {
    if (!this.budgetId) {
      throw new Error('Budget ID not set. Call setBudgetId first.');
    }

    const changes = await this.getByItemId(itemId);
    if (changes.length === 0) return;

    const batch = writeBatch(this.firestore);
    for (const change of changes) {
      batch.delete(doc(this.getCollectionRef(), change.id));
    }
    await batch.commit();
  }

  /**
   * Deletes a specific change
   * @param batch Optional batch to add the delete operation to
   */
  async deleteChangeForPosition(
    itemId: string,
    position: number,
    batch?: WriteBatch,
  ): Promise<void> {
    if (!this.budgetId) {
      throw new Error('Budget ID not set. Call setBudgetId first.');
    }

    const change = await this.getByPosition(itemId, position);
    if (!change) return;

    if (batch) {
      // Add delete to batch
      batch.delete(doc(this.getCollectionRef(), change.id));
    } else {
      // Delete immediately
      await deleteDoc(doc(this.getCollectionRef(), change.id));
    }
  }

  /**
   * Gets the number of changes for an item
   */
  getChangeCount(itemId: string): number {
    return this.changesSubject.value.filter(
      (change) => change.itemId === itemId,
    ).length;
  }

  /**
   * Reorders an item event by creating or updating ItemEventChanges
   * to reflect the new position and date context.
   *
   * @param eventId The ID of the dragged event (format: 'itemId-position')
   * @param toIndex The target index position in the events array
   * @param currentEvents The current array of events to work with
   * @returns Promise that resolves when all changes are saved
   */
  async reorderItemEvent(
    eventId: string,
    toIndex: number,
    currentEvents: GridItemEvent[],
    headerType: PlannerHeaderType | undefined,
  ): Promise<void> {
    if (!this.budgetId) {
      throw new Error('Budget ID not set. Call setBudgetId first.');
    }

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

      // Determine the new sort value based on surround events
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
          if (
            DateUtils.compareTimestampDates(itemEvent.payOn, newPayOn) !== 0
          ) {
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
          if (
            DateUtils.compareTimestampDates(itemEvent.payOn, newPayOn) !== 0
          ) {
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
          if (
            DateUtils.compareTimestampDates(itemEvent.payOn, newPayOn) !== 0
          ) {
            break;
          } else if (itemEvent.sort !== draggedEvent.sort) {
            endSort = itemEvent.sort;
            break;
          }
          affectedEvents.push(itemEvent); // Add to end to maintain original order
        }
      }

      // Ensure that endSort is always a value greater than startSort
      if (!endSort || endSort <= startSort) {
        endSort = startSort + 1;
      }

      // Generate evenly distributed sort values for affected events
      const sortValues = NumberUtils.generateSortValues(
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

            budgetId: this.budgetId!,
            itemId: event.item.id,
            pos: event.pos,

            // All affected events have the same payOn date
            payOn: newPayOn,

            sort: sortValues[index],
          }) as ItemEventChange,
      );

      // Batch update all affected events
      const batch = writeBatch(this.firestore);

      for (const change of changes) {
        const changeRef = doc(this.getCollectionRef(), change.id);
        batch.set(changeRef, this.serialize(change));
      }

      await batch.commit();
    } catch (error) {
      console.error('Error in reorderItemEvent:', error);
      throw error;
    }
  }

  /**
   * Override serialize to handle timestamps
   */
  protected override serialize(
    change: ItemEventChange,
  ): Record<string, unknown> {
    const data = super.serialize(change);

    // We do NOT convert payOn/pdOn to server timestamps for ItemEventChanges
    // as these are explicit date changes that should be preserved exactly as provided
    return data;
  }

  /**
   * Override deserializeDoc to handle timestamps
   */
  protected override deserializeDoc(
    doc: DocumentSnapshot,
  ): ItemEventChange | null {
    if (!doc.exists()) return null;

    const data = doc.data();
    return {
      ...data,
      id: doc.id,
    } as ItemEventChange;
  }

  /**
   * Releases resources
   */
  dispose(): void {
    this.unsubscribeChanges?.();
    this.changesSubject.complete();
  }
}
