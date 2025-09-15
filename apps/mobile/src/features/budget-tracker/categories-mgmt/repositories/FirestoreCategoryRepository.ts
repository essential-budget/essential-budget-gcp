/**
 * Firestore implementation of CategoryRepository.
 * Manages categories in Firestore with the following features:
 * - Path: users/{userId}/budgets/{budgetId}/categories/{categoryId}
 * - Real-time updates via snapshot listeners
 * - Hierarchical category management
 * - Sort order handling
 * - Selection state management
 * - Batch operation support
 *
 * @remarks
 * Uses Firestore collection queries with:
 * - Sort by sort field for consistent ordering
 * - Hierarchical data structure using parent field
 * - Timestamp handling using DateUtils for server timestamps
 */

import { FirestoreRepository } from '@/core/repositories/FirestoreRepository';
import { CategoryRepository } from './CategoryRepository';
import { Category } from '@/features/budget-tracker/types';
import {
  Firestore,
  WriteBatch,
  doc,
  query,
  onSnapshot,
  orderBy,
  writeBatch,
} from 'firebase/firestore';
import { BehaviorSubject } from 'rxjs';
import { removeUndefined } from '@/core/utils/ObjectUtils';

export class FirestoreCategoryRepository
  extends FirestoreRepository<Category>
  implements CategoryRepository
{
  private userId?: string;
  private budgetId?: string;
  private categoriesSubject = new BehaviorSubject<Category[] | null>(null);
  private selectedCategorySubject = new BehaviorSubject<Category | null>(null);
  private selectedCategoryIndexSubject = new BehaviorSubject<number>(-1);
  private unsubscribeCategories?: () => void;

  public readonly categories$ = this.categoriesSubject.asObservable();
  public readonly selectedCategory$ =
    this.selectedCategorySubject.asObservable();
  public readonly selectedCategoryIndex$ =
    this.selectedCategoryIndexSubject.asObservable();

  constructor(protected readonly firestore: Firestore) {
    super(firestore);
  }

  private initialize(): void {
    this.userId = '';
    this.budgetId = '';
    this.categoriesSubject.next(null);
    this.selectedCategorySubject.next(null);
    this.selectedCategoryIndexSubject.next(-1);
  }

  protected getCollectionPath(): string {
    if (!this.userId) {
      throw new Error('User ID not set.');
    }
    if (!this.budgetId) {
      throw new Error('Budget ID not set.');
    }
    return `users/${this.userId}/budgets/${this.budgetId}/categories`;
  }

  async setBudgetId(userId: string, budgetId: string | null): Promise<void> {
    this.initialize();
    this.userId = userId;
    if (budgetId) {
      this.budgetId = budgetId;
      await this.loadCategories().catch(console.error);
    }
  }

  /**
   * Loads and subscribes to categories for a budget
   */
  async loadCategories(): Promise<void> {
    if (!this.budgetId) {
      throw new Error('Budget ID not set. Call setBudgetId first.');
    }

    this.unsubscribeCategories?.();

    const categoriesQuery = query(this.getCollectionRef(), orderBy('sort'));

    this.unsubscribeCategories = onSnapshot(
      categoriesQuery,
      (snapshot) => {
        const categories = snapshot.docs
          .map((doc) => this.deserializeDoc(doc))
          .filter((category): category is Category => category !== null);

        // Set children references
        for (const category of categories) {
          category.children = categories.filter((c) => c.par === category.id);
        }

        this.categoriesSubject.next(categories);

        // Update selected category if it changed
        const selectedCategory = this.selectedCategorySubject.value;
        if (selectedCategory) {
          const updatedCategory = categories.find(
            (c) => c.id === selectedCategory.id,
          );
          if (updatedCategory !== selectedCategory) {
            this.selectedCategorySubject.next(updatedCategory || null);
            this.selectedCategoryIndexSubject.next(
              updatedCategory ? categories.indexOf(updatedCategory) : -1,
            );
          }
        }
      },
      (error) => {
        console.error('Categories subscription error:', error);
        this.categoriesSubject.next([]);
      },
    );
  }

  /**
   * Saves a category
   */
  async saveCategory(
    category: Category,
    batch?: WriteBatch,
    select: boolean = false,
  ): Promise<void> {
    if (!this.budgetId) {
      throw new Error('Budget ID not set. Call setBudgetId first.');
    }

    if (!category.id) {
      category.bgt = this.budgetId;
      category.sort = (this.categoriesSubject.value ?? []).length + 1;
      removeUndefined(category);
      await this.create(category, batch);
    } else {
      removeUndefined(category);
      await this.update(category, batch);
    }

    if (select) {
      if (batch) {
        throw new Error('Cannot select a category set in a batch.');
      }
      await this.selectCategory(category.id);
    }
  }

  /**
   * Selects a category
   */
  selectCategory(categoryId: string): void {
    const categories = this.categoriesSubject.value ?? [];
    const category = categories.find((c) => c.id === categoryId);

    if (category) {
      this.selectedCategorySubject.next(category);
      this.selectedCategoryIndexSubject.next(categories.indexOf(category));
    } else {
      this.selectedCategorySubject.next(null);
      this.selectedCategoryIndexSubject.next(-1);
    }
  }

  /**
   * Makes a category a top-level category
   */
  async makeTopLevel(categoryId: string): Promise<void> {
    const category = await this.getById(categoryId);
    if (!category) return;

    delete category.par;
    await this.saveCategory(category);
  }

  /**
   * Makes a category a child of another category
   */
  async makeSubcategory(categoryId: string, parentId: string): Promise<void> {
    const category = await this.getById(categoryId);
    if (!category) return;

    category.par = parentId;
    await this.saveCategory(category);
  }

  /**
   * Reorders categories
   */
  async reorder(categoryId: string, newPosition: number): Promise<void> {
    const categories = [...(this.categoriesSubject.value ?? [])];
    const category = categories.find((c) => c.id === categoryId);

    if (category) {
      const oldPosition = categories.indexOf(category);
      categories.splice(oldPosition, 1);
      categories.splice(newPosition, 0, category);

      const batch = writeBatch(this.firestore);
      for (let i = 0; i < categories.length; i++) {
        const cat = categories[i];
        if (cat.sort !== i + 1) {
          cat.sort = i + 1;
          batch.set(doc(this.getCollectionRef(), cat.id), this.serialize(cat), {
            merge: true,
          });
        }
      }
      await batch.commit();
    }
  }

  /**
   * Gets child categories
   */
  async getChildren(parentId: string): Promise<Category[]> {
    const categories = this.categoriesSubject.value ?? [];
    return categories.filter((c) => c.par === parentId);
  }

  /**
   * Gets the currently selected category
   */
  getSelectedCategory(): Category | null {
    return this.selectedCategorySubject.value;
  }

  /**
   * Gets the index of the currently selected category
   */
  getSelectedCategoryIndex(): number {
    return this.selectedCategoryIndexSubject.value;
  }

  /**
   * Updates multiple categories in a batch operation
   * @param categories Array of categories to update
   */
  async updateCategories(categories: Category[]): Promise<void> {
    if (!this.budgetId) {
      throw new Error('Budget ID not set. Call setBudgetId first.');
    }

    if (categories.length === 0) {
      return;
    }

    // Optimistically update the local state immediately
    const currentCategories = this.categoriesSubject.value || [];
    const updatedCategories = currentCategories.map(cat => {
      const updated = categories.find(c => c.id === cat.id);
      if (updated) {
        // Preserve children references while updating other properties
        return { ...updated, children: cat.children };
      }
      return cat;
    });
    
    // Re-establish children references based on updated parent relationships
    for (const category of updatedCategories) {
      category.children = updatedCategories.filter((c) => c.par === category.id);
    }
    
    // Immediately update the BehaviorSubject for optimistic UI update
    this.categoriesSubject.next(updatedCategories);
    
    // Update selected category if it was affected
    const selectedCategory = this.selectedCategorySubject.value;
    if (selectedCategory) {
      const updatedSelected = updatedCategories.find(c => c.id === selectedCategory.id);
      if (updatedSelected && updatedSelected !== selectedCategory) {
        this.selectedCategorySubject.next(updatedSelected);
        this.selectedCategoryIndexSubject.next(
          updatedCategories.indexOf(updatedSelected)
        );
      }
    }

    const batch = writeBatch(this.firestore);

    // Update all categories in the batch
    for (const category of categories) {
      const docRef = this.getDocRef(category.id);
      batch.set(docRef, this.serialize(category), { merge: true });
    }

    // Commit all updates
    await batch.commit();

    // The snapshot listener will handle the eventual consistency
    // No need to call loadCategories() here
  }

  /**
   * Releases resources
   */
  dispose(): void {
    this.unsubscribeCategories?.();
    this.categoriesSubject.complete();
    this.selectedCategorySubject.complete();
    this.selectedCategoryIndexSubject.complete();
  }
}
