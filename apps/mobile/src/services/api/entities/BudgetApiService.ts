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
import { EntityStateStore } from '../EntityStateStore';
import { MutationPipeline } from '@eb-app/sse-client';
import {
  CreateBudgetSchema,
  UpdateBudgetSchema,
} from '@my-eb-app/shared/schemas';
import type { Budget } from '@my-eb-app/shared/types/budget-tracker';
import type { ApiCallOptions } from '@/core/hooks/useApiRequest';

/**
 * Service for budget API operations
 */
export class BudgetApiService {
  private static instance: BudgetApiService;

  private apiClient = ApiClient.getInstance();
  private stateManager = EntityStateStore.getInstance();
  private mutationPipeline = new MutationPipeline();

  private constructor() {}

  static getInstance(): BudgetApiService {
    if (!BudgetApiService.instance) {
      BudgetApiService.instance = new BudgetApiService();
    }
    return BudgetApiService.instance;
  }

  async loadBudgets(): Promise<void> {
    try {
      await this.loadBudgetsOrThrow();
    } catch (error) {
      console.error('Failed to load budgets:', error);
      this.stateManager.setBudgets(null);
    }
  }

  async loadBudgetsOrThrow(): Promise<Budget[]> {
    const response = await this.apiClient.request<{
      budgets: Budget[];
      budgetCreationUsage?: { used: number; limit: number };
    }>('GET', '/api/budgets');
    const sortedBudgets = response.budgets.sort(
      (a, b) => (a.sort ?? 0) - (b.sort ?? 0),
    );
    this.stateManager.setBudgets(sortedBudgets);
    if (response.budgetCreationUsage) {
      this.stateManager.setBudgetCreationUsage(response.budgetCreationUsage);
    }
    return sortedBudgets;
  }

  async createBudget(budget: Budget, opts?: ApiCallOptions): Promise<Budget> {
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

    const currentUsage = this.stateManager.currentBudgetCreationUsage;

    // Apply optimistic update if enabled
    let tempId: string | undefined;
    if (opts?.optimistic && opts?.correlationId) {
      tempId = `temp-${opts.correlationId}`;
      const optimisticBudget: Budget = {
        ...budget,
        id: tempId,
        upd: new Date().toISOString(),
        perm: 'owner', // Creator is always owner
      };

      // Add to state immediately
      const currentBudgets = this.stateManager.currentBudgets ?? [];
      this.stateManager.setBudgets([...currentBudgets, optimisticBudget]);

      // Optimistically increment budget creation usage count
      if (currentUsage) {
        this.stateManager.setBudgetCreationUsage({
          ...currentUsage,
          used: currentUsage.used + 1,
        });
      }

      // Register for SSE confirmation
      this.stateManager.trackOptimistic(opts.correlationId, {
        entityType: 'budget',
        operation: 'create',
        tempId,
        rollback: () => {
          const budgets = this.stateManager.currentBudgets ?? [];
          this.stateManager.setBudgets(budgets.filter((b) => b.id !== tempId));
          // Rollback usage count
          if (currentUsage) {
            this.stateManager.setBudgetCreationUsage(currentUsage);
          }
        },
      });
    }

    // Send only the validated/allowed fields for creation
    const created = await this.apiClient.request<Budget>(
      'POST',
      '/api/budgets',
      validationResult.data,
      { correlationId: opts?.correlationId },
    );

    // HTTP-response fallback: if the SSE confirmation has not arrived yet,
    // swap the temp entity for the real one using the HTTP response. SSE-first
    // remains the fast path; confirmOptimistic deletes the pending entry on
    // first confirm, so whichever path runs second is a no-op.
    if (
      opts?.optimistic &&
      opts?.correlationId &&
      this.stateManager.hasPendingOptimistic(opts.correlationId)
    ) {
      this.stateManager.confirmOptimistic(opts.correlationId, created);
    }

    // If not using optimistic updates, add to state after API success
    if (!opts?.optimistic) {
      // Update local state
      const current = this.stateManager.currentBudgets ?? [];
      // Check if budget already exists (e.g. from SSE event)
      if (!current.find((b) => b.id === created.id)) {
        this.stateManager.setBudgets([...current, created]);
      }

      // Increment budget creation usage count
      if (currentUsage) {
        this.stateManager.setBudgetCreationUsage({
          ...currentUsage,
          used: currentUsage.used + 1,
        });
      }
    }

    return created;
  }

