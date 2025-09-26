import { BaseRepository } from './base.repository';
import { BehaviorSubject, Observable } from 'rxjs';
import type { Budget } from '../types/frontend-types';
import type {
  BudgetViewResult,
  BudgetCompleteViewResult,
  UserAccessibleBudgetViewResult,
  DashboardSummaryViewResult,
  CreateBudgetParams,
  UpdateBudgetParams,
  DeleteBudgetParams,
  ReorderBudgetsParams,
  ShareBudgetParams,
  AcceptShareParams,
  CreateBudgetResult,
  ShareBudgetResult,
  CreateBudgetDto,
  UpdateBudgetDto,
  BudgetShareEvent
} from '../types/repository-types';

export class BudgetRepository extends BaseRepository<Budget> {
  private budgets$ = new BehaviorSubject<Budget[] | null>(null);
  private selectedBudget$ = new BehaviorSubject<Budget | null>(null);
  private currentUserId: string | null = null;

  /**
   * Get observable stream of all budgets
   */
  get budgets$Observable(): Observable<Budget[] | null> {
    return this.budgets$.asObservable();
  }

  /**
   * Get observable stream of selected budget
   */
  get selectedBudget$Observable(): Observable<Budget | null> {
    return this.selectedBudget$.asObservable();
  }

  /**
   * Find budgets by user ID (alias for loadBudgets for compatibility)
   */
  async findByUserId(userId: string): Promise<Budget[]> {
    return this.loadBudgets(userId);
  }

  /**
   * Load all budgets for a user (owned and shared)
   */
  async loadBudgets(userId: string): Promise<Budget[]> {
    this.currentUserId = userId;

    const budgets = await this.queryView<UserAccessibleBudgetViewResult>(
      'v_user_accessible_budgets',
      { viewer_user_id: userId },
      'sort, nm'
    ) as unknown as Budget[];

    this.budgets$.next(budgets);
    this.emit('budgets:loaded', budgets);

    return budgets;
  }

  /**
   * Get budget by ID with access check
   */
  async findById(budgetId: string, userId: string): Promise<Budget | null> {
    const hasAccess = await this.checkAccess(userId, budgetId, 'view');

    if (!hasAccess) {
      throw new Error('User does not have access to this budget');
    }

    const results = await this.queryView<BudgetViewResult>('v_budgets', { id: budgetId });

    if (results.length === 0) {
      return null;
    }

    const budget = results[0] as unknown as Budget;
    this.selectedBudget$.next(budget);

    return budget;
  }

  /**
   * Get budget with all related data (alias for getBudgetComplete)
   */
  async getBudgetWithRelations(budgetId: string, userId: string): Promise<BudgetCompleteViewResult | null> {
    return this.getBudgetComplete(budgetId, userId);
  }

  /**
   * Get budget with all related data
   */
  async getBudgetComplete(budgetId: string, userId: string): Promise<BudgetCompleteViewResult | null> {
    const hasAccess = await this.checkAccess(userId, budgetId, 'view');

    if (!hasAccess) {
      throw new Error('User does not have access to this budget');
    }

    const results = await this.queryView<BudgetCompleteViewResult>(
      'v_budget_complete',
      { id: budgetId }
    );

    if (results.length === 0) {
      return null;
    }

    return results[0];
  }

  /**
   * Create a new budget (accepts data object for compatibility)
   */
  async create(userId: string, data: CreateBudgetDto): Promise<Budget> {
    const { name, nm, currency, cur } = data;
    const budgetName = name || nm || 'Unnamed Budget';
    const budgetCurrency = currency || cur || 'USD';
    const isAiGenerated = data.ai || false;
    const isIntegratedAi = data.int || false;

    return this.createBudget(userId, budgetName, budgetCurrency, isAiGenerated, isIntegratedAi);
  }

  /**
   * Create a new budget
   */
  async createBudget(
    userId: string,
    name: string,
    currency: string = 'USD',
    isAiGenerated: boolean = false,
    isIntegratedAi: boolean = false
  ): Promise<Budget> {
    const params: CreateBudgetParams = {
      p_user_id: userId,
      p_name: name,
      p_currency: currency,
      p_is_ai_generated: isAiGenerated,
      p_is_integrated_ai: isIntegratedAi
    };

    const result = await this.callProcedure<CreateBudgetResult[], CreateBudgetParams>('sp_create_budget', params);

    const budgetId = result[0].p_budget_id;

    // Reload budgets
    await this.loadBudgets(userId);

    // Select the new budget
    const budget = await this.findById(budgetId, userId);

    if (budget) {
      this.emit('budget:created', budget);
    }

    return budget!;
  }

