/**
 * BudgetApiService - Handles all budget-related API operations
 *
 * Responsibilities:
 * - Budget CRUD operations
 * - Budget selection and state management
 * - Validation before API calls
 * - Optimistic updates with rollback
 */

import { ApiClient } from '../ApiClient';
import { ApiStateManager } from '../ApiStateManager';
import { EnhancedApiMutationService } from '../EnhancedApiMutationService';
import {
  BudgetSchema,
  UpdateBudgetSchema,
} from '@my-eb-app/shared/schemas';
import type { Budget } from '@my-eb-app/shared/types/budget-tracker';

/**
 * Service for budget API operations
 */
export class BudgetApiService {
  private static instance: BudgetApiService;

  private apiClient = ApiClient.getInstance();
  private stateManager = ApiStateManager.getInstance();
  private enhancedMutationService = new EnhancedApiMutationService();

  private constructor() {}

  static getInstance(): BudgetApiService {
    if (!BudgetApiService.instance) {
      BudgetApiService.instance = new BudgetApiService();
    }
    return BudgetApiService.instance;
  }

  async loadBudgets(): Promise<void> {
    try {
      const response = await this.apiClient.request<{ budgets: Budget[] }>(
        'GET',
        '/api/budgets',
      );
      const sortedBudgets = response.budgets.sort(
        (a, b) => (a.sort ?? 0) - (b.sort ?? 0),
      );
      this.stateManager.setBudgets(sortedBudgets);
    } catch (error) {
      console.error('Failed to load budgets:', error);
      this.stateManager.setBudgets(null);
    }
  }

  async createBudget(budget: Budget): Promise<Budget> {
    // Validate before sending to backend (cost optimization - prevents invalid API calls)
    const validationResult = BudgetSchema.safeParse(budget);
    if (!validationResult.success) {
      console.error('[createBudget] Validation failed:', validationResult.error);
      throw new Error('Invalid budget data. Please check all fields and try again.');
    }

    const created = await this.apiClient.request<Budget>('POST', '/api/budgets', budget);

    // Update local state
    const current = this.stateManager.currentBudgets ?? [];
    // Check if budget already exists (e.g. from SSE event)
    if (!current.find((b) => b.id === created.id)) {
      this.stateManager.setBudgets([...current, created]);
    }

    return created;
  }

  async updateBudget(id: string, updates: Partial<Budget>): Promise<void> {
    const currentBudgets = this.stateManager.currentBudgets ?? [];
    const currentBudget = currentBudgets.find((b) => b.id === id);
    const currentSelectedBudget = this.stateManager.currentSelectedBudget;

    if (!currentBudget) {
      console.error('[updateBudget] Budget not found:', id);
      throw new Error('Budget not found');
    }

    await this.enhancedMutationService.executeMutation(
      'budget',
      `budget:${id}`,
      {
        operation: `update-budget:${id}`,

        validate: () => {
          const result = UpdateBudgetSchema.safeParse(updates);
          if (!result.success) {
            console.error(
              '[OPTIMISTIC:update-budget] Validation failed:',
              result.error,
            );
            return false;
          }
          return true;
        },

        optimisticUpdate: () => {
          console.log(`[OPTIMISTIC:update-budget] Updating budget ${id}`);
          const optimisticBudget = { ...currentBudget, ...updates };
          const updatedBudgets = currentBudgets.map((b) =>
            b.id === id ? optimisticBudget : b,
          );
          this.stateManager.setBudgets(updatedBudgets);

          if (currentSelectedBudget?.id === id) {
            this.stateManager.setSelectedBudget(optimisticBudget);
          }

          return optimisticBudget;
        },

        apiCall: async () => {
          console.log(`[API:update-budget] Calling backend for budget ${id}`);
          await this.apiClient.request('PUT', `/api/budgets/${id}`, updates);
          console.log(`[API:update-budget] Success`);
        },

        rollback: () => {
          console.log(`[ROLLBACK:update-budget] Rolling back budget ${id}`);
          this.stateManager.setBudgets(currentBudgets);

          if (currentSelectedBudget?.id === id) {
            this.stateManager.setSelectedBudget(currentSelectedBudget);
          }
        },
      },
    );
  }

  /**
   * Update user's sort preference for a budget (optimistic update only)
   */
  updateBudgetSort(id: string, newSort: number): void {
    const budgets = this.stateManager.currentBudgets;
    if (budgets) {
      const updated = budgets.map((b) =>
        b.id === id ? { ...b, sort: newSort } : b,
      );
      this.stateManager.setBudgets(updated);
    }
  }

  async deleteBudget(id: string): Promise<void> {
    await this.apiClient.request('DELETE', `/api/budgets/${id}`);

    // Optimistic update
    const budgets = this.stateManager.currentBudgets;
    if (budgets) {
      this.stateManager.setBudgets(budgets.filter((b) => b.id !== id));
    }
  }

  selectBudget(budget: Budget | null): void {
    const oldBudgetId = this.stateManager.budgetId;
    this.stateManager.setSelectedBudget(budget);
    this.stateManager.budgetId = budget?.id ?? null;

    console.log('[BudgetApiService] Budget switched:', {
      from: oldBudgetId,
      to: this.stateManager.budgetId,
    });

    // ⚠️ CRITICAL: Clear all child collections when switching budgets
    // Prevents showing Budget A data while Budget B is loading
    this.stateManager.setAccounts(null);
    this.stateManager.setSelectedAccount(null);
    this.stateManager.setCategories(null);
    this.stateManager.setSelectedCategory(null);
    this.stateManager.setItems(null);
    this.stateManager.setSelectedItem(null);
    this.stateManager.setChanges(null);
    this.stateManager.setSelectedHistoryItem(null);
  }
}
