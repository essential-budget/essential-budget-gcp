/**
 * API implementation of AccountRepository.
 * Manages accounts through REST API calls with the following features:
 * - Real-time updates via SSE (Server-Sent Events)
 * - Observable streams for accounts and selection
 * - Balance tracking in cents for precision
 * - Batch operations support
 * - Sort order management
 *
 * @remarks
 * Replaces Firestore implementation with API calls
 * Maintains same interface for seamless migration
 */

import { AccountRepository } from './AccountRepository';
import { Account } from '@/features/budget-tracker/types';
import { BehaviorSubject, Observable, Subscription } from 'rxjs';
import { apiClient } from '@/core/services/ApiClient';
import { sseManager, ChangeEvent } from '@/core/services/SSEManager';
import { removeUndefined } from '@/core/utils/ObjectUtils';

export class ApiAccountRepository implements AccountRepository {
  private userId?: string;
  private budgetId?: string;
  private accountsSubject = new BehaviorSubject<Account[] | null>(null);
  private selectedAccountSubject = new BehaviorSubject<Account | null>(null);
  private sseSubscription?: Subscription;
  private accountsCache: Map<string, Account> = new Map();

  public readonly accounts$ = this.accountsSubject.asObservable();
  public readonly selectedAccount$ = this.selectedAccountSubject.asObservable();

  constructor() {}

  /**
   * Initialize repository state
   */
  private initialize(): void {
    this.accountsSubject.next(null);
    this.selectedAccountSubject.next(null);
    this.accountsCache.clear();
  }

  /**
   * Set budget context and load accounts
   */
  async setBudgetId(userId: string, budgetId: string | null): Promise<void> {
    this.initialize();
    this.userId = userId;
    this.budgetId = budgetId || undefined;

    if (budgetId) {
      await this.loadAccounts().catch(console.error);
      this.subscribeToChanges();
    } else {
      this.unsubscribeFromChanges();
    }
  }

  /**
   * Load accounts from API
   */
  async loadAccounts(): Promise<void> {
    if (!this.userId || !this.budgetId) {
      throw new Error('User ID and Budget ID must be set');
    }

    console.log(`[ApiAccountRepository] Loading accounts for budget ${this.budgetId}`);

    const response = await apiClient.get<Account[]>(`/api/budgets/${this.budgetId}/accounts`);

    if (response.error) {
      console.error('[ApiAccountRepository] Failed to load accounts:', response.error);
      throw new Error(response.error);
    }

    if (response.data) {
      // Sort accounts by sort order
      const sortedAccounts = response.data.sort((a, b) => (a.s || 0) - (b.s || 0));

      // Update cache
      this.accountsCache.clear();
      sortedAccounts.forEach(account => {
        this.accountsCache.set(account.id, account);
      });

      // Update observable
      this.accountsSubject.next(sortedAccounts);

      console.log(`[ApiAccountRepository] Loaded ${sortedAccounts.length} accounts`);

      // Select first account if none selected
      if (sortedAccounts.length > 0 && !this.selectedAccountSubject.value) {
        this.selectAccount(sortedAccounts[0].id);
      }
    }
  }

