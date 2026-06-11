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
import { EntityStateStore } from '../EntityStateStore';
import { MutationPipeline } from '@eb-app/sse-client';
import { v4 as uuidv4 } from 'uuid';
import {
  CategorySchema,
  UpdateCategorySchema,
} from '@my-eb-app/shared/schemas';
import type { Category } from '@my-eb-app/shared/types/budget-tracker';
import type { ApiCallOptions } from '@/core/hooks/useApiRequest';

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
  private stateManager = EntityStateStore.getInstance();
  private mutationPipeline = new MutationPipeline();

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

  async createCategory(
    category: Category,
    opts?: ApiCallOptions,
  ): Promise<Category> {
    if (!this.stateManager.budgetId) throw new Error('No budget selected');

    const tempId = opts?.correlationId
      ? `temp-${opts.correlationId}`
      : `temp-${uuidv4()}`;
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
          throw new Error(
            'Cannot set parent: circular reference detected in existing hierarchy.',
          );
        }
        visited.add(currentId);
        const parent = currentCategories.find((c) => c.id === currentId);
        currentId = parent?.par;
      }
    }

    // Register for SSE confirmation if optimistic update requested
    // This prevents SSE events from adding duplicates while optimistic update is pending
    // Rollback is a no-op because executeMutation handles error rollback
    if (opts?.optimistic && opts.correlationId) {
      this.stateManager.trackOptimistic(opts.correlationId, {
        entityType: 'category',
        operation: 'create',
        tempId,
        rollback: () => {},
      });
    }

    try {
      const created = await this.mutationPipeline.executeMutation(
        'category',
        `budget:${this.stateManager.budgetId}:category:${tempId}`,
        {
          operation: `create-category:${category.nm}`,

          validate: (value: Category) => {
            const result = CategorySchema.safeParse(value);
            if (!result.success) {
              console.error(
                '[OPTIMISTIC:create-category] Validation failed:',
                result.error,
              );
              return false;
            }
            return true;
          },

          optimisticUpdate: () => {
            const updated = rebuildHierarchy([
              ...currentCategories,
              { ...optimisticCategory, children: [] as Category[] },
            ]);
            this.stateManager.setCategories(updated);
            return optimisticCategory;
          },

          apiCall: async () => {
            const created = await this.apiClient.request<Category>(
              'POST',
              `/api/budgets/${this.stateManager.budgetId}/categories`,
              category,
              { correlationId: opts?.correlationId },
            );

            const currentCategories = this.stateManager.currentCategories!;
            const realCategoryExists = currentCategories.some(
              (c) => c.id === created.id,
            );

            if (realCategoryExists) {
              const updated = rebuildHierarchy(
                currentCategories.filter((c) => c.id !== tempId),
              );
              this.stateManager.setCategories(updated);
            } else {
              const updated = rebuildHierarchy(
                currentCategories.map((c) =>
                  c.id === tempId
                    ? { ...created, children: [] as Category[] }
                    : c,
                ),
              );
              this.stateManager.setCategories(updated);
            }

            return created;
          },

          rollback: () => {
            this.stateManager.setCategories(currentCategories);
          },
        },
      );

      // HTTP-response fallback: the apiCall above already swapped the temp
      // category for the real one in state, but the pending optimistic entry
      // would otherwise linger until the SSE event arrives (or forever if SSE
      // is down). Confirm it here; SSE-first remains the fast path and the
      // second confirm is a no-op because the entry is deleted on first use.
      if (
        opts?.correlationId &&
        this.stateManager.hasPendingOptimistic(opts.correlationId)
      ) {
        this.stateManager.confirmOptimistic(opts.correlationId, created);
      }

      return created;
    } catch (error) {
      if (opts?.correlationId) {
        this.stateManager.rollbackOptimistic(opts.correlationId);
      }
      throw error;
    }
  }

  async updateCategory(
    id: string,
    updates: Partial<Category>,
    opts?: ApiCallOptions,
  ): Promise<void> {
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
          throw new Error(
            'Cannot set parent: this would create a circular reference.',
          );
        }
        if (visited.has(currentId)) {
          throw new Error(
            'Cannot set parent: circular reference detected in existing hierarchy.',
          );
        }
        visited.add(currentId);
        const parent = currentCategories.find((c) => c.id === currentId);
        currentId = parent?.par;
      }
    }

    await this.mutationPipeline.executeMutation(
      'category',
      `budget:${this.stateManager.budgetId}:category:${id}`,
      {
        operation: `update-category:${id}`,

        validate: () => {
          const result = UpdateCategorySchema.safeParse(updates);
          if (!result.success) {
            console.error(
              '[OPTIMISTIC:update-category] Validation failed:',
              result.error,
            );
            return false;
          }
          return true;
        },

        optimisticUpdate: () => {
          const optimisticCategory = {
            ...currentCategory,
            ...updates,
            upd: new Date().toISOString(),
          };

          const updated = rebuildHierarchy(
            currentCategories.map((c) =>
              c.id === id
                ? { ...optimisticCategory, children: [] as Category[] }
                : c,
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
          await this.apiClient.request(
            'PUT',
            `/api/budgets/${this.stateManager.budgetId}/categories/${id}`,
            updates,
            { correlationId: opts?.correlationId },
          );
        },

        rollback: () => {
          this.stateManager.setCategories(currentCategories);

          if (currentSelectedCategory?.id === id) {
            this.stateManager.setSelectedCategory(currentSelectedCategory);
          }
        },
      },
    );
  }

  async deleteCategory(
    id: string,
    replacementCategoryId?: string,
    opts?: ApiCallOptions,
  ): Promise<void> {
    if (!this.stateManager.budgetId) throw new Error('No budget selected');

    const currentCategories = this.stateManager.currentCategories ?? [];
    const deletedCategory = currentCategories.find((c) => c.id === id);
    const currentSelectedCategory = this.stateManager.currentSelectedCategory;
    const currentItems = this.stateManager.currentItems ?? [];

    // Apply optimistic update if enabled
    if (opts?.optimistic && opts?.correlationId) {
      // Optimistic update: update items FIRST, then remove category
      // This prevents ItemEventCalculator crashes from items referencing deleted category
      if (replacementCategoryId) {
        const updatedItems = currentItems.map((item) =>
          item.cat === id ? { ...item, cat: replacementCategoryId } : item,
        );
        this.stateManager.setItems(updatedItems);
      }

      // Remove category from state
      const updated = rebuildHierarchy(
        currentCategories.filter((c) => c.id !== id),
      );
      this.stateManager.setCategories(updated);

      // Clear selected category if it was the deleted one
      if (currentSelectedCategory?.id === id) {
        this.stateManager.setSelectedCategory(null);
      }

      // Register for SSE confirmation
      this.stateManager.trackOptimistic(opts.correlationId, {
        entityType: 'category',
        operation: 'delete',
        entityId: id,
        previousState: deletedCategory,
        rollback: () => {
          // Restore categories
          this.stateManager.setCategories(currentCategories);
          // Restore items if they were modified
          if (replacementCategoryId) {
            this.stateManager.setItems(currentItems);
          }
          // Restore selected category
          if (currentSelectedCategory?.id === id) {
            this.stateManager.setSelectedCategory(currentSelectedCategory);
          }
        },
      });
    }

    const url = replacementCategoryId
      ? `/api/budgets/${this.stateManager.budgetId}/categories/${id}?replacementCategoryId=${replacementCategoryId}`
      : `/api/budgets/${this.stateManager.budgetId}/categories/${id}`;

    await this.apiClient.request('DELETE', url, undefined, {
      correlationId: opts?.correlationId,
    });

    // If not using optimistic updates, update state after API success
    if (!opts?.optimistic) {
      // Update items if replacement category was specified
      if (replacementCategoryId) {
        const items = this.stateManager.currentItems;
        if (items) {
          const updatedItems = items.map((item) =>
            item.cat === id ? { ...item, cat: replacementCategoryId } : item,
          );
          this.stateManager.setItems(updatedItems);
        }
      }

      // Remove category from state
      const categories = this.stateManager.currentCategories;
      if (categories) {
        const updated = rebuildHierarchy(categories.filter((c) => c.id !== id));
        this.stateManager.setCategories(updated);
      }

      // Clear selected category if it was the deleted one
      if (this.stateManager.currentSelectedCategory?.id === id) {
        this.stateManager.setSelectedCategory(null);
      }
    }
  }

  selectCategory(category: Category | null): void {
    this.stateManager.setSelectedCategory(category);
  }
}
