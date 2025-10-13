import { BaseRepository } from './base.repository';
import { Budget } from '@my-eb-app/shared/types/budget-tracker';
import { createBudgetChangeEvent, createCompositeChangeEvent } from '../types/events';
import type { BudgetRow } from '../types/database.types';

/**
 * BudgetRepository - Stateless backend repository for budget operations
 *
 * Note: This repository is stateless and does not maintain any in-memory state.
 * For SSE (Server-Sent Events), EventEmitter can be used to emit events.
 */
export class BudgetRepository extends BaseRepository<Budget> {
  /**
   * Auto-accept any pending budget share invitations for a user
   * Helper to eliminate code duplication
   */
  private async autoAcceptPendingInvitations(userId: string, budgetId?: string): Promise<void> {
    const [user] = await this.sqlClient`
      SELECT email FROM users WHERE id = ${userId}::uuid
    `;

    if (user?.email) {
      if (budgetId) {
        // Accept for specific budget
        await this.sqlClient`
          UPDATE budget_shares
          SET
            shared_with_user_id = ${userId}::uuid,
            accepted_at = NOW()
          WHERE budget_id = ${budgetId}::uuid
            AND LOWER(shared_with_email) = LOWER(${user.email})
            AND accepted_at IS NULL
        `;
      } else {
        // Accept all pending invitations for this user
        await this.sqlClient`
          UPDATE budget_shares
          SET
            shared_with_user_id = ${userId}::uuid,
            accepted_at = NOW()
          WHERE LOWER(shared_with_email) = LOWER(${user.email})
            AND accepted_at IS NULL
        `;
      }
    }
  }

  /**
   * Load all budgets for a user (owned and shared)
   * Returns data in exact frontend format
   */
  async findByUserId(userId: string): Promise<Budget[]> {
    // Auto-accept any pending invitations for this user
    await this.autoAcceptPendingInvitations(userId);

    // Query normalized tables and assemble into frontend format
    const budgets = await this.sqlClient<Array<BudgetRow & { share_count: number; user_permission: string; share_details_visible_to_all: boolean }>>`
      WITH budget_list AS (
        SELECT
          b.id,
          b.user_id,
          b.name,
          b.currency,
          b.sort_order,
          b.is_ai_generated,
          b.is_integrated_ai,
          b.share_details_visible_to_all,
          'owner'::text as user_permission
        FROM budgets b
        WHERE b.user_id = ${userId}

        UNION

        SELECT
          b.id,
          b.user_id,
          b.name,
          b.currency,
          b.sort_order,
          b.is_ai_generated,
          b.is_integrated_ai,
          b.share_details_visible_to_all,
          bs.permission::text as user_permission
        FROM budgets b
        INNER JOIN budget_shares bs ON b.id = bs.budget_id
        WHERE bs.shared_with_user_id = ${userId}
          AND bs.accepted_at IS NOT NULL
      )
      SELECT
        bl.*,
        COALESCE(
          (
            SELECT COUNT(*)::int
            FROM budget_shares bs
            WHERE bs.budget_id = bl.id
              AND bs.shared_with_user_id IS NOT NULL
              AND bs.accepted_at IS NOT NULL
              AND (bs.expires_at IS NULL OR bs.expires_at > NOW())
          ),
          0
        ) as share_count
      FROM budget_list bl
      ORDER BY bl.sort_order, bl.name
    `;

    // Transform to frontend format
    const transformed = budgets.map(b => ({
      id: b.id,
      usr: b.user_id,
      nm: b.name,
      cur: b.currency,
      sort: b.sort_order,
      ...(b.is_ai_generated && { ai: true }),
      ...(b.is_integrated_ai && { int: true }),
      ...(b.share_count > 0 && { shrCnt: b.share_count }),
      perm: b.user_permission as 'owner' | 'edit' | 'view',
      shrVis: b.share_details_visible_to_all || false
    }));

    // Don't publish events for read operations
    // this.emit('budgets:loaded', { userId, budgets: transformed });

    return transformed;
  }

