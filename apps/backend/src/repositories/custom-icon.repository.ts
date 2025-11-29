import { BaseRepository, RepositoryOptions } from './base.repository';
import {
  type CustomIcon,
  type CreateCustomIcon,
  type UpdateCustomIcon,
  generateIconKey,
} from '@my-eb-app/shared';
import { createCustomIconEvent, createBulkEvent } from '../types/events';

/**
 * Database row type for custom icons (from v_budget_custom_icons view)
 * The view joins with icon_categories to provide the category name
 */
interface CustomIconRow {
  id: string;
  budget_id: string;
  icon_key: string;
  svg_content: string;
  name: string;
  is_ai_generated: boolean;
  icon_category_id: number | null;
  icon_category: string | null; // From joined icon_categories table
  created_at: Date;
  updated_at: Date;
}

/**
 * CustomIconRepository - Backend repository for custom icon operations
 * Manages user-uploaded and AI-generated icons scoped to budgets
 *
 * Uses normalized icon_categories table for category storage.
 * Accepts category names from API, converts to IDs for storage.
 */
export class CustomIconRepository extends BaseRepository<CustomIcon> {
  constructor(options?: RepositoryOptions) {
    super(options);
  }

  /**
   * Transform database row to frontend format
   */
  private toFrontendFormat(row: CustomIconRow): CustomIcon {
    return {
      id: row.id,
      bgt: row.budget_id,
      key: row.icon_key,
      nm: row.name,
      svg: row.svg_content,
      ai: row.is_ai_generated,
      cat: row.icon_category, // Category name from view join
      created: row.created_at.toISOString(),
      upd: row.updated_at.toISOString(),
    };
  }

  /**
   * Get category ID from category name using database function
   * Returns null if category name is null or not found
   */
  private async getCategoryId(categoryName: string | null | undefined): Promise<number | null> {
    if (!categoryName) return null;

    const [result] = await this.sqlClient<Array<{ id: number | null }>>`
      SELECT fn_get_icon_category_id(${categoryName}) as id
    `;

    return result?.id ?? null;
  }

  /**
   * Get all custom icons for a budget
   */
  async findByBudgetId(budgetId: string): Promise<CustomIcon[]> {
    const result = await this.sqlClient<CustomIconRow[]>`
      SELECT
        id,
        budget_id,
        icon_key,
        svg_content,
        name,
        is_ai_generated,
        icon_category_id,
        icon_category,
        created_at,
        updated_at
      FROM v_budget_custom_icons
      WHERE budget_id = ${budgetId}
      ORDER BY name
    `;

    return result.map((row) => this.toFrontendFormat(row));
  }

  /**
   * Find a single custom icon by ID
   */
  async findById(iconId: string): Promise<CustomIcon | null> {
    const [row] = await this.sqlClient<CustomIconRow[]>`
      SELECT
        id,
        budget_id,
        icon_key,
        svg_content,
        name,
        is_ai_generated,
        icon_category_id,
        icon_category,
        created_at,
        updated_at
      FROM v_budget_custom_icons
      WHERE id = ${iconId}
    `;

    if (!row) return null;
    return this.toFrontendFormat(row);
  }

  /**
   * Find a custom icon by key within a budget
   */
  async findByKey(budgetId: string, iconKey: string): Promise<CustomIcon | null> {
    const [row] = await this.sqlClient<CustomIconRow[]>`
      SELECT
        id,
        budget_id,
        icon_key,
        svg_content,
        name,
        is_ai_generated,
        icon_category_id,
        icon_category,
        created_at,
        updated_at
      FROM v_budget_custom_icons
      WHERE budget_id = ${budgetId}
        AND icon_key = ${iconKey}
    `;

    if (!row) return null;
    return this.toFrontendFormat(row);
  }

  /**
   * Count custom icons for a budget
   */
  async countByBudgetId(budgetId: string): Promise<number> {
    const [result] = await this.sqlClient<Array<{ count: string }>>`
      SELECT COUNT(*)::text as count
      FROM budget_custom_icons
      WHERE budget_id = ${budgetId}
    `;

    return parseInt(result.count, 10);
  }

  /**
   * Count total custom icons for a user (across all owned budgets)
   */
  async countByUserId(userId: string): Promise<number> {
    const [result] = await this.sqlClient<Array<{ count: string }>>`
      SELECT COUNT(*)::text as count
      FROM budget_custom_icons bci
      JOIN budget_access ba ON bci.budget_id = ba.budget_id
      WHERE ba.shared_with_user_id = ${userId}
        AND ba.permission = 'owner'
    `;

    return parseInt(result.count, 10);
  }

