/**
 * CategoryApiService - Handles all category-related API operations
 *
 * Responsibilities:
 * - Category CRUD operations
 * - Category hierarchy management
 * - Circular reference validation
 * - Optimistic updates with rollback
 */

import { ApiClient } from '../ApiClient';
import { ApiStateManager } from '../ApiStateManager';
import { EnhancedApiMutationService } from '../EnhancedApiMutationService';
import { v4 as uuidv4 } from 'uuid';
import {
  CategorySchema,
  UpdateCategorySchema,
} from '@my-eb-app/shared/schemas';
import type { Category } from '@my-eb-app/shared/types/budget-tracker';

/**
 * Helper function to rebuild category hierarchy from flat array
 */
function rebuildHierarchy(categories: Category[]): Category[] {
  const updated = categories.map((c) => ({ ...c, children: [] as Category[] }));
  updated.sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0));

  for (const cat of updated) {
    if (cat.par) {
      const parent = updated.find((c) => c.id === cat.par);
      if (parent) {
        parent.children!.push(cat);
      }
    }
  }

  return updated;
}

/**
 * Service for category API operations
 */
export class CategoryApiService {
  private static instance: CategoryApiService;

  private apiClient = ApiClient.getInstance();
  private stateManager = ApiStateManager.getInstance();
  private enhancedMutationService = new EnhancedApiMutationService();

  private constructor() {}

  static getInstance(): CategoryApiService {
    if (!CategoryApiService.instance) {
      CategoryApiService.instance = new CategoryApiService();
    }
    return CategoryApiService.instance;
  }

  async loadCategories(): Promise<void> {
    const budgetId = this.stateManager.budgetId;
    if (!budgetId) {
      this.stateManager.setCategories([]);
      return;
    }

    try {
      const response = await this.apiClient.request<{ categories: Category[] }>(
        'GET',
        `/api/budgets/${budgetId}/categories`,
      );

      if (this.stateManager.budgetId !== budgetId) {
        console.log('[CategoryApiService] Ignoring stale loadCategories response - budget changed');
        return;
      }

      const sortedCategories = response.categories.sort(
        (a, b) => (a.sort ?? 0) - (b.sort ?? 0),
      );
      this.stateManager.setCategories(sortedCategories);
    } catch (error) {
      if (this.stateManager.budgetId === budgetId) {
        console.error('Failed to load categories:', error);
        this.stateManager.setCategories([]);
      }
    }
  }

  async createCategory(category: Category): Promise<Category> {
    if (!this.stateManager.budgetId) throw new Error('No budget selected');

    const tempId = `temp-${uuidv4()}`;
    const optimisticCategory = {
      ...category,
      id: tempId,
      upd: new Date().toISOString(),
    };
    const currentCategories = this.stateManager.currentCategories ?? [];

    // Validate: No circular references when creating with a parent
    if (category.par) {
      const visited = new Set<string>();
      let currentId: string | null | undefined = category.par;
      while (currentId) {
        if (visited.has(currentId)) {
          throw new Error('Cannot set parent: circular reference detected in existing hierarchy.');
        }
        visited.add(currentId);
        const parent = currentCategories.find((c) => c.id === currentId);
        currentId = parent?.par;
      }
    }

    return this.enhancedMutationService.executeMutation(
      'category',
      `budget:${this.stateManager.budgetId}:category:${tempId}`,
      {
        operation: `create-category:${category.nm}`,

        validate: (value: Category) => {
          const result = CategorySchema.safeParse(value);
          if (!result.success) {
            console.error('[OPTIMISTIC:create-category] Validation failed:', result.error);
            return false;
          }
          return true;
        },

        optimisticUpdate: () => {
          console.log(`[OPTIMISTIC:create-category] Adding category with temp ID: ${tempId}`);
          const updated = rebuildHierarchy([
            ...currentCategories,
            { ...optimisticCategory, children: [] as Category[] },
          ]);
          this.stateManager.setCategories(updated);
          return optimisticCategory;
        },

        apiCall: async () => {
          console.log(`[API:create-category] Calling backend...`);
          const created = await this.apiClient.request<Category>(
            'POST',
            `/api/budgets/${this.stateManager.budgetId}/categories`,
            category,
          );
          console.log(`[API:create-category] Response:`, created.id);

          const currentCategories = this.stateManager.currentCategories!;
          const realCategoryExists = currentCategories.some((c) => c.id === created.id);

          if (realCategoryExists) {
            console.log(`[API:create-category] Real category already exists from SSE, removing temp: ${tempId}`);
            const updated = rebuildHierarchy(currentCategories.filter((c) => c.id !== tempId));
            this.stateManager.setCategories(updated);
          } else {
            console.log(`[API:create-category] Real category not yet in array, replacing temp with real`);
            const updated = rebuildHierarchy(
              currentCategories.map((c) =>
                c.id === tempId ? { ...created, children: [] as Category[] } : c,
              ),
            );
            this.stateManager.setCategories(updated);
          }

          return created;
        },

        rollback: () => {
          console.log(`[ROLLBACK:create-category] Removing temp category: ${tempId}`);
          this.stateManager.setCategories(currentCategories);
        },
      },
    );
  }

