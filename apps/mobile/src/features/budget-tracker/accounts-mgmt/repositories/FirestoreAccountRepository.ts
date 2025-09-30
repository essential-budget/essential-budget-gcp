import {
  Firestore,
  WriteBatch,
  QuerySnapshot,
  query,
  onSnapshot,
  writeBatch,
} from 'firebase/firestore';
import { FirestoreRepository } from '@/core/repositories/FirestoreRepository';
import { AccountRepository } from './AccountRepository';
import { Account } from '@my-eb-app/shared/types/budget-tracker';
import { BehaviorSubject } from 'rxjs';
import { removeUndefined } from '@/core/utils/ObjectUtils';

/**
 * Firestore repository implementation for managing Account entities
 */
export class FirestoreAccountRepository
  extends FirestoreRepository<Account>
  implements AccountRepository
{
  private userId?: string;
  private budgetId?: string;

  private readonly accountsSubject = new BehaviorSubject<Account[] | null>(
    null,
  );
  private readonly selectedAccountSubject = new BehaviorSubject<Account | null>(
    null,
  );
  private unsubscribeAccounts?: () => void;

  public readonly accounts$ = this.accountsSubject.asObservable();
  public readonly selectedAccount$ = this.selectedAccountSubject.asObservable();

  constructor(protected readonly firestore: Firestore) {
    super(firestore);
  }

  private initialize(): void {
    this.userId = '';
    this.budgetId = '';
    this.accountsSubject.next(null);
    this.selectedAccountSubject.next(null);
  }

  protected getCollectionPath(): string {
    if (!this.userId) {
      throw new Error('User ID not set.');
    }
    if (!this.budgetId) {
      throw new Error('Budget ID not set.');
    }
    return `users/${this.userId}/budgets/${this.budgetId}/accounts`;
  }

  async setBudgetId(userId: string, budgetId: string | null): Promise<void> {
    this.initialize();
    this.userId = userId;
    if (budgetId) {
      this.budgetId = budgetId;
      await this.loadAccounts().catch(console.error);
    }
  }

  protected deserializeQuerySnapshot(snapshot: QuerySnapshot): Account[] {
    return snapshot.docs
      .map(
        (doc) =>
          ({
            ...doc.data(),
            id: doc.id,
          }) as Account,
      )
      .sort((a, b) => a.sort - b.sort);
  }

  async loadAccounts(): Promise<void> {
    if (!this.budgetId) {
      throw new Error('Budget ID not set. Call setBudgetId first.');
    }

    try {
      this.unsubscribeAccounts?.();

      const accountsQuery = query(this.getCollectionRef());

      this.unsubscribeAccounts = onSnapshot(
        accountsQuery,
        (snapshot) => {
          const accounts = this.deserializeQuerySnapshot(snapshot);
          this.accountsSubject.next(accounts);

          const selectedAccount = this.selectedAccountSubject.value;
          if (selectedAccount) {
            const updatedAccount = accounts.find(
              (a) => a.id === selectedAccount.id,
            );
            if (updatedAccount !== selectedAccount) {
              this.selectedAccountSubject.next(updatedAccount || null);
            }
          }
        },
        (error) => {
          console.error('Account subscription error:', error);
          this.accountsSubject.next([]);
        },
      );
    } catch (error) {
      console.error('Error in loadAccounts:', error);
      throw error;
    }
  }

  async saveAccount(
    account: Account,
    select: boolean = false,
    batch?: WriteBatch,
  ): Promise<void> {
    if (!this.budgetId) {
      throw new Error('Budget ID not set. Call setBudgetId first.');
    }

    if (!account.id) {
      account.bgt = this.budgetId;
      account.sort = (this.accountsSubject.value ?? []).length + 1;
      removeUndefined(account);
      await this.create(account, batch);
    } else {
      removeUndefined(account);
      await this.update(account, batch);
    }

    if (select) {
      if (batch) {
        throw new Error('Cannot select an account set in a batch.');
      }
      this.selectAccount(account.id);
    }
  }

  async changeAccountSort(
    accountId: string,
    newPosition: number,
  ): Promise<void> {
    if (!this.budgetId) {
      throw new Error('Budget ID not set. Call setBudgetId first.');
    }

    // Get accounts in current sort order
    const sortedAccounts = [...(this.accountsSubject.value ?? [])].sort(
      (a, b) => a.sort - b.sort,
    );
    const draggedAccount = sortedAccounts.find((a) => a.id === accountId);

    if (!draggedAccount) return;

    const oldPosition = sortedAccounts.findIndex((a) => a.id === accountId);
    if (oldPosition === newPosition) return;

    // Calculate new sort value using decimal approach
    let newSort: number;

    // Remove the dragged account to get the list without it
    const accountsWithoutDragged = sortedAccounts.filter(
      (a) => a.id !== accountId,
    );

    if (accountsWithoutDragged.length === 0) {
      // Only account in the list
      newSort = 1;
    } else if (newPosition === 0) {
      // Insert at beginning
      const firstSort = accountsWithoutDragged[0].sort || 1;
      newSort = firstSort / 2;
    } else if (newPosition >= accountsWithoutDragged.length) {
      // Insert at end
      const lastSort =
        accountsWithoutDragged[accountsWithoutDragged.length - 1].sort || 0;
      newSort = lastSort + 1;
    } else {
      // Insert between two accounts
      const prevSort = accountsWithoutDragged[newPosition - 1].sort || 0;
      const nextSort = accountsWithoutDragged[newPosition].sort || prevSort + 2;
      newSort = (prevSort + nextSort) / 2;
    }

    // Update only the moved account
    draggedAccount.sort = newSort;

    const batch = writeBatch(this.firestore);
    batch.set(this.getDocRef(accountId), this.serialize(draggedAccount), {
      merge: true,
    });

    try {
      await batch.commit();
    } catch (error) {
      console.error('Error updating account sort order:', error);
      throw error;
    }
  }

  async updateBalance(
    accountId: string,
    newBalance: number,
    batch?: WriteBatch,
  ): Promise<void> {
    await this.update(
      {
        id: accountId,
        bal: newBalance,
      },
      batch,
    );
  }

  selectAccount(accountId: string | null): void {
    if (accountId) {
      const selectedAccount = (this.accountsSubject.value ?? []).find(
        (a) => a.id === accountId,
      );
      this.selectedAccountSubject.next(selectedAccount || null);
    } else {
      this.selectedAccountSubject.next(null);
    }
  }

  /**
   * The dispose() method should only be called when:
   * - Logging out
   * - Switching budgets
   * - Shutting down the service entirely
   */
  override dispose(): void {
    // 1. Unsubscribe from Firestore listeners
    this.unsubscribeAccounts?.();

    // 2. Complete RxJS subjects
    this.accountsSubject.complete();
    this.selectedAccountSubject.complete();

    // 3. Call parent dispose
    super.dispose();
  }
}