  /**
   * Check if a user has access to a budget (owned or shared)
   * Also automatically accepts pending invitations
   */
  async userHasAccess(userId: string, budgetId: string): Promise<boolean> {
    // Auto-accept any pending invitations for this budget
    await this.autoAcceptPendingInvitations(userId, budgetId);

    // Now check access
    const [result] = await this.sqlClient`
      SELECT EXISTS(
        -- User owns the budget
        SELECT 1 FROM budgets
        WHERE id = ${budgetId}::uuid
        AND user_id = ${userId}::uuid

        UNION

        -- User has the budget shared with them
        SELECT 1 FROM budget_shares bs
        JOIN budgets b ON b.id = bs.budget_id
        WHERE bs.budget_id = ${budgetId}::uuid
        AND bs.shared_with_user_id = ${userId}::uuid
        AND bs.accepted_at IS NOT NULL
        AND (bs.expires_at IS NULL OR bs.expires_at > NOW())
      ) as has_access
    `;
    return result?.has_access || false;
  }

  /**
   * Find a single budget by ID
   */
  async findById(budgetId: string): Promise<Budget | null> {
    const [budget] = await this.sqlClient<Array<{
      id: string;
      user_id: string;
      name: string;
      currency: string;
      sort_order: number;
      is_ai_generated: boolean | null;
      is_integrated_ai: boolean | null;
      share_details_visible_to_all: boolean | null;
    }>>`
      SELECT * FROM budgets WHERE id = ${budgetId}
    `;

    if (!budget) {
      return null;
    }

    // Transform to frontend format
    const transformed = {
      id: budget.id,
      usr: budget.user_id,
      nm: budget.name,
      cur: budget.currency,
      sort: budget.sort_order,
      ...(budget.is_ai_generated && { ai: true }),
      ...(budget.is_integrated_ai && { int: true }),
      shrVis: budget.share_details_visible_to_all || false
    };

    // Don't publish events for read operations
    // this.emit('budget:loaded', transformed);

    return transformed;
  }

  /**
   * Create a new budget
   */
  async create(userId: string, data: { nm: string; cur?: string; so: number }): Promise<Budget> {
    console.log('🔵 [BUDGET CREATE] Starting budget creation - userId:', userId, 'name:', data.nm, 'correlationId:', this.correlationId);

    return this.executeInTransaction(async () => {
      console.log('🔵 [BUDGET CREATE] Inside transaction - transactionClient:', !!this.transactionClient, 'sqlClient:', this.sqlClient.constructor.name);

      // Insert budget directly (sort calculated by caller)
      const [created] = await this.sqlClient<Array<{
        id: string;
        user_id: string;
        name: string;
        currency: string;
        sort_order: number;
        is_ai_generated: boolean;
        is_integrated_ai: boolean;
      }>>`
        INSERT INTO budgets (
          user_id,
          name,
          currency,
          sort_order,
          is_ai_generated,
          is_integrated_ai
        ) VALUES (
          ${userId},
          ${data.nm},
          ${data.cur || 'USD'},
          ${data.so},
          false,
          false
        )
        RETURNING *
      `;

      console.log('🔵 [BUDGET CREATE] Budget inserted - id:', created.id, 'name:', created.name);

      // Update user's last selected budget
      await this.sqlClient`
        UPDATE user_settings
        SET last_selected_budget_id = ${created.id}, updated_at = NOW()
        WHERE user_id = ${userId}
      `;

      const budget = {
        id: created.id,
        usr: created.user_id,
        nm: created.name,
        cur: created.currency,
        sort: created.sort_order,
        ...(created.is_ai_generated && { ai: true }),
        ...(created.is_integrated_ai && { int: true })
      };

      console.log('🔵 [BUDGET CREATE] About to publishEvent - eventType: budget:created');

      // Publish event to Pub/Sub for SSE distribution (will be queued in transaction)
      // MUST use Firebase UID for SSE routing (SSE connections are keyed by Firebase UID)
      if (!this.firebaseUid) {
        throw new Error(`[BUDGET CREATE] Missing firebaseUid! Cannot route SSE events. PostgreSQL ID (${userId}) won't work.`);
      }
      await this.publishEvent(
        createBudgetChangeEvent(
          'created',
          this.firebaseUid,
          budget.id,
          budget,
          undefined, // No shared users yet for new budgets
          this.correlationId
        )
      );

      console.log('🔵 [BUDGET CREATE] publishEvent completed, returning budget');

      return budget;
    });
  }

