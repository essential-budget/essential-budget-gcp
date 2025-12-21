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
  isLoadingBudget: () => boolean;
}

/**
 * State manager for item events
 */
export class ItemEventState {
  private readonly itemEventsSubject = new BehaviorSubject<GridItemEvent[]>([]);
  private readonly selectedItemEventSubject = new BehaviorSubject<ItemEvent | null>(null);

  public readonly itemEvents$ = this.itemEventsSubject.asObservable();
  public readonly selectedItemEvent$ = this.selectedItemEventSubject.asObservable();

  private subscriptions: Subscription[] = [];
  private currentCalculation?: Subscription;
  private deps: ItemEventStateDependencies;

  constructor(deps: ItemEventStateDependencies) {
    this.deps = deps;
    this.setupSubscriptions();
  }

  /**
   * Set up subscriptions to entity changes
   */
  private setupSubscriptions(): void {
    // Subscribe to accounts changes
    this.subscriptions.push(
      this.deps.accounts$.subscribe({
        next: async (accounts) => {
          if (this.deps.isLoadingBudget()) return;

          if (accounts) {
            if (accounts.length === 0) {
              this.itemEventsSubject.next([]);
            } else {
              await this.recalculateItemEvents(this.deps.getHeaderType());
            }
          }
        },
        error: (error) => {
          console.error('Error with accounts subscription:', error);
        },
      }),
    );

    // Subscribe to categories changes
    this.subscriptions.push(
      this.deps.categories$.subscribe({
        next: async (categories) => {
          if (this.deps.isLoadingBudget()) return;

          if (categories) {
            if (categories.length === 0) {
              this.itemEventsSubject.next([]);
            } else {
              await this.recalculateItemEvents(this.deps.getHeaderType());
            }
          }
        },
        error: (error) => {
          console.error('Error with categories subscription:', error);
        },
      }),
    );

    // Subscribe to items changes
    this.subscriptions.push(
      this.deps.items$.subscribe({
        next: async (items) => {
          if (this.deps.isLoadingBudget()) return;

          if (items) {
            if (items.length === 0) {
              this.itemEventsSubject.next([]);
            } else {
              await this.recalculateItemEvents(this.deps.getHeaderType());
            }
          }
        },
        error: (error) => {
          console.error('Error with items subscription:', error);
        },
      }),
    );

    // Subscribe to changes
    this.subscriptions.push(
      this.deps.changes$.subscribe({
        next: async (changes) => {
          console.log('[ItemEventState] changes$ emitted:', changes?.length ?? 0, 'changes');
          if (changes?.length) {
            console.log('[ItemEventState] changes$ data:', JSON.stringify(changes.slice(0, 5).map(c => ({
              schId: c.schId,
              itemId: c.itemId,
              pos: c.pos,
              payOn: c.payOn,
              sort: c.sort,
            })), null, 2));
          }
          if (this.deps.isLoadingBudget()) {
            console.log('[ItemEventState] Skipping recalculate - budget is loading');
            return;
          }
          await this.recalculateItemEvents(this.deps.getHeaderType());
        },
        error: (error) => {
          console.error('Error with changes subscription:', error);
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
    forecastYears: number = 5,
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

            this.processItemEvents(headerType, forecastYears, resolve, reject);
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
    forecastYears: number,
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

    const items$ = this.deps.items$.pipe(
      filter((items) => items !== null),
    );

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

          console.log('[ItemEventState] Calling calculateItemEvents with', (changes ?? []).length, 'changes');

          const events = calculateItemEvents({
            items,
            accounts,
            categories,
            changes: changes ?? [],
            settings: {
              plnHd: headerType,
            },
            forecastYears,
          });

          console.log('[ItemEventState] calculateItemEvents returned', events.length, 'events');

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
          const currentSelected = this.selectedItemEventSubject.value;
          if (currentSelected && events) {
            const updatedSelected = events.find(
              (event) =>
                !event.header &&
                (event as ItemEvent).item.id === currentSelected.item.id &&
                (event as ItemEvent).pos === currentSelected.pos,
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
