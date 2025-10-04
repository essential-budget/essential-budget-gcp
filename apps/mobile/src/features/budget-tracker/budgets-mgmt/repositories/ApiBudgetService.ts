/**
 * ApiBudgetService - API-based implementation of BudgetService
 *
 * Replaces FirestoreBudgetRepository with API calls to the backend.
 * Uses the unified ApiService for all HTTP operations and SSE subscriptions.
 *
 * Key Features:
 * - Implements BudgetService interface exactly
 * - Delegates to ApiService singleton for HTTP calls
 * - Maintains same observables as Firestore implementation
 * - No type conversion needed (API uses frontend types)
 */

import { BudgetService } from './BudgetService';
import { Budget } from '@my-eb-app/shared/types/budget-tracker';
import { ApiService } from '@/services/api/ApiService';
import { Observable, firstValueFrom } from 'rxjs';
import type {
  BudgetShareResponse,
  ShareBudgetRequest,
  UpdateSharePermissionRequest,
  PermissionLevel,
} from '@my-eb-app/shared/schemas';

export class ApiBudgetService implements BudgetService {
  private apiService: ApiService;

  constructor() {
    this.apiService = ApiService.getInstance();
  }

  // ============= OBSERVABLES =============

  get budgets$(): Observable<Budget[] | null> {
    return this.apiService.budgets$;
  }

  get selectedBudget$(): Observable<Budget | null> {
    return this.apiService.selectedBudget$;
  }

  // ============= INITIALIZATION =============

  async setUserId(userId: string | null): Promise<void> {
    this.apiService.setUserId(userId);
    if (userId) {
      await this.apiService.loadBudgets();
    }
  }

  async loadBudgets(): Promise<void> {
    await this.apiService.loadBudgets();
  }

  // ============= CRUD OPERATIONS =============

  async saveBudget(budget: Budget, batch?: any, select?: boolean): Promise<void> {
    if (!budget.id) {
      // Create new budget
      budget.sort = budget.sort || 1;
      const created = await this.apiService.createBudget(budget);
      if (select) {
        this.apiService.selectBudget(created);
      }
    } else {
      // Update existing budget
      await this.apiService.updateBudget(budget.id, budget);
      if (select) {
        const budgets = await firstValueFrom(this.budgets$);
        const updated = budgets?.find((b) => b.id === budget.id) || budget;
        this.apiService.selectBudget(updated);
      }
    }
  }

  async changeBudgetSort(budgetId: string, newPosition: number): Promise<void> {
    // Get budgets in current sort order
    const allBudgets = await firstValueFrom(this.budgets$);
    if (!allBudgets) return;

    const sortedBudgets = [...allBudgets].sort((a, b) => a.sort - b.sort);
    const draggedBudget = sortedBudgets.find((b) => b.id === budgetId);

    if (!draggedBudget) return;

    const oldPosition = sortedBudgets.findIndex((b) => b.id === budgetId);
    if (oldPosition === newPosition) return;

    // Remove budget from current position
    sortedBudgets.splice(oldPosition, 1);
    // Insert at new position
    sortedBudgets.splice(newPosition, 0, draggedBudget);

    // Determine which budgets need sort updates
    const budgetsToUpdate: Array<{ id: string; sort: number }> = [];

    // Start with the first affected budget
    const startIndex = Math.min(oldPosition, newPosition);
    let currentSort =
      startIndex === 0 ? 1 : sortedBudgets[startIndex - 1].sort + 1;

    // Update sort values until we find a budget that already has the correct sort
    for (let i = startIndex; i < sortedBudgets.length; i++) {
      const budget = sortedBudgets[i];

      if (budget.sort === currentSort) {
        // Found a budget with the expected sort value, we can stop here
        break;
      }

      // This budget needs to be updated
      budgetsToUpdate.push({ id: budget.id, sort: currentSort });
      currentSort++;
    }

    // Update all affected budgets in parallel
    console.log('[Budget Reorder] Updating', budgetsToUpdate.length, 'budgets:', budgetsToUpdate);
    await Promise.all(
      budgetsToUpdate.map(async (update) => {
        console.log('[Budget Reorder] Updating budget', update.id, 'sort to', update.sort);
        await this.apiService.updateBudget(update.id, { sort: update.sort });
        console.log('[Budget Reorder] Updated budget', update.id, 'successfully');
      })
    );
    console.log('[Budget Reorder] All updates complete');
  }

