/**
 * Unified API Service - Single service handling all entity types
 *
 * As per the migration strategy:
 * - Single ApiService class (no "Repository" in the name)
 * - Handles all entity types (budgets, accounts, categories, items, etc.)
 * - Makes HTTP calls to backend endpoints
 * - Works with DataSyncSSEService for real-time updates
 * - Uses the same data types as frontend (no conversion needed!)
 * - Provides a simpler, unified interface
 */

import { auth } from '@/core/config/firebase-config';
import { buildApiUrl } from '@/config/api';
import { dataSyncSSE } from '../DataSyncSSEService';
import { BehaviorSubject } from 'rxjs';
import type {
  Budget,
  Account,
  Category,
  Item,
  ItemEvent,
  ItemEventChange,
  HistoryItem,
  User,
} from '@my-eb-app/shared/types/budget-tracker';

/**
 * Unified API Service that handles all entity types
 */
export class ApiService {
  private static instance: ApiService;

  // Observable subjects for each entity type
  private budgetsSubject = new BehaviorSubject<Budget[] | null>(null);
  private selectedBudgetSubject = new BehaviorSubject<Budget | null>(null);
  private accountsSubject = new BehaviorSubject<Account[] | null>(null);
  private selectedAccountSubject = new BehaviorSubject<Account | null>(null);
  private categoriesSubject = new BehaviorSubject<Category[] | null>(null);
  private selectedCategorySubject = new BehaviorSubject<Category | null>(null);
  private selectedCategoryIndexSubject = new BehaviorSubject<number>(0);
  private itemsSubject = new BehaviorSubject<Item[] | null>(null);
  private selectedItemSubject = new BehaviorSubject<Item | null>(null);
  private historySubject = new BehaviorSubject<HistoryItem[] | null>(null);

  // Public observables
  public readonly budgets$ = this.budgetsSubject.asObservable();
  public readonly selectedBudget$ = this.selectedBudgetSubject.asObservable();
  public readonly accounts$ = this.accountsSubject.asObservable();
  public readonly selectedAccount$ = this.selectedAccountSubject.asObservable();
  public readonly categories$ = this.categoriesSubject.asObservable();
  public readonly selectedCategory$ =
    this.selectedCategorySubject.asObservable();
  public readonly selectedCategoryIndex$ =
    this.selectedCategoryIndexSubject.asObservable();
  public readonly items$ = this.itemsSubject.asObservable();
  public readonly selectedItem$ = this.selectedItemSubject.asObservable();
  public readonly history$ = this.historySubject.asObservable();

  private userId: string | null = null;
  private budgetId: string | null = null;
  private unsubscribeSSE?: () => void;

  private constructor() {
    this.setupSSEListeners();
  }

  static getInstance(): ApiService {
    if (!ApiService.instance) {
      ApiService.instance = new ApiService();
    }
    return ApiService.instance;
  }

  /**
   * Get the current authentication token
   */
  private async getAuthToken(): Promise<string> {
    const user = auth.currentUser;
    if (!user) {
      throw new Error('Not authenticated');
    }
    return user.getIdToken();
  }

  /**
   * Make an authenticated API request
   */
  private async request<T>(
    method: string,
    path: string,
    body?: any,
  ): Promise<T> {
    const token = await this.getAuthToken();
    const url = buildApiUrl(path);

    const response = await fetch(url, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: body ? JSON.stringify(body) : undefined,
    });

    if (!response.ok) {
      const error = await response.text();
      throw new Error(`API error: ${response.status} - ${error}`);
    }

