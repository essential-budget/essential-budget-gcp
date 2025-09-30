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
    await this.apiService.updateBudget(budgetId, { sort: newPosition });
  }

  async selectBudget(budgetId: string): Promise<void> {
    const budgets = await firstValueFrom(this.budgets$);
    const budget = budgets?.find((b) => b.id === budgetId) || null;
    this.apiService.selectBudget(budget);
  }

  async softDelete(budgetId: string, retentionDays?: number): Promise<void> {
    await this.apiService.deleteBudget(budgetId);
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

  // ============= CLEANUP =============

  dispose(): void {
    // ApiService is a singleton, don't dispose it here
  }
}