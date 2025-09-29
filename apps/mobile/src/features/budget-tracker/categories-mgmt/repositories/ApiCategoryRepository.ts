/**
 * API implementation of CategoryRepository.
 * Manages categories through REST API calls with the following features:
 * - Real-time updates via SSE (Server-Sent Events)
 * - Observable streams for categories and selection
 * - Hierarchical organization (parent/child relationships)
 * - Types (income/expense)
 * - Sort order management
 * - Batch operations support
 *
 * @remarks
 * Replaces Firestore implementation with API calls
 * Maintains same interface for seamless migration
 */

import { CategoryRepository } from './CategoryRepository';
import { Category } from '@/features/budget-tracker/types';
import { BehaviorSubject, Observable, Subscription } from 'rxjs';
import { apiClient } from '@/core/services/ApiClient';
import { sseManager, ChangeEvent } from '@/core/services/SSEManager';
import { removeUndefined } from '@/core/utils/ObjectUtils';

export class ApiCategoryRepository implements CategoryRepository {
  private userId?: string;
  private budgetId?: string;
  private categoriesSubject = new BehaviorSubject<Category[] | null>(null);
  private selectedCategorySubject = new BehaviorSubject<Category | null>(null);
  private selectedCategoryIndexSubject = new BehaviorSubject<number>(-1);
  private sseSubscription?: Subscription;
  private categoriesCache: Map<string, Category> = new Map();

  public readonly categories$ = this.categoriesSubject.asObservable();
  public readonly selectedCategory$ = this.selectedCategorySubject.asObservable();
  public readonly selectedCategoryIndex$ = this.selectedCategoryIndexSubject.asObservable();

  constructor() {}

  /**
   * Initialize repository state
   */
  private initialize(): void {
    this.categoriesSubject.next(null);
    this.selectedCategorySubject.next(null);
    this.selectedCategoryIndexSubject.next(-1);
    this.categoriesCache.clear();
  }

  /**
   * Set budget context and load categories
   */
  async setBudgetId(userId: string, budgetId: string | null): Promise<void> {
    this.initialize();
    this.userId = userId;
    this.budgetId = budgetId || undefined;

    if (budgetId) {
      await this.loadCategories().catch(console.error);
      this.subscribeToChanges();
    } else {
      this.unsubscribeFromChanges();
    }
  }

  /**
   * Load categories from API
   */
  async loadCategories(): Promise<void> {
    if (!this.userId || !this.budgetId) {
      throw new Error('User ID and Budget ID must be set');
    }

    console.log(`[ApiCategoryRepository] Loading categories for budget ${this.budgetId}`);

    const response = await apiClient.get<Category[]>(`/api/budgets/${this.budgetId}/categories`);

    if (response.error) {
      console.error('[ApiCategoryRepository] Failed to load categories:', response.error);
      throw new Error(response.error);
    }

    if (response.data) {
      // Sort categories by sort order within each hierarchy level
      const sortedCategories = this.sortCategoriesHierarchically(response.data);

      // Update cache
      this.categoriesCache.clear();
      sortedCategories.forEach(category => {
        this.categoriesCache.set(category.id, category);
      });

      // Update observable
      this.categoriesSubject.next(sortedCategories);

      console.log(`[ApiCategoryRepository] Loaded ${sortedCategories.length} categories`);
    }
  }

  /**
   * Sort categories hierarchically (parents first, then children by sort order)
   */
  private sortCategoriesHierarchically(categories: Category[]): Category[] {
    const sorted: Category[] = [];
    const categoryMap = new Map<string, Category>();

    // Build map for quick lookup
    categories.forEach(cat => categoryMap.set(cat.id, cat));

    // Helper to add category and its children recursively
    const addCategoryWithChildren = (category: Category) => {
      sorted.push(category);

      // Find and add children
      const children = categories
        .filter(c => c.p === category.id)
        .sort((a, b) => (a.s || 0) - (b.s || 0));

      children.forEach(child => addCategoryWithChildren(child));
    };

    // Start with top-level categories (no parent)
    const topLevel = categories
      .filter(c => !c.p)
      .sort((a, b) => (a.s || 0) - (b.s || 0));

    topLevel.forEach(cat => addCategoryWithChildren(cat));

    return sorted;
  }

  /**
   * Subscribe to SSE changes for real-time updates
   */
  private subscribeToChanges(): void {
    if (!this.budgetId) return;

    // Unsubscribe from previous subscription if any
    this.unsubscribeFromChanges();

    const budgetId = this.budgetId;

    // Subscribe to category change events for this budget
    this.sseSubscription = sseManager.getChangeEvents('category').subscribe(
      (event: ChangeEvent) => {
        if (event.budgetId === budgetId) {
          this.handleChangeEvent(event);
        }
      }
    );
  }

  /**
   * Unsubscribe from SSE changes
   */
  private unsubscribeFromChanges(): void {
    if (this.sseSubscription) {
      this.sseSubscription.unsubscribe();
      this.sseSubscription = undefined;
    }
  }

  /**
   * Handle change event from SSE
   */
  private async handleChangeEvent(event: ChangeEvent): Promise<void> {
    console.log('[ApiCategoryRepository] Handling change event:', event);

    switch (event.operation) {
      case 'create':
      case 'update':
      case 'delete':
      case 'reorder':
        // For any category change, reload all categories to maintain hierarchy
        await this.loadCategories();
        break;
    }
  }

  /**
   * Get all categories (snapshot)
   */
  async getAll(): Promise<Category[]> {
    if (!this.budgetId) {
      return [];
    }

    const response = await apiClient.get<Category[]>(`/api/budgets/${this.budgetId}/categories`);

    if (response.error) {
      console.error('[ApiCategoryRepository] Failed to get all categories:', response.error);
      return [];
    }

    return response.data || [];
  }

