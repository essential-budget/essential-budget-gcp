/**
 * ItemEventState - Manages item event calculation and state
 *
 * Responsibilities:
 * - Holds itemEvents and selectedItemEvent state
 * - Subscribes to entity changes and triggers recalculation
 * - Runs the ItemEventCalculator when data changes
 *
 * This class is extracted from BudgetTrackerService to separate concerns.
 */

import {
  BehaviorSubject,
  combineLatest,
  Observable,
  take,
  timeout,
  filter,
  of,
  Subscription,
  debounceTime,
  tap,
} from 'rxjs';

import type {
  Budget,
  Account,
  Category,
  Item,
  ItemEvent,
  ItemEventChange,
  GridItemEvent,
  PlannerHeaderType,
} from '@my-eb-app/shared/types/budget-tracker';
import { PlannerHeaderType as PlannerHeaderTypeEnum } from '@my-eb-app/shared/types/budget-tracker';
import { calculateItemEvents } from '@my-eb-app/shared';

/**
 * Dependencies required for ItemEventState
 */
export interface ItemEventStateDependencies {
  selectedBudget$: Observable<Budget | null>;
  accounts$: Observable<Account[] | null>;
  categories$: Observable<Category[] | null>;
  items$: Observable<Item[] | null>;
  changes$: Observable<ItemEventChange[] | null>;
  getBudgetId: () => string | null;
  getHeaderType: () => PlannerHeaderType;
  getForecastMonths: () => number;
  isLoadingBudget: () => boolean;
}

/**
 * State manager for item events
 */
export class ItemEventState {
  private readonly itemEventsSubject = new BehaviorSubject<GridItemEvent[]>([]);
  private readonly selectedItemEventSubject =
    new BehaviorSubject<ItemEvent | null>(null);

  public readonly itemEvents$ = this.itemEventsSubject.asObservable();
  public readonly selectedItemEvent$ =
    this.selectedItemEventSubject.asObservable();

  private subscriptions: Subscription[] = [];
  private currentCalculation?: Subscription;
  private deps: ItemEventStateDependencies;

  constructor(deps: ItemEventStateDependencies) {
    this.deps = deps;
    this.setupSubscriptions();
  }

  /**
   * Set up subscriptions to entity changes.
   * Uses combineLatest with debouncing to ensure all data streams settle before recalculating.
   * This prevents race conditions during parallel loads (e.g., SSE staleness refetch).
   */
  private setupSubscriptions(): void {
    // Track timing for debugging parallel load coalescing
    let firstEmitTime: number | null = null;

    // Combine all entity streams and debounce to wait for parallel loads to settle.
    // The 50ms debounce ensures that when multiple streams update in rapid succession
    // (e.g., during SSE refetchCurrentBudget which loads items, accounts, categories,
    // and changes in parallel), we only recalculate once after all have updated.
    this.subscriptions.push(
      combineLatest([
        this.deps.accounts$.pipe(
          // tap(() => console.info('[ItemEventState] accounts$ emitted')),
        ),
        this.deps.categories$.pipe(
          // tap(() => console.info('[ItemEventState] categories$ emitted')),
        ),
        this.deps.items$.pipe(
          // tap(() => console.info('[ItemEventState] items$ emitted')),
        ),
        this.deps.changes$.pipe(
          // tap(() => console.info('[ItemEventState] changes$ emitted')),
        ),
      ])
        .pipe(
          // Track emissions before debounce
          tap(() => {
            const now = Date.now();
            if (firstEmitTime === null) {
              firstEmitTime = now;
              // console.info('[ItemEventState] First emission, starting debounce');
            }
            // } else {
            //   console.info(`[ItemEventState] Emission +${now - firstEmitTime}ms, debounce reset`);
            // }
          }),
          // Debounce to coalesce rapid updates from parallel loads
          debounceTime(50),
          // Log when debounce fires
          tap(() => {
            const elapsed = firstEmitTime ? Date.now() - firstEmitTime : 0;
            // console.info(
            //   `[ItemEventState] Debounce fired after ${elapsed}ms total`,
            // );
            firstEmitTime = null; // Reset for next batch
          }),
        )
        .subscribe({
          next: async ([accounts, categories, items, _changes]) => {
            if (this.deps.isLoadingBudget()) return;

            // Check if any required data is missing
            if (!accounts || !categories || !items) {
              return;
            }

            // If all arrays are empty, clear events
            if (
              accounts.length === 0 ||
              categories.length === 0 ||
              items.length === 0
            ) {
              this.itemEventsSubject.next([]);
              return;
            }

            // All data is present and non-empty, recalculate
            await this.recalculateItemEvents(
              this.deps.getHeaderType(),
              this.deps.getForecastMonths(),
            );
          },
          error: (error) => {
            console.error('Error with entity subscription:', error);
          },
        }),
    );
  }