  /**
   * Create a new custom icon
   * Accepts category name, converts to category ID for storage
   */
  async create(budgetId: string, icon: CreateCustomIcon): Promise<CustomIcon> {
    // Generate key from name if not provided
    const iconKey = icon.key || generateIconKey(icon.nm);

    // Convert category name to ID
    const categoryId = await this.getCategoryId(icon.cat);

    const [created] = await this.sqlClient<CustomIconRow[]>`
      WITH inserted AS (
        INSERT INTO budget_custom_icons (
          budget_id,
          icon_key,
          svg_content,
          name,
          is_ai_generated,
          icon_category_id
        ) VALUES (
          ${budgetId},
          ${iconKey},
          ${icon.svg},
          ${icon.nm},
          ${icon.ai || false},
          ${categoryId}
        )
        RETURNING *
      )
      SELECT
        i.id,
        i.budget_id,
        i.icon_key,
        i.svg_content,
        i.name,
        i.is_ai_generated,
        i.icon_category_id,
        ic.name AS icon_category,
        i.created_at,
        i.updated_at
      FROM inserted i
      LEFT JOIN icon_categories ic ON i.icon_category_id = ic.id
    `;

    const result = this.toFrontendFormat(created);

    // Publish SSE event for real-time updates
    if (this.firebaseUid) {
      const sharedUsers = await this.getSharedUserIds(budgetId);
      await this.publishEvent(
        createCustomIconEvent(
          'create',
          this.firebaseUid,
          budgetId,
          result.id,
          result,
          this.correlationId,
          sharedUsers,
        ),
      );
    }

    return result;
  }

  /**
   * Update an existing custom icon
   * Accepts category name, converts to category ID for storage
   */
  async update(
    iconId: string,
    updates: UpdateCustomIcon,
  ): Promise<CustomIcon | null> {
    const updateFields: Record<string, unknown> = {};

    if (updates.nm !== undefined) updateFields.name = updates.nm;
    if (updates.svg !== undefined) updateFields.svg_content = updates.svg;

    // Handle category update - convert name to ID
    if (updates.cat !== undefined) {
      const categoryId = await this.getCategoryId(updates.cat);
      updateFields.icon_category_id = categoryId;
    }

    if (Object.keys(updateFields).length === 0) {
      return this.findById(iconId);
    }

    const [updated] = await this.sqlClient<CustomIconRow[]>`
      WITH updated AS (
        UPDATE budget_custom_icons
        SET ${this.sqlClient(updateFields)}, updated_at = NOW() /* sql-injection-ignore: postgres.js helper - safe */
        WHERE id = ${iconId}
        RETURNING *
      )
      SELECT
        u.id,
        u.budget_id,
        u.icon_key,
        u.svg_content,
        u.name,
        u.is_ai_generated,
        u.icon_category_id,
        ic.name AS icon_category,
        u.created_at,
        u.updated_at
      FROM updated u
      LEFT JOIN icon_categories ic ON u.icon_category_id = ic.id
    `;

    if (!updated) return null;

    const result = this.toFrontendFormat(updated);

    // Publish SSE event for real-time updates
    if (this.firebaseUid) {
      const sharedUsers = await this.getSharedUserIds(updated.budget_id);
      await this.publishEvent(
        createCustomIconEvent(
          'update',
          this.firebaseUid,
          updated.budget_id,
          iconId,
          result,
          this.correlationId,
          sharedUsers,
        ),
      );
    }

    return result;
  }

  /**
   * Delete a custom icon
   */
  async delete(iconId: string): Promise<boolean> {
    // Get icon before delete for event data
    const icon = await this.findById(iconId);
    if (!icon) return false;

    const result = await this.sqlClient`
      DELETE FROM budget_custom_icons
      WHERE id = ${iconId}
    `;

    const deleted = result.count > 0;

    // Publish SSE event for real-time updates
    if (deleted && this.firebaseUid) {
      const sharedUsers = await this.getSharedUserIds(icon.bgt);
      await this.publishEvent(
        createCustomIconEvent(
          'delete',
          this.firebaseUid,
          icon.bgt,
          iconId,
          null,
          this.correlationId,
          sharedUsers,
        ),
      );
    }

    return deleted;
  }