  async selectBudget(budgetId: string): Promise<void> {
    const budgets = await firstValueFrom(this.budgets$);
    const budget = budgets?.find((b) => b.id === budgetId) || null;
    this.apiService.selectBudget(budget);
  }

  async hardDelete(budgetId: string): Promise<void> {
    await this.apiService.deleteBudget(budgetId);
  }

  // Legacy method name for backward compatibility
  async softDelete(budgetId: string, retentionDays?: number): Promise<void> {
    await this.hardDelete(budgetId);
  }

  getSelectedBudget(): Budget | null {
    let currentBudget: Budget | null = null;
    this.apiService.selectedBudget$
      .subscribe((b) => (currentBudget = b))
      .unsubscribe();
    return currentBudget;
  }

  async reorder(budgetId: string, newPosition: number): Promise<void> {
    await this.changeBudgetSort(budgetId, newPosition);
  }

  // ============= REPOSITORY INTERFACE METHODS =============

  generateId(): string {
    const timestamp = Date.now().toString(36);
    const randomStr = Math.random().toString(36).substring(2, 9);
    return `${timestamp}_${randomStr}`;
  }

  async getAll(): Promise<Budget[]> {
    await this.loadBudgets();
    const budgets = await firstValueFrom(this.budgets$);
    return budgets || [];
  }

  async getById(id: string): Promise<Budget | null> {
    const budgets = await this.getAll();
    return budgets.find((b) => b.id === id) || null;
  }

  async create(item: Budget, batch?: any): Promise<void> {
    await this.apiService.createBudget(item);
  }

  async update(item: Partial<Budget> & { id: string }, batch?: any): Promise<void> {
    await this.apiService.updateBudget(item.id, item);
  }

  async delete(id: string, batch?: any): Promise<void> {
    await this.apiService.deleteBudget(id);
  }

  // ============= BUDGET SHARING =============

  /**
   * Share a budget with another user
   * @param budgetId Budget ID to share
   * @param email Email of user to share with
   * @param permission Permission level (view, edit, admin)
   */
  async shareBudget(
    budgetId: string,
    email: string,
    permission: PermissionLevel = 'view'
  ): Promise<BudgetShareResponse> {
    const request: ShareBudgetRequest = { email, permission };
    const response = await this.apiService.request<{ success: boolean; share: BudgetShareResponse }>(
      'POST',
      `/budgets/${budgetId}/share`,
      request
    );
    return response.share;
  }

  /**
   * Get all shares for a budget
   * @param budgetId Budget ID
   */
  async getBudgetShares(budgetId: string): Promise<BudgetShareResponse[]> {
    return this.apiService.request<BudgetShareResponse[]>(
      'GET',
      `/budgets/${budgetId}/shares`
    );
  }

  /**
   * Update share permission for a user
   * @param budgetId Budget ID
   * @param userFirebaseUid Firebase UID of the shared user
   * @param permission New permission level
   */
  async updateSharePermission(
    budgetId: string,
    userFirebaseUid: string,
    permission: PermissionLevel
  ): Promise<BudgetShareResponse> {
    const request: UpdateSharePermissionRequest = { permission };
    const response = await this.apiService.request<{ success: boolean; share: BudgetShareResponse }>(
      'PATCH',
      `/budgets/${budgetId}/share/${userFirebaseUid}`,
      request
    );
    return response.share;
  }

  /**
   * Revoke budget share for a user
   * @param budgetId Budget ID
   * @param userFirebaseUid Firebase UID of the shared user
   */
  async revokeShare(budgetId: string, userFirebaseUid: string): Promise<void> {
    await this.apiService.request<{ success: boolean; message: string }>(
      'DELETE',
      `/budgets/${budgetId}/share/${userFirebaseUid}`
    );
  }

  // ============= CLEANUP =============

  dispose(): void {
    // ApiService is a singleton, don't dispose it here
  }
}