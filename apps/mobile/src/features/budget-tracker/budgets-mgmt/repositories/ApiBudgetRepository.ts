/**
 * API implementation of BudgetRepository.
 * Manages budgets through REST API calls with the following features:
 * - Real-time updates via SSE (Server-Sent Events)
 * - Observable streams for budgets and selection
 * - Soft deletion handling
 * - Automatic sorting
 * - Selection state management
 * - Batch operation support
 *
 * @remarks
 * Replaces Firestore implementation with API calls
 * Maintains same interface for seamless migration
 */

import { BudgetRepository } from './BudgetRepository';
import { Budget } from '@/features/budget-tracker/types';
import { BehaviorSubject, Observable, Subscription } from 'rxjs';
import { apiClient } from '@/core/services/ApiClient';
import { sseManager, ChangeEvent } from '@/core/services/SSEManager';
import { DateUtils } from '@/core/utils/DateUtils';
import { removeUndefined } from '@/core/utils/ObjectUtils';

export class ApiBudgetRepository implements BudgetRepository {
  private userId?: string;
  private budgetsSubject = new BehaviorSubject<Budget[] | null>(null);
  private selectedBudgetSubject = new BehaviorSubject<Budget | null>(null);
  private sseSubscription?: Subscription;
  private budgetsCache: Map<string, Budget> = new Map();

  public readonly budgets$ = this.budgetsSubject.asObservable();
  public readonly selectedBudget$ = this.selectedBudgetSubject.asObservable();

  constructor(
    private readonly onBudgetSelected?: (budget: Budget) => Promise<void>
  ) {}

  /**
   * Initialize repository state
   */
  private initialize(): void {
    this.userId = '';
    this.budgetsSubject.next(null);
    this.selectedBudgetSubject.next(null);
    this.budgetsCache.clear();
  }

  /**
   * Set user ID and load budgets
   */
  async setUserId(userId: string | null): Promise<void> {
    this.initialize();
    if (userId) {
      this.userId = userId;
      await this.loadBudgets().catch(console.error);
      this.subscribeToChanges();
    } else {
      this.unsubscribeFromChanges();
    }
  }

  /**
   * Load budgets from API
   */
  async loadBudgets(): Promise<void> {
    if (!this.userId) {
      throw new Error('User ID not set. Call setUserId first.');
    }

    console.log('[ApiBudgetRepository] Loading budgets for user:', this.userId);

    const response = await apiClient.get<Budget[]>('/api/budgets');

    if (response.error) {
      console.error('[ApiBudgetRepository] Failed to load budgets:', response.error);
      throw new Error(response.error);
    }

    if (response.data) {
      // Filter out soft-deleted budgets and sort by name
      const activeBudgets = response.data
        .filter(budget => !budget.x)
        .sort((a, b) => (a.nm || '').localeCompare(b.nm || ''));

      // Update cache
      this.budgetsCache.clear();
      activeBudgets.forEach(budget => {
        this.budgetsCache.set(budget.id, budget);
      });

      // Update observable
      this.budgetsSubject.next(activeBudgets);

      console.log(`[ApiBudgetRepository] Loaded ${activeBudgets.length} budgets`);

      // Select first budget if none selected
      if (activeBudgets.length > 0 && !this.selectedBudgetSubject.value) {
        await this.selectBudget(activeBudgets[0].id);
      }
    }
  }

  /**
   * Subscribe to SSE changes for real-time updates
   */
  private subscribeToChanges(): void {
    // Unsubscribe from previous subscription if any
    this.unsubscribeFromChanges();

    // Subscribe to budget change events
    this.sseSubscription = sseManager.getChangeEvents('budget').subscribe(
      (event: ChangeEvent) => {
        this.handleChangeEvent(event);
      }
    );
  }

  /**
   * Unsubscribe from SSE changes
   */
  private unsubscribeFromChanges(): void {
    if (this.sseSubscription) {
      this.sseSubscription.unsubscribe();
      this.sseSubscription = undefined;
    }
  }

