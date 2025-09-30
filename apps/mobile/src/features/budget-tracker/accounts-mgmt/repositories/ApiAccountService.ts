/**
 * ApiAccountService - API-based implementation of AccountService
 *
 * Replaces FirestoreAccountRepository with API calls to the backend.
 * Uses the unified ApiService for all HTTP operations and SSE subscriptions.
 */

import { AccountService } from './AccountService';
import { Account } from '@my-eb-app/shared/types/budget-tracker';
import { ApiService } from '@/services/api/ApiService';
import { Observable, firstValueFrom } from 'rxjs';

export class ApiAccountService implements AccountService {
  private apiService: ApiService;

  constructor() {
    this.apiService = ApiService.getInstance();
  }

  // ============= OBSERVABLES =============

  get accounts$(): Observable<Account[] | null> {
    return this.apiService.accounts$;
  }

  get selectedAccount$(): Observable<Account | null> {
    return this.apiService.selectedAccount$;
  }

  // ============= INITIALIZATION =============

  async setBudgetId(userId: string, budgetId: string | null): Promise<void> {
    this.apiService.setUserId(userId);
    if (budgetId) {
      // Budget selection is handled by ApiService
      await this.loadAccounts();
    }
  }

  async loadAccounts(): Promise<void> {
    await this.apiService.loadAccounts();
  }

  // ============= SELECTION =============

  selectAccount(accountId: string | null): void {
    if (accountId) {
      firstValueFrom(this.accounts$).then((accounts) => {
        const account = accounts?.find((a) => a.id === accountId) || null;
        this.apiService.selectAccount(account);
      });
    } else {
      this.apiService.selectAccount(null);
    }
  }

  // ============= CRUD OPERATIONS =============

  async saveAccount(account: Account, select?: boolean, batch?: any): Promise<void> {
    if (!account.id) {
      // Create new account
      account.sort = account.sort || 1;
      const created = await this.apiService.createAccount(account);
      if (select) {
        this.apiService.selectAccount(created);
      }
    } else {
      // Update existing account
      await this.apiService.updateAccount(account.id, account);
      if (select) {
        const accounts = await firstValueFrom(this.accounts$);
        const updated = accounts?.find((a) => a.id === account.id) || account;
        this.apiService.selectAccount(updated);
      }
    }
  }

  async changeAccountSort(accountId: string, newSort: number): Promise<void> {
    await this.apiService.updateAccount(accountId, { sort: newSort });
  }

  async updateBalance(accountId: string, newBalance: number, batch?: any): Promise<void> {
    await this.apiService.updateAccount(accountId, { bal: newBalance });
  }

  // ============= REPOSITORY INTERFACE METHODS =============

  generateId(): string {
    const timestamp = Date.now().toString(36);
    const randomStr = Math.random().toString(36).substring(2, 9);
    return `${timestamp}_${randomStr}`;
  }

  async getAll(): Promise<Account[]> {
    await this.loadAccounts();
    const accounts = await firstValueFrom(this.accounts$);
    return accounts || [];
  }

  async getById(id: string): Promise<Account | null> {
    const accounts = await this.getAll();
    return accounts.find((a) => a.id === id) || null;
  }

  async create(item: Account, batch?: any): Promise<void> {
    await this.apiService.createAccount(item);
  }

  async update(item: Partial<Account> & { id: string }, batch?: any): Promise<void> {
    await this.apiService.updateAccount(item.id, item);
  }

  async delete(id: string, batch?: any): Promise<void> {
    await this.apiService.deleteAccount(id);
  }

  // ============= CLEANUP =============

  dispose(): void {
    // ApiService is a singleton, don't dispose it here
  }
}