  /**
   * Update budget (parameter order for compatibility)
   */
  async update(
    budgetId: string,
    userId: string,
    updates: UpdateBudgetDto
  ): Promise<Budget | null> {
    const params: UpdateBudgetParams = {
      p_user_id: userId,
      p_budget_id: budgetId,
      p_name: updates.name || updates.nm || null,
      p_currency: updates.currency || updates.cur || null
    };

    await this.callProcedure<void, UpdateBudgetParams>('sp_update_budget', params);

    // Reload budget
    const budget = await this.findById(budgetId, userId);

    if (budget) {
      // Update in list
      const budgets = this.budgets$.value;
      if (budgets) {
        const index = budgets.findIndex(b => b.id === budgetId);
        if (index !== -1) {
          budgets[index] = budget;
          this.budgets$.next([...budgets]);
        }
      }

      this.emit('budget:updated', budget);
    }

    return budget;
  }

  /**
   * Delete budget (soft delete)
   */
  async delete(budgetId: string, userId: string): Promise<boolean> {
    const params: DeleteBudgetParams = {
      p_user_id: userId,
      p_budget_id: budgetId
    };

    await this.callProcedure<void, DeleteBudgetParams>('sp_delete_budget', params);

    // Remove from list
    const budgets = this.budgets$.value;
    if (budgets) {
      const filtered = budgets.filter(b => b.id !== budgetId);
      this.budgets$.next(filtered);
    }

    // Clear selected if it was deleted
    if (this.selectedBudget$.value?.id === budgetId) {
      this.selectedBudget$.next(null);
    }

    this.emit('budget:deleted', budgetId);

    return true;
  }

  /**
   * Reorder budgets
   */
  async reorderBudgets(userId: string, budgetIds: string[]): Promise<void> {
    const params: ReorderBudgetsParams = {
      p_user_id: userId,
      p_budget_ids: budgetIds
    };

    await this.callProcedure<void, ReorderBudgetsParams>('sp_reorder_budgets', params);

    // Reload budgets
    await this.loadBudgets(userId);

    this.emit('budgets:reordered', budgetIds);
  }

  /**
   * Select a budget
   */
  selectBudget(budget: Budget | null): void {
    this.selectedBudget$.next(budget);

    if (budget) {
      this.emit('budget:selected', budget);
    }
  }

  /**
   * Get currently selected budget
   */
  getSelectedBudget(): Budget | null {
    return this.selectedBudget$.value;
  }

  /**
   * Get all budgets from stream
   */
  getBudgets(): Budget[] | null {
    return this.budgets$.value;
  }

  /**
   * Share budget with another user
   */
  async shareBudget(
    userId: string,
    budgetId: string,
    shareWithEmail: string,
    permission: 'view' | 'edit' | 'admin' = 'view',
    expiresInDays?: number
  ): Promise<string> {
    const params: ShareBudgetParams = {
      p_user_id: userId,
      p_budget_id: budgetId,
      p_share_with_email: shareWithEmail,
      p_permission: permission,
      p_expires_in_days: expiresInDays || null
    };

    const result = await this.callProcedure<ShareBudgetResult[], ShareBudgetParams>('sp_share_budget', params);
    const shareId = result[0].p_share_id;

    const shareEvent: BudgetShareEvent = {
      budgetId,
      shareWithEmail,
      permission,
      shareId
    };

    this.emit('budget:shared', shareEvent);

    return shareId;
  }

  /**
   * Accept a budget share invitation
   */
  async acceptShare(userId: string, shareId: string): Promise<void> {
    const params: AcceptShareParams = {
      p_user_id: userId,
      p_share_id: shareId
    };

    await this.callProcedure<void, AcceptShareParams>('sp_accept_budget_share', params);

    // Reload budgets to include the newly shared one
    await this.loadBudgets(userId);

    this.emit('share:accepted', shareId);
  }

  /**
   * Check if user has access to budget
   */
  async hasAccess(
    userId: string,
    budgetId: string,
    permission: 'view' | 'edit' | 'admin' = 'view'
  ): Promise<boolean> {
    return this.checkAccess(userId, budgetId, permission);
  }

  /**
   * Get budget summary (alias for getDashboardSummary)
   */
  async getBudgetSummary(budgetId: string, userId: string): Promise<DashboardSummaryViewResult | null> {
    return this.getDashboardSummary(budgetId, userId);
  }

  /**
   * Get dashboard summary for a budget
   */
  async getDashboardSummary(budgetId: string, userId: string): Promise<DashboardSummaryViewResult | null> {
    const hasAccess = await this.checkAccess(userId, budgetId, 'view');

    if (!hasAccess) {
      throw new Error('User does not have access to this budget');
    }

    const results = await this.queryView<DashboardSummaryViewResult>(
      'v_dashboard_summary',
      { budget_id: budgetId }
    );

    if (results.length === 0) {
      return null;
    }

    return results[0];
  }

  /**
   * Clean up resources
   */
  dispose(): void {
    this.budgets$.complete();
    this.selectedBudget$.complete();
    this.currentUserId = null;
  }
}