  /**
   * Handle change event from SSE
   */
  private async handleChangeEvent(event: ChangeEvent): Promise<void> {
    console.log('[ApiBudgetRepository] Handling change event:', event);

    const budgets = this.budgetsSubject.value || [];

    switch (event.operation) {
      case 'create':
        // Fetch the new budget from API
        const createResponse = await apiClient.get<Budget>(`/api/budgets/${event.entityId}`);
        if (createResponse.data && !createResponse.data.x) {
          this.budgetsCache.set(event.entityId, createResponse.data);
          const updatedBudgets = [...budgets, createResponse.data]
            .sort((a, b) => (a.nm || '').localeCompare(b.nm || ''));
          this.budgetsSubject.next(updatedBudgets);
        }
        break;

      case 'update':
        // Fetch the updated budget from API
        const updateResponse = await apiClient.get<Budget>(`/api/budgets/${event.entityId}`);
        if (updateResponse.data) {
          if (updateResponse.data.x) {
            // Budget was soft-deleted, remove it
            this.budgetsCache.delete(event.entityId);
            const filteredBudgets = budgets.filter(b => b.id !== event.entityId);
            this.budgetsSubject.next(filteredBudgets);
          } else {
            // Update the budget
            this.budgetsCache.set(event.entityId, updateResponse.data);
            const updatedBudgets = budgets
              .map(b => b.id === event.entityId ? updateResponse.data! : b)
              .sort((a, b) => (a.nm || '').localeCompare(b.nm || ''));
            this.budgetsSubject.next(updatedBudgets);

            // Update selected budget if it's the one that changed
            if (this.selectedBudgetSubject.value?.id === event.entityId) {
              this.selectedBudgetSubject.next(updateResponse.data);
            }
          }
        }
        break;

      case 'delete':
        // Remove from cache and list
        this.budgetsCache.delete(event.entityId);
        const remainingBudgets = budgets.filter(b => b.id !== event.entityId);
        this.budgetsSubject.next(remainingBudgets);

        // Clear selection if deleted budget was selected
        if (this.selectedBudgetSubject.value?.id === event.entityId) {
          this.selectedBudgetSubject.next(null);
        }
        break;

      case 'reorder':
        // Reload budgets to get new order
        await this.loadBudgets();
        break;
    }
  }

  /**
   * Get a budget by ID
   */
  async getById(id: string): Promise<Budget | null> {
    // Check cache first
    if (this.budgetsCache.has(id)) {
      return this.budgetsCache.get(id) || null;
    }

    // Fetch from API
    const response = await apiClient.get<Budget>(`/api/budgets/${id}`);

    if (response.error) {
      console.error(`[ApiBudgetRepository] Failed to get budget ${id}:`, response.error);
      return null;
    }

    if (response.data) {
      this.budgetsCache.set(id, response.data);
    }

    return response.data || null;
  }

  /**
   * Get all budgets (snapshot)
   */
  async getAll(): Promise<Budget[]> {
    const response = await apiClient.get<Budget[]>('/api/budgets');

    if (response.error) {
      console.error('[ApiBudgetRepository] Failed to get all budgets:', response.error);
      return [];
    }

    return response.data?.filter(budget => !budget.x) || [];
  }

  /**
   * Create a new budget
   */
  async create(budget: Budget): Promise<Budget> {
    const cleanBudget = removeUndefined(budget);
    const response = await apiClient.post<Budget>('/api/budgets', cleanBudget);

    if (response.error) {
      console.error('[ApiBudgetRepository] Failed to create budget:', response.error);
      throw new Error(response.error);
    }

    if (!response.data) {
      throw new Error('No data returned from budget creation');
    }

    // Add to cache
    this.budgetsCache.set(response.data.id, response.data);

    // Update local state immediately for optimistic UI
    const budgets = this.budgetsSubject.value || [];
    const updatedBudgets = [...budgets, response.data]
      .sort((a, b) => (a.nm || '').localeCompare(b.nm || ''));
    this.budgetsSubject.next(updatedBudgets);

    return response.data;
  }