  async updateBudget(
    id: string,
    updates: Partial<Budget>,
    opts?: ApiCallOptions,
  ): Promise<void> {
    const currentBudgets = this.stateManager.currentBudgets ?? [];
    const currentBudget = currentBudgets.find((b) => b.id === id);
    const currentSelectedBudget = this.stateManager.currentSelectedBudget;

    if (!currentBudget) {
      console.error('[updateBudget] Budget not found:', id);
      throw new Error('Budget not found');
    }

    await this.mutationPipeline.executeMutation('budget', `budget:${id}`, {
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
        const optimisticBudget = {
          ...currentBudget,
          ...updates,
          upd: new Date().toISOString(),
        };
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
        await this.apiClient.request('PUT', `/api/budgets/${id}`, updates, {
          correlationId: opts?.correlationId,
        });
      },

      rollback: () => {
        this.stateManager.setBudgets(currentBudgets);

        if (currentSelectedBudget?.id === id) {
          this.stateManager.setSelectedBudget(currentSelectedBudget);
        }
      },
    });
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

  async deleteBudget(id: string, opts?: ApiCallOptions): Promise<void> {
    const currentBudgets = this.stateManager.currentBudgets ?? [];
    const deletedBudget = currentBudgets.find((b) => b.id === id);
    const currentUsage = this.stateManager.currentBudgetCreationUsage;

    // Apply optimistic update if enabled
    if (opts?.optimistic && opts?.correlationId) {
      // Remove from budget list immediately (UI hides the budget)
      this.stateManager.setBudgets(currentBudgets.filter((b) => b.id !== id));

      // DON'T clear budgetId/selectedBudget optimistically — doing so would break
      // SSE handlers and other API calls that depend on budgetId during the DELETE
      // request window. Selection is cleared after the API call succeeds below.

      // Optimistically decrement budget creation usage count
      if (currentUsage && currentUsage.used > 0) {
        this.stateManager.setBudgetCreationUsage({
          ...currentUsage,
          used: currentUsage.used - 1,
        });
      }

      // Register for SSE confirmation
      this.stateManager.trackOptimistic(opts.correlationId, {
        entityType: 'budget',
        operation: 'delete',
        entityId: id,
        previousState: deletedBudget,
        rollback: () => {
          if (deletedBudget) {
            const budgets = this.stateManager.currentBudgets ?? [];
            const restored = [...budgets, deletedBudget].sort(
              (a, b) => (a.sort ?? 0) - (b.sort ?? 0),
            );
            this.stateManager.setBudgets(restored);
          }
          // Rollback usage count
          if (currentUsage) {
            this.stateManager.setBudgetCreationUsage(currentUsage);
          }
        },
      });
    }

    await this.apiClient.request('DELETE', `/api/budgets/${id}`, undefined, {
      correlationId: opts?.correlationId,
    });

    // Confirm optimistic BEFORE changing budgetId to prevent the budgetId setter
    // from rolling back the delete (which would re-add the budget to the list)
    if (opts?.correlationId) {
      this.stateManager.confirmOptimistic(opts.correlationId, null);
    }

    // Clear selected budget after successful delete (both optimistic and non-optimistic paths)
    if (this.stateManager.currentSelectedBudget?.id === id) {
      this.stateManager.setSelectedBudget(null);
      this.stateManager.budgetId = null;
    }

    // If not using optimistic updates, also remove from list and update usage
    if (!opts?.optimistic) {
      const budgets = this.stateManager.currentBudgets;
      if (budgets) {
        this.stateManager.setBudgets(budgets.filter((b) => b.id !== id));
      }

      // Decrement budget creation usage count
      if (currentUsage && currentUsage.used > 0) {
        this.stateManager.setBudgetCreationUsage({
          ...currentUsage,
          used: currentUsage.used - 1,
        });
      }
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
    this.stateManager.setFlows(null);
    this.stateManager.setSelectedFlow(null);
    this.stateManager.setChanges(null);
    this.stateManager.setSelectedHistoryItem(null);
  }
}
