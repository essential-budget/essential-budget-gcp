/**
 * FlowEventState - Manages flow event calculation and state
 *
 * Responsibilities:
 * - Holds flowEvents and selectedFlowEvent state
 * - Subscribes to entity changes and triggers recalculation
 * - Runs the FlowEventCalculator when data changes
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
  Flow,
  FlowEvent,
  FlowEventChange,
  GridFlowEvent,
  PlannerHeaderType,
} from '@my-eb-app/shared/types/budget-tracker';
import {
  PlannerHeaderType as PlannerHeaderTypeEnum,
  FlowEventStatus,
} from '@my-eb-app/shared/types/budget-tracker';
import {
  calculateFlowEvents,
  addFlowPlannerHeaders,
  calculateFlowRunningTotals,
} from '@my-eb-app/shared';

/**
 * Dependencies required for FlowEventState
 */
export interface FlowEventStateDependencies {
  selectedBudget$: Observable<Budget | null>;
  accounts$: Observable<Account[] | null>;
  categories$: Observable<Category[] | null>;
  flows$: Observable<Flow[] | null>;
  changes$: Observable<FlowEventChange[] | null>;
  getBudgetId: () => string | null;
  getHeaderType: () => PlannerHeaderType;
  getForecastMonths: () => number;
  isLoadingBudget: () => boolean;
}

/**
 * State manager for flow events
 */
export class FlowEventState {
  // Raw events (includes resolved, no headers, no totals)
  private readonly flowEventsSubject = new BehaviorSubject<FlowEvent[]>([]);
  // Non-resolved events (resolved filtered out, totals calculated, no headers)
  private readonly nonResolvedEventsSubject = new BehaviorSubject<FlowEvent[]>(
    [],
  );
  // Planner events (resolved filtered out, totals calculated, headers added)
  private readonly plannerEventsSubject = new BehaviorSubject<GridFlowEvent[]>(
    [],
  );
  private readonly selectedFlowEventSubject =
    new BehaviorSubject<FlowEvent | null>(null);

  // Raw events (includes resolved, no headers, no totals)
  public readonly flowEvents$ = this.flowEventsSubject.asObservable();
  // Non-resolved events (resolved filtered out, totals calculated, no headers)
  public readonly nonResolvedEvents$ =
    this.nonResolvedEventsSubject.asObservable();
  // Planner events (resolved filtered out, totals calculated, headers added)
  public readonly plannerEvents$ = this.plannerEventsSubject.asObservable();
  public readonly selectedFlowEvent$ =
    this.selectedFlowEventSubject.asObservable();

  private subscriptions: Subscription[] = [];
  // Recalc dedup (C-H2): every source emission bumps emissionCounter; any
  // recalculation stamps calculatedEmissionId. The debounced subscription
  // skips when no source emitted since the last (typically explicit
  // budget-load) recalculation, which previously ran every budget entry,
  // reconnect refresh, and item save TWICE.
  private emissionCounter = 0;
  private calculatedEmissionId = -1;
  private currentCalculation?: Subscription;
  private deps: FlowEventStateDependencies;

