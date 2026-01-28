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
  CreateBudgetSchema,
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
      const response = await this.apiClient.request<{
        budgets: Budget[];
        budgetCreationUsage?: { used: number; limit: number };
      }>(
        'GET',
        '/api/budgets',
      );
      const sortedBudgets = response.budgets.sort(
        (a, b) => (a.sort ?? 0) - (b.sort ?? 0),
      );
      this.stateManager.setBudgets(sortedBudgets);
      if (response.budgetCreationUsage) {
        this.stateManager.setBudgetCreationUsage(response.budgetCreationUsage);
      }
    } catch (error) {
      console.error('Failed to load budgets:', error);
      this.stateManager.setBudgets(null);
    }
  }

  async createBudget(budget: Budget): Promise<Budget> {
    // Validate before sending to backend (cost optimization - prevents invalid API calls)
    // Use CreateBudgetSchema since id and upd don't exist yet
    const validationResult = CreateBudgetSchema.safeParse(budget);
    if (!validationResult.success) {
      console.error(
        '[createBudget] Validation failed:',
        validationResult.error,
      );
      throw new Error(
        'Invalid budget data. Please check all fields and try again.',
      );
    }

    // Send only the validated/allowed fields for creation
    const created = await this.apiClient.request<Budget>(
      'POST',
      '/api/budgets',
      validationResult.data,
    );

    // Update local state
    const current = this.stateManager.currentBudgets ?? [];
    // Check if budget already exists (e.g. from SSE event)
    if (!current.find((b) => b.id === created.id)) {
      this.stateManager.setBudgets([...current, created]);
    }

    // Optimistically increment budget creation usage count
    const currentUsage = this.stateManager.currentBudgetCreationUsage;
    if (currentUsage) {
      this.stateManager.setBudgetCreationUsage({
        ...currentUsage,
        used: currentUsage.used + 1,
      });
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
          // Include all updates (including computed fields) for local state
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
          // Only send API-valid fields to the server
          await this.apiClient.request('PUT', `/api/budgets/${id}`, updates);
        },

        rollback: () => {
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

    // Optimistically decrement budget creation usage count
    const currentUsage = this.stateManager.currentBudgetCreationUsage;
    if (currentUsage && currentUsage.used > 0) {
      this.stateManager.setBudgetCreationUsage({
        ...currentUsage,
        used: currentUsage.used - 1,
      });
    }
  }

  selectBudget(budget: Budget | null): void {
    const oldBudgetId = this.stateManager.budgetId;
    const newBudgetId = budget?.id ?? null;

    // Skip if selecting the same budget (e.g., during refresh)
    // This avoids unnecessarily clearing child collections
    if (oldBudgetId === newBudgetId && newBudgetId !== null) {
      return;
    }

    this.stateManager.setSelectedBudget(budget);
    this.stateManager.budgetId = newBudgetId;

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