  /**
   * Update a budget
   */
  async update(userId: string, budgetId: string, updates: Partial<{ nm: string; cur: string; sort: number; ddt?: string; ai?: boolean; int?: boolean; shrVis?: boolean }>): Promise<Budget | null> {
    return this.executeInTransaction(async () => {
      // Use function for safe updates
      await this.sqlClient`
        SELECT fn_update_budget(
          ${userId}::uuid,
          ${budgetId}::uuid,
          ${updates.nm || null}::text,
          ${updates.cur || null}::text
        )
      `;

      // Update sort order if provided (stored procedure doesn't handle this)
      if (updates.sort !== undefined) {
        await this.sqlClient`
          UPDATE budgets
          SET sort_order = ${updates.sort}, updated_at = NOW()
          WHERE id = ${budgetId}::uuid AND user_id = ${userId}::uuid
        `;
      }

      // Update AI flags if provided
      if (updates.ai !== undefined) {
        await this.sqlClient`
          UPDATE budgets
          SET is_ai_generated = ${updates.ai}, updated_at = NOW()
          WHERE id = ${budgetId}::uuid AND user_id = ${userId}::uuid
        `;
      }

      if (updates.int !== undefined) {
        await this.sqlClient`
          UPDATE budgets
          SET is_integrated_ai = ${updates.int}, updated_at = NOW()
          WHERE id = ${budgetId}::uuid AND user_id = ${userId}::uuid
        `;
      }

      // Update share visibility if provided
      if (updates.shrVis !== undefined) {
        await this.sqlClient`
          UPDATE budgets
          SET share_details_visible_to_all = ${updates.shrVis}, updated_at = NOW()
          WHERE id = ${budgetId}::uuid AND user_id = ${userId}::uuid
        `;
      }

      const budget = await this.findById(budgetId);

      if (budget) {
        // Get shared users for this budget
        const sharedUsers = await this.getSharedUserIds(budgetId);

        // Publish event to Pub/Sub for SSE distribution (will be queued in transaction)
        // MUST use Firebase UID for SSE routing (SSE connections are keyed by Firebase UID)
        if (!this.firebaseUid) {
          throw new Error(`[BUDGET UPDATE] Missing firebaseUid! Cannot route SSE events. PostgreSQL ID (${userId}) won't work.`);
        }
        await this.publishEvent(
          createBudgetChangeEvent(
            'updated',
            this.firebaseUid,
            budget.id,
            budget,
            sharedUsers,
            this.correlationId
          )
        );
      }

      return budget;
    });
  }

  /**
   * Hard delete a budget (with cascading)
   */
  async delete(userId: string, budgetId: string): Promise<void> {
    // Get shared users BEFORE deletion (otherwise they'll be gone!)
    const sharedUsers = await this.getSharedUserIds(budgetId);

    await this.executeInTransaction(async () => {
      await this.sqlClient`
        SELECT fn_delete_budget(
          ${userId}::uuid,
          ${budgetId}::uuid
        )
      `;

      // Publish composite event for cascade deletion (will be queued in transaction)
      // MUST use Firebase UID for SSE routing (SSE connections are keyed by Firebase UID)
      if (!this.firebaseUid) {
        throw new Error(`[BUDGET DELETE] Missing firebaseUid! Cannot route SSE events. PostgreSQL ID (${userId}) won't work.`);
      }
      await this.publishEvent(
        createCompositeChangeEvent(
          'deleted',
          {
            budgets: [budgetId],
            // The stored procedure handles cascading deletes
          },
          {
            action: 'budget-cascade-delete',
            primaryEntityId: budgetId,
            description: 'Budget and all related data deleted',
          },
          this.firebaseUid,
          budgetId,
          sharedUsers,
          this.correlationId
        )
      );
    });
  }

  /**
   * Update budget sort order
   */
  async updateSortOrder(userId: string, budgetId: string, newSort: number): Promise<void> {
    // Direct SQL update for sort order (doesn't need stored procedure)
    await this.sqlClient`
      UPDATE budgets
      SET sort_order = ${newSort}, updated_at = NOW()
      WHERE id = ${budgetId}::uuid AND user_id = ${userId}::uuid
    `;

    // Emit event for SSE distribution
    const budget = await this.findById(budgetId);
    if (budget) {
      this.emit('budget:sort-updated', budget);
    }
  }

  /**
   * Batch update multiple budgets (for sort order changes)
   */
  async batchUpdateSortOrders(updates: Array<{ id: string; sort: number }>, userId: string): Promise<void> {
    // Update each budget's sort order
    for (const update of updates) {
      await this.sqlClient`
        UPDATE budgets
        SET sort_order = ${update.sort}, updated_at = NOW()
        WHERE id = ${update.id}::uuid AND user_id = ${userId}::uuid
      `;
    }

    this.emit('budgets:sort-updated', updates);
  }

