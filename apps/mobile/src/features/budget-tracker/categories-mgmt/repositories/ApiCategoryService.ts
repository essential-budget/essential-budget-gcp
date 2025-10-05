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

    // Convert sort to numbers (defensive - backend should return numbers but handle cached string data)
    const sortedCategories = [...allCategories]
      .map(cat => ({
        ...cat,
        sort: typeof cat.sort === 'string' ? Number(cat.sort) : (cat.sort ?? 100),
      }))
      .sort((a, b) => a.sort - b.sort);
    const draggedCategory = sortedCategories.find((c) => c.id === categoryId);

    if (!draggedCategory) return;

    const oldPosition = sortedCategories.findIndex((c) => c.id === categoryId);
    if (oldPosition === newPosition) return;

    // Remove category from current position to get the correct neighbors
    sortedCategories.splice(oldPosition, 1);

    // Calculate new sort value based on neighbors at new position
    let newSort: number;

    if (newPosition === 0) {
      // Moving to first position
      newSort = (sortedCategories[0]?.sort ?? 100) / 2;
    } else if (newPosition >= sortedCategories.length) {
      // Moving to last position
      newSort = (sortedCategories[sortedCategories.length - 1]?.sort ?? 100) + 1;
    } else {
      // Moving between two items
      const prevCategory = sortedCategories[newPosition - 1];
      const nextCategory = sortedCategories[newPosition];
      newSort = ((prevCategory?.sort ?? 100) + (nextCategory?.sort ?? 100)) / 2;
    }

    // Update only the dragged category
    await this.apiService.updateCategory(categoryId, { sort: newSort });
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