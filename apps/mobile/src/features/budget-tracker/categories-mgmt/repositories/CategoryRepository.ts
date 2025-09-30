/**
 * CategoryRepository interface defines operations for managing categories in the system.
 * Categories are used to organize budget items and support:
 * - Hierarchical organization (parent/child relationships)
 * - Types (income/expense)
 * - Custom icons and colors
 * - Sort order
 *
 * Key Features:
 * - Observable streams for categories and selection
 * - Parent/child relationship management
 * - Sort order within hierarchy levels
 * - Support for suggested/default categories
 *
 * @remarks
 * Path: users/{userId}/budgets/{budgetId}/categories/{categoryId}
 * Categories can have parent categories, creating a tree structure.
 * Selection state is managed through observable streams.
 */

import { Repository } from '@/core/repositories/Repository';
import { Category } from '@my-eb-app/shared/types/budget-tracker';
import { WriteBatch } from 'firebase/firestore';
import { Observable } from 'rxjs';

export interface CategoryRepository extends Repository<Category> {
  /**
   * Stream of all categories for the current budget
   */
  categories$: Observable<Category[] | null>;

  /**
   * Stream of the currently selected category
   */
  selectedCategory$: Observable<Category | null>;

  /**
   * Stream of the currently selected category's index
   */
  selectedCategoryIndex$: Observable<number>;

  setBudgetId(userId: string, budgetId: string | null): Promise<void>;

  /**
   * Loads categories for a specific budget into the observable stream
   */
  loadCategories(): Promise<void>;

  /**
   * Saves a category
   * @param category Category to save
   * @param batch Optional write batch for transactions
   * @param select Whether to select the category after saving
   */
  saveCategory(
    category: Category,
    batch?: WriteBatch,
    select?: boolean,
  ): Promise<void>;

  /**
   * Selects a category
   * @param categoryId Category ID to select
   */
  selectCategory(categoryId: string): void;

  /**
   * Makes a category a top-level category (removes parent)
   * @param categoryId Category ID
   */
  makeTopLevel(categoryId: string): Promise<void>;

  /**
   * Makes a category a child of another category
   * @param categoryId Category ID to make a child
   * @param parentId Parent category ID
   */
  makeSubcategory(categoryId: string, parentId: string): Promise<void>;

  /**
   * Reorders categories
   * @param categoryId Category ID to move
   * @param newPosition New position in the list
   */
  reorder(categoryId: string, newPosition: number): Promise<void>;

  /**
   * Gets child categories for a parent category
   * @param parentId Parent category ID
   */
  getChildren(parentId: string): Promise<Category[]>;

  /**
   * Gets the currently selected category
   */
  getSelectedCategory(): Category | null;

  /**
   * Gets the index of the currently selected category
   */
  getSelectedCategoryIndex(): number;

  /**
   * Updates multiple categories in a single batch operation
   * @param categories Categories to update
   */
  updateCategories(categories: Category[]): Promise<void>;

  /**
   * Releases resources
   */
  dispose(): void;
}
