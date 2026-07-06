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
import {
  PlannerHeaderType as PlannerHeaderTypeEnum,
  ItemEventStatus,
} from '@my-eb-app/shared/types/budget-tracker';
import {
  calculateItemEvents,
  addPlannerHeaders,
  calculateRunningTotals,
} from '@my-eb-app/shared';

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
  // Raw events (includes resolved, no headers, no totals)
  private readonly itemEventsSubject = new BehaviorSubject<ItemEvent[]>([]);
  // Non-resolved events (resolved filtered out, totals calculated, no headers)
  private readonly nonResolvedEventsSubject = new BehaviorSubject<ItemEvent[]>(
    [],
  );
  // Planner events (resolved filtered out, totals calculated, headers added)
  private readonly plannerEventsSubject = new BehaviorSubject<GridItemEvent[]>(
    [],
  );
  private readonly selectedItemEventSubject =
    new BehaviorSubject<ItemEvent | null>(null);

  // Raw events (includes resolved, no headers, no totals)
  public readonly itemEvents$ = this.itemEventsSubject.asObservable();
  // Non-resolved events (resolved filtered out, totals calculated, no headers)
  public readonly nonResolvedEvents$ =
    this.nonResolvedEventsSubject.asObservable();
  // Planner events (resolved filtered out, totals calculated, headers added)
  public readonly plannerEvents$ = this.plannerEventsSubject.asObservable();
  public readonly selectedItemEvent$ =
    this.selectedItemEventSubject.asObservable();

  private subscriptions: Subscription[] = [];
  // Recalc dedup (C-H2): every source emission bumps emissionCounter; any
  // recalculation stamps calculatedEmissionId. The debounced subscription
  // skips when no source emitted since the last (typically explicit
  // budget-load) recalculation, which previously ran every budget entry,
  // reconnect refresh, and item save TWICE.
  private emissionCounter = 0;
  private calculatedEmissionId = -1;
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
    // Combine all entity streams and debounce to wait for parallel loads to settle.
    // The 50ms debounce ensures that when multiple streams update in rapid succession
    // (e.g., during SSE refetchCurrentBudget which loads items, accounts, categories,
    // and changes in parallel), we only recalculate once after all have updated.
    this.subscriptions.push(
      combineLatest([
        this.deps.accounts$,
        this.deps.categories$,
        this.deps.items$,
        this.deps.changes$,
      ])
        .pipe(
          tap(() => {
            this.emissionCounter++;
          }),
          debounceTime(100),
        )
        .subscribe({
          next: async ([accounts, categories, items, _changes]) => {
            if (this.deps.isLoadingBudget()) {
              return;
            }

            // A recalculation already covered the latest emission (the
            // explicit budget-load call lands between the hydration
            // emissions and this debounced firing): skip the duplicate.
            if (this.calculatedEmissionId === this.emissionCounter) {
              return;
            }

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
              this.nonResolvedEventsSubject.next([]);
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
   * Get current item events synchronously (raw, no headers)
   */
  getCurrentItemEvents(): ItemEvent[] {
    return this.itemEventsSubject.value;
  }

  /**
   * Get current planner events synchronously (filtered + headers)
   */
  getCurrentPlannerEvents(): GridItemEvent[] {
    return this.plannerEventsSubject.value;
  }

  /**
   * Optimistically move an item event to a new date/position.
   * Updates the plannerEventsSubject immediately for instant UI feedback.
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
    // Update planner events (with headers) for visual feedback
    const currentPlannerEvents = this.plannerEventsSubject.value;
    const plannerEventIndex = currentPlannerEvents.findIndex(
      (e) => !('header' in e && e.header === true) && e.id === eventId,
    );

    if (plannerEventIndex === -1) {
      return;
    }

    const eventToMove = currentPlannerEvents[plannerEventIndex] as ItemEvent;

    // Create updated event
    const updatedEvent: ItemEvent = {
      ...eventToMove,
      payOn: targetDate,
    };

    // Remove the event from its current position in planner events
    const newPlannerEvents = [...currentPlannerEvents];
    newPlannerEvents.splice(plannerEventIndex, 1);

    // Determine insertion index
    let insertIndex = -1;

    if (insertAfterEventId) {
      // Case 1: Dropped after a specific event
      const afterIndex = newPlannerEvents.findIndex(
        (e) => e.id === insertAfterEventId,
      );
      if (afterIndex !== -1) {
        insertIndex = afterIndex + 1;
      }
    }

    if (insertIndex === -1) {
      // Case 2: Dropped at start of day (insertAfterEventId is null)
      const targetDateNoon = new Date(targetDate);
      targetDateNoon.setHours(12, 0, 0, 0);

      // Find the first event on or after the target date
      insertIndex = newPlannerEvents.findIndex((e) => {
        const eDate =
          'header' in e && e.header === true
            ? (e as { payOn: Date }).payOn
            : (e as ItemEvent).payOn;

        const eTime = new Date(eDate).setHours(12, 0, 0, 0);
        return eTime >= targetDateNoon.getTime();
      });

      // If no event found after target date, insert at end
      if (insertIndex === -1) {
        insertIndex = newPlannerEvents.length;
      }
    }

    // Insert at the calculated position
    newPlannerEvents.splice(insertIndex, 0, updatedEvent);

    // Update planner events state immediately
    this.plannerEventsSubject.next(newPlannerEvents);

    // Also update raw events for consistency
    const currentRawEvents = this.itemEventsSubject.value;
    const rawEventIndex = currentRawEvents.findIndex((e) => e.id === eventId);
    if (rawEventIndex !== -1) {
      const newRawEvents = [...currentRawEvents];
      newRawEvents[rawEventIndex] = updatedEvent;
      this.itemEventsSubject.next(newRawEvents);
    }

    // Update chart events (totals will be recalculated on next full update)
    const currentChartEvents = this.nonResolvedEventsSubject.value;
    const chartEventIndex = currentChartEvents.findIndex(
      (e) => e.id === eventId,
    );
    if (chartEventIndex !== -1) {
      const newChartEvents = [...currentChartEvents];
      newChartEvents[chartEventIndex] = updatedEvent;
      this.nonResolvedEventsSubject.next(newChartEvents);
    }
  }

  /**
   * Clear item events (used when switching budgets)
   */
  clearItemEvents(): void {
    this.itemEventsSubject.next([]);
    this.nonResolvedEventsSubject.next([]);
    this.plannerEventsSubject.next([]);
    this.selectedItemEventSubject.next(null);
  }

  /**
   * Number of entity-stream emissions observed so far. Every emission from the
   * accounts/categories/items/changes combineLatest bumps this (see
   * setupSubscriptions). A caller can capture it before a hydration and compare
   * after: an unchanged count means none of the recalc inputs actually changed,
   * so a same-data refetch can skip the redundant explicit recalculation (S3).
   * This works because the store setters (S1/S2) suppress the emit when a slice
   * is unchanged.
   */
  getEntityEmissionCount(): number {
    return this.emissionCounter;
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

    // Stamp BEFORE the async work: any emission arriving mid-calculation
    // bumps the counter past this stamp, so the debounced subscription
    // still recalculates for genuinely newer data (C-H2).
    this.calculatedEmissionId = this.emissionCounter;

    return new Promise((resolve, reject) => {
      this.currentCalculation = this.deps.selectedBudget$
        .pipe(take(1))
        .subscribe({
          next: (selectedBudget) => {
            if (!selectedBudget) {
              this.itemEventsSubject.next([]);
              this.nonResolvedEventsSubject.next([]);
              this.currentCalculation = undefined;
              resolve();
              return;
            }

            this.processItemEvents(headerType, forecastMonths, resolve, reject);
          },
          error: (error) => {
            console.error('Error checking selected budget:', error);
            this.itemEventsSubject.next([]);
            this.nonResolvedEventsSubject.next([]);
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
            this.nonResolvedEventsSubject.next([]);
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

          // Calculate raw events (no headers, includes resolved)
          const rawEvents = calculateItemEvents({
            items,
            accounts,
            categories,
            changes: changes ?? [],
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

          // Store raw events (no totals, includes resolved)
          this.itemEventsSubject.next(rawEvents);

          // Filter out resolved events for charts and planner
          const nonResolvedEvents = rawEvents.filter(
            (event) => event.sts !== ItemEventStatus.Resolved,
          );

          // Calculate running totals for filtered events
          calculateRunningTotals(nonResolvedEvents, accounts);

          // Store chart events (filtered, with totals, no headers)
          this.nonResolvedEventsSubject.next(nonResolvedEvents);

          // Add headers for planner display
          const plannerEvents = addPlannerHeaders(
            nonResolvedEvents,
            headerType,
          );
          this.plannerEventsSubject.next(plannerEvents);

          // Update selected item event if one is currently selected
          // Must match on item.id, pos, AND schId to uniquely identify the event
          // An item can have multiple schedules with the same position number
          const currentSelected = this.selectedItemEventSubject.value;
          if (currentSelected && rawEvents) {
            const updatedSelected = rawEvents.find(
              (event) =>
                event.item.id === currentSelected.item.id &&
                event.pos === currentSelected.pos &&
                event.schId === currentSelected.schId,
            );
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
          this.nonResolvedEventsSubject.next([]);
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
    this.plannerEventsSubject.complete();
    this.selectedItemEventSubject.complete();
  }
}