  constructor(deps: FlowEventStateDependencies) {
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
    // (e.g., during SSE refetchCurrentBudget which loads flows, accounts, categories,
    // and changes in parallel), we only recalculate once after all have updated.
    this.subscriptions.push(
      combineLatest([
        this.deps.accounts$,
        this.deps.categories$,
        this.deps.flows$,
        this.deps.changes$,
      ])
        .pipe(
          tap(() => {
            this.emissionCounter++;
          }),
          debounceTime(100),
        )
        .subscribe({
          next: async ([accounts, categories, flows, _changes]) => {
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
            if (!accounts || !categories || !flows) {
              return;
            }

            // If all arrays are empty, clear events
            if (
              accounts.length === 0 ||
              categories.length === 0 ||
              flows.length === 0
            ) {
              this.flowEventsSubject.next([]);
              this.nonResolvedEventsSubject.next([]);
              return;
            }

            // All data is present and non-empty, recalculate
            await this.recalculateFlowEvents(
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
   * Select a flow event
   */
  selectFlowEvent(flowEvent: FlowEvent | null): void {
    this.selectedFlowEventSubject.next(flowEvent?.header ? null : flowEvent);
  }

  /**
   * Get current selected flow event
   */
  getSelectedFlowEvent(): FlowEvent | null {
    return this.selectedFlowEventSubject.value;
  }

  /**
   * Clear selected flow event
   */
  clearSelectedFlowEvent(): void {
    this.selectedFlowEventSubject.next(null);
  }

  /**
   * Get current flow events synchronously (raw, no headers)
   */
  getCurrentFlowEvents(): FlowEvent[] {
    return this.flowEventsSubject.value;
  }

  /**
   * Get current planner events synchronously (filtered + headers)
   */
  getCurrentPlannerEvents(): GridFlowEvent[] {
    return this.plannerEventsSubject.value;
  }

  /**
   * Optimistically move a flow event to a new date/position.
   * Updates the plannerEventsSubject immediately for instant UI feedback.
   * STRICTLY visual: inserts the event exactly where the user dropped it.
   * Recalculation happens later when the backend processes the change.
   *
   * @param eventId ID of the event to move
   * @param targetDate The date to move the event to
   * @param insertAfterEventId The event ID to insert after (null = insert at start of date)
   */
  moveFlowEventOptimistic(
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

    const eventToMove = currentPlannerEvents[plannerEventIndex] as FlowEvent;

    // Create updated event
    const updatedEvent: FlowEvent = {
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
            : (e as FlowEvent).payOn;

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
    const currentRawEvents = this.flowEventsSubject.value;
    const rawEventIndex = currentRawEvents.findIndex((e) => e.id === eventId);
    if (rawEventIndex !== -1) {
      const newRawEvents = [...currentRawEvents];
      newRawEvents[rawEventIndex] = updatedEvent;
      this.flowEventsSubject.next(newRawEvents);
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
   * Clear flow events (used when switching budgets)
   */
  clearFlowEvents(): void {
    this.flowEventsSubject.next([]);
    this.nonResolvedEventsSubject.next([]);
    this.plannerEventsSubject.next([]);
    this.selectedFlowEventSubject.next(null);
  }

  /**
   * Number of entity-stream emissions observed so far. Every emission from the
   * accounts/categories/flows/changes combineLatest bumps this (see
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
   * Recalculates all flow events based on current data state.
   */
  public recalculateFlowEvents(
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
              this.flowEventsSubject.next([]);
              this.nonResolvedEventsSubject.next([]);
              this.currentCalculation = undefined;
              resolve();
              return;
            }

            this.processFlowEvents(headerType, forecastMonths, resolve, reject);
          },
          error: (error) => {
            console.error('Error checking selected budget:', error);
            this.flowEventsSubject.next([]);
            this.nonResolvedEventsSubject.next([]);
            this.currentCalculation = undefined;
            reject(error);
          },
        });
    });
  }

  private processFlowEvents(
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

    const flows$ = this.deps.flows$.pipe(filter((flows) => flows !== null));

    const changes$ = this.deps.changes$.pipe(
      filter((changes) => changes !== null),
    );

    this.currentCalculation = combineLatest([
      budget$,
      accounts$,
      categories$,
      flows$,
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
        next: ([selectedBudget, accounts, categories, flows, changes]) => {
          if (
            !selectedBudget ||
            accounts === null ||
            accounts === undefined ||
            categories === null ||
            categories === undefined ||
            flows === null ||
            flows === undefined
          ) {
            this.flowEventsSubject.next([]);
            this.nonResolvedEventsSubject.next([]);
            this.currentCalculation = undefined;
            resolve();
            return;
          }

          const selectedBudgetId = (selectedBudget as Budget).id;

          // Validate data consistency
          const accountIds = new Set(accounts.map((a) => a.id));
          const categoryIds = new Set(categories.map((c) => c.id));

          const invalidFlows = flows.filter(
            (item) => !accountIds.has(item.act) || !categoryIds.has(item.cat),
          );

          if (invalidFlows.length > 0) {
            console.warn(
              '[FlowEventState] Skipping event calculation - data mismatch detected:',
              {
                budgetId: selectedBudgetId,
                invalidFlowCount: invalidFlows.length,
              },
            );
            this.currentCalculation = undefined;
            resolve();
            return;
          }

          // Calculate raw events (no headers, includes resolved)
          const rawEvents = calculateFlowEvents({
            flows,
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
          this.flowEventsSubject.next(rawEvents);

          // Filter out resolved events for charts and planner
          const nonResolvedEvents = rawEvents.filter(
            (event) => event.sts !== FlowEventStatus.Resolved,
          );

          // Calculate running totals for filtered events
          calculateFlowRunningTotals(nonResolvedEvents, accounts);

          // Store chart events (filtered, with totals, no headers)
          this.nonResolvedEventsSubject.next(nonResolvedEvents);

          // Add headers for planner display
          const plannerEvents = addFlowPlannerHeaders(
            nonResolvedEvents,
            headerType,
          );
          this.plannerEventsSubject.next(plannerEvents);

          // Update selected flow event if one is currently selected
          // Must match on item.id, pos, AND schId to uniquely identify the event
          // An item can have multiple schedules with the same position number
          const currentSelected = this.selectedFlowEventSubject.value;
          if (currentSelected && rawEvents) {
            const updatedSelected = rawEvents.find(
              (event) =>
                event.item.id === currentSelected.item.id &&
                event.pos === currentSelected.pos &&
                event.schId === currentSelected.schId,
            );
            if (updatedSelected) {
              this.selectedFlowEventSubject.next(updatedSelected);
            }
          }

          this.currentCalculation = undefined;
          resolve();
        },
        error: (error) => {
          console.error('Error calculating flow events:', error);
          this.flowEventsSubject.next([]);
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
    this.flowEventsSubject.complete();
    this.plannerEventsSubject.complete();
    this.selectedFlowEventSubject.complete();
  }
}
