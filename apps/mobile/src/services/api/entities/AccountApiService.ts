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
import { EntityStateStore } from '../EntityStateStore';
import { MutationPipeline, isVersionConflictError } from '@eb-app/sse-client';
import { AccountSchema, UpdateAccountSchema } from '@my-eb-app/shared/schemas';
import type { Account } from '@my-eb-app/shared/types/budget-tracker';
import type { ApiCallOptions } from '@/core/hooks/useApiRequest';

/**
 * Service for account API operations
 */
export class AccountApiService {
  private static instance: AccountApiService;

  private apiClient = ApiClient.getInstance();
  private stateManager = EntityStateStore.getInstance();
  private mutationPipeline = new MutationPipeline();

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

    try {
      const response = await this.apiClient.request<{ accounts: Account[] }>(
        'GET',
        `/api/budgets/${budgetId}/accounts`,
      );

      // Verify budget is still selected (prevents stale data)
      if (this.stateManager.budgetId !== budgetId) {
        return;
      }

      const sortedAccounts = response.accounts.sort((a, b) => a.sort - b.sort);
      this.stateManager.setAccounts(sortedAccounts);
    } catch (error) {
      if (this.stateManager.budgetId === budgetId) {
        console.error('Failed to load accounts:', error);
        this.stateManager.setAccounts([]);
      }
    }
  }

  async createAccount(
    account: Account,
    opts?: ApiCallOptions,
  ): Promise<Account> {
    if (!this.stateManager.budgetId) throw new Error('No budget selected');

    const validationResult = AccountSchema.safeParse(account);
    if (!validationResult.success) {
      console.error(
        '[createAccount] Validation failed:',
        validationResult.error,
      );
      throw new Error(
        'Invalid account data. Please check all fields and try again.',
      );
    }

    // Apply optimistic update if enabled
    let tempId: string | undefined;
    if (opts?.optimistic && opts?.correlationId) {
      tempId = `temp-${opts.correlationId}`;
      const optimisticAccount: Account = {
        ...account,
        id: tempId,
        upd: new Date().toISOString(),
      };

      // Add to state immediately
      const currentAccounts = this.stateManager.currentAccounts ?? [];
      this.stateManager.setAccounts([...currentAccounts, optimisticAccount]);

      // Register for SSE confirmation
      this.stateManager.trackOptimistic(opts.correlationId, {
        entityType: 'account',
        operation: 'create',
        tempId,
        rollback: () => {
          const accounts = this.stateManager.currentAccounts ?? [];
          this.stateManager.setAccounts(
            accounts.filter((a) => a.id !== tempId),
          );
        },
      });
    }

    const created = await this.apiClient.request<Account>(
      'POST',
      `/api/budgets/${this.stateManager.budgetId}/accounts`,
      account,
      { correlationId: opts?.correlationId },
    );

    // HTTP-response fallback: if the SSE confirmation has not arrived yet,
    // swap the temp entity for the real one using the HTTP response. SSE-first
    // remains the fast path; confirmOptimistic deletes the pending entry on
    // first confirm, so whichever path runs second is a no-op.
    if (
      opts?.optimistic &&
      opts?.correlationId &&
      this.stateManager.hasPendingOptimistic(opts.correlationId)
    ) {
      this.stateManager.confirmOptimistic(opts.correlationId, created);
    }

    // If not using optimistic updates, add to state after API success
    if (!opts?.optimistic) {
      const current = this.stateManager.currentAccounts ?? [];
      if (!current.find((a) => a.id === created.id)) {
        this.stateManager.setAccounts([...current, created]);
      }
    }

    return created;
  }

  async updateAccount(
    id: string,
    updates: Partial<Account>,
    opts?: ApiCallOptions,
  ): Promise<void> {
    if (!this.stateManager.budgetId) throw new Error('No budget selected');

    const currentAccounts = this.stateManager.currentAccounts ?? [];
    const currentAccount = currentAccounts.find((a) => a.id === id);
    const currentSelectedAccount = this.stateManager.currentSelectedAccount;

    if (!currentAccount) {
      console.error('[updateAccount] Account not found:', id);
      throw new Error('Account not found');
    }

    // `ver` is the version this edit was based on (the precondition sent to
    // the server), not the version the account will have. Keeping it out of
    // the optimistic copy leaves the local version at what the server last
    // confirmed, so the server's newer version (response or SSE) is never
    // mistaken for stale and skipped.
    const { ver: _baseVersion, ...fields } = updates;
    const optimisticAccount: Account = {
      ...currentAccount,
      ...fields,
      upd: new Date().toISOString(),
    };

    let saved: Account;
    try {
      saved = await this.mutationPipeline.executeMutation<Account>(
        'account',
        `budget:${this.stateManager.budgetId}:account:${id}`,
        {
          operation: `update-account:${id}`,

          validate: () => {
            const result = UpdateAccountSchema.safeParse(updates);
            if (!result.success) {
              console.error(
                '[OPTIMISTIC:update-account] Validation failed:',
                result.error,
              );
              return false;
            }
            return true;
          },

          optimisticUpdate: () => {
            this.stateManager.setAccounts(
              currentAccounts.map((a) => (a.id === id ? optimisticAccount : a)),
            );
            if (currentSelectedAccount?.id === id) {
              this.stateManager.setSelectedAccount(optimisticAccount);
            }
            return optimisticAccount;
          },

          apiCall: async () => {
            return this.apiClient.request<Account>(
              'PUT',
              `/api/budgets/${this.stateManager.budgetId}/accounts/${id}`,
              updates,
              { correlationId: opts?.correlationId },
            );
          },

          rollback: () => {
            this.stateManager.rollbackOptimisticAccounts(
              [optimisticAccount],
              [currentAccount],
            );
          },
        },
      );
    } catch (error) {
      // The 409 carries the server's current account: adopt it (when newer)
      // so the next edit starts from the version that actually won. The body
      // is untrusted network data: a malformed one is skipped (the SSE event
      // or the next load still brings the account) rather than written into
      // the store.
      if (isVersionConflictError(error)) {
        const parsed = AccountSchema.safeParse(error.currentData);
        if (parsed.success && parsed.data.id === id) {
          this.stateManager.upsertAccountsIfNewer([parsed.data]);
        }
      }
      throw error;
    }

    // The update response is the authoritative, UNMASKED account
    // (account.repository.update), the same shape the SSE event carries.
    // Applying it (only when newer) means the next edit starts from the
    // version this save produced even if the SSE event is late or lost.
    if (saved) this.stateManager.upsertAccountsIfNewer([saved]);
  }

  async deleteAccount(
    id: string,
    replacementAccountId?: string,
    opts?: ApiCallOptions,
  ): Promise<void> {
    if (!this.stateManager.budgetId) throw new Error('No budget selected');

    const currentAccounts = this.stateManager.currentAccounts ?? [];
    const deletedAccount = currentAccounts.find((a) => a.id === id);
    const currentSelectedAccount = this.stateManager.currentSelectedAccount;

    // Apply optimistic update if enabled
    if (opts?.optimistic && opts?.correlationId) {
      // Remove from state immediately
      this.stateManager.setAccounts(currentAccounts.filter((a) => a.id !== id));

      // Clear selected account if it was the deleted one
      if (currentSelectedAccount?.id === id) {
        this.stateManager.setSelectedAccount(null);
      }

      // Register for SSE confirmation
      this.stateManager.trackOptimistic(opts.correlationId, {
        entityType: 'account',
        operation: 'delete',
        entityId: id,
        previousState: deletedAccount,
        rollback: () => {
          if (deletedAccount) {
            const accounts = this.stateManager.currentAccounts ?? [];
            const restored = [...accounts, deletedAccount].sort(
              (a, b) => (a.sort ?? 0) - (b.sort ?? 0),
            );
            this.stateManager.setAccounts(restored);
          }
          if (currentSelectedAccount?.id === id) {
            this.stateManager.setSelectedAccount(currentSelectedAccount);
          }
        },
      });
    }

    const url = replacementAccountId
      ? `/api/budgets/${this.stateManager.budgetId}/accounts/${id}?replacementAccountId=${replacementAccountId}`
      : `/api/budgets/${this.stateManager.budgetId}/accounts/${id}`;

    await this.apiClient.request('DELETE', url, undefined, {
      correlationId: opts?.correlationId,
    });

    // If not using optimistic updates, remove from state after API success
    if (!opts?.optimistic) {
      const accounts = this.stateManager.currentAccounts;
      if (accounts) {
        this.stateManager.setAccounts(accounts.filter((a) => a.id !== id));
      }
    }
  }

  selectAccount(account: Account | null): void {
    this.stateManager.setSelectedAccount(account);
  }
}