  /**
   * Reorder budgets
   */
  async reorderBudgets(userId: string, budgetIds: string[]): Promise<void> {
    await this.sqlClient`
      SELECT fn_reorder_budgets(
        ${userId}::uuid,
        ${budgetIds}::uuid[]
      )
    `;

    // Don't publish bulk events for reordering - handled client-side
    // this.emit('budgets:reordered', { userId, budgetIds });
  }

  /**
   * Get list of Firebase UIDs that have access to a budget (for SSE event distribution)
   * CRITICAL: Returns Firebase UIDs, not PostgreSQL IDs, because SSE routing is keyed by Firebase UID
   */
  async getSharedUserIds(budgetId: string): Promise<string[]> {
    const shares = await this.sqlClient<Array<{ firebase_uid: string }>>`
      SELECT DISTINCT u.firebase_uid
      FROM budget_shares bs
      INNER JOIN users u ON u.id = bs.shared_with_user_id
      WHERE bs.budget_id = ${budgetId}::uuid
        AND bs.shared_with_user_id IS NOT NULL
        AND bs.accepted_at IS NOT NULL
        AND (bs.expires_at IS NULL OR bs.expires_at > NOW())
    `;

    return shares.map(s => s.firebase_uid);
  }

  /**
   * Check if user can access budget with specific permission
   * Also automatically accepts pending invitations
   *
   * Delegates to fn_user_can_access_budget() for authorization logic (single source of truth)
   */
  async canAccess(userId: string, budgetId: string, permission: 'view' | 'edit' | 'owner' = 'view'): Promise<boolean> {
    // Auto-accept any pending invitations for this budget
    await this.autoAcceptPendingInvitations(userId, budgetId);

    // Delegate to inherited checkAccess() which calls fn_user_can_access_budget()
    // This ensures we use the single source of truth for authorization logic
    return this.checkAccess(userId, budgetId, permission);
  }

  /**
   * Share a budget with another user (deprecated - use shareBudgetWithUser)
   */
  async shareBudget(budgetId: string, sharedByUserId: string, email: string, permission: 'view' | 'edit' | 'owner' = 'view') {
    // Check if user exists by email
    const [sharedWithUser] = await this.sqlClient`
      SELECT id FROM users WHERE LOWER(email) = LOWER(${email})
    `;

    return this.shareBudgetWithUser(
      budgetId,
      sharedByUserId,
      email,
      sharedWithUser?.id || null,
      permission
    );
  }

  /**
   * Share a budget with a user (with proper user ID handling)
   */
  async shareBudgetWithUser(
    budgetId: string,
    sharedByUserId: string,
    email: string,
    sharedWithUserId: string | null,
    permission: 'view' | 'edit' | 'owner' = 'view'
  ) {
    const shareData = {
      budget_id: budgetId,
      shared_by_user_id: sharedByUserId,
      shared_with_email: email,
      shared_with_user_id: sharedWithUserId,
      permission,
      accepted_at: sharedWithUserId ? new Date() : null // Auto-accept if user exists
    };

    const [share] = await this.sqlClient`
      INSERT INTO budget_shares (
        budget_id, shared_by_user_id, shared_with_email,
        shared_with_user_id, permission, accepted_at
      )
      VALUES (
        ${shareData.budget_id}::uuid,
        ${shareData.shared_by_user_id}::uuid,
        ${shareData.shared_with_email},
        ${shareData.shared_with_user_id}::uuid,
        ${shareData.permission},
        ${shareData.accepted_at}
      )
      ON CONFLICT (budget_id, shared_with_email)
      DO UPDATE SET
        permission = EXCLUDED.permission,
        shared_with_user_id = COALESCE(EXCLUDED.shared_with_user_id, budget_shares.shared_with_user_id),
        accepted_at = CASE
          WHEN EXCLUDED.shared_with_user_id IS NOT NULL AND budget_shares.shared_with_user_id IS NULL
          THEN NOW()  -- Set accepted when user is linked for first time
          ELSE COALESCE(budget_shares.accepted_at, EXCLUDED.accepted_at)
        END
      RETURNING *
    `;

    this.emit('budget:shared', { budgetId, sharedWithEmail: email, permission, sharedWithUserId });
    return share;
  }