  /**
   * Update an existing budget
   */
  async update(id: string, data: Partial<Budget>): Promise<void> {
    const cleanData = removeUndefined(data);
    const response = await apiClient.put(`/api/budgets/${id}`, cleanData);

    if (response.error) {
      console.error(`[ApiBudgetRepository] Failed to update budget ${id}:`, response.error);
      throw new Error(response.error);
    }

    // Optimistically update local state
    const budgets = this.budgetsSubject.value || [];
    const updatedBudgets = budgets.map(b =>
      b.id === id ? { ...b, ...cleanData } : b
    ).sort((a, b) => (a.nm || '').localeCompare(b.nm || ''));

    this.budgetsSubject.next(updatedBudgets);

    // Update cache
    const cachedBudget = this.budgetsCache.get(id);
    if (cachedBudget) {
      this.budgetsCache.set(id, { ...cachedBudget, ...cleanData });
    }

    // Update selected budget if it's the one that changed
    if (this.selectedBudgetSubject.value?.id === id) {
      this.selectedBudgetSubject.next({
        ...this.selectedBudgetSubject.value,
        ...cleanData
      });
    }
  }

  /**
   * Delete a budget
   */
  async delete(id: string): Promise<void> {
    const response = await apiClient.delete(`/api/budgets/${id}`);

    if (response.error) {
      console.error(`[ApiBudgetRepository] Failed to delete budget ${id}:`, response.error);
      throw new Error(response.error);
    }

    // Optimistically update local state
    const budgets = this.budgetsSubject.value || [];
    const updatedBudgets = budgets.filter(b => b.id !== id);
    this.budgetsSubject.next(updatedBudgets);

    // Remove from cache
    this.budgetsCache.delete(id);

    // Clear selection if deleted
    if (this.selectedBudgetSubject.value?.id === id) {
      this.selectedBudgetSubject.next(null);
    }
  }

  /**
   * Save a budget (create or update)
   */
  async saveBudget(
    budget: Budget,
    batch?: any, // Keep parameter for interface compatibility but ignore it
    select: boolean = false
  ): Promise<void> {
    // batch parameter is ignored in API implementation

    if (budget.id) {
      await this.update(budget.id, budget);
    } else {
      const newBudget = await this.create(budget);
      budget.id = newBudget.id;
    }

    if (select) {
      await this.selectBudget(budget.id);
    }
  }

  /**
   * Change budget sort order
   */
  async changeBudgetSort(budgetId: string, newPosition: number): Promise<void> {
    const response = await apiClient.put(`/api/budgets/${budgetId}/reorder`, {
      position: newPosition
    });

    if (response.error) {
      console.error(`[ApiBudgetRepository] Failed to change budget sort:`, response.error);
      throw new Error(response.error);
    }

    // Reload budgets to get new order
    await this.loadBudgets();
  }

  /**
   * Select a budget as current
   */
  async selectBudget(budgetId: string): Promise<void> {
    const budget = await this.getById(budgetId);

    if (!budget) {
      throw new Error(`Budget ${budgetId} not found`);
    }

    this.selectedBudgetSubject.next(budget);

    // Call the callback if provided
    if (this.onBudgetSelected) {
      await this.onBudgetSelected(budget);
    }
  }

  /**
   * Soft delete a budget
   */
  async softDelete(budgetId: string, retentionDays: number = 30): Promise<void> {
    const deleteAt = DateUtils.addTime(new Date(), retentionDays, 'days');

    await this.update(budgetId, {
      x: true,
      deleteAt: deleteAt.toISOString()
    });

    // Remove from local state immediately
    const budgets = this.budgetsSubject.value || [];
    const updatedBudgets = budgets.filter(b => b.id !== budgetId);
    this.budgetsSubject.next(updatedBudgets);

    // Remove from cache
    this.budgetsCache.delete(budgetId);

    // Clear selection if deleted
    if (this.selectedBudgetSubject.value?.id === budgetId) {
      this.selectedBudgetSubject.next(null);
    }
  }

  /**
   * Get the currently selected budget
   */
  getSelectedBudget(): Budget | null {
    return this.selectedBudgetSubject.value;
  }

  /**
   * Reorder budgets
   */
  async reorder(budgetId: string, newPosition: number): Promise<void> {
    await this.changeBudgetSort(budgetId, newPosition);
  }

  /**
   * Dispose of resources
   */
  dispose(): void {
    this.unsubscribeFromChanges();
    this.budgetsSubject.complete();
    this.selectedBudgetSubject.complete();
    this.budgetsCache.clear();
  }
}