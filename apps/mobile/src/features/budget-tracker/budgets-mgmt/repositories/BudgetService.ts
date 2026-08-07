// coverage-ignore-file: type-only module (a single interface, no runtime
// code); every import of it is `import type`, so no test can "load" it.
/**
 * BudgetService interface defines operations for managing budgets in the system.
 * Budgets are top-level organizational units that contain:
 * - Accounts
 * - Categories
 * - Items
 * - Item Events
 * - History
 *
 * Key Features:
 * - Observable streams for budgets and selection
 * - Hard deletion with cascading deletes
 * - User-specific budget lists
 * - Budget selection tracking
 * - Sort order management
 *
 * @remarks
 * Path: users/{userId}/budgets/{budgetId}
 * Selection state is managed through observable streams.
 */

import { Repository } from '@/core/repositories/Repository';
import { Budget } from '@my-eb-app/shared/types/budget-tracker';
import { Observable } from 'rxjs';
import type {
  BudgetShareResponse,
  PermissionLevel,
  PublicBudgetDetails,
} from '@my-eb-app/shared/schemas';
import type { BudgetPermission } from '@my-eb-app/shared';
import type { ApiCallOptions } from '@/core/hooks/useApiRequest';

export interface BudgetService extends Repository<Budget> {
  /**
   * Stream of all budgets for the current user
   */
  budgetCreationUsage$: Observable<{ used: number; limit: number } | null>;

  budgets$: Observable<Budget[] | null>;

  /**
   * Stream of the currently selected budget
   */
  selectedBudget$: Observable<Budget | null>;

  /**
   * Initializes and loads the budgets for the current authenticated user.
   * Uses Firebase auth.currentUser to determine the user.
   */
  initialize(): Promise<void>;

  /**
   * Loads budgets for the current authenticated user into the observable stream
   */
  loadBudgets(): Promise<void>;

  /**
   * Loads budgets and returns the loaded list. Unlike loadBudgets(), failures
   * are rethrown so startup lanes can surface retryable errors.
   */
  loadBudgetsOrThrow(): Promise<Budget[]>;

  /**
   * Clears all cached data (called on logout)
   */
  clearAllData(): void;

  /**
   * Saves a budget and optionally selects it
   * @param budget Budget to save
   * @param batch Deprecated - unused, pass undefined
   * @param select Whether to select the budget after saving
   * @param opts API call options (correlation ID for SSE tracking)
   * @returns The created budget (with its server-assigned id) when
   *          `budget.id` is empty (create); undefined for updates.
   */
  saveBudget(
    budget: Budget,
    batch?: unknown,
    select?: boolean,
    opts?: ApiCallOptions,
  ): Promise<Budget | undefined>;

  /**
   * Changes the sort order of an budget
   * @param budgetId Budget ID to move
   * @param newSort New sort position
   */
  changeBudgetSort(budgetId: string, newPosition: number): Promise<void>;

  /**
   * Selects a budget as current
   * @param budgetId Budget ID to select
   */
  selectBudget(budgetId: string): Promise<void>;

  /**
   * Hard deletes a budget immediately with cascading deletes
   * @param budgetId Budget ID to delete
   * @param opts API call options (correlation ID for SSE tracking)
   */
  hardDelete(budgetId: string, opts?: ApiCallOptions): Promise<void>;

  /**
   * Deletes a budget (legacy method name, now performs hard delete)
   * @param budgetId Budget ID to delete
   * @param retentionDays Ignored (retained for backward compatibility)
   * @param opts API call options (correlation ID for SSE tracking)
   * @deprecated Use hardDelete instead
   */
  softDelete(
    budgetId: string,
    retentionDays?: number,
    opts?: ApiCallOptions,
  ): Promise<void>;

  /**
   * Gets the currently selected budget
   */
  getSelectedBudget(): Budget | null;

  /**
   * Reorders budgets
   * @param budgetId Budget ID to move
   * @param newPosition New position in the list
   */
  reorder(budgetId: string, newPosition: number): Promise<void>;

  /**
   * Releases resources
   */
  dispose(): void;

  /**
   * Share a budget with another user
   * @param budgetId Budget ID to share
   * @param email Email of user to share with
   * @param permission Permission level (view, edit, owner)
   */
  shareBudget(
    budgetId: string,
    email: string,
    permission?: PermissionLevel,
  ): Promise<BudgetShareResponse>;

  /**
   * Get all shares for a budget
   * @param budgetId Budget ID
   */
  getBudgetShares(budgetId: string): Promise<BudgetShareResponse[]>;

  /**
   * Update share permission for a user
   * @param budgetId Budget ID
   * @param userFirebaseUid Firebase UID of the shared user
   * @param permission New permission level
   */
  updateSharePermission(
    budgetId: string,
    userFirebaseUid: string,
    permission: PermissionLevel,
  ): Promise<BudgetShareResponse>;

  /**
   * Revoke budget share for a user
   * @param budgetId Budget ID
   * @param userIdentifier Firebase UID or email of the shared user (email for pending shares)
   */
  revokeShare(budgetId: string, userIdentifier: string): Promise<void>;

  /**
   * Get the current user's permission level for a budget
   * @param budgetId Budget ID
   * @returns Permission level ('view', 'edit', or 'owner')
   */
  getBudgetPermission(budgetId: string): Promise<BudgetPermission>;

  /**
   * Make a budget public (access_type = 3)
   * Revokes all non-owner shares (legal requirement)
   * @param budgetId Budget ID
   */
  makeBudgetPublic(budgetId: string): Promise<void>;

  /**
   * Make a budget private (access_type = 1)
   * Only owner can access
   * @param budgetId Budget ID
   */
  makeBudgetPrivate(budgetId: string): Promise<void>;

  /**
   * Make a budget shared (access_type = 2)
   * Enable direct user sharing
   * @param budgetId Budget ID
   */
  makeBudgetShared(budgetId: string): Promise<void>;

  /**
   * Get public budget details (no authentication required)
   * @param budgetId Budget ID
   * @returns Public budget details (with owner info) or null if not found or not public
   */
  getPublicBudget(budgetId: string): Promise<PublicBudgetDetails | null>;

  /**
   * Add a public budget to user's list
   * @param budgetId Budget ID
   */
  addPublicBudget(budgetId: string): Promise<void>;

  /**
   * Remove a public budget from user's list
   * @param budgetId Budget ID
   * @param opts API call options (for correlation ID tracking)
   */
  removePublicBudget(budgetId: string, opts?: ApiCallOptions): Promise<void>;

  /**
   * Check if user has added a public budget to their list
   * @param budgetId Budget ID
   * @returns True if user has added this budget, false otherwise
   */
  hasAddedPublicBudget(budgetId: string): Promise<boolean>;

  /**
   * Get the count of accepted owners for a budget
   * Used for ownership rule validation (last owner warnings)
   * @param budgetId Budget ID
   * @returns Count of accepted owners
   */
  getOwnerCount(budgetId: string): Promise<number>;

  /**
   * Leave a shared budget (for editors/viewers only)
   * Removes the current user's access to the budget and notifies owners
   * @param budgetId Budget ID to leave
   * @param opts API call options (for correlation ID tracking)
   */
  leaveBudget(budgetId: string, opts?: ApiCallOptions): Promise<void>;
}
