/**
 * Adapter that implements BudgetRepository interface using ApiService
 *
 * This adapter delegates all operations to the unified ApiService
 * while conforming to the BudgetRepository interface that the
 * BudgetTrackerService expects.
 */

import { BudgetRepository } from '@/features/budget-tracker/budgets-mgmt/repositories/BudgetRepository';
import { Budget } from '@my-eb-app/shared/types/budget-tracker';
import { ApiService } from '../ApiService';
import { Observable } from 'rxjs';

export class ApiBudgetAdapter implements BudgetRepository {
  private apiService: ApiService;

  constructor() {
    this.apiService = ApiService.getInstance();
  }

  // Observable streams
  get budgets$(): Observable<Budget[] | null> {
    return this.apiService.budgets$;
  }

  get selectedBudget$(): Observable<Budget | null> {
    return this.apiService.selectedBudget$;
  }

  async setUserId(userId: string | null): Promise<void> {
    this.apiService.setUserId(userId);
    if (userId) {
      await this.loadBudgets();
    }
  }

  async loadBudgets(): Promise<void> {
    await this.apiService.loadBudgets();
  }

  async saveBudget(
    budget: Budget,
    batch?: any,
    select?: boolean,
  ): Promise<void> {
    if (!budget.id) {
      // Create new budget
      budget.sort = budget.sort || 1;
      const created = await this.apiService.createBudget(budget);
      if (select) {
        await this.selectBudget(created.id);
      }
    } else {
      // Update existing budget
      await this.apiService.updateBudget(budget.id, budget);
      if (select) {
        await this.selectBudget(budget.id);
      }
    }
  }

  async changeBudgetSort(budgetId: string, newPosition: number): Promise<void> {
    await this.apiService.updateBudget(budgetId, { sort: newPosition });
  }

  async selectBudget(budgetId: string): Promise<void> {
    const budgets = await this.apiService.budgets$.toPromise();
    const budget = budgets?.find((b) => b.id === budgetId) || null;
    this.apiService.selectBudget(budget);
  }

  async softDelete(budgetId: string, retentionDays?: number): Promise<void> {
    await this.apiService.deleteBudget(budgetId);
  }

  getSelectedBudget(): Budget | null {
    // Need to get current value from observable
    let currentBudget: Budget | null = null;
    this.apiService.selectedBudget$
      .subscribe((b) => (currentBudget = b))
      .unsubscribe();
    return currentBudget;
  }

  async reorder(budgetId: string, newPosition: number): Promise<void> {
    await this.changeBudgetSort(budgetId, newPosition);
  }

  // Repository interface methods
  generateId(): string {
    const timestamp = Date.now().toString(36);
    const randomStr = Math.random().toString(36).substring(2, 9);
    return `${timestamp}_${randomStr}`;
  }

  async getAll(): Promise<Budget[]> {
    await this.loadBudgets();
    const budgets = await this.apiService.budgets$.toPromise();
    return budgets || [];
  }

  async getById(id: string): Promise<Budget | null> {
    const budgets = await this.getAll();
    return budgets.find((b) => b.id === id) || null;
  }

  async create(item: Budget, batch?: any): Promise<void> {
    await this.apiService.createBudget(item);
  }

  async update(
    item: Partial<Budget> & { id: string },
    batch?: any,
  ): Promise<void> {
    await this.apiService.updateBudget(item.id, item);
  }

  async delete(id: string, batch?: any): Promise<void> {
    await this.apiService.deleteBudget(id);
  }

  dispose(): void {
    // ApiService is a singleton, don't dispose it here
  }
}
