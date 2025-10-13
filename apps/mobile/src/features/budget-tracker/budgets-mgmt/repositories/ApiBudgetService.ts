/**
 * ApiBudgetService - API-based implementation of BudgetService
 *
 * Uses the unified ApiService for all HTTP operations and SSE subscriptions.
 *
 * Key Features:
 * - Implements BudgetService interface exactly
 * - Delegates to ApiService singleton for HTTP calls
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

  async initialize(): Promise<void> {
    await this.apiService.loadBudgets();
  }

  async loadBudgets(): Promise<void> {
    await this.apiService.loadBudgets();
  }

  clearAllData(): void {
    this.apiService.clearAllData();
  }

  // ============= CRUD OPERATIONS =============

  /**
   * Extract updateable fields from a Budget object
   * Matches UpdateBudgetSchema - single source of truth
   */
  private extractUpdateableFields(budget: Budget): Partial<Budget> {
    const updates: Partial<Budget> = {};

    // Required fields
    if (budget.nm !== undefined) updates.nm = budget.nm;
    if (budget.cur !== undefined) updates.cur = budget.cur;

    // Optional fields - only include if present
    if (budget.sort !== undefined) {
      // Normalize sort to number
      updates.sort = typeof budget.sort === 'number'
        ? budget.sort
        : parseFloat(budget.sort);
    }
    if (budget.ddt !== undefined) updates.ddt = budget.ddt;
    if (budget.ai !== undefined) updates.ai = budget.ai;
    if (budget.int !== undefined) updates.int = budget.int;
    if (budget.shrVis !== undefined) updates.shrVis = budget.shrVis;

    return updates;
  }

  async saveBudget(budget: Budget, batch?: any, select?: boolean): Promise<void> {
    if (!budget.id) {
      // Create new budget
      budget.sort = budget.sort || 1;
      const created = await this.apiService.createBudget(budget);
      if (select) {
        this.apiService.selectBudget(created);
      }
    } else {
      // Update existing budget - extract only updateable fields
      const updates = this.extractUpdateableFields(budget);

      await this.apiService.updateBudget(budget.id, updates);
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

    // Filter budgets with valid sort values and sort them
    // Budgets without sort values are treated as having sort = 0
    const sortedBudgets = [...allBudgets]
      .map((b) => ({ ...b, sort: b.sort ?? 0 }))
      .sort((a, b) => a.sort - b.sort);

    const draggedBudget = sortedBudgets.find((b) => b.id === budgetId);

    if (!draggedBudget) return;

    const oldPosition = sortedBudgets.findIndex((b) => b.id === budgetId);
    if (oldPosition === newPosition) return;

    // Remove budget from current position to get the correct neighbors
    sortedBudgets.splice(oldPosition, 1);

    // Calculate new sort value based on neighbors at new position
    let newSort: number;

    if (newPosition === 0) {
      // Moving to first position
      const firstSort = sortedBudgets[0]?.sort ?? 1;
      newSort = firstSort / 2;
    } else if (newPosition >= sortedBudgets.length) {
      // Moving to last position
      const lastSort = sortedBudgets[sortedBudgets.length - 1]?.sort ?? 0;
      newSort = lastSort + 1;
    } else {
      // Moving between two items
      const prevBudget = sortedBudgets[newPosition - 1];
      const nextBudget = sortedBudgets[newPosition];
      const prevSort = prevBudget?.sort ?? 0;
      const nextSort = nextBudget?.sort ?? 1;
      newSort = (prevSort + nextSort) / 2;
    }

    // Update only the dragged budget
    await this.apiService.updateBudget(budgetId, { sort: newSort });
  }

  async selectBudget(budgetId: string): Promise<void> {
    // Ensure budgets are loaded before trying to select
    let budgets = await firstValueFrom(this.budgets$);

    // If budgets haven't loaded yet (null or empty), load them first
    if (!budgets || budgets.length === 0) {
      await this.loadBudgets();
      budgets = await firstValueFrom(this.budgets$);
    }

    const budget = budgets?.find((b) => b.id === budgetId) || null;

    if (!budget) {
      console.warn(`Budget ${budgetId} not found in loaded budgets`);
    }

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
   * @param permission Permission level (view, edit, owner)
   */
  async shareBudget(
    budgetId: string,
    email: string,
    permission: PermissionLevel = 'view'
  ): Promise<BudgetShareResponse> {
    const request: ShareBudgetRequest = { email, permission };
    const response = await this.apiService.request<{ success: boolean; share: BudgetShareResponse }>(
      'POST',
      `/api/budgets/${budgetId}/share`,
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
      `/api/budgets/${budgetId}/shares`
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
      `/api/budgets/${budgetId}/share/${userFirebaseUid}`,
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
      `/api/budgets/${budgetId}/share/${userFirebaseUid}`
    );
  }

  /**
   * Get the current user's permission level for a budget
   * @param budgetId Budget ID
   * @returns Permission level ('view', 'edit', or 'owner')
   */
  async getBudgetPermission(budgetId: string): Promise<'view' | 'edit' | 'owner'> {
    const response = await this.apiService.request<{ permission: 'view' | 'edit' | 'owner' }>(
      'GET',
      `/api/budgets/${budgetId}/permission`
    );
    return response.permission;
  }

  // ============= CLEANUP =============

  dispose(): void {
    // ApiService is a singleton, don't dispose it here
  }
}