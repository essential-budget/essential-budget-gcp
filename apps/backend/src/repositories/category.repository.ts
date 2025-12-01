import { sql } from '../db/config';
import { BaseRepository, RepositoryOptions } from './base.repository';
import { Category } from '@my-eb-app/shared/types/budget-tracker';
import { createCategoryEvent } from '../types/events';
import type { CategoryRow } from '../db/types.generated';

/**
 * CategoryRepository - Backend repository for category operations
 * Returns data in exact frontend format with hierarchical structure
 */
export class CategoryRepository extends BaseRepository<Category> {
  constructor(options?: RepositoryOptions) {
    super(options);
  }
  /**
   * Get all categories for a budget with hierarchy
   * Returns data in exact frontend format with children populated
   */
  async findByBudgetId(budgetId: string): Promise<Category[]> {
    const result = await this.sqlClient<CategoryRow[]>`
      SELECT
        id,
        budget_id,
        parent_id,
        type,
        name,
        description,
        icon_name,
        foreground_color,
        background_color,
        sort_order,
        updated_at
      FROM categories
      WHERE budget_id = ${budgetId}
      ORDER BY sort_order, name
    `;

    // Transform to frontend format
    const categories = result.map(cat => ({
      id: cat.id,
      bgt: cat.budget_id,
      typ: cat.type as "E" | "I",
      nm: cat.name,
      ...(cat.description && { des: cat.description }),
      ...(cat.icon_name && { icn: cat.icon_name }),
      ...(cat.foreground_color && { clr: cat.foreground_color }),
      ...(cat.background_color && { bg: cat.background_color }),
      sort: Number(cat.sort_order),
      ...(cat.parent_id && { par: cat.parent_id }),
      children: [] as Category[],
      upd: cat.updated_at.toISOString(),
    }));

    // Build hierarchy - set children references
    for (const category of categories) {
      if (category.par) {
        const parent = categories.find(c => c.id === category.par);
        if (parent) {
          parent.children!.push(category);
        }
      }
    }

    // Return all categories (both root and children)
    // Frontend expects all categories in flat array with children references
    return categories;
  }

  /**
   * Find a single category by ID
   */
  async findById(categoryId: string): Promise<Category | null> {
    const [category] = await this.sqlClient<CategoryRow[]>`
      SELECT
        id,
        budget_id,
        parent_id,
        type,
        name,
        description,
        icon_name,
        foreground_color,
        background_color,
        sort_order,
        updated_at
      FROM categories
      WHERE id = ${categoryId}
    `;

    if (!category) return null;

    // Get children
    const children = await this.sqlClient<CategoryRow[]>`
      SELECT * FROM categories
      WHERE parent_id = ${categoryId}
      ORDER BY sort_order, name
    `;

    const transformedChildren = children.map(child => ({
      id: child.id,
      bgt: child.budget_id,
      typ: child.type as "E" | "I",
      nm: child.name,
      ...(child.description && { des: child.description }),
      ...(child.icon_name && { icn: child.icon_name }),
      ...(child.foreground_color && { clr: child.foreground_color }),
      ...(child.background_color && { bg: child.background_color }),
      sort: Number(child.sort_order),
      par: categoryId,
      children: [] as Category[],
      upd: child.updated_at.toISOString(),
    }));

    return {
      id: category.id,
      bgt: category.budget_id,
      typ: category.type as "E" | "I",
      nm: category.name,
      ...(category.description && { des: category.description }),
      ...(category.icon_name && { icn: category.icon_name }),
      ...(category.foreground_color && { clr: category.foreground_color }),
      ...(category.background_color && { bg: category.background_color }),
      sort: Number(category.sort_order),
      ...(category.parent_id && { par: category.parent_id }),
      children: transformedChildren,
      upd: category.updated_at.toISOString(),
    };
  }