  /**
   * Subscribe to SSE changes for real-time updates
   */
  private subscribeToChanges(): void {
    if (!this.budgetId) return;

    // Unsubscribe from previous subscription if any
    this.unsubscribeFromChanges();

    const budgetId = this.budgetId;

    // Subscribe to account change events for this budget
    this.sseSubscription = sseManager.getChangeEvents('account').subscribe(
      (event: ChangeEvent) => {
        if (event.budgetId === budgetId) {
          this.handleChangeEvent(event);
        }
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
    console.log('[ApiAccountRepository] Handling change event:', event);

    const accounts = this.accountsSubject.value || [];

    switch (event.operation) {
      case 'create':
        // Fetch the new account from API
        if (this.budgetId) {
          const createResponse = await apiClient.get<Account>(
            `/api/budgets/${this.budgetId}/accounts/${event.entityId}`
          );
          if (createResponse.data) {
            this.accountsCache.set(event.entityId, createResponse.data);
            const updatedAccounts = [...accounts, createResponse.data]
              .sort((a, b) => (a.s || 0) - (b.s || 0));
            this.accountsSubject.next(updatedAccounts);
          }
        }
        break;

      case 'update':
        // Fetch the updated account from API
        if (this.budgetId) {
          const updateResponse = await apiClient.get<Account>(
            `/api/budgets/${this.budgetId}/accounts/${event.entityId}`
          );
          if (updateResponse.data) {
            this.accountsCache.set(event.entityId, updateResponse.data);
            const updatedAccounts = accounts
              .map(account => account.id === event.entityId ? updateResponse.data! : account)
              .sort((a, b) => (a.s || 0) - (b.s || 0));
            this.accountsSubject.next(updatedAccounts);

            // Update selected account if it's the one that changed
            if (this.selectedAccountSubject.value?.id === event.entityId) {
              this.selectedAccountSubject.next(updateResponse.data);
            }
          }
        }
        break;

      case 'delete':
        // Remove from cache and list
        this.accountsCache.delete(event.entityId);
        const remainingAccounts = accounts.filter(account => account.id !== event.entityId);
        this.accountsSubject.next(remainingAccounts);

        // Clear selection if deleted account was selected
        if (this.selectedAccountSubject.value?.id === event.entityId) {
          this.selectedAccountSubject.next(null);
        }
        break;

      case 'reorder':
        // Reload accounts to get new order
        await this.loadAccounts();
        break;
    }
  }

  /**
   * Get all accounts (snapshot)
   */
  async getAll(): Promise<Account[]> {
    if (!this.budgetId) {
      return [];
    }

    const response = await apiClient.get<Account[]>(`/api/budgets/${this.budgetId}/accounts`);

    if (response.error) {
      console.error('[ApiAccountRepository] Failed to get all accounts:', response.error);
      return [];
    }

    return response.data || [];
  }

  /**
   * Get an account by ID
   */
  async getById(id: string): Promise<Account | null> {
    if (!this.budgetId) {
      return null;
    }

    // Check cache first
    if (this.accountsCache.has(id)) {
      return this.accountsCache.get(id) || null;
    }

    // Fetch from API
    const response = await apiClient.get<Account>(`/api/budgets/${this.budgetId}/accounts/${id}`);

    if (response.error) {
      console.error(`[ApiAccountRepository] Failed to get account ${id}:`, response.error);
      return null;
    }

    if (response.data) {
      this.accountsCache.set(id, response.data);
    }

    return response.data || null;
  }

  /**
   * Create a new account
   */
  async create(account: Account): Promise<Account> {
    if (!this.budgetId) {
      throw new Error('Budget ID not set');
    }

    const cleanAccount = removeUndefined(account);
    const response = await apiClient.post<Account>(
      `/api/budgets/${this.budgetId}/accounts`,
      cleanAccount
    );

    if (response.error) {
      console.error('[ApiAccountRepository] Failed to create account:', response.error);
      throw new Error(response.error);
    }

    if (!response.data) {
      throw new Error('No data returned from account creation');
    }

    // Add to cache
    this.accountsCache.set(response.data.id, response.data);

    // Update local state immediately for optimistic UI
    const accounts = this.accountsSubject.value || [];
    const updatedAccounts = [...accounts, response.data]
      .sort((a, b) => (a.s || 0) - (b.s || 0));
    this.accountsSubject.next(updatedAccounts);

    return response.data;
  }

  /**
   * Update an existing account
   */
  async update(id: string, data: Partial<Account>): Promise<void> {
    if (!this.budgetId) {
      throw new Error('Budget ID not set');
    }

    const cleanData = removeUndefined(data);
    const response = await apiClient.put(
      `/api/budgets/${this.budgetId}/accounts/${id}`,
      cleanData
    );

    if (response.error) {
      console.error(`[ApiAccountRepository] Failed to update account ${id}:`, response.error);
      throw new Error(response.error);
    }

    // Optimistically update local state
    const accounts = this.accountsSubject.value || [];
    const updatedAccounts = accounts.map(account =>
      account.id === id ? { ...account, ...cleanData } : account
    ).sort((a, b) => (a.s || 0) - (b.s || 0));

    this.accountsSubject.next(updatedAccounts);

    // Update cache
    const cachedAccount = this.accountsCache.get(id);
    if (cachedAccount) {
      this.accountsCache.set(id, { ...cachedAccount, ...cleanData });
    }

    // Update selected account if it's the one that changed
    if (this.selectedAccountSubject.value?.id === id) {
      this.selectedAccountSubject.next({
        ...this.selectedAccountSubject.value,
        ...cleanData
      });
    }
  }

  /**
   * Delete an account
   */
  async delete(id: string): Promise<void> {
    if (!this.budgetId) {
      throw new Error('Budget ID not set');
    }

    const response = await apiClient.delete(
      `/api/budgets/${this.budgetId}/accounts/${id}`
    );

    if (response.error) {
      console.error(`[ApiAccountRepository] Failed to delete account ${id}:`, response.error);
      throw new Error(response.error);
    }

    // Optimistically update local state
    const accounts = this.accountsSubject.value || [];
    const updatedAccounts = accounts.filter(account => account.id !== id);
    this.accountsSubject.next(updatedAccounts);

    // Remove from cache
    this.accountsCache.delete(id);

    // Clear selection if deleted
    if (this.selectedAccountSubject.value?.id === id) {
      this.selectedAccountSubject.next(null);
    }
  }

  /**
   * Select an account
   */
  selectAccount(accountId: string | null): void {
    if (!accountId) {
      this.selectedAccountSubject.next(null);
      return;
    }

    const account = this.accountsCache.get(accountId);
    if (account) {
      this.selectedAccountSubject.next(account);
    } else {
      // If not in cache, try to find in current accounts
      const accounts = this.accountsSubject.value || [];
      const foundAccount = accounts.find(a => a.id === accountId);
      this.selectedAccountSubject.next(foundAccount || null);
    }
  }

  /**
   * Save an account (create or update)
   */
  async saveAccount(
    account: Account,
    select: boolean = false,
    batch?: any // Keep parameter for interface compatibility but ignore it
  ): Promise<void> {
    // batch parameter is ignored in API implementation

    if (account.id) {
      await this.update(account.id, account);
    } else {
      const newAccount = await this.create(account);
      account.id = newAccount.id;
    }

    if (select) {
      this.selectAccount(account.id);
    }
  }

  /**
   * Change account sort order
   */
  async changeAccountSort(accountId: string, newSort: number): Promise<void> {
    if (!this.budgetId) {
      throw new Error('Budget ID not set');
    }

    // Update the sort order
    await this.update(accountId, { s: newSort });

    // Reload accounts to ensure consistent ordering
    await this.loadAccounts();
  }

  /**
   * Update account balance
   */
  async updateBalance(
    accountId: string,
    newBalance: number,
    batch?: any // Keep parameter for interface compatibility but ignore it
  ): Promise<void> {
    // batch parameter is ignored in API implementation

    await this.update(accountId, { b: newBalance });
  }

  /**
   * Dispose of resources
   */
  dispose(): void {
    this.unsubscribeFromChanges();
    this.accountsSubject.complete();
    this.selectedAccountSubject.complete();
    this.accountsCache.clear();
  }
}