    return response.json();
  }

  /**
   * Set up SSE listeners for all entity types
   */
  private setupSSEListeners(): void {
    // Subscribe to all entity updates
    dataSyncSSE.subscribe('budget', this.handleBudgetUpdate.bind(this));
    dataSyncSSE.subscribe('account', this.handleAccountUpdate.bind(this));
    dataSyncSSE.subscribe('category', this.handleCategoryUpdate.bind(this));
    dataSyncSSE.subscribe('item', this.handleItemUpdate.bind(this));
    dataSyncSSE.subscribe('history', this.handleHistoryUpdate.bind(this));
  }

  private handleBudgetUpdate(event: any): void {
    const budgets = this.budgetsSubject.value;
    if (!budgets) return;

    switch (event.operation) {
      case 'created':
        if (!budgets.find((b) => b.id === event.data.id)) {
          this.budgetsSubject.next([...budgets, event.data]);
        }
        break;

      case 'updated':
        this.budgetsSubject.next(
          budgets.map((b) => (b.id === event.data.id ? event.data : b)),
        );
        if (this.selectedBudgetSubject.value?.id === event.data.id) {
          this.selectedBudgetSubject.next(event.data);
        }
        break;

      case 'deleted':
        this.budgetsSubject.next(
          budgets.filter((b) => b.id !== event.entityId),
        );
        if (this.selectedBudgetSubject.value?.id === event.entityId) {
          this.selectedBudgetSubject.next(null);
        }
        break;
    }
  }

  private handleAccountUpdate(event: any): void {
    const accounts = this.accountsSubject.value;
    if (!accounts) return;

    switch (event.operation) {
      case 'created':
        if (!accounts.find((a) => a.id === event.data.id)) {
          this.accountsSubject.next([...accounts, event.data]);
        }
        break;

      case 'updated':
        this.accountsSubject.next(
          accounts.map((a) => (a.id === event.data.id ? event.data : a)),
        );
        if (this.selectedAccountSubject.value?.id === event.data.id) {
          this.selectedAccountSubject.next(event.data);
        }
        break;

      case 'deleted':
        this.accountsSubject.next(
          accounts.filter((a) => a.id !== event.entityId),
        );
        if (this.selectedAccountSubject.value?.id === event.entityId) {
          this.selectedAccountSubject.next(null);
        }
        break;
    }
  }

  private handleCategoryUpdate(event: any): void {
    const categories = this.categoriesSubject.value;
    if (!categories) return;

    switch (event.operation) {
      case 'created':
        if (!categories.find((c) => c.id === event.data.id)) {
          this.categoriesSubject.next([...categories, event.data]);
        }
        break;

      case 'updated':
        this.categoriesSubject.next(
          categories.map((c) => (c.id === event.data.id ? event.data : c)),
        );
        if (this.selectedCategorySubject.value?.id === event.data.id) {
          this.selectedCategorySubject.next(event.data);
        }
        break;

      case 'deleted':
        this.categoriesSubject.next(
          categories.filter((c) => c.id !== event.entityId),
        );
        if (this.selectedCategorySubject.value?.id === event.entityId) {
          this.selectedCategorySubject.next(null);
        }
        break;
    }
  }

  private handleItemUpdate(event: any): void {
    const items = this.itemsSubject.value;
    if (!items) return;

    switch (event.operation) {
      case 'created':
        if (!items.find((i) => i.id === event.data.id)) {
          this.itemsSubject.next([...items, event.data]);
        }
        break;

      case 'updated':
        this.itemsSubject.next(
          items.map((i) => (i.id === event.data.id ? event.data : i)),
        );
        if (this.selectedItemSubject.value?.id === event.data.id) {
          this.selectedItemSubject.next(event.data);
        }
        break;

      case 'deleted':
        this.itemsSubject.next(items.filter((i) => i.id !== event.entityId));
        if (this.selectedItemSubject.value?.id === event.entityId) {
          this.selectedItemSubject.next(null);
        }
        break;
    }
  }

  private handleHistoryUpdate(event: any): void {
    // TODO: Implement history updates when needed
  }

  // ============= USER MANAGEMENT =============

  setUserId(userId: string | null): void {
    this.userId = userId;
    if (!userId) {
      // Clear all data when user logs out
      this.budgetsSubject.next(null);
      this.selectedBudgetSubject.next(null);
      this.accountsSubject.next(null);
      this.selectedAccountSubject.next(null);
      this.categoriesSubject.next(null);
      this.selectedCategorySubject.next(null);
      this.itemsSubject.next(null);
      this.selectedItemSubject.next(null);
      this.historySubject.next(null);
    }
  }

  // ============= BUDGET OPERATIONS =============

  async loadBudgets(): Promise<void> {
    try {
      const response = await this.request<{ budgets: Budget[] }>(
        'GET',
        '/api/budgets',
      );
      const sortedBudgets = response.budgets.sort((a, b) => a.sort - b.sort);
      this.budgetsSubject.next(sortedBudgets);
    } catch (error) {
      console.error('Failed to load budgets:', error);
      this.budgetsSubject.next(null);
    }
  }

  async createBudget(budget: Budget): Promise<Budget> {
    const created = await this.request<Budget>('POST', '/api/budgets', budget);

    // Update local state
    const current = this.budgetsSubject.value ?? [];
    this.budgetsSubject.next([...current, created]);

    return created;
  }

  async updateBudget(id: string, updates: Partial<Budget>): Promise<void> {
    await this.request('PUT', `/api/budgets/${id}`, updates);

    // Optimistic update
    const budgets = this.budgetsSubject.value;
    if (budgets) {
      this.budgetsSubject.next(
        budgets.map((b) => (b.id === id ? { ...b, ...updates } : b)),
      );
    }
  }

  async deleteBudget(id: string): Promise<void> {
    await this.request('DELETE', `/api/budgets/${id}`);

    // Optimistic update
    const budgets = this.budgetsSubject.value;
    if (budgets) {
      this.budgetsSubject.next(budgets.filter((b) => b.id !== id));
    }
  }

  selectBudget(budget: Budget | null): void {
    this.selectedBudgetSubject.next(budget);
    this.budgetId = budget?.id ?? null;
  }

  // ============= ACCOUNT OPERATIONS =============

  async loadAccounts(): Promise<void> {
    if (!this.budgetId) return;

    try {
      const response = await this.request<{ accounts: Account[] }>(
        'GET',
        `/api/budgets/${this.budgetId}/accounts`,
      );
      const sortedAccounts = response.accounts.sort((a, b) => a.sort - b.sort);
      this.accountsSubject.next(sortedAccounts);
    } catch (error) {
      console.error('Failed to load accounts:', error);
      this.accountsSubject.next(null);
    }
  }

  async createAccount(account: Account): Promise<Account> {
    if (!this.budgetId) throw new Error('No budget selected');

    const created = await this.request<Account>(
      'POST',
      `/api/budgets/${this.budgetId}/accounts`,
      account,
    );

    // Update local state
    const current = this.accountsSubject.value ?? [];
    this.accountsSubject.next([...current, created]);

    return created;
  }

  async updateAccount(id: string, updates: Partial<Account>): Promise<void> {
    if (!this.budgetId) throw new Error('No budget selected');

    await this.request(
      'PUT',
      `/api/budgets/${this.budgetId}/accounts/${id}`,
      updates,
    );

    // Optimistic update
    const accounts = this.accountsSubject.value;
    if (accounts) {
      this.accountsSubject.next(
        accounts.map((a) => (a.id === id ? { ...a, ...updates } : a)),
      );
    }
  }

  async deleteAccount(id: string): Promise<void> {
    if (!this.budgetId) throw new Error('No budget selected');

    await this.request(
      'DELETE',
      `/api/budgets/${this.budgetId}/accounts/${id}`,
    );

    // Optimistic update
    const accounts = this.accountsSubject.value;
    if (accounts) {
      this.accountsSubject.next(accounts.filter((a) => a.id !== id));
    }
  }

  selectAccount(account: Account | null): void {
    this.selectedAccountSubject.next(account);
  }

  // ============= CATEGORY OPERATIONS =============

  async loadCategories(): Promise<void> {
    if (!this.budgetId) return;

    try {
      const response = await this.request<{ categories: Category[] }>(
        'GET',
        `/api/budgets/${this.budgetId}/categories`,
      );
      const sortedCategories = response.categories.sort(
        (a, b) => (a.sort ?? 0) - (b.sort ?? 0),
      );
      this.categoriesSubject.next(sortedCategories);
    } catch (error) {
      console.error('Failed to load categories:', error);
      this.categoriesSubject.next(null);
    }
  }

  async createCategory(category: Category): Promise<Category> {
    if (!this.budgetId) throw new Error('No budget selected');

    const created = await this.request<Category>(
      'POST',
      `/api/budgets/${this.budgetId}/categories`,
      category,
    );

    // Update local state
    const current = this.categoriesSubject.value ?? [];
    this.categoriesSubject.next([...current, created]);

    return created;
  }

  async updateCategory(id: string, updates: Partial<Category>): Promise<void> {
    if (!this.budgetId) throw new Error('No budget selected');

    await this.request(
      'PUT',
      `/api/budgets/${this.budgetId}/categories/${id}`,
      updates,
    );

    // Optimistic update
    const categories = this.categoriesSubject.value;
    if (categories) {
      this.categoriesSubject.next(
        categories.map((c) => (c.id === id ? { ...c, ...updates } : c)),
      );
    }
  }

  async deleteCategory(id: string): Promise<void> {
    if (!this.budgetId) throw new Error('No budget selected');

    await this.request(
      'DELETE',
      `/api/budgets/${this.budgetId}/categories/${id}`,
    );

    // Optimistic update
    const categories = this.categoriesSubject.value;
    if (categories) {
      this.categoriesSubject.next(categories.filter((c) => c.id !== id));
    }
  }

  selectCategory(category: Category | null, index: number = 0): void {
    this.selectedCategorySubject.next(category);
    this.selectedCategoryIndexSubject.next(index);
  }

  // ============= ITEM OPERATIONS =============

  async loadItems(): Promise<void> {
    if (!this.budgetId) return;

    try {
      const response = await this.request<{ items: Item[] }>(
        'GET',
        `/api/budgets/${this.budgetId}/items`,
      );
      this.itemsSubject.next(response.items);
    } catch (error) {
      console.error('Failed to load items:', error);
      this.itemsSubject.next(null);
    }
  }

  async createItem(item: Item): Promise<Item> {
    if (!this.budgetId) throw new Error('No budget selected');

    const created = await this.request<Item>(
      'POST',
      `/api/budgets/${this.budgetId}/items`,
      item,
    );

    // Update local state
    const current = this.itemsSubject.value ?? [];
    this.itemsSubject.next([...current, created]);

    return created;
  }

  async updateItem(id: string, updates: Partial<Item>): Promise<void> {
    if (!this.budgetId) throw new Error('No budget selected');

    await this.request(
      'PUT',
      `/api/budgets/${this.budgetId}/items/${id}`,
      updates,
    );

    // Optimistic update
    const items = this.itemsSubject.value;
    if (items) {
      this.itemsSubject.next(
        items.map((i) => (i.id === id ? { ...i, ...updates } : i)),
      );
    }
  }

  async deleteItem(id: string): Promise<void> {
    if (!this.budgetId) throw new Error('No budget selected');

    await this.request('DELETE', `/api/budgets/${this.budgetId}/items/${id}`);

    // Optimistic update
    const items = this.itemsSubject.value;
    if (items) {
      this.itemsSubject.next(items.filter((i) => i.id !== id));
    }
  }

  selectItem(item: Item | null): void {
    this.selectedItemSubject.next(item);
  }

  // ============= CLEANUP =============

  dispose(): void {
    this.unsubscribeSSE?.();
    this.budgetsSubject.complete();
    this.selectedBudgetSubject.complete();
    this.accountsSubject.complete();
    this.selectedAccountSubject.complete();
    this.categoriesSubject.complete();
    this.selectedCategorySubject.complete();
    this.selectedCategoryIndexSubject.complete();
    this.itemsSubject.complete();
    this.selectedItemSubject.complete();
    this.historySubject.complete();
  }
}