  /**
   * Create a new category
   */
  async create(userId: string, category: Omit<Category, 'id' | 'children' | 'upd'>): Promise<Category> {
    // If creating a category with a parent, validate no circular reference would be created
    if (category.par) {
      await this.validateNoCircularReferenceForBudget(category.bgt, category.par, undefined);
    }

    return this.executeInTransaction(async () => {
      // row-security-ignore: INSERT with explicit budget_id parameter from category.bgt
      const result = await this.sqlClient`
        INSERT INTO categories (
          budget_id,
          parent_id,
          type,
          name,
          description,
          icon_name,
          foreground_color,
          background_color,
          sort_order
        ) VALUES (
          ${category.bgt},
          ${category.par || null},
          ${category.typ},
          ${category.nm},
          ${category.des || null},
          ${category.icn || null},
          ${category.clr || null},
          ${category.bg || null},
          ${category.sort ?? 0}
        )
        RETURNING *
      `;

      const created = result[0] as {
        id: string;
        budget_id: string;
        parent_id: string | null;
        type: 'I' | 'E';
        name: string;
        description: string | null;
        icon_name: string | null;
        foreground_color: string | null;
        background_color: string | null;
        sort_order: number;
        updated_at: Date;
      };

      const categoryResult = {
        id: created.id,
        bgt: created.budget_id,
        typ: created.type,
        nm: created.name,
        ...(created.description && { des: created.description }),
        ...(created.icon_name && { icn: created.icon_name }),
        ...(created.foreground_color && { clr: created.foreground_color }),
        ...(created.background_color && { bg: created.background_color }),
        sort: Number(created.sort_order),
        ...(created.parent_id && { par: created.parent_id }),
        children: [],
        upd: created.updated_at.toISOString(),
      };

      this.emit('category:created', categoryResult);

      // Get shared users for SSE event distribution
      const sharedUsers = await this.getSharedUserIds(category.bgt);

      // Publish event (will be queued in transaction)
      // MUST use Firebase UID for SSE routing (SSE connections are keyed by Firebase UID)
      if (!this.firebaseUid) {
        throw new Error(`[CATEGORY CREATE] Missing firebaseUid! Cannot route SSE events. PostgreSQL ID (${userId}) won't work.`);
      }
      await this.publishEvent(createCategoryEvent('create', this.firebaseUid, category.bgt, created.id, categoryResult, this.correlationId, sharedUsers));

      return categoryResult;
    });
  }

  /**
   * Update a category
   */
  async update(userId: string, categoryId: string, updates: Partial<Omit<Category, 'id' | 'bgt' | 'children' | 'upd'>>): Promise<Category | null> {
    // If trying to set a parent, check if this category has children
    if (updates.par !== undefined && updates.par !== null) {
      const children = await this.sqlClient<CategoryRow[]>`
        SELECT id FROM categories
        WHERE parent_id = ${categoryId}
        LIMIT 1
      `;
      if (children.length > 0) {
        throw new Error('Cannot set parent on a category that has subcategories. Please move or delete subcategories first.');
      }

      // Validate no circular reference: check if the new parent is a descendant
      await this.validateNoCircularReference(categoryId, updates.par);
    }

    const updateFields: Record<string, unknown> = {};

    if (updates.typ !== undefined) updateFields.type = updates.typ;
    if (updates.nm !== undefined) updateFields.name = updates.nm;
    if (updates.des !== undefined) updateFields.description = updates.des;
    if (updates.icn !== undefined) updateFields.icon_name = updates.icn;
    if (updates.clr !== undefined) updateFields.foreground_color = updates.clr;
    if (updates.bg !== undefined) updateFields.background_color = updates.bg;
    if (updates.sort !== undefined) updateFields.sort_order = updates.sort;
    if (updates.par !== undefined) updateFields.parent_id = updates.par || null;

    if (Object.keys(updateFields).length === 0) {
      return this.findById(categoryId);
    }

    return this.executeInTransaction(async () => {
      const [updated] = await this.sqlClient<CategoryRow[]>`
        UPDATE categories
        SET ${sql(updateFields)}, updated_at = NOW() /* sql-injection-ignore: postgres.js helper - safe */
        WHERE id = ${categoryId}
        RETURNING *
      `;

      if (!updated) return null;

      // Get children for complete object
      const children = await this.sqlClient<CategoryRow[]>`
        SELECT * FROM categories
        WHERE parent_id = ${categoryId}
        ORDER BY sort_order, name
      `;

      const transformedChildren = children.map(child => ({
        id: child.id,
        bgt: child.budget_id,
        typ: child.type as "E" | "I",
        nm: child.name,
        ...(child.description && { des: child.description }),
        ...(child.icon_name && { icn: child.icon_name }),
        ...(child.foreground_color && { clr: child.foreground_color }),
        ...(child.background_color && { bg: child.background_color }),
        sort: Number(child.sort_order),
        par: categoryId,
        children: [] as Category[],
        upd: child.updated_at.toISOString(),
      }));

      const result = {
        id: updated.id,
        bgt: updated.budget_id,
        typ: updated.type as "E" | "I",
        nm: updated.name,
        ...(updated.description && { des: updated.description }),
        ...(updated.icon_name && { icn: updated.icon_name }),
        ...(updated.foreground_color && { clr: updated.foreground_color }),
        ...(updated.background_color && { bg: updated.background_color }),
        sort: Number(updated.sort_order),
        ...(updated.parent_id && { par: updated.parent_id }),
        children: transformedChildren,
        upd: updated.updated_at.toISOString(),
      };

      this.emit('category:updated', result);

      // Get shared users for SSE event distribution
      const sharedUsers = await this.getSharedUserIds(updated.budget_id);

      // Publish event (will be queued in transaction)
      // MUST use Firebase UID for SSE routing (SSE connections are keyed by Firebase UID)
      if (!this.firebaseUid) {
        throw new Error(`[CATEGORY UPDATE] Missing firebaseUid! Cannot route SSE events. PostgreSQL ID (${userId}) won't work.`);
      }
      await this.publishEvent(createCategoryEvent('update', this.firebaseUid, updated.budget_id, categoryId, result, this.correlationId, sharedUsers));

      return result;
    });
  }

