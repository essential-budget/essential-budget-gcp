import { sql } from '../db/config';
import { BaseRepository, RepositoryOptions } from './base.repository';
import type { Category, Flow } from '@my-eb-app/shared/types/budget-tracker';
import { ACCESS_TYPE } from '@my-eb-app/shared/schemas';
import { createCategoryEvent, createCompositeEvent } from '../types/events';
import type { CategoryRow } from '../db/types.generated';
import {
  VersionConflictError,
  versionConflictMessage,
} from '../errors/version-conflict.error';
import {
  CategoryHasSubcategoriesError,
  CategoryReplacementRequiredError,
  InvalidReplacementCategoryError,
} from '../errors/category.errors';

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
      this.rethrowUniqueViolation(
        error,
        `A category named "${category.nm}" already exists in this budget`,
      );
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
              versionConflictMessage('category'),
              current.version,
              currentCategory,
            );
          }
        }

        // If setting a parent, lock and validate inside transaction to prevent TOCTOU
        if (updates.par !== undefined && updates.par !== null) {
          // Defense-in-depth: Lock with RLS check embedded
          const [category] = await this.sqlClient<
            Array<{ id: string; budget_id: string; type: string }>
          >`
            SELECT c.id, c.budget_id, c.type FROM categories c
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

          // A subcategory must share its parent's type. The tree renders one
          // section per type, so a mismatch is unreachable by drag there, but
          // the search view flattens all three types into a single tree where
          // a cross-type drop IS reachable. Nothing else downstream re-checks
          // it, and the sign rule reads type off the category, so a mismatched
          // pair silently files income under an expense parent.
          const effectiveType = updates.typ ?? category.type;
          const [parent] = await this.sqlClient<Array<{ type: string }>>`
            SELECT c.type FROM categories c
            WHERE c.id = ${updates.par}
              AND c.budget_id = ${category.budget_id}
          `;
          if (!parent) {
            throw new Error('Parent category not found in this budget.');
          }
          if (parent.type !== effectiveType) {
            throw new Error(
              'A category can only sit under a parent of the same type.',
            );
          }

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
      this.rethrowUniqueViolation(
        error,
        `A category named "${updates.nm}" already exists in this budget`,
      );
    }
  }

  /**
   * Delete a category. Nothing that depends on it is ever deleted with it:
   *
   * - Flows filed under it move to `replacementCategoryId`, which must be
   *   another category of the same type in the same budget and not one of its
   *   children (InvalidReplacementCategoryError, 400). With flows present and
   *   no replacement the delete is refused (CategoryReplacementRequiredError,
   *   409). The flows keep their ids, schedules, transactions and event
   *   changes; only `category_id` changes.
   * - Subcategories must be moved or deleted first
   *   (CategoryHasSubcategoriesError, 409).
   * - A target that does not exist, or that the caller cannot edit in this
   *   budget, is a no-op, so a repeated delete stays an idempotent success.
   *
   * History rows and event-level category overrides keep today's behavior:
   * their foreign keys set `category_id` to NULL and the history snapshot
   * keeps the name (locked decision L3).
   *
   * Everything runs in one transaction; any refusal rolls it back.
   *
   * @param pgUserId - PostgreSQL user ID for RLS verification (NOT Firebase UID)
   * @param budgetId - The route's budget; the target and replacement must both be in it
   */
  async delete(
    pgUserId: string,
    budgetId: string,
    rawCategoryId: string,
    rawReplacementCategoryId?: string,
  ): Promise<void> {
    // Postgres returns uuids lower-case and the checks below compare strings,
    // so an upper-case id from the URL would miss its own locked row: the
    // target would read as missing (a 200 that deleted nothing) and a valid
    // replacement as refused. Normalizing once here makes every comparison,
    // the self-replacement and child checks included, case-insensitive.
    const categoryId = rawCategoryId.toLowerCase();
    const replacementCategoryId = rawReplacementCategoryId?.toLowerCase();

    // Refused before any SQL: moving flows onto the category being deleted
    // would leave them nowhere once it is gone.
    if (replacementCategoryId === categoryId) {
      throw new InvalidReplacementCategoryError();
    }

    await this.executeInTransaction(async () => {
      const locked = await this.lockForDelete(
        pgUserId,
        budgetId,
        categoryId,
        replacementCategoryId,
      );
      const target = locked.find((row) => row.id === categoryId);
      if (!target) return;

      if (replacementCategoryId) {
        const replacement = locked.find(
          (row) => row.id === replacementCategoryId,
        );
        if (
          !replacement ||
          replacement.type !== target.type ||
          replacement.parent_id === categoryId
        ) {
          throw new InvalidReplacementCategoryError();
        }
      }

      const dependents = await this.countDeleteDependents(budgetId, categoryId);
      if (dependents.children > 0) throw new CategoryHasSubcategoriesError();
      if (dependents.flows > 0 && !replacementCategoryId) {
        throw new CategoryReplacementRequiredError(dependents.flows);
      }

      let movedFlows: Flow[] = [];
      if (dependents.flows > 0 && replacementCategoryId) {
        movedFlows = await this.moveFlowsToReplacement(
          pgUserId,
          budgetId,
          categoryId,
          replacementCategoryId,
        );
      }

      await this.deleteUnreferenced(pgUserId, budgetId, categoryId);
      this.emit('category:deleted', { categoryId });
      await this.publishDeleteEvent(pgUserId, budgetId, categoryId, movedFlows);
    });
  }

  /**
   * Lock the target and the replacement in ONE statement, in id order, so two
   * opposite concurrent deletes (X into R, and R into X) queue behind each
   * other instead of deadlocking, and the second then finds its replacement
   * gone. Both rows must be in the route's budget and the caller must hold
   * edit access there, so a replacement from another budget, or one the
   * caller cannot see, is simply absent from the result.
   *
   * The lock also closes the insert race: a flow insert or move into the
   * target takes a KEY SHARE lock on it for its foreign key, so it either
   * commits before this lock is granted (and is counted below) or waits until
   * this transaction ends (and then fails its foreign key).
   */
  private async lockForDelete(
    pgUserId: string,
    budgetId: string,
    categoryId: string,
    replacementCategoryId?: string,
  ): Promise<Array<{ id: string; parent_id: string | null; type: string }>> {
    const ids = replacementCategoryId
      ? [categoryId, replacementCategoryId]
      : [categoryId];
    return this.sqlClient<
      Array<{ id: string; parent_id: string | null; type: string }>
    >`
      SELECT c.id, c.parent_id, c.type FROM categories c
      WHERE c.id = ANY(${ids}::uuid[])
        AND c.budget_id = ${budgetId}::uuid
        AND EXISTS (
          SELECT 1 FROM budget_access ba
          WHERE ba.budget_id = c.budget_id
            AND ba.shared_with_user_id = ${pgUserId}::uuid
            AND ba.accepted_at IS NOT NULL
            AND ba.permission IN ('edit', 'owner')
        )
      ORDER BY c.id
      FOR UPDATE OF c
    `;
  }

  /**
   * Count what still depends on a locked category.
   * toctou-ignore: the category row is locked FOR UPDATE by lockForDelete, so
   * no flow or subcategory can be pointed at it until this transaction ends,
   * and the final DELETE re-checks both inside its own WHERE clause.
   */
  private async countDeleteDependents(
    budgetId: string,
    categoryId: string,
  ): Promise<{ flows: number; children: number }> {
    const [row] = await this.sqlClient<
      Array<{ flows: number; children: number }>
    >`
      SELECT
        (SELECT COUNT(*)::int FROM flows f
          WHERE f.category_id = ${categoryId}::uuid
            AND f.budget_id = ${budgetId}::uuid) AS flows,
        (SELECT COUNT(*)::int FROM categories ch
          WHERE ch.parent_id = ${categoryId}::uuid
            AND ch.budget_id = ${budgetId}::uuid) AS children
    `;
    return {
      flows: Number(row?.flows ?? 0),
      children: Number(row?.children ?? 0),
    };
  }

  /** Re-point every flow on the category at the (already validated) replacement. */
  private async moveFlowsToReplacement(
    pgUserId: string,
    budgetId: string,
    categoryId: string,
    replacementCategoryId: string,
  ): Promise<Flow[]> {
    // Imported dynamically to avoid a circular dependency.
    const { FlowRepository } = await import('./flow.repository');
    const flowRepository = new FlowRepository({
      transactionClient: this.transactionClient,
      firebaseUid: this.firebaseUid,
      correlationId: this.correlationId,
      eventQueue: this.eventQueue,
      suppressEvents: false,
    });
    const { flows } = await flowRepository.updateCategoryReferences(
      pgUserId,
      budgetId,
      categoryId,
      replacementCategoryId,
    );
    return flows;
  }

  /**
   * The delete itself, guarded again in SQL: it removes the row only while no
   * flow and no subcategory points at it. `flows.category_id` is ON DELETE
   * CASCADE, so without this guard any flow that reached the category would
   * be deleted with it. Zero rows back means a dependent is still there:
   * refuse, which rolls the whole transaction (including any flow moves) back.
   */
  private async deleteUnreferenced(
    pgUserId: string,
    budgetId: string,
    categoryId: string,
  ): Promise<void> {
    const deleted = await this.sqlClient<Array<{ id: string }>>`
      DELETE FROM categories c
      WHERE c.id = ${categoryId}::uuid
        AND c.budget_id = ${budgetId}::uuid
        AND EXISTS (
          SELECT 1 FROM budget_access ba
          WHERE ba.budget_id = c.budget_id
            AND ba.shared_with_user_id = ${pgUserId}::uuid
            AND ba.accepted_at IS NOT NULL
            AND ba.permission IN ('edit', 'owner')
        )
        AND NOT EXISTS (SELECT 1 FROM flows f WHERE f.category_id = c.id)
        AND NOT EXISTS (SELECT 1 FROM categories ch WHERE ch.parent_id = c.id)
      RETURNING c.id
    `;
    if (deleted.length > 0) return;

    const remaining = await this.countDeleteDependents(budgetId, categoryId);
    if (remaining.flows > 0) {
      throw new CategoryReplacementRequiredError(remaining.flows);
    }
    if (remaining.children > 0) throw new CategoryHasSubcategoriesError();
    // The row was locked above, so it cannot have vanished; only a lost edit
    // permission gets here. Never report that as a successful delete.
    throw new Error('[CATEGORY DELETE] Category was not deleted.');
  }

  /**
   * One event per delete. When flows moved, a composite carries the category
   * removal and the moved flows together, so a client never sees the category
   * vanish while flows still point at it.
   */
  private async publishDeleteEvent(
    pgUserId: string,
    budgetId: string,
    categoryId: string,
    movedFlows: Flow[],
  ): Promise<void> {
    const sharedUsers = await this.getBudgetUserIds(pgUserId, budgetId);
    // MUST use Firebase UID for SSE routing (SSE connections are keyed by Firebase UID)
    if (!this.firebaseUid) {
      throw new Error(
        '[CATEGORY DELETE] Missing firebaseUid in repository options. SSE events require Firebase UID.',
      );
    }

    if (movedFlows.length > 0) {
      await this.publishEvent(
        createCompositeEvent(
          'deleted',
          [
            { entityType: 'category', entityId: categoryId },
            ...movedFlows.map((flow) => ({
              entityType: 'flow',
              entityId: flow.id,
              data: flow,
            })),
          ],
          budgetId,
          this.firebaseUid,
          this.correlationId,
          { flows: movedFlows },
          sharedUsers,
        ),
      );
      return;
    }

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
