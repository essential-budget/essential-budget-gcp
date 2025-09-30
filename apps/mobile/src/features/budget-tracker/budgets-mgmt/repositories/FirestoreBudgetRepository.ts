/**
 * Firestore implementation of BudgetRepository.
 * Manages budgets in Firestore with the following features:
 * - Path: users/{userId}/budgets/{budgetId}
 * - Real-time updates via snapshot listeners
 * - Soft deletion handling
 * - Automatic sorting
 * - Selection state management
 * - Batch operation support
 *
 * @remarks
 * Uses Firestore collection queries with where clause to:
 * - Filter out soft-deleted budgets (x === false)
 * - Order by name (nm field)
 * Maintains selection state through BehaviorSubject
 */

import { auth } from '@/core/config/firebase-config';
import { FirestoreRepository } from '@/core/repositories/FirestoreRepository';
import { BudgetRepository } from './BudgetRepository';
import { Budget } from '@my-eb-app/shared/types/budget-tracker';
import {
  Firestore,
  WriteBatch,
  doc,
  query,
  where,
  setDoc,
  onSnapshot,
  writeBatch,
} from 'firebase/firestore';
import { BehaviorSubject } from 'rxjs';
import { DateUtils } from '@/core/utils/DateUtils';
import { removeUndefined } from '@/core/utils/ObjectUtils';