  async updateCategory(id: string, updates: Partial<Category>): Promise<void> {
    if (!this.stateManager.budgetId) throw new Error('No budget selected');

    const currentCategories = this.stateManager.currentCategories ?? [];
    const currentCategory = currentCategories.find((c) => c.id === id);
    const currentSelectedCategory = this.stateManager.currentSelectedCategory;

    if (!currentCategory) {
      console.error('[updateCategory] Category not found:', id);
      throw new Error('Category not found');
    }

    // Validate: Category with children cannot have a parent set
    if (updates.par !== undefined && updates.par !== null) {
      const hasChildren = currentCategories.some((c) => c.par === id);
      if (hasChildren) {
        throw new Error(
          'Cannot set parent on a category that has subcategories. Please move or delete subcategories first.',
        );
      }

      // Validate: No circular references
      const visited = new Set<string>();
      let currentId: string | null | undefined = updates.par;
      while (currentId) {
        if (currentId === id) {
          throw new Error('Cannot set parent: this would create a circular reference.');
        }
        if (visited.has(currentId)) {
          throw new Error('Cannot set parent: circular reference detected in existing hierarchy.');
        }
        visited.add(currentId);
        const parent = currentCategories.find((c) => c.id === currentId);
        currentId = parent?.par;
      }
    }

    await this.enhancedMutationService.executeMutation(
      'category',
      `budget:${this.stateManager.budgetId}:category:${id}`,
      {
        operation: `update-category:${id}`,

        validate: () => {
          const result = UpdateCategorySchema.safeParse(updates);
          if (!result.success) {
            console.error('[OPTIMISTIC:update-category] Validation failed:', result.error);
            return false;
          }
          return true;
        },

        optimisticUpdate: () => {
          console.log(`[OPTIMISTIC:update-category] Updating category ${id}`);
          const optimisticCategory = {
            ...currentCategory,
            ...updates,
            upd: new Date().toISOString(),
          };

          const updated = rebuildHierarchy(
            currentCategories.map((c) =>
              c.id === id ? { ...optimisticCategory, children: [] as Category[] } : c,
            ),
          );

          this.stateManager.setCategories(updated);

          if (currentSelectedCategory?.id === id) {
            const updatedCategory = updated.find((c) => c.id === id);
            this.stateManager.setSelectedCategory(updatedCategory || null);
          }

          return optimisticCategory;
        },

        apiCall: async () => {
          console.log(`[API:update-category] Calling backend for category ${id}`);
          await this.apiClient.request(
            'PUT',
            `/api/budgets/${this.stateManager.budgetId}/categories/${id}`,
            updates,
          );
          console.log(`[API:update-category] Success`);
        },

        rollback: () => {
          console.log(`[ROLLBACK:update-category] Rolling back category ${id}`);
          this.stateManager.setCategories(currentCategories);

          if (currentSelectedCategory?.id === id) {
            this.stateManager.setSelectedCategory(currentSelectedCategory);
          }
        },
      },
    );
  }

  async deleteCategory(id: string, replacementCategoryId?: string): Promise<void> {
    if (!this.stateManager.budgetId) throw new Error('No budget selected');

    const url = replacementCategoryId
      ? `/api/budgets/${this.stateManager.budgetId}/categories/${id}?replacementCategoryId=${replacementCategoryId}`
      : `/api/budgets/${this.stateManager.budgetId}/categories/${id}`;

    await this.apiClient.request('DELETE', url);

    const categories = this.stateManager.currentCategories;
    if (categories) {
      const updated = rebuildHierarchy(categories.filter((c) => c.id !== id));
      this.stateManager.setCategories(updated);
    }

    const currentSelectedCategory = this.stateManager.currentSelectedCategory;
    if (currentSelectedCategory?.id === id) {
      this.stateManager.setSelectedCategory(null);
    }
  }

  selectCategory(category: Category | null): void {
    this.stateManager.setSelectedCategory(category);
  }
}
