/**
 * BudgetPermissionState - Manages budget permission state
 *
 * Responsibilities:
 * - Holds budgetPermission state
 * - Subscribes to budget changes and loads permissions
 * - Provides permission checking utilities
 *
 * This class is extracted from BudgetTrackerService to separate concerns.
 */

import { BehaviorSubject, Observable, Subscription } from 'rxjs';
import type { Budget, BudgetPermission } from '@my-eb-app/shared';

/**
 * @deprecated Use BudgetPermission from @my-eb-app/shared instead
 */
export type PermissionLevel = BudgetPermission;

/**
 * Dependencies required for BudgetPermissionState
 */
export interface BudgetPermissionStateDependencies {
  selectedBudget$: Observable<Budget | null>;
  getBudgetPermission: (budgetId: string) => Promise<PermissionLevel>;
}

/**
 * State manager for budget permissions
 */
export class BudgetPermissionState {
  private readonly permissionSubject = new BehaviorSubject<PermissionLevel>('owner');
  public readonly permission$ = this.permissionSubject.asObservable();

  private subscription?: Subscription;
  private deps: BudgetPermissionStateDependencies;

  constructor(deps: BudgetPermissionStateDependencies) {
    this.deps = deps;
    this.setupSubscription();
  }

  /**
   * Set up subscription to budget changes
   */
  private setupSubscription(): void {
    this.subscription = this.deps.selectedBudget$.subscribe(async (budget) => {
      if (budget?.id) {
        try {
          const permission = await this.deps.getBudgetPermission(budget.id);
          this.permissionSubject.next(permission);
        } catch (error) {
          console.error('Failed to load budget permission:', error);
          // Default to 'owner' if we can't fetch permission
          this.permissionSubject.next('owner');
        }
      } else {
        // No budget selected, default to owner
        this.permissionSubject.next('owner');
      }
    });
  }

  /**
   * Get current permission level
   */
  getCurrentPermission(): PermissionLevel {
    return this.permissionSubject.value;
  }

  /**
   * Check if current user can edit the budget
   */
  canEdit(): boolean {
    const permission = this.permissionSubject.value;
    return permission === 'edit' || permission === 'owner';
  }

  /**
   * Check if current user is the owner
   */
  isOwner(): boolean {
    return this.permissionSubject.value === 'owner';
  }

  /**
   * Check if current user has view-only access
   */
  isViewOnly(): boolean {
    return this.permissionSubject.value === 'view';
  }

  /**
   * Dispose subscription
   */
  dispose(): void {
    this.subscription?.unsubscribe();
    this.permissionSubject.complete();
  }
}
