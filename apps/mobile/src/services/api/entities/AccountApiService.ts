/**
 * AccountApiService - Handles all account-related API operations
 *
 * Responsibilities:
 * - Account CRUD operations
 * - Account selection and state management
 * - Validation before API calls
 * - Optimistic updates with rollback
 */

import { ApiClient } from '../ApiClient';
import { ApiStateManager } from '../ApiStateManager';
import { EnhancedApiMutationService } from '../EnhancedApiMutationService';
import {
  AccountSchema,
  UpdateAccountSchema,
} from '@my-eb-app/shared/schemas';
import type { Account } from '@my-eb-app/shared/types/budget-tracker';

/**
 * Service for account API operations
 */
export class AccountApiService {
  private static instance: AccountApiService;

  private apiClient = ApiClient.getInstance();
  private stateManager = ApiStateManager.getInstance();
  private enhancedMutationService = new EnhancedApiMutationService();

  private constructor() {}

  static getInstance(): AccountApiService {
    if (!AccountApiService.instance) {
      AccountApiService.instance = new AccountApiService();
    }
    return AccountApiService.instance;
  }

  async loadAccounts(): Promise<void> {
    const budgetId = this.stateManager.budgetId;
    if (!budgetId) {
      this.stateManager.setAccounts([]);
      return;
    }

    console.log('[AccountApiService] loadAccounts() called - fetching latest account data');

    try {
      const response = await this.apiClient.request<{ accounts: Account[] }>(
        'GET',
        `/api/budgets/${budgetId}/accounts`,
      );

      // Verify budget is still selected (prevents stale data)
      if (this.stateManager.budgetId !== budgetId) {
        console.log('[AccountApiService] Ignoring stale loadAccounts response - budget changed');
        return;
      }

      console.log('[AccountApiService] Received accounts data:', response.accounts.length, 'accounts');
      const sortedAccounts = response.accounts.sort((a, b) => a.sort - b.sort);
      this.stateManager.setAccounts(sortedAccounts);
    } catch (error) {
      if (this.stateManager.budgetId === budgetId) {
        console.error('Failed to load accounts:', error);
        this.stateManager.setAccounts([]);
      }
    }
  }

  async createAccount(account: Account): Promise<Account> {
    if (!this.stateManager.budgetId) throw new Error('No budget selected');

    const validationResult = AccountSchema.safeParse(account);
    if (!validationResult.success) {
      console.error('[createAccount] Validation failed:', validationResult.error);
      throw new Error('Invalid account data. Please check all fields and try again.');
    }

    const created = await this.apiClient.request<Account>(
      'POST',
      `/api/budgets/${this.stateManager.budgetId}/accounts`,
      account,
    );

    const current = this.stateManager.currentAccounts ?? [];
    if (!current.find((a) => a.id === created.id)) {
      this.stateManager.setAccounts([...current, created]);
    }

    return created;
  }

  async updateAccount(id: string, updates: Partial<Account>): Promise<void> {
    if (!this.stateManager.budgetId) throw new Error('No budget selected');

    const currentAccounts = this.stateManager.currentAccounts ?? [];
    const currentAccount = currentAccounts.find((a) => a.id === id);
    const currentSelectedAccount = this.stateManager.currentSelectedAccount;

    if (!currentAccount) {
      console.error('[updateAccount] Account not found:', id);
      throw new Error('Account not found');
    }

    await this.enhancedMutationService.executeMutation(
      'account',
      `budget:${this.stateManager.budgetId}:account:${id}`,
      {
        operation: `update-account:${id}`,

        validate: () => {
          const result = UpdateAccountSchema.safeParse(updates);
          if (!result.success) {
            console.error('[OPTIMISTIC:update-account] Validation failed:', result.error);
            return false;
          }
          return true;
        },

        optimisticUpdate: () => {
          console.log(`[OPTIMISTIC:update-account] Updating account ${id}`);
          const optimisticAccount = { ...currentAccount, ...updates };
          const updatedAccounts = currentAccounts.map((a) =>
            a.id === id ? optimisticAccount : a,
          );
          this.stateManager.setAccounts(updatedAccounts);

          if (currentSelectedAccount?.id === id) {
            this.stateManager.setSelectedAccount(optimisticAccount);
          }

          return optimisticAccount;
        },

        apiCall: async () => {
          console.log(`[API:update-account] Calling backend for account ${id}`);
          await this.apiClient.request(
            'PUT',
            `/api/budgets/${this.stateManager.budgetId}/accounts/${id}`,
            updates,
          );
          console.log(`[API:update-account] Success`);
        },

        rollback: () => {
          console.log(`[ROLLBACK:update-account] Rolling back account ${id}`);
          this.stateManager.setAccounts(currentAccounts);

          if (currentSelectedAccount?.id === id) {
            this.stateManager.setSelectedAccount(currentSelectedAccount);
          }
        },
      },
    );
  }

  async deleteAccount(id: string, replacementAccountId?: string): Promise<void> {
    if (!this.stateManager.budgetId) throw new Error('No budget selected');

    const url = replacementAccountId
      ? `/api/budgets/${this.stateManager.budgetId}/accounts/${id}?replacementAccountId=${replacementAccountId}`
      : `/api/budgets/${this.stateManager.budgetId}/accounts/${id}`;

    await this.apiClient.request('DELETE', url);

    const accounts = this.stateManager.currentAccounts;
    if (accounts) {
      this.stateManager.setAccounts(accounts.filter((a) => a.id !== id));
    }
  }

  selectAccount(account: Account | null): void {
    this.stateManager.setSelectedAccount(account);
  }
}