  /**
   * Accept a budget share invitation
   */
  async acceptShare(budgetId: string, userId: string, email: string) {
    const [updated] = await this.sqlClient`
      UPDATE budget_shares
      SET
        shared_with_user_id = ${userId}::uuid,
        accepted_at = NOW()
      WHERE budget_id = ${budgetId}::uuid
        AND LOWER(shared_with_email) = LOWER(${email})
        AND accepted_at IS NULL
      RETURNING *
    `;

    if (updated) {
      this.emit('budget:share-accepted', { budgetId, userId, email });
    }

    return updated;
  }

  /**
   * Update share permission
   */
  async updateSharePermission(budgetId: string, sharedWithUserId: string, permission: 'view' | 'edit' | 'owner') {
    const [updated] = await this.sqlClient`
      UPDATE budget_shares
      SET permission = ${permission}
      WHERE budget_id = ${budgetId}::uuid
      AND shared_with_user_id = ${sharedWithUserId}::uuid
      RETURNING *
    `;

    if (updated) {
      this.emit('budget:share-updated', { budgetId, sharedWithUserId, permission });
    }

    return updated;
  }

  /**
   * Revoke budget share
   */
  async revokeShare(budgetId: string, sharedWithUserId: string) {
    const [deleted] = await this.sqlClient`
      DELETE FROM budget_shares
      WHERE budget_id = ${budgetId}::uuid
      AND shared_with_user_id = ${sharedWithUserId}::uuid
      RETURNING *
    `;

    if (deleted) {
      this.emit('budget:share-revoked', { budgetId, sharedWithUserId });
    }

    return deleted;
  }

  /**
   * Get all shares for a budget
   * Returns both the budget owner AND all shared users
   */
  async getBudgetShares(budgetId: string) {
    return await this.sqlClient`
      -- Include the budget owner as a "share" with owner permission
      SELECT
        NULL::uuid as id,
        ${budgetId}::uuid as budget_id,
        owner.id as shared_by_user_id,
        owner.id as shared_with_user_id,
        owner.email as shared_with_email,
        'owner'::text as permission,
        b.created_at,
        b.created_at as accepted_at,
        NULL::timestamp as expires_at,
        owner.email as user_email,
        owner.display_name as user_name,
        NULL::text as shared_by_email,
        NULL::text as shared_by_name
      FROM budgets b
      INNER JOIN users owner ON owner.id = b.user_id
      WHERE b.id = ${budgetId}::uuid

      UNION ALL

      -- Include all shared users from budget_shares
      SELECT
        bs.id,
        bs.budget_id,
        bs.shared_by_user_id,
        bs.shared_with_user_id,
        bs.shared_with_email,
        bs.permission,
        bs.created_at,
        bs.accepted_at,
        bs.expires_at,
        u.email as user_email,
        u.display_name as user_name,
        shared_by.email as shared_by_email,
        shared_by.display_name as shared_by_name
      FROM budget_shares bs
      LEFT JOIN users u ON u.id = bs.shared_with_user_id
      LEFT JOIN users shared_by ON shared_by.id = bs.shared_by_user_id
      WHERE bs.budget_id = ${budgetId}::uuid

      ORDER BY permission DESC, created_at ASC
    `;
  }

  /**
   * Get the current user's permission level for a budget
   * Returns 'owner' if user owns the budget, otherwise returns their share permission
   *
   * Uses the shared authorization logic (fn_user_can_access_budget) to determine permission
   */
  async getUserPermission(userId: string, budgetId: string): Promise<'view' | 'edit' | 'owner'> {
    // Auto-accept any pending invitations for this budget
    await this.autoAcceptPendingInvitations(userId, budgetId);

    // Check permission levels from highest to lowest using shared authorization logic
    // This ensures we use the same logic as canAccess/checkAccess
    if (await this.checkAccess(userId, budgetId, 'owner')) {
      return 'owner';
    }
    if (await this.checkAccess(userId, budgetId, 'edit')) {
      return 'edit';
    }
    if (await this.checkAccess(userId, budgetId, 'view')) {
      return 'view';
    }

    // If no access at all, return 'view' as default (though they shouldn't have access)
    return 'view';
  }
}

// Export singleton instance for backend use (deprecated - use factory function instead)
export const budgetRepository = new BudgetRepository();

/**
 * Factory function to create a new BudgetRepository instance with options
 * Use this in route handlers to ensure request isolation
 */
export function createBudgetRepository(options?: import('./base.repository').RepositoryOptions): BudgetRepository {
  return new BudgetRepository(options);
}