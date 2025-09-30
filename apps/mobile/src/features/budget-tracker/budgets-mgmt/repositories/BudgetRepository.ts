/**
 * BudgetRepository interface defines operations for managing budgets in the system.
 * Budgets are top-level organizational units that contain:
 * - Accounts
 * - Categories
 * - Items
 * - Item Events
 * - History
 *
 * Key Features:
 * - Observable streams for budgets and selection
 * - Soft deletion with retention period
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
import { WriteBatch } from 'firebase/firestore';
import { Observable } from 'rxjs';

export interface BudgetRepository extends Repository<Budget> {
  /**
   * Stream of all budgets for the current user
   */
  budgets$: Observable<Budget[] | null>;

  /**
   * Stream of the currently selected budget
   */
  selectedBudget$: Observable<Budget | null>;

  /**
   * Initializes, sets the user id, and loads the budgets for the user.
   * @param userId User ID
   */
  setUserId(userId: string | null): Promise<void>;

  /**
   * Loads budgets for a specific user into the observable stream
   * @param userId User ID
   */
  loadBudgets(): Promise<void>;

  /**
   * Saves a budget and optionally selects it
   * @param budget Budget to save
   * @param batch Optional write batch for transactions
   * @param select Whether to select the budget after saving
   */
  saveBudget(
    budget: Budget,
    batch?: WriteBatch,
    select?: boolean,
  ): Promise<void>;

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
   * Soft deletes a budget
   * @param budgetId Budget ID to delete
   * @param retentionDays Number of days to retain before hard delete
   */
  softDelete(budgetId: string, retentionDays?: number): Promise<void>;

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
}