  /**
   * Get a category by ID
   */
  async getById(id: string): Promise<Category | null> {
    if (!this.budgetId) {
      return null;
    }

    // Check cache first
    if (this.categoriesCache.has(id)) {
      return this.categoriesCache.get(id) || null;
    }

    // Fetch from API
    const response = await apiClient.get<Category>(`/api/budgets/${this.budgetId}/categories/${id}`);

    if (response.error) {
      console.error(`[ApiCategoryRepository] Failed to get category ${id}:`, response.error);
      return null;
    }

    if (response.data) {
      this.categoriesCache.set(id, response.data);
    }

    return response.data || null;
  }

  /**
   * Create a new category
   */
  async create(category: Category): Promise<Category> {
    if (!this.budgetId) {
      throw new Error('Budget ID not set');
    }

    const cleanCategory = removeUndefined(category);
    const response = await apiClient.post<Category>(
      `/api/budgets/${this.budgetId}/categories`,
      cleanCategory
    );

    if (response.error) {
      console.error('[ApiCategoryRepository] Failed to create category:', response.error);
      throw new Error(response.error);
    }

    if (!response.data) {
      throw new Error('No data returned from category creation');
    }

    // Reload all categories to maintain hierarchy
    await this.loadCategories();

    return response.data;
  }

  /**
   * Update an existing category
   */
  async update(id: string, data: Partial<Category>): Promise<void> {
    if (!this.budgetId) {
      throw new Error('Budget ID not set');
    }

    const cleanData = removeUndefined(data);
    const response = await apiClient.put(
      `/api/budgets/${this.budgetId}/categories/${id}`,
      cleanData
    );

    if (response.error) {
      console.error(`[ApiCategoryRepository] Failed to update category ${id}:`, response.error);
      throw new Error(response.error);
    }

    // Reload all categories to maintain hierarchy
    await this.loadCategories();

    // Update selected category if it's the one that changed
    if (this.selectedCategorySubject.value?.id === id) {
      const updatedCategory = this.categoriesCache.get(id);
      if (updatedCategory) {
        this.selectedCategorySubject.next(updatedCategory);
      }
    }
  }

  /**
   * Delete a category
   */
  async delete(id: string): Promise<void> {
    if (!this.budgetId) {
      throw new Error('Budget ID not set');
    }

    const response = await apiClient.delete(
      `/api/budgets/${this.budgetId}/categories/${id}`
    );

    if (response.error) {
      console.error(`[ApiCategoryRepository] Failed to delete category ${id}:`, response.error);
      throw new Error(response.error);
    }

    // Reload all categories to maintain hierarchy
    await this.loadCategories();

    // Clear selection if deleted
    if (this.selectedCategorySubject.value?.id === id) {
      this.selectedCategorySubject.next(null);
      this.selectedCategoryIndexSubject.next(-1);
    }
  }

  /**
   * Save a category (create or update)
   */
  async saveCategory(
    category: Category,
    batch?: any, // Keep parameter for interface compatibility but ignore it
    select: boolean = false
  ): Promise<void> {
    // batch parameter is ignored in API implementation

    if (category.id) {
      await this.update(category.id, category);
    } else {
      const newCategory = await this.create(category);
      category.id = newCategory.id;
    }

    if (select) {
      this.selectCategory(category.id);
    }
  }

  /**
   * Select a category
   */
  selectCategory(categoryId: string): void {
    const categories = this.categoriesSubject.value || [];
    const index = categories.findIndex(c => c.id === categoryId);

    if (index !== -1) {
      this.selectedCategorySubject.next(categories[index]);
      this.selectedCategoryIndexSubject.next(index);
    } else {
      this.selectedCategorySubject.next(null);
      this.selectedCategoryIndexSubject.next(-1);
    }
  }

  /**
   * Make a category a top-level category (remove parent)
   */
  async makeTopLevel(categoryId: string): Promise<void> {
    await this.update(categoryId, { p: undefined });
  }

  /**
   * Make a category a child of another category
   */
  async makeSubcategory(categoryId: string, parentId: string): Promise<void> {
    await this.update(categoryId, { p: parentId });
  }

  /**
   * Reorder categories
   */
  async reorder(categoryId: string, newPosition: number): Promise<void> {
    await this.update(categoryId, { s: newPosition });
  }

  /**
   * Get child categories for a parent
   */
  async getChildren(parentId: string): Promise<Category[]> {
    const categories = this.categoriesSubject.value || [];
    return categories
      .filter(c => c.p === parentId)
      .sort((a, b) => (a.s || 0) - (b.s || 0));
  }

  /**
   * Get the currently selected category
   */
  getSelectedCategory(): Category | null {
    return this.selectedCategorySubject.value;
  }

  /**
   * Get the index of the currently selected category
   */
  getSelectedCategoryIndex(): number {
    return this.selectedCategoryIndexSubject.value;
  }

  /**
   * Update multiple categories in a batch
   */
  async updateCategories(categories: Category[]): Promise<void> {
    if (!this.budgetId) {
      throw new Error('Budget ID not set');
    }

    // Execute updates in parallel
    const updates = categories.map(category =>
      this.update(category.id, category)
    );

    await Promise.all(updates);

    // Reload to ensure consistency
    await this.loadCategories();
  }

  /**
   * Dispose of resources
   */
  dispose(): void {
    this.unsubscribeFromChanges();
    this.categoriesSubject.complete();
    this.selectedCategorySubject.complete();
    this.selectedCategoryIndexSubject.complete();
    this.categoriesCache.clear();
  }
}