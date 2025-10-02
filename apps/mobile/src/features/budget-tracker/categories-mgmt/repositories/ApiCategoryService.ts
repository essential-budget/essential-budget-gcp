/**
 * ApiCategoryService - API-based implementation of CategoryService
 *
 * Replaces FirestoreCategoryRepository with API calls to the backend.
 * Uses the unified ApiService for all HTTP operations and SSE subscriptions.
 */

import { CategoryService } from './CategoryService';
import { Category } from '@my-eb-app/shared/types/budget-tracker';
import { ApiService } from '@/services/api/ApiService';
import { Observable, firstValueFrom } from 'rxjs';

export class ApiCategoryService implements CategoryService {
  private apiService: ApiService;

  constructor() {
    this.apiService = ApiService.getInstance();
  }

  // ============= OBSERVABLES =============

  get categories$(): Observable<Category[] | null> {
    return this.apiService.categories$;
  }

  get selectedCategory$(): Observable<Category | null> {
    return this.apiService.selectedCategory$;
  }

  get selectedCategoryIndex$(): Observable<number> {
    return this.apiService.selectedCategoryIndex$;
  }

  // ============= INITIALIZATION =============

  async setBudgetId(userId: string, budgetId: string | null): Promise<void> {
    this.apiService.setUserId(userId);
    if (budgetId) {
      await this.loadCategories();
    }
  }

  async loadCategories(): Promise<void> {
    await this.apiService.loadCategories();
  }

  // ============= CRUD OPERATIONS =============

  async saveCategory(category: Category, batch?: any, select?: boolean): Promise<void> {
    if (!category.id) {
      // Create new category
      category.sort = category.sort ?? 0;
      const created = await this.apiService.createCategory(category);
      if (select) {
        const categories = await firstValueFrom(this.categories$);
        const index = categories?.findIndex((c) => c.id === created.id) ?? 0;
        this.apiService.selectCategory(created, index);
      }
    } else {
      // Update existing category
      await this.apiService.updateCategory(category.id, category);
      if (select) {
        const categories = await firstValueFrom(this.categories$);
        const updated = categories?.find((c) => c.id === category.id) || category;
        const index = categories?.findIndex((c) => c.id === category.id) ?? 0;
        this.apiService.selectCategory(updated, index);
      }
    }
  }

  selectCategory(categoryId: string): void {
    firstValueFrom(this.categories$).then((categories) => {
      const category = categories?.find((c) => c.id === categoryId) || null;
      const index = categories?.findIndex((c) => c.id === categoryId) ?? 0;
      this.apiService.selectCategory(category, index);
    });
  }

  async makeTopLevel(categoryId: string): Promise<void> {
    await this.apiService.updateCategory(categoryId, { par: undefined });
  }

  async makeSubcategory(categoryId: string, parentId: string): Promise<void> {
    await this.apiService.updateCategory(categoryId, { par: parentId });
  }

  async reorder(categoryId: string, newPosition: number): Promise<void> {
    // Get categories in current sort order
    const allCategories = await firstValueFrom(this.categories$);
    if (!allCategories) return;

    const sortedCategories = [...allCategories].sort((a, b) => (a.sort || 0) - (b.sort || 0));
    const draggedCategory = sortedCategories.find((c) => c.id === categoryId);

    if (!draggedCategory) return;

    const oldPosition = sortedCategories.findIndex((c) => c.id === categoryId);
    if (oldPosition === newPosition) return;

    // Remove category from current position
    sortedCategories.splice(oldPosition, 1);
    // Insert at new position
    sortedCategories.splice(newPosition, 0, draggedCategory);

    // Determine which categories need sort updates
    const categoriesToUpdate: Array<{ id: string; sort: number }> = [];

    // Start with the first affected category
    const startIndex = Math.min(oldPosition, newPosition);
    let currentSort =
      startIndex === 0 ? 1 : (sortedCategories[startIndex - 1].sort || 0) + 1;

    // Update sort values until we find a category that already has the correct sort
    for (let i = startIndex; i < sortedCategories.length; i++) {
      const category = sortedCategories[i];

      if (category.sort === currentSort) {
        // Found a category with the expected sort value, we can stop here
        break;
      }

      // This category needs to be updated
      categoriesToUpdate.push({ id: category.id, sort: currentSort });
      currentSort++;
    }

    // Update all affected categories in parallel
    await Promise.all(
      categoriesToUpdate.map((update) =>
        this.apiService.updateCategory(update.id, { sort: update.sort })
      )
    );
  }

  async getChildren(parentId: string): Promise<Category[]> {
    const categories = await firstValueFrom(this.categories$);
    return categories?.filter((c) => c.par === parentId) || [];
  }

  getSelectedCategory(): Category | null {
    let current: Category | null = null;
    this.apiService.selectedCategory$
      .subscribe((c) => (current = c))
      .unsubscribe();
    return current;
  }

  getSelectedCategoryIndex(): number {
    let current = 0;
    this.apiService.selectedCategoryIndex$
      .subscribe((i) => (current = i))
      .unsubscribe();
    return current;
  }

  async updateCategories(categories: Category[]): Promise<void> {
    // Update categories one by one (backend could optimize with bulk endpoint)
    for (const category of categories) {
      if (category.id) {
        // Extract only the update fields (exclude id, bgt, and other read-only fields)
        const { id, bgt, ...updates } = category;
        await this.apiService.updateCategory(id, updates);
      }
    }
  }

  // ============= REPOSITORY INTERFACE METHODS =============

  generateId(): string {
    const timestamp = Date.now().toString(36);
    const randomStr = Math.random().toString(36).substring(2, 9);
    return `${timestamp}_${randomStr}`;
  }

  async getAll(): Promise<Category[]> {
    await this.loadCategories();
    const categories = await firstValueFrom(this.categories$);
    return categories || [];
  }

  async getById(id: string): Promise<Category | null> {
    const categories = await this.getAll();
    return categories.find((c) => c.id === id) || null;
  }

  async create(item: Category, batch?: any): Promise<void> {
    await this.apiService.createCategory(item);
  }

  async update(item: Partial<Category> & { id: string }, batch?: any): Promise<void> {
    await this.apiService.updateCategory(item.id, item);
  }

  async delete(id: string, batch?: any): Promise<void> {
    await this.apiService.deleteCategory(id);
  }

  // ============= CLEANUP =============

  dispose(): void {
    // ApiService is a singleton, don't dispose it here
  }
}