  /**
   * Select an item event
   */
  selectItemEvent(itemEvent: ItemEvent | null): void {
    this.selectedItemEventSubject.next(itemEvent?.header ? null : itemEvent);
  }

  /**
   * Get current selected item event
   */
  getSelectedItemEvent(): ItemEvent | null {
    return this.selectedItemEventSubject.value;
  }

  /**
   * Clear selected item event
   */
  clearSelectedItemEvent(): void {
    this.selectedItemEventSubject.next(null);
  }

  /**
   * Get current item events synchronously
   */
  getCurrentItemEvents(): GridItemEvent[] {
    return this.itemEventsSubject.value;
  }

  /**
   * Optimistically move an item event to a new date/position.
   * Updates the itemEventsSubject immediately for instant UI feedback.
   * STRICTLY visual: inserts the event exactly where the user dropped it.
   * Recalculation happens later when the backend processes the change.
   *
   * @param eventId ID of the event to move
   * @param targetDate The date to move the event to
   * @param insertAfterEventId The event ID to insert after (null = insert at start of date)
   */
  moveItemEventOptimistic(
    eventId: string,
    targetDate: Date,
    insertAfterEventId: string | null,
  ): void {
    const currentEvents = this.itemEventsSubject.value;
    const eventIndex = currentEvents.findIndex(
      (e) => !('header' in e && e.header === true) && e.id === eventId,
    );

    if (eventIndex === -1) {
      return;
    }

    const eventToMove = currentEvents[eventIndex] as ItemEvent;

    // Create updated event
    const updatedEvent: ItemEvent = {
      ...eventToMove,
      payOn: targetDate,
    };

    // Remove the event from its current position
    const newEvents = [...currentEvents];
    newEvents.splice(eventIndex, 1);

    // Determine insertion index
    let insertIndex = -1;

    if (insertAfterEventId) {
      // Case 1: Dropped after a specific event
      // We must find the index in the *new* array (after removal)
      const afterIndex = newEvents.findIndex(
        (e) => e.id === insertAfterEventId,
      );
      if (afterIndex !== -1) {
        insertIndex = afterIndex + 1;
      }
    }

    if (insertIndex === -1) {
      // Case 2: Dropped at start of day (insertAfterEventId is null)
      // OR insertAfterEventId was not found (fallback)

      const targetDateNoon = new Date(targetDate);
      targetDateNoon.setHours(12, 0, 0, 0);

      // Find the first event on or after the target date to insert before
      insertIndex = newEvents.findIndex((e) => {
        // Skip headers? No, we might want to insert after a header if it exists
        // But headers typically have the date of the group.
        const eDate =
          'header' in e && e.header === true
            ? (e as any).payOn
            : (e as ItemEvent).payOn;

        const eTime = new Date(eDate).setHours(12, 0, 0, 0);

        // If we found an event on the same day (and we are inserting at start),
        // or an event on a later day, this is our spot.
        return eTime >= targetDateNoon.getTime();
      });

      // If no event found after target date, insert at end
      if (insertIndex === -1) {
        insertIndex = newEvents.length;
      }
    }

    // Insert at the calculated position
    newEvents.splice(insertIndex, 0, updatedEvent);

    // Update state immediately
    this.itemEventsSubject.next(newEvents);
  }

  /**
   * Clear item events (used when switching budgets)
   */
  clearItemEvents(): void {
    this.itemEventsSubject.next([]);
    this.selectedItemEventSubject.next(null);
  }

  /**
   * Cancel any in-flight calculation
   */
  cancelCurrentCalculation(): void {
    if (this.currentCalculation) {
      this.currentCalculation.unsubscribe();
      this.currentCalculation = undefined;
    }
  }