export class FirestoreBudgetRepository
  extends FirestoreRepository<Budget>
  implements BudgetRepository
{
  private userId?: string;
  private budgetsSubject = new BehaviorSubject<Budget[] | null>(null);
  private selectedBudgetSubject = new BehaviorSubject<Budget | null>(null);
  private unsubscribeBudgets?: () => void;

  public readonly budgets$ = this.budgetsSubject.asObservable();
  public readonly selectedBudget$ = this.selectedBudgetSubject.asObservable();

  constructor(
    protected readonly firestore: Firestore,
    private readonly onBudgetSelected?: (budget: Budget) => Promise<void>,
  ) {
    super(firestore);
  }

  private initialize(): void {
    this.userId = '';
    this.budgetsSubject.next(null);
    this.selectedBudgetSubject.next(null);
  }

  protected getCollectionPath(): string {
    if (!this.userId) {
      throw new Error('User ID not set. Call setUserId first.');
    }
    return `users/${this.userId}/budgets`;
  }

  async setUserId(userId: string | null): Promise<void> {
    this.initialize();
    if (userId) {
      this.userId = userId;
      await this.loadBudgets().catch(console.error);
    }
  }

  /**
   * Loads and subscribes to budgets for a user
   */
  async loadBudgets(): Promise<void> {
    if (!this.userId) {
      throw new Error('User ID not set. Call setUserId first.');
    }

    // Cleanup any existing subscription
    this.unsubscribeBudgets?.();

    const collectionPath = this.getCollectionPath();
    console.log('[FirestoreBudgetRepository] Setting up query:', {
      path: collectionPath,
      filter: 'x != true',
      userId: this.userId,
    });
    const budgetsQuery = query(this.getCollectionRef(), where('x', '!=', true));

    this.unsubscribeBudgets = onSnapshot(
      budgetsQuery,
      (snapshot) => {
        console.log('[FirestoreBudgetRepository] Snapshot received:', {
          size: snapshot.size,
          empty: snapshot.empty,
          docs: snapshot.docs.map((doc) => ({
            id: doc.id,
            data: doc.data(),
            exists: doc.exists(),
          })),
        });
        const budgets = snapshot.docs
          .map((doc) => this.deserializeDoc(doc))
          .filter((budget): budget is Budget => budget !== null);

        console.log(
          '[FirestoreBudgetRepository] Processed budgets:',
          budgets.map((b) => ({
            id: b.id,
            name: b.nm,
            x: b.x,
          })),
        );
        this.budgetsSubject.next(budgets);

        // Update selected budget if it changed
        const selectedBudget = this.selectedBudgetSubject.value;
        if (selectedBudget) {
          const updatedBudget = budgets.find((b) => b.id === selectedBudget.id);
          if (updatedBudget !== selectedBudget) {
            this.selectedBudgetSubject.next(updatedBudget || null);
          }
        }
      },
      // (error) => {
      //   console.error('>>> Budgets subscription error:', error);
      //   this.budgetsSubject.next([]);
      // },
      (error) => {
        // Only ignore permission errors if user is actually logged out
        if (
          (error.code === 'permission-denied' ||
            error.message.includes('insufficient permissions')) &&
          !auth.currentUser
        ) {
          console.error('Budget subscription ended due to logout');
        } else {
          console.error('>>> Budgets subscription error:', error);
        }
        this.budgetsSubject.next(null);
      },
    );
  }

  /**
   * Saves a budget and optionally selects it
   */
  async saveBudget(
    budget: Budget,
    batch?: WriteBatch,
    select: boolean = false,
  ): Promise<void> {
    if (!this.userId) {
      throw new Error('User ID not set. Call setUserId first.');
    }

    // Always set the user ID
    budget.usr = this.userId;

    // Determine if this is a create or update operation
    const isNewBudget = !budget.id;

    if (isNewBudget) {
      // Create new budget
      budget.id = doc(this.getCollectionRef()).id;
      budget.sort = (this.budgetsSubject.value ?? []).length + 1;
      budget.x = false;
      removeUndefined(budget);
      await this.create(budget, batch);
    } else {
      // Update existing budget
      removeUndefined(budget);
      await this.update(budget, batch);
    }

    // Handle selection after save (only for non-batch operations)
    if (select) {
      if (batch) {
        throw new Error('Cannot select a budget set in a batch.');
      }
      await this.selectBudget(budget.id);
    }
  }

  async changeBudgetSort(budgetId: string, newPosition: number): Promise<void> {
    // Get budgets in current sort order
    const sortedBudgets = [...(this.budgetsSubject.value ?? [])].sort(
      (a, b) => a.sort - b.sort,
    );
    const draggedBudget = sortedBudgets.find((a) => a.id === budgetId);

    if (!draggedBudget) return;

    const oldPosition = sortedBudgets.findIndex((a) => a.id === budgetId);
    if (oldPosition === newPosition) return;

    // Remove budget from current position
    sortedBudgets.splice(oldPosition, 1);
    // Insert at new position
    sortedBudgets.splice(newPosition, 0, draggedBudget);

    const batch = writeBatch(this.firestore);
    const budgetsToUpdate: Budget[] = [];

    // Start with the first affected budget
    const startIndex = Math.min(oldPosition, newPosition);
    let currentSort =
      startIndex === 0 ? 1 : sortedBudgets[startIndex - 1].sort + 1;

    // Update sort values until we find a budget that already has the correct sort
    for (let i = startIndex; i < sortedBudgets.length; i++) {
      const budget = sortedBudgets[i];

      if (budget.sort === currentSort) {
        // Found a budget with the expected sort value,
        // remaining budgets will be correct
        break;
      }

      budget.sort = currentSort;
      budgetsToUpdate.push(budget);
      batch.set(this.getDocRef(budget.id), this.serialize(budget), {
        merge: true,
      });

      currentSort++;
    }

    // Only commit if there are changes
    if (budgetsToUpdate.length > 0) {
      try {
        await batch.commit();
      } catch (error) {
        console.error('Error updating budget sort order:', error);
        throw error;
      }
    }
  }

  /**
   * Selects a budget as current
   */
  async selectBudget(budgetId: string): Promise<void> {
    const budget = (this.budgetsSubject.value ?? []).find(
      (b) => b.id === budgetId,
    );
    if (budget) {
      this.selectedBudgetSubject.next(budget);
      if (this.onBudgetSelected) {
        await this.onBudgetSelected(budget);
      }
    } else {
      this.selectedBudgetSubject.next(null);
    }
  }

  /**
   * Gets the currently selected budget
   */
  getSelectedBudget(): Budget | null {
    return this.selectedBudgetSubject.value;
  }

  /**
   * Soft deletes a budget
   */
  async softDelete(budgetId: string): Promise<void> {
    if (!this.userId) {
      throw new Error('User ID not set. Call setUserId first.');
    }

    const budgetRef = doc(this.getCollectionRef(), budgetId);
    await setDoc(
      budgetRef,
      {
        x: true,
        ddt: new Date(),
      },
      { merge: true },
    );

    // Clear selection if this budget was selected
    if (this.selectedBudgetSubject.value?.id === budgetId) {
      this.selectedBudgetSubject.next(null);
    }
  }

  /**
   * Reorders budgets
   */
  async reorder(budgetId: string, newPosition: number): Promise<void> {
    if (!this.userId) {
      throw new Error('User ID not set. Call setUserId first.');
    }

    const budgets = [...(this.budgetsSubject.value ?? [])];
    const budget = budgets.find((b) => b.id === budgetId);

    if (budget) {
      const oldPosition = budgets.indexOf(budget);
      budgets.splice(oldPosition, 1);
      budgets.splice(newPosition, 0, budget);

      const batch = writeBatch(this.firestore);
      for (let i = 0; i < budgets.length; i++) {
        const b = budgets[i];
        if (b.sort !== i + 1) {
          b.sort = i + 1;
          batch.set(doc(this.getCollectionRef(), b.id), this.serialize(b), {
            merge: true,
          });
        }
      }
      await batch.commit();
    }
  }

  /**
   * Cleans up resources
   */
  dispose(): void {
    this.unsubscribeBudgets?.();
    this.budgetsSubject.complete();
    this.selectedBudgetSubject.complete();
  }
}
