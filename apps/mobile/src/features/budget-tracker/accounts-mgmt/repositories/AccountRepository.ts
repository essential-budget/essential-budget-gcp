import { Repository } from '@/core/repositories/Repository';
import { Account } from '@my-eb-app/shared/types/budget-tracker';
import { WriteBatch } from 'firebase/firestore';
import { Observable } from 'rxjs';

/**
 * AccountRepository interface defines operations for managing accounts within a budget.
 * Accounts represent financial accounts (checking, savings, etc.) and track:
 * - Current balance
 * - Transaction history
 * - Account metadata (name, description, icon)
 * - Sort order
 *
 * Key Features:
 * - Observable streams for accounts and selection
 * - Balance tracking in cents for precision
 * - Batch operations support
 * - Sort order management
 * - Account selection tracking
 *
 * @remarks
 * Path: budgets/{budgetId}/accounts/{accountId}
 * Selection state is managed through observable streams.
 * All monetary values are stored in cents for precision.
 */
export interface AccountRepository extends Repository<Account> {
  /**
   * Stream of all accounts for the current budget
   */
  accounts$: Observable<Account[] | null>;

  /**
   * Stream of the currently selected account
   */
  selectedAccount$: Observable<Account | null>;

  setBudgetId(userId: string, budgetId: string | null): Promise<void>;

  /**
   * Loads accounts for a specific budget into the observable stream
   */
  loadAccounts(): Promise<void>;

  /**
   * Selects an account as current
   * @param accountId Account ID to select (null to clear selection)
   */
  selectAccount(accountId: string | null): void;

  /**
   * Saves an account
   * @param account Account to save
   * @param batch Optional write batch for transactions
   * @param select Whether to select the account after saving
   */
  saveAccount(
    account: Account,
    select?: boolean,
    batch?: WriteBatch,
  ): Promise<void>;

  /**
   * Changes the sort order of an account
   * @param accountId Account ID to move
   * @param newSort New sort position
   */
  changeAccountSort(accountId: string, newSort: number): Promise<void>;

  /**
   * Updates account balance
   * @param accountId Account ID
   * @param newBalance New balance in cents
   * @param batch Optional write batch for transactions
   */
  updateBalance(
    accountId: string,
    newBalance: number,
    batch?: WriteBatch,
  ): Promise<void>;

  /**
   * Releases resources
   */
  dispose(): void;
}
