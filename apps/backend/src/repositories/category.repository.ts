import { sql } from '../db/config';
import { BaseRepository, RepositoryOptions } from './base.repository';
import { Category } from '@my-eb-app/shared/types/budget-tracker';
import { ACCESS_TYPE } from '@my-eb-app/shared/schemas';
import { createCategoryEvent, createCompositeEvent } from '../types/events';
import type { CategoryRow } from '../db/types.generated';
import { VersionConflictError } from '../errors/version-conflict.error';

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
      version?: number;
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
      ver: row.version,
    };
  }

  /**
   * Get all categories for a budget with hierarchy (shared budget access via budget_access)
   * @param pgUserId - PostgreSQL user ID for RLS verification
   */
  async findByBudgetId(
    pgUserId: string,
    budgetId: string,
  ): Promise<Category[]> {
    const result = await this.sqlClient<(CategoryRow & { version: number })[]>`
      SELECT
        c.id,
        c.budget_id,
        c.parent_id,
        c.type,
        c.name,
        c.description,
        c.icon_name,
        c.sort_order,
        c.version,
        c.updated_at
      FROM categories c
      INNER JOIN budget_access ba ON ba.budget_id = c.budget_id
      WHERE c.budget_id = ${budgetId}
        AND ba.shared_with_user_id = ${pgUserId}::uuid
        AND ba.accepted_at IS NOT NULL
      ORDER BY c.sort_order, c.name
    `;

    return this.buildCategoryHierarchy(result);
  }

  /**
   * Get all categories for a PUBLIC budget (access via public_budget_users)
   * Used when a user has added a public budget to their list but doesn't have budget_access
   * Legal requirement: Public budget data is read-only
   * @param pgUserId - PostgreSQL user ID for RLS verification
   */
  async findByPublicBudget(
    pgUserId: string,
    budgetId: string,
  ): Promise<Category[]> {
    const result = await this.sqlClient<(CategoryRow & { version: number })[]>`
      SELECT
        c.id,
        c.budget_id,
        c.parent_id,
        c.type,
        c.name,
        c.description,
        c.icon_name,
        c.sort_order,
        c.version,
        c.updated_at
      FROM categories c
      INNER JOIN budgets b ON b.id = c.budget_id
      INNER JOIN public_budget_users pbu ON pbu.budget_id = c.budget_id
      WHERE c.budget_id = ${budgetId}
        AND b.access_type = ${ACCESS_TYPE.PUBLIC}
        AND pbu.user_id = ${pgUserId}::uuid
      ORDER BY c.sort_order, c.name
    `;

    return this.buildCategoryHierarchy(result);
  }

  /**
   * Build category hierarchy from flat database results
   */
  private buildCategoryHierarchy(result: CategoryRow[]): Category[] {
    // Transform to frontend format
    const categories = result.map((cat) => this.transformToFrontend(cat));

    // Build hierarchy - set children references
    for (const category of categories) {
      if (category.par) {
        const parent = categories.find((c) => c.id === category.par);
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
   * @param pgUserId - PostgreSQL user ID for RLS verification
   */
  async findById(
    pgUserId: string,
    categoryId: string,
  ): Promise<Category | null> {
    const [category] = await this.sqlClient<
      (CategoryRow & { version: number })[]
    >`
      SELECT
        c.id,
        c.budget_id,
        c.parent_id,
        c.type,
        c.name,
        c.description,
        c.icon_name,
        c.sort_order,
        c.version,
        c.updated_at
      FROM categories c
      INNER JOIN budget_access ba ON ba.budget_id = c.budget_id
      WHERE c.id = ${categoryId}
        AND ba.shared_with_user_id = ${pgUserId}::uuid
        AND ba.accepted_at IS NOT NULL
    `;

    if (!category) return null;

    // Fetch children with RLS check
    const children = await this.sqlClient<
      (CategoryRow & { version: number })[]
    >`
      SELECT c.id, c.budget_id, c.parent_id, c.type, c.name, c.description, c.icon_name, c.sort_order, c.version, c.updated_at FROM categories c
      INNER JOIN budget_access ba ON ba.budget_id = c.budget_id
      WHERE c.parent_id = ${categoryId}
        AND ba.shared_with_user_id = ${pgUserId}::uuid
        AND ba.accepted_at IS NOT NULL
      ORDER BY c.sort_order, c.name
    `;

    const transformedChildren = children.map((child) =>
      this.transformToFrontend(child),
    );

    return this.transformToFrontend(category, transformedChildren);
  }

  /**
   * Create a new category
   * @param pgUserId - PostgreSQL user ID for RLS verification (NOT Firebase UID)
   */
  async create(
    pgUserId: string,
    category: Omit<Category, 'id' | 'children' | 'upd'>,
  ): Promise<Category> {
    // If creating a category with a parent, validate no circular reference would be created
    if (category.par) {
      await this.validateNoCircularReferenceForBudget(
        pgUserId,
        category.bgt,
        category.par,
        undefined,
      );
    }

    try {
      return await this.executeInTransaction(async () => {
        // Atomic INSERT with RLS check AND resource limit check in WHERE clause
        // This prevents TOCTOU race conditions - both checks happen atomically
        const result = await this.sqlClient`
          INSERT INTO categories (
            budget_id,
            parent_id,
            type,
            name,
            description,
            icon_name,
            sort_order
          )
          SELECT
            ${category.bgt},
            ${category.par || null},
            ${category.typ},
            ${category.nm},
            ${category.des || null},
            ${category.icn || null},
            ${category.sort ?? 0}
          WHERE EXISTS (
            SELECT 1 FROM budget_access ba
            WHERE ba.budget_id = ${category.bgt}::uuid
              AND ba.shared_with_user_id = ${pgUserId}::uuid
              AND ba.accepted_at IS NOT NULL
              AND ba.permission IN ('edit', 'owner')
          )
          AND (SELECT COUNT(*) FROM categories WHERE budget_id = ${category.bgt}::uuid) < 250
          RETURNING *
        `;

        if (result.length === 0) {
          // Permission was verified by requireBudgetAccess middleware, so this must be limit
          throw new Error('Category limit reached (250 per budget).');
        }

        const created = result[0] as CategoryRow;
        const categoryResult = this.transformToFrontend(created);

        this.emit('category:created', categoryResult);

        // Get shared users for SSE event distribution
        const sharedUsers = await this.getBudgetUserIds(pgUserId, category.bgt);

        // Publish event (will be queued in transaction)
        // MUST use Firebase UID for SSE routing (SSE connections are keyed by Firebase UID)
        if (!this.firebaseUid) {
          throw new Error(
            '[CATEGORY CREATE] Missing firebaseUid in repository options. SSE events require Firebase UID.',
          );
        }
        await this.publishEvent(
          createCategoryEvent(
            'create',
            this.firebaseUid,
            category.bgt,
            created.id,
            categoryResult,
            this.correlationId,
            sharedUsers,
          ),
        );

        return categoryResult;
      });
    } catch (error: unknown) {
      // Handle unique constraint violation for category name
      if (
        error &&
        typeof error === 'object' &&
        'code' in error &&
        error.code === '23505'
      ) {
        throw new Error(
          `A category named "${category.nm}" already exists in this budget`,
        );
      }
      throw error;
    }
  }

  /**
   * Update a category
   * @param pgUserId - PostgreSQL user ID for RLS verification (NOT Firebase UID)
   */
  async update(
    pgUserId: string,
    categoryId: string,
    updates: Partial<Omit<Category, 'id' | 'bgt' | 'children' | 'upd'>>,
  ): Promise<Category | null> {
    const updateFields: Record<string, unknown> = {};

    // Extract version for optimistic locking (if provided)
    const expectedVersion = updates.ver;

    if (updates.typ !== undefined) updateFields.type = updates.typ;
    if (updates.nm !== undefined) updateFields.name = updates.nm;
    if (updates.des !== undefined) updateFields.description = updates.des;
    if (updates.icn !== undefined) updateFields.icon_name = updates.icn;
    // Note: clr removed - colors are now computed dynamically from theme palette
    if (updates.sort !== undefined) updateFields.sort_order = updates.sort;
    if (updates.par !== undefined) updateFields.parent_id = updates.par || null;

    if (Object.keys(updateFields).length === 0) {
      return this.findById(pgUserId, categoryId);
    }

    try {
      return await this.executeInTransaction(async () => {
        // First, check current version if optimistic locking is requested
        if (expectedVersion !== undefined) {
          const [current] = await this.sqlClient<Array<{ version: number }>>`
            SELECT c.version FROM categories c
            INNER JOIN budget_access ba ON ba.budget_id = c.budget_id
            WHERE c.id = ${categoryId}
              AND ba.shared_with_user_id = ${pgUserId}::uuid
              AND ba.accepted_at IS NOT NULL
              AND ba.permission IN ('edit', 'owner')
            FOR UPDATE OF c
          `;
          if (!current) {
            throw new Error('Category not found or access denied');
          }
          if (current.version !== expectedVersion) {
            const currentCategory = await this.findById(pgUserId, categoryId);
            throw new VersionConflictError(
              'Category was modified by another user. Please refresh and try again.',
              current.version,
              currentCategory,
            );
          }
        }

        // If setting a parent, lock and validate inside transaction to prevent TOCTOU
        if (updates.par !== undefined && updates.par !== null) {
          // Defense-in-depth: Lock with RLS check embedded
          const [category] = await this.sqlClient<
            Array<{ id: string; budget_id: string }>
          >`
            SELECT c.id, c.budget_id FROM categories c
            WHERE c.id = ${categoryId}
              AND EXISTS (
                SELECT 1 FROM budget_access ba
                WHERE ba.budget_id = c.budget_id
                  AND ba.shared_with_user_id = ${pgUserId}::uuid
                  AND ba.accepted_at IS NOT NULL
                  AND ba.permission IN ('edit', 'owner')
              )
            FOR UPDATE
          `;
          if (!category) return null;

          // Defense-in-depth: budget_id filter ensures we only check children within same budget
          // toctou-ignore: This is a business rule check (no deep nesting), not a security check.
          // The category row is locked above. Worst case: concurrent child insert passes this check,
          // resulting in slightly deeper nesting than intended - not a security issue.
          const [hasChildren] = await this.sqlClient<
            Array<{ has_children: boolean }>
          >`
            SELECT EXISTS(
              SELECT 1 FROM categories
              WHERE parent_id = ${categoryId}
                AND budget_id = ${category.budget_id}
            ) as has_children
          `;
          if (hasChildren?.has_children) {
            throw new Error(
              'Cannot set parent on a category that has subcategories. Please move or delete subcategories first.',
            );
          }

          // Validate no circular reference (using locked category's budget_id)
          await this.validateNoCircularReferenceForBudget(
            pgUserId,
            category.budget_id,
            updates.par,
            categoryId,
          );
        }

        // Defense-in-depth: Atomic update with RLS check embedded in WHERE clause
        const [updated] = await this.sqlClient<CategoryRow[]>`
          UPDATE categories c
          SET ${sql(updateFields)}, updated_at = NOW() /* sql-injection-ignore: postgres.js helper - safe */
          WHERE c.id = ${categoryId}
            AND EXISTS (
              SELECT 1 FROM budget_access ba
              WHERE ba.budget_id = c.budget_id
                AND ba.shared_with_user_id = ${pgUserId}::uuid
                AND ba.accepted_at IS NOT NULL
                AND ba.permission IN ('edit', 'owner')
            )
          RETURNING *
        `;

        if (!updated) return null;

        // Fetch children with RLS check
        const children = await this.sqlClient<
          (CategoryRow & { version: number })[]
        >`
          SELECT c.id, c.budget_id, c.parent_id, c.type, c.name, c.description, c.icon_name, c.sort_order, c.version, c.updated_at FROM categories c
          INNER JOIN budget_access ba ON ba.budget_id = c.budget_id
          WHERE c.parent_id = ${categoryId}
            AND ba.shared_with_user_id = ${pgUserId}::uuid
            AND ba.accepted_at IS NOT NULL
          ORDER BY c.sort_order, c.name
        `;

        const transformedChildren = children.map((child) =>
          this.transformToFrontend(child),
        );
        const result = this.transformToFrontend(updated, transformedChildren);

        this.emit('category:updated', result);

        // Get shared users for SSE event distribution
        const sharedUsers = await this.getBudgetUserIds(
          pgUserId,
          updated.budget_id,
        );

        // Publish event (will be queued in transaction)
        // MUST use Firebase UID for SSE routing (SSE connections are keyed by Firebase UID)
        if (!this.firebaseUid) {
          throw new Error(
            '[CATEGORY UPDATE] Missing firebaseUid in repository options. SSE events require Firebase UID.',
          );
        }
        await this.publishEvent(
          createCategoryEvent(
            'update',
            this.firebaseUid,
            updated.budget_id,
            categoryId,
            result,
            this.correlationId,
            sharedUsers,
          ),
        );

        return result;
      });
    } catch (error: unknown) {
      // Handle unique constraint violation for category name
      if (
        error &&
        typeof error === 'object' &&
        'code' in error &&
        error.code === '23505'
      ) {
        throw new Error(
          `A category named "${updates.nm}" already exists in this budget`,
        );
      }
      throw error;
    }
  }

  /**
   * Delete a category and all its children
   * If replacementCategoryId is provided, all items using this category will be updated in bulk
   * If no replacementCategoryId, all items associated with this category will be deleted in bulk
   * @param pgUserId - PostgreSQL user ID for RLS verification (NOT Firebase UID)
   */
  async delete(
    pgUserId: string,
    categoryId: string,
    replacementCategoryId?: string,
  ): Promise<void> {
    await this.executeInTransaction(async () => {
      // Defense-in-depth: Lock and fetch category with RLS check
      const [categoryRow] = await this.sqlClient<
        Array<{ id: string; budget_id: string }>
      >`
        SELECT c.id, c.budget_id FROM categories c
        INNER JOIN budget_access ba ON ba.budget_id = c.budget_id
        WHERE c.id = ${categoryId}
          AND ba.shared_with_user_id = ${pgUserId}::uuid
          AND ba.accepted_at IS NOT NULL
          AND ba.permission IN ('edit', 'owner')
        FOR UPDATE OF c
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

      // Track updated items for composite event (when replacement category provided)
      let updatedItems:
        | import('@my-eb-app/shared/types/budget-tracker').Item[]
        | undefined;

      if (replacementCategoryId) {
        // Replacement category provided - bulk update all items to use the new category
        // We'll send a composite event with both items and category delete
        const result = await itemRepository.updateCategoryReferences(
          pgUserId,
          budgetId,
          categoryId,
          replacementCategoryId,
        );
        updatedItems = result.items;
      } else {
        // No replacement category - bulk delete all items associated with this category
        await itemRepository.bulkDeleteByCategoryId(
          pgUserId,
          budgetId,
          categoryId,
        );
      }

      // Defense-in-depth: Atomic DELETE children with RLS check in WHERE clause
      await this.sqlClient`
        DELETE FROM categories c
        WHERE c.parent_id = ${categoryId}
          AND c.budget_id = ${budgetId}
          AND EXISTS (
            SELECT 1 FROM budget_access ba
            WHERE ba.budget_id = c.budget_id
              AND ba.shared_with_user_id = ${pgUserId}::uuid
              AND ba.accepted_at IS NOT NULL
              AND ba.permission IN ('edit', 'owner')
          )
      `;

      // Defense-in-depth: Atomic DELETE category with RLS check in WHERE clause
      await this.sqlClient`
        DELETE FROM categories c
        WHERE c.id = ${categoryId}
          AND c.budget_id = ${budgetId}
          AND EXISTS (
            SELECT 1 FROM budget_access ba
            WHERE ba.budget_id = c.budget_id
              AND ba.shared_with_user_id = ${pgUserId}::uuid
              AND ba.accepted_at IS NOT NULL
              AND ba.permission IN ('edit', 'owner')
          )
      `;

      this.emit('category:deleted', { categoryId });

      // Get shared users for SSE event distribution
      const sharedUsers = await this.getBudgetUserIds(pgUserId, budgetId);

      // Publish event (will be queued in transaction)
      // MUST use Firebase UID for SSE routing (SSE connections are keyed by Firebase UID)
      if (!this.firebaseUid) {
        throw new Error(
          '[CATEGORY DELETE] Missing firebaseUid in repository options. SSE events require Firebase UID.',
        );
      }

      // Use composite event when items were updated - ensures atomic frontend processing
      // This prevents race conditions where category delete arrives before item updates
      if (updatedItems && updatedItems.length > 0) {
        const affectedEntities: Array<{
          entityType: string;
          entityId: string;
          data?: unknown;
        }> = [
          // Category being deleted
          { entityType: 'category', entityId: categoryId },
          // Items that were updated with new category
          ...updatedItems.map((item) => ({
            entityType: 'item',
            entityId: item.id,
            data: item,
          })),
        ];

        await this.publishEvent(
          createCompositeEvent(
            'deleted',
            affectedEntities,
            budgetId,
            this.firebaseUid,
            this.correlationId,
            {
              items: updatedItems,
            },
            sharedUsers,
          ),
        );
      } else {
        // No items to update - just send category delete event
        await this.publishEvent(
          createCategoryEvent(
            'delete',
            this.firebaseUid,
            budgetId,
            categoryId,
            {} as Category,
            this.correlationId,
            sharedUsers,
          ),
        );
      }
    });
  }

  /**
   * Validate that setting a parent doesn't create a circular reference
   * Prevents: A -> B -> C -> A (where trying to set A's parent to C)
   * Optimized: Fetches all categories once and validates in memory
   * @param pgUserId - PostgreSQL user ID for RLS verification
   */
  private async validateNoCircularReference(
    pgUserId: string,
    categoryId: string,
    newParentId: string,
  ): Promise<void> {
    const [category] = await this.sqlClient<Array<{ budget_id: string }>>`
      SELECT c.budget_id FROM categories c
      INNER JOIN budget_access ba ON ba.budget_id = c.budget_id
      WHERE c.id = ${categoryId}
        AND ba.shared_with_user_id = ${pgUserId}::uuid
        AND ba.accepted_at IS NOT NULL
    `;
    if (!category) {
      throw new Error('Category not found');
    }

    await this.validateNoCircularReferenceForBudget(
      pgUserId,
      category.budget_id,
      newParentId,
      categoryId,
    );
  }

  /**
   * Validate circular reference for a budget (used by both create and update)
   * @param pgUserId - PostgreSQL user ID for RLS verification
   * @param budgetId - The budget to check
   * @param newParentId - The proposed parent category ID
   * @param categoryId - The category being updated (undefined for new categories)
   */
  private async validateNoCircularReferenceForBudget(
    pgUserId: string,
    budgetId: string,
    newParentId: string,
    categoryId?: string,
  ): Promise<void> {
    // toctou-ignore: Validation check for business logic; race would cause false negative or FK constraint error
    // Fetch all categories in the budget once with RLS check
    const allCategories = await this.sqlClient<
      Array<{ id: string; parent_id: string | null }>
    >`
      SELECT c.id, c.parent_id FROM categories c
      INNER JOIN budget_access ba ON ba.budget_id = c.budget_id
      WHERE c.budget_id = ${budgetId}
        AND ba.shared_with_user_id = ${pgUserId}::uuid
        AND ba.accepted_at IS NOT NULL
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
        throw new Error(
          'Cannot set parent: this would create a circular reference.',
        );
      }
      // Check if we've visited this node before (circular reference in existing hierarchy)
      if (visited.has(currentId)) {
        throw new Error(
          'Cannot set parent: circular reference detected in existing hierarchy.',
        );
      }
      visited.add(currentId);
      currentId = parentMap.get(currentId) || null;
    }
  }

  /**
   * Get list of user IDs that have access to a budget (for event distribution)
   * Includes both budget_access users (owned/shared) and public_budget_users (public subscribers)
   * Defense-in-depth: Verifies caller has access before revealing shared users
   * @param pgUserId - PostgreSQL user ID for RLS verification
   */
  private async getBudgetUserIds(
    pgUserId: string,
    budgetId: string,
  ): Promise<string[]> {
    // Check if budget is public (with RLS verification that caller has access)
    const [budget] = await this.sqlClient<Array<{ access_type: number }>>`
      SELECT b.access_type FROM budgets b
      WHERE b.id = ${budgetId}::uuid
        AND (
          EXISTS (
            SELECT 1 FROM budget_access ba
            WHERE ba.budget_id = b.id
              AND ba.shared_with_user_id = ${pgUserId}::uuid
              AND ba.accepted_at IS NOT NULL
          )
          OR EXISTS (
            SELECT 1 FROM public_budget_users pbu
            WHERE pbu.budget_id = b.id
              AND pbu.user_id = ${pgUserId}::uuid
          )
        )
    `;

    if (!budget) {
      // Caller doesn't have access - return empty array
      return [];
    }

    if (budget.access_type === ACCESS_TYPE.PUBLIC) {
      // For public budgets: include owner (from budget_access) + public subscribers
      // row-security-ignore: Caller access already verified above; this query returns users who legitimately have budget access
      const shares = await this.sqlClient<Array<{ firebase_uid: string }>>`
        SELECT DISTINCT u.firebase_uid
        FROM budget_access ba
        INNER JOIN users u ON u.id = ba.shared_with_user_id
        WHERE ba.budget_id = ${budgetId}::uuid
          AND ba.shared_with_user_id IS NOT NULL
          AND ba.accepted_at IS NOT NULL
          AND (ba.expires_at IS NULL OR ba.expires_at > NOW())

        UNION

        SELECT DISTINCT u.firebase_uid
        FROM public_budget_users pbu
        INNER JOIN users u ON u.id = pbu.user_id
        WHERE pbu.budget_id = ${budgetId}::uuid
      `;
      return shares.map((s) => s.firebase_uid);
    } else {
      // For private/shared budgets: only budget_access users
      // row-security-ignore: Caller access already verified above; this query returns users who legitimately have budget access
      const shares = await this.sqlClient<Array<{ firebase_uid: string }>>`
        SELECT DISTINCT u.firebase_uid
        FROM budget_access ba
        INNER JOIN users u ON u.id = ba.shared_with_user_id
        WHERE ba.budget_id = ${budgetId}::uuid
          AND ba.shared_with_user_id IS NOT NULL
          AND ba.accepted_at IS NOT NULL
          AND (ba.expires_at IS NULL OR ba.expires_at > NOW())
      `;
      return shares.map((s) => s.firebase_uid);
    }
  }

  // ============================================================================
  // BULK RESTORE METHODS (for AtomicOperations service - no SSE events)
  // ============================================================================

  /**
   * Bulk create categories for restore operations
   * Does not emit SSE events - caller handles event publishing
   * @param pgUserId - PostgreSQL user ID for RLS verification
   */
  async bulkCreate(
    pgUserId: string,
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

    // Defense-in-depth: Bulk INSERT with RLS check
    await this.sqlClient`
      INSERT INTO categories (budget_id, name, type, sort_order)
      SELECT
        ${budgetId}::uuid,
        unnest(${names}::text[]),
        unnest(${types}::text[]),
        unnest(${sortOrders}::int[])
      WHERE EXISTS (
        SELECT 1 FROM budget_access ba
        WHERE ba.budget_id = ${budgetId}::uuid
          AND ba.shared_with_user_id = ${pgUserId}::uuid
          AND ba.accepted_at IS NOT NULL
          AND ba.permission IN ('edit', 'owner')
      )
    `;
  }

  /**
   * Find all categories in a budget with just id and name
   * Used for building lookup maps during restore
   * @param pgUserId - PostgreSQL user ID for RLS verification
   */
  async findIdNamePairs(
    pgUserId: string,
    budgetId: string,
  ): Promise<Array<{ id: string; name: string }>> {
    return await this.sqlClient<Array<{ id: string; name: string }>>`
      SELECT c.id, c.name FROM categories c
      INNER JOIN budget_access ba ON ba.budget_id = c.budget_id
      WHERE c.budget_id = ${budgetId}
        AND ba.shared_with_user_id = ${pgUserId}::uuid
        AND ba.accepted_at IS NOT NULL
    `;
  }
}

// Export singleton instance

// Factory function to create repository with options
export function createCategoryRepository(
  options?: RepositoryOptions,
): CategoryRepository {
  return new CategoryRepository(options);
}
