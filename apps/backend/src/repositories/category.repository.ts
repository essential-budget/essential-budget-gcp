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
   * Transform database row to frontend Category format
   * Note: foreground_color removed - colors are now computed dynamically from theme palette
   */
  private transformToFrontend(
    row: {
      id: string;
      budget_id: string;
      parent_id: string | null;
      type: string;
      name: string;
      description: string | null;
      icon_name: string | null;
      sort_order: number;
      updated_at: Date;
    },
    children: Category[] = [],
  ): Category {
    return {
      id: row.id,
      bgt: row.budget_id,
      typ: row.type as 'E' | 'I',
      nm: row.name,
      ...(row.description && { des: row.description }),
      ...(row.icon_name && { icn: row.icon_name }),
      sort: Number(row.sort_order),
      ...(row.parent_id && { par: row.parent_id }),
      children,
      upd: row.updated_at.toISOString(),
    };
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
        sort_order,
        updated_at
      FROM categories
      WHERE budget_id = ${budgetId}
      ORDER BY sort_order, name
    `;

    // Transform to frontend format
    const categories = result.map(cat => this.transformToFrontend(cat));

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
   * row-security-ignore: Called after route-level authorization verifies budget access
   */
  async findById(categoryId: string): Promise<Category | null> {
    // row-security-ignore: Called after route-level authorization verifies budget access
    const [category] = await this.sqlClient<CategoryRow[]>`
      SELECT
        id,
        budget_id,
        parent_id,
        type,
        name,
        description,
        icon_name,
        sort_order,
        updated_at
      FROM categories
      WHERE id = ${categoryId}
    `;

    if (!category) return null;

    // row-security-ignore: Fetching children of already-verified category
    const children = await this.sqlClient<CategoryRow[]>`
      SELECT * FROM categories
      WHERE parent_id = ${categoryId}
      ORDER BY sort_order, name
    `;

    const transformedChildren = children.map(child => this.transformToFrontend(child));

    return this.transformToFrontend(category, transformedChildren);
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
          sort_order
        ) VALUES (
          ${category.bgt},
          ${category.par || null},
          ${category.typ},
          ${category.nm},
          ${category.des || null},
          ${category.icn || null},
          ${category.sort ?? 0}
        )
        RETURNING *
      `;

      const created = result[0] as CategoryRow;
      const categoryResult = this.transformToFrontend(created);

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
    const updateFields: Record<string, unknown> = {};

    if (updates.typ !== undefined) updateFields.type = updates.typ;
    if (updates.nm !== undefined) updateFields.name = updates.nm;
    if (updates.des !== undefined) updateFields.description = updates.des;
    if (updates.icn !== undefined) updateFields.icon_name = updates.icn;
    // Note: clr removed - colors are now computed dynamically from theme palette
    if (updates.sort !== undefined) updateFields.sort_order = updates.sort;
    if (updates.par !== undefined) updateFields.parent_id = updates.par || null;

    if (Object.keys(updateFields).length === 0) {
      return this.findById(categoryId);
    }

    return this.executeInTransaction(async () => {
      // If setting a parent, lock and validate inside transaction to prevent TOCTOU
      if (updates.par !== undefined && updates.par !== null) {
        // row-security-ignore: Uses FOR UPDATE lock, caller verified budget access via route middleware
        const [category] = await this.sqlClient<Array<{ id: string; budget_id: string }>>`
          SELECT id, budget_id FROM categories WHERE id = ${categoryId} FOR UPDATE
        `;
        if (!category) return null;

        // row-security-ignore: Existence check on children of locked category (parent verified above)
        const [hasChildren] = await this.sqlClient<Array<{ has_children: boolean }>>`
          SELECT EXISTS(SELECT 1 FROM categories WHERE parent_id = ${categoryId}) as has_children
        `;
        if (hasChildren?.has_children) {
          throw new Error('Cannot set parent on a category that has subcategories. Please move or delete subcategories first.');
        }

        // Validate no circular reference (using locked category's budget_id)
        await this.validateNoCircularReferenceForBudget(category.budget_id, updates.par, categoryId);
      }

      // row-security-ignore: categoryId verified via route-level authorization
      const [updated] = await this.sqlClient<CategoryRow[]>`
        UPDATE categories
        SET ${sql(updateFields)}, updated_at = NOW() /* sql-injection-ignore: postgres.js helper - safe */
        WHERE id = ${categoryId}
        RETURNING *
      `;

      if (!updated) return null;

      // row-security-ignore: Fetching children of already-verified category
      const children = await this.sqlClient<CategoryRow[]>`
        SELECT * FROM categories
        WHERE parent_id = ${categoryId}
        ORDER BY sort_order, name
      `;

      const transformedChildren = children.map(child => this.transformToFrontend(child));
      const result = this.transformToFrontend(updated, transformedChildren);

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
    await this.executeInTransaction(async () => {
      // row-security-ignore: Uses FOR UPDATE lock, caller verified budget access via route middleware
      const [categoryRow] = await this.sqlClient<Array<{ id: string; budget_id: string }>>`
        SELECT id, budget_id FROM categories
        WHERE id = ${categoryId}
        FOR UPDATE
      `;
      if (!categoryRow) return;

      const budgetId = categoryRow.budget_id;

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
        await itemRepository.updateCategoryReferences(budgetId, categoryId, replacementCategoryId);
      } else {
        // No replacement category - bulk delete all items associated with this category
        await itemRepository.bulkDeleteByCategoryId(budgetId, categoryId);
      }

      // Delete children first
      await this.sqlClient`
        DELETE FROM categories
        WHERE parent_id = ${categoryId} AND budget_id = ${budgetId}
      `;

      // Delete the category
      await this.sqlClient`
        DELETE FROM categories
        WHERE id = ${categoryId} AND budget_id = ${budgetId}
      `;

      this.emit('category:deleted', { categoryId });

      // Get shared users for SSE event distribution
      const sharedUsers = await this.getSharedUserIds(budgetId);

      // Publish event (will be queued in transaction)
      // MUST use Firebase UID for SSE routing (SSE connections are keyed by Firebase UID)
      if (!this.firebaseUid) {
        throw new Error(`[CATEGORY DELETE] Missing firebaseUid! Cannot route SSE events. PostgreSQL ID (${userId}) won't work.`);
      }
      await this.publishEvent(createCategoryEvent('delete', this.firebaseUid, budgetId, categoryId, {} as Category, this.correlationId, sharedUsers));
    });
  }

  /**
   * Validate that setting a parent doesn't create a circular reference
   * Prevents: A -> B -> C -> A (where trying to set A's parent to C)
   * Optimized: Fetches all categories once and validates in memory
   */
  private async validateNoCircularReference(categoryId: string, newParentId: string): Promise<void> {
    // row-security-ignore: Internal validation method, categoryId from authorized context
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
    // row-security-ignore: JOINs through budget_access with budget_id filter - this IS the authorization query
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