  /**
   * Delete all custom icons for a budget
   */
  async deleteByBudgetId(budgetId: string): Promise<number> {
    // Get icons before delete for event data
    const icons = await this.findByBudgetId(budgetId);

    const result = await this.sqlClient`
      DELETE FROM budget_custom_icons
      WHERE budget_id = ${budgetId}
    `;

    const deletedCount = result.count;

    // Publish bulk SSE event for real-time updates
    if (deletedCount > 0 && this.firebaseUid && icons.length > 0) {
      const sharedUsers = await this.getSharedUserIds(budgetId);
      await this.publishEvent(
        createBulkEvent(
          'custom-icon',
          'bulk-delete',
          budgetId,
          icons.map((i) => ({ id: i.id, data: null })),
          { action: 'batch-edit', description: `Deleted ${deletedCount} custom icons` },
          this.firebaseUid,
          this.correlationId,
          sharedUsers,
        ),
      );
    }

    return deletedCount;
  }

  /**
   * Check if an icon key exists within a budget
   */
  async keyExists(budgetId: string, iconKey: string): Promise<boolean> {
    const [result] = await this.sqlClient<Array<{ exists: boolean }>>`
      SELECT EXISTS(
        SELECT 1
        FROM budget_custom_icons
        WHERE budget_id = ${budgetId}
          AND icon_key = ${iconKey}
      ) as exists
    `;

    return result.exists;
  }

  /**
   * Generate a unique icon key within a budget
   * Appends a number suffix if the base key already exists
   */
  async generateUniqueKey(budgetId: string, baseName: string): Promise<string> {
    const baseKey = generateIconKey(baseName);
    let candidateKey = baseKey;
    let suffix = 1;

    while (await this.keyExists(budgetId, candidateKey)) {
      candidateKey = `${baseKey}-${suffix}`;
      suffix++;

      // Safety limit to prevent infinite loops
      if (suffix > 1000) {
        throw new Error('Unable to generate unique icon key');
      }
    }

    return candidateKey;
  }

  /**
   * Bulk insert custom icons (for backup restore)
   * Accepts category names, converts to category IDs for storage
   */
  async bulkCreate(
    budgetId: string,
    icons: Array<{
      key: string;
      nm: string;
      svg: string;
      ai?: boolean;
      cat?: string | null;
    }>,
  ): Promise<CustomIcon[]> {
    if (icons.length === 0) return [];

    // Build category name to ID map for efficient lookup
    const uniqueCategories = [...new Set(icons.map((i) => i.cat).filter(Boolean))] as string[];
    const categoryMap = new Map<string, number>();

    if (uniqueCategories.length > 0) {
      const categoryRows = await this.sqlClient<Array<{ id: number; name: string }>>`
        SELECT id, name FROM icon_categories WHERE name = ANY(${uniqueCategories})
      `;
      for (const row of categoryRows) {
        categoryMap.set(row.name, row.id);
      }
    }

    const values = icons.map((icon) => ({
      budget_id: budgetId,
      icon_key: icon.key,
      svg_content: icon.svg,
      name: icon.nm,
      is_ai_generated: icon.ai || false,
      icon_category_id: icon.cat ? categoryMap.get(icon.cat) ?? null : null,
    }));

    const created = await this.sqlClient<CustomIconRow[]>`
      WITH inserted AS (
        INSERT INTO budget_custom_icons ${this.sqlClient(values)}
        RETURNING *
      )
      SELECT
        i.id,
        i.budget_id,
        i.icon_key,
        i.svg_content,
        i.name,
        i.is_ai_generated,
        i.icon_category_id,
        ic.name AS icon_category,
        i.created_at,
        i.updated_at
      FROM inserted i
      LEFT JOIN icon_categories ic ON i.icon_category_id = ic.id
    `;

    const results = created.map((row) => this.toFrontendFormat(row));

    // Publish bulk SSE event for real-time updates
    if (results.length > 0 && this.firebaseUid) {
      const sharedUsers = await this.getSharedUserIds(budgetId);
      await this.publishEvent(
        createBulkEvent(
          'custom-icon',
          'bulk-create',
          budgetId,
          results.map((i) => ({ id: i.id, data: i })),
          { action: 'batch-edit', description: `Created ${results.length} custom icons` },
          this.firebaseUid,
          this.correlationId,
          sharedUsers,
        ),
      );
    }

    return results;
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

    return shares.map((s) => s.firebase_uid);
  }
}

// Factory function to create repository with options
export function createCustomIconRepository(
  options?: RepositoryOptions,
): CustomIconRepository {
  return new CustomIconRepository(options);
}