  /**
   * Delete a category and all its children
   * If replacementCategoryId is provided, all items using this category will be updated in bulk
   * If no replacementCategoryId, all items associated with this category will be deleted in bulk
   */
  async delete(userId: string, categoryId: string, replacementCategoryId?: string): Promise<void> {
    // Get category details before deletion
    const category = await this.findById(categoryId);
    if (!category) return;

    await this.executeInTransaction(async () => {
      // Import ItemRepository dynamically to avoid circular dependency
      const { ItemRepository } = await import('./item.repository');

      const itemRepository = new ItemRepository({
        transactionClient: this.transactionClient,
        firebaseUid: this.firebaseUid,
        correlationId: this.correlationId,
        eventQueue: this.eventQueue,
        suppressEvents: false,
      });

      if (replacementCategoryId) {
        // Replacement category provided - bulk update all items to use the new category
        await itemRepository.updateCategoryReferences(category.bgt, categoryId, replacementCategoryId);
      } else {
        // No replacement category - bulk delete all items associated with this category
        await itemRepository.bulkDeleteByCategoryId(category.bgt, categoryId);
      }

      // Delete children first
      await this.sqlClient`
        DELETE FROM categories
        WHERE parent_id = ${categoryId} AND budget_id = ${category.bgt}
      `;

      // Delete the category
      await this.sqlClient`
        DELETE FROM categories
        WHERE id = ${categoryId} AND budget_id = ${category.bgt}
      `;

      this.emit('category:deleted', { categoryId });

      // Get shared users for SSE event distribution
      const sharedUsers = await this.getSharedUserIds(category.bgt);

      // Publish event (will be queued in transaction)
      // MUST use Firebase UID for SSE routing (SSE connections are keyed by Firebase UID)
      if (!this.firebaseUid) {
        throw new Error(`[CATEGORY DELETE] Missing firebaseUid! Cannot route SSE events. PostgreSQL ID (${userId}) won't work.`);
      }
      await this.publishEvent(createCategoryEvent('delete', this.firebaseUid, category.bgt, categoryId, {} as Category, this.correlationId, sharedUsers));
    });
  }