  /**
   * Recalculates all item events based on current data state.
   */
  public recalculateItemEvents(
    headerType: PlannerHeaderType = PlannerHeaderTypeEnum.PayPeriod,
    forecastMonths: number = 6,
  ): Promise<void> {
    // Cancel any existing calculation in progress
    this.cancelCurrentCalculation();

    return new Promise((resolve, reject) => {
      this.currentCalculation = this.deps.selectedBudget$
        .pipe(take(1))
        .subscribe({
          next: (selectedBudget) => {
            if (!selectedBudget) {
              this.itemEventsSubject.next([]);
              this.currentCalculation = undefined;
              resolve();
              return;
            }

            this.processItemEvents(headerType, forecastMonths, resolve, reject);
          },
          error: (error) => {
            console.error('Error checking selected budget:', error);
            this.itemEventsSubject.next([]);
            this.currentCalculation = undefined;
            reject(error);
          },
        });
    });
  }

  private processItemEvents(
    headerType: PlannerHeaderType,
    forecastMonths: number,
    resolve: () => void,
    reject: (error: unknown) => void,
  ): void {
    const budget$ = this.deps.selectedBudget$.pipe(
      filter((budget) => budget !== null),
    );

    const accounts$ = this.deps.accounts$.pipe(
      filter((accounts) => accounts !== null),
    );

    const categories$ = this.deps.categories$.pipe(
      filter((categories) => categories !== null),
    );

    const items$ = this.deps.items$.pipe(filter((items) => items !== null));

    const changes$ = this.deps.changes$.pipe(
      filter((changes) => changes !== null),
    );

    this.currentCalculation = combineLatest([
      budget$,
      accounts$,
      categories$,
      items$,
      changes$,
    ])
      .pipe(
        take(1),
        timeout({
          first: 10000,
          with: () => {
            console.warn('Timeout waiting for collections to load');
            return of([null, [], [], [], []]);
          },
        }),
      )
      .subscribe({
        next: ([selectedBudget, accounts, categories, items, changes]) => {
          if (
            !selectedBudget ||
            accounts === null ||
            accounts === undefined ||
            categories === null ||
            categories === undefined ||
            items === null ||
            items === undefined
          ) {
            this.itemEventsSubject.next([]);
            this.currentCalculation = undefined;
            resolve();
            return;
          }

          const selectedBudgetId = (selectedBudget as Budget).id;

          // Validate data consistency
          const accountIds = new Set(accounts.map((a) => a.id));
          const categoryIds = new Set(categories.map((c) => c.id));

          const invalidItems = items.filter(
            (item) => !accountIds.has(item.act) || !categoryIds.has(item.cat),
          );

          if (invalidItems.length > 0) {
            console.warn(
              '[ItemEventState] Skipping event calculation - data mismatch detected:',
              {
                budgetId: selectedBudgetId,
                invalidItemCount: invalidItems.length,
              },
            );
            this.currentCalculation = undefined;
            resolve();
            return;
          }

          const events = calculateItemEvents({
            items,
            accounts,
            categories,
            changes: changes ?? [],
            settings: {
              plnHd: headerType,
            },
            forecastMonths,
          });

          // Final check: Only emit events if budget hasn't changed
          if (this.deps.getBudgetId() !== selectedBudgetId) {
            console.warn(
              'Budget changed during calculation - discarding stale events:',
              {
                calculatedFor: selectedBudgetId,
                currentBudget: this.deps.getBudgetId(),
              },
            );
            this.currentCalculation = undefined;
            resolve();
            return;
          }

          this.itemEventsSubject.next(events);

          // Update selected item event if one is currently selected
          // Must match on item.id, pos, AND schId to uniquely identify the event
          // An item can have multiple schedules with the same position number
          const currentSelected = this.selectedItemEventSubject.value;
          if (currentSelected && events) {
            const updatedSelected = events.find(
              (event) =>
                !event.header &&
                (event as ItemEvent).item.id === currentSelected.item.id &&
                (event as ItemEvent).pos === currentSelected.pos &&
                (event as ItemEvent).schId === currentSelected.schId,
            ) as ItemEvent | undefined;
            if (updatedSelected) {
              this.selectedItemEventSubject.next(updatedSelected);
            }
          }

          this.currentCalculation = undefined;
          resolve();
        },
        error: (error) => {
          console.error('Error calculating item events:', error);
          this.itemEventsSubject.next([]);
          this.currentCalculation = undefined;
          reject(error);
        },
      });
  }

  /**
   * Dispose subscriptions
   */
  dispose(): void {
    this.cancelCurrentCalculation();
    this.subscriptions.forEach((sub) => sub.unsubscribe());
    this.itemEventsSubject.complete();
    this.selectedItemEventSubject.complete();
  }
}