  /**
   * Validate that setting a parent doesn't create a circular reference
   * Prevents: A -> B -> C -> A (where trying to set A's parent to C)
   * Optimized: Fetches all categories once and validates in memory
   */
  private async validateNoCircularReference(categoryId: string, newParentId: string): Promise<void> {
    // Get the category to find its budget_id
    const [category] = await this.sqlClient<Array<{ budget_id: string }>>`
      SELECT budget_id FROM categories WHERE id = ${categoryId}
    `;
    if (!category) {
      throw new Error('Category not found');
    }

    await this.validateNoCircularReferenceForBudget(category.budget_id, newParentId, categoryId);
  }

  /**
   * Validate circular reference for a budget (used by both create and update)
   * @param budgetId - The budget to check
   * @param newParentId - The proposed parent category ID
   * @param categoryId - The category being updated (undefined for new categories)
   */
  private async validateNoCircularReferenceForBudget(
    budgetId: string,
    newParentId: string,
    categoryId?: string,
  ): Promise<void> {
    // Fetch all categories in the budget once (efficient single query)
    const allCategories = await this.sqlClient<Array<{ id: string; parent_id: string | null }>>`
      SELECT id, parent_id FROM categories WHERE budget_id = ${budgetId}
    `;

    // Build parent lookup map for O(1) access
    const parentMap = new Map<string, string | null>();
    for (const cat of allCategories) {
      parentMap.set(cat.id, cat.parent_id);
    }

    // Walk up the parent chain in memory to ensure we don't encounter the category being updated
    const visited = new Set<string>();
    let currentId: string | null = newParentId;

    while (currentId) {
      // Check if we've looped back to the category we're updating (circular reference)
      if (categoryId && currentId === categoryId) {
        throw new Error('Cannot set parent: this would create a circular reference.');
      }
      // Check if we've visited this node before (circular reference in existing hierarchy)
      if (visited.has(currentId)) {
        throw new Error('Cannot set parent: circular reference detected in existing hierarchy.');
      }
      visited.add(currentId);
      currentId = parentMap.get(currentId) || null;
    }
  }

  /**
   * Get list of user IDs that have access to a budget (for event distribution)
   */
  private async getSharedUserIds(budgetId: string): Promise<string[]> {
    const shares = await this.sqlClient<Array<{ firebase_uid: string }>>`
      SELECT DISTINCT u.firebase_uid
      FROM budget_access ba
      INNER JOIN users u ON u.id = ba.shared_with_user_id
      WHERE ba.budget_id = ${budgetId}::uuid
        AND ba.shared_with_user_id IS NOT NULL
        AND ba.accepted_at IS NOT NULL
        AND (ba.expires_at IS NULL OR ba.expires_at > NOW())
    `;

    return shares.map(s => s.firebase_uid);
  }

  // ============================================================================
  // BULK RESTORE METHODS (for AtomicOperations service - no SSE events)
  // ============================================================================

  /**
   * Bulk create categories for restore operations
   * Does not emit SSE events - caller handles event publishing
   */
  async bulkCreate(
    budgetId: string,
    categories: Array<{
      name: string;
      type: string;
      sortOrder: number;
    }>,
  ): Promise<void> {
    if (categories.length === 0) return;

    const names = categories.map((c) => c.name);
    const types = categories.map((c) => c.type);
    const sortOrders = categories.map((c) => c.sortOrder);

    // row-security-ignore: INSERT with explicit budget_id parameter (verified at route level)
    await this.sqlClient`
      INSERT INTO categories (budget_id, name, type, sort_order)
      SELECT
        ${budgetId}::uuid,
        unnest(${names}::text[]),
        unnest(${types}::text[]),
        unnest(${sortOrders}::int[])
    `;
  }

  /**
   * Find all categories in a budget with just id and name
   * Used for building lookup maps during restore
   */
  async findIdNamePairs(
    budgetId: string,
  ): Promise<Array<{ id: string; name: string }>> {
    return await this.sqlClient<Array<{ id: string; name: string }>>`
      SELECT id, name FROM categories WHERE budget_id = ${budgetId}
    `;
  }
}

// Export singleton instance

// Factory function to create repository with options
export function createCategoryRepository(options?: RepositoryOptions): CategoryRepository {
  return new CategoryRepository(options);
}