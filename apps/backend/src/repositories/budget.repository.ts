import { BaseRepository } from './base.repository';
import { Budget } from '@my-eb-app/shared/types/budget-tracker';
import { createBudgetChangeEvent, createCompositeChangeEvent } from '../types/events';
import type { BudgetRow } from '../db/types.generated';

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
   * Returns data in exact frontend format, sorted by user's custom sort order
   */
  async findByUserId(userId: string): Promise<Budget[]> {
    // Auto-accept any pending invitations for this user
    await this.autoAcceptPendingInvitations(userId);

    // Query normalized tables and assemble into frontend format
    // Join with user_budget_sort to get user-specific sort order
    const budgets = await this.sqlClient<Array<BudgetRow & { sort_order: number; share_count: number; user_permission: string; share_details_visible_to_all: boolean; is_public: boolean; updated_at: Date }>>`
      WITH budget_list AS (
        SELECT
          b.id,
          b.user_id,
          b.name,
          b.currency,
          b.is_ai_generated,
          b.is_integrated_ai,
          b.share_details_visible_to_all,
          b.is_public,
          b.updated_at,
          'owner'::text as user_permission
        FROM budgets b
        WHERE b.user_id = ${userId}

        UNION

        SELECT
          b.id,
          b.user_id,
          b.name,
          b.currency,
          b.is_ai_generated,
          b.is_integrated_ai,
          b.share_details_visible_to_all,
          b.is_public,
          b.updated_at,
          bs.permission::text as user_permission
        FROM budgets b
        INNER JOIN budget_shares bs ON b.id = bs.budget_id
        WHERE bs.shared_with_user_id = ${userId}
          AND bs.accepted_at IS NOT NULL

        UNION

        SELECT
          b.id,
          b.user_id,
          b.name,
          b.currency,
          b.is_ai_generated,
          b.is_integrated_ai,
          b.share_details_visible_to_all,
          b.is_public,
          b.updated_at,
          'view'::text as user_permission
        FROM budgets b
        INNER JOIN public_budget_users pbu ON b.id = pbu.budget_id
        WHERE pbu.user_id = ${userId}
          AND b.is_public = true
      )
      SELECT
        bl.*,
        COALESCE(ubs.sort_order, 999999) as sort_order,
        COALESCE(
          (
            SELECT COUNT(*)::int
            FROM budget_shares bs
            WHERE bs.budget_id = bl.id
              AND (bs.expires_at IS NULL OR bs.expires_at > NOW())
          ),
          0
        ) as share_count
      FROM budget_list bl
      LEFT JOIN user_budget_sort ubs ON ubs.budget_id = bl.id AND ubs.user_id = ${userId}
      ORDER BY sort_order, bl.name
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
      shrVis: b.share_details_visible_to_all || false,
      ...(b.is_public && { isPub: true }),
      upd: b.updated_at.toISOString()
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
   * Note: Does NOT include user-specific sort order - use findByUserId for that
   */
  async findById(budgetId: string): Promise<Budget | null> {
    const [budget] = await this.sqlClient<Array<{
      id: string;
      user_id: string;
      name: string;
      currency: string;
      is_ai_generated: boolean | null;
      is_integrated_ai: boolean | null;
      share_details_visible_to_all: boolean | null;
      is_public: boolean | null;
      updated_at: Date;
    }>>`
      SELECT
        id,
        user_id,
        name,
        currency,
        is_ai_generated,
        is_integrated_ai,
        share_details_visible_to_all,
        is_public,
        updated_at
      FROM budgets
      WHERE id = ${budgetId}
    `;

    if (!budget) {
      return null;
    }

    // Transform to frontend format (no sort field when fetching by ID)
    const transformed = {
      id: budget.id,
      usr: budget.user_id,
      nm: budget.name,
      cur: budget.currency,
      ...(budget.is_ai_generated && { ai: true }),
      ...(budget.is_integrated_ai && { int: true }),
      shrVis: budget.share_details_visible_to_all || false,
      ...(budget.is_public && { isPub: true }),
      upd: budget.updated_at.toISOString()
    };

    // Don't publish events for read operations
    // this.emit('budget:loaded', transformed);

    return transformed;
  }

  /**
   * Create a new budget
   * Note: User-specific sort order is automatically created by database trigger
   */
  async create(userId: string, data: { nm: string; cur?: string }): Promise<Budget> {
    console.log('🔵 [BUDGET CREATE] Starting budget creation - userId:', userId, 'name:', data.nm, 'correlationId:', this.correlationId);

    return this.executeInTransaction(async () => {
      console.log('🔵 [BUDGET CREATE] Inside transaction - transactionClient:', !!this.transactionClient, 'sqlClient:', this.sqlClient.constructor.name);

      // Insert budget (sort_order no longer stored on budget)
      const [created] = await this.sqlClient<Array<{
        id: string;
        user_id: string;
        name: string;
        currency: string;
        is_ai_generated: boolean;
        is_integrated_ai: boolean;
        updated_at: Date;
      }>>`
        INSERT INTO budgets (
          user_id,
          name,
          currency,
          is_ai_generated,
          is_integrated_ai
        ) VALUES (
          ${userId},
          ${data.nm},
          ${data.cur || 'USD'},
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
        ...(created.is_ai_generated && { ai: true }),
        ...(created.is_integrated_ai && { int: true }),
        upd: created.updated_at.toISOString()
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
   * All fields are optional - only provided fields will be updated
   * Note: sort order is now managed separately via user_budget_sort table
   */
  async update(userId: string, budgetId: string, updates: Partial<{ nm: string; cur: string; ai?: boolean; int?: boolean; shrVis?: boolean }>): Promise<Budget | null> {
    return this.executeInTransaction(async () => {
      // Use database function for safe updates (single UPDATE statement)
      await this.sqlClient`
        SELECT fn_update_budget(
          ${userId}::uuid,
          ${budgetId}::uuid,
          ${updates.nm || null}::text,
          ${updates.cur || null}::text,
          ${updates.ai ?? null}::boolean,
          ${updates.int ?? null}::boolean,
          ${updates.shrVis ?? null}::boolean
        )
      `;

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
   * Update user's sort order for a budget
   * This is a user preference and does NOT require budget edit permission
   */
  async updateUserBudgetSort(userId: string, budgetId: string, newSort: number): Promise<void> {
    // Use database function which verifies user has view access
    await this.sqlClient`
      SELECT fn_update_user_budget_sort(
        ${userId}::uuid,
        ${budgetId}::uuid,
        ${newSort}::numeric
      )
    `;

    // Note: No SSE event needed - sort order is per-user preference
    // Other users don't need to know about this user's sort changes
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
   * Enforces maximum of 100 shares per budget for performance reasons
   */
  async shareBudgetWithUser(
    budgetId: string,
    sharedByUserId: string,
    email: string,
    sharedWithUserId: string | null,
    permission: 'view' | 'edit' | 'owner' = 'view'
  ) {
    // Check if this is an update to an existing share
    const [existingShare] = await this.sqlClient`
      SELECT id FROM budget_shares
      WHERE budget_id = ${budgetId}::uuid
        AND LOWER(shared_with_email) = LOWER(${email})
    `;

    // Only check share limit if this is a new share (not an update)
    if (!existingShare) {
      // Enforce 100 user limit for direct budget sharing (performance constraint)
      // For > 100 users, use Public Budgets feature instead
      const [shareCount] = await this.sqlClient<Array<{ count: number }>>`
        SELECT COUNT(*)::int as count
        FROM budget_shares
        WHERE budget_id = ${budgetId}::uuid
          AND shared_with_user_id IS NOT NULL
          AND accepted_at IS NOT NULL
          AND (expires_at IS NULL OR expires_at > NOW())
      `;

      if (shareCount && shareCount.count >= 100) {
        throw new Error(
          'Budget sharing limit reached (100 users maximum). For unlimited sharing, convert this budget to a Public Budget. See documentation for details.'
        );
      }
    }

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

    // Publish SSE event to notify owner and newly shared user
    if (!this.firebaseUid) {
      throw new Error('[SHARE BUDGET] Missing firebaseUid! Cannot route SSE events.');
    }

    // Fetch the budget to include in event
    const budget = await this.findById(budgetId);
    if (budget) {
      // Get all shared users (including the newly added one)
      const sharedUsers = await this.getSharedUserIds(budgetId);

      // Publish budget update event to all users with access
      await this.publishEvent(
        createBudgetChangeEvent(
          'updated',
          this.firebaseUid,
          budgetId,
          budget,
          sharedUsers,
          this.correlationId
        )
      );
    }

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

      // Publish SSE event to notify owner and affected user
      if (!this.firebaseUid) {
        throw new Error('[UPDATE SHARE PERMISSION] Missing firebaseUid! Cannot route SSE events.');
      }

      // Fetch the budget to include in event
      const budget = await this.findById(budgetId);
      if (budget) {
        // Get all shared users
        const sharedUsers = await this.getSharedUserIds(budgetId);

        // Publish budget update event to all users with access
        await this.publishEvent(
          createBudgetChangeEvent(
            'updated',
            this.firebaseUid,
            budgetId,
            budget,
            sharedUsers,
            this.correlationId
          )
        );
      }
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

      // Publish SSE event to notify owner and removed user
      if (!this.firebaseUid) {
        throw new Error('[REVOKE SHARE] Missing firebaseUid! Cannot route SSE events.');
      }

      // Fetch the budget to include in event
      const budget = await this.findById(budgetId);
      if (budget) {
        // Get current shared users (after deletion)
        const sharedUsersAfter = await this.getSharedUserIds(budgetId);

        // Include the removed user in the notification so they get the event
        const recipientUserIds = [...sharedUsersAfter, sharedWithUserId];

        // Send budget-deleted event to removed user, budget-updated to others
        // The removed user should see the budget disappear from their list
        await this.publishEvent(
          createBudgetChangeEvent(
            'deleted',
            this.firebaseUid,
            budgetId,
            budget,
            recipientUserIds,
            this.correlationId
          )
        );
      }
    }

    return deleted;
  }

  /**
   * Get all shares for a budget
   * Returns both the budget owner AND all shared users
   * @param budgetId Budget ID
   * @param filterUserId Optional: Only return shares for this specific user
   */
  async getBudgetShares(budgetId: string, filterUserId?: string) {
    if (filterUserId) {
      // Filter to only return the specified user's share
      return await this.sqlClient`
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
          AND bs.shared_with_user_id = ${filterUserId}::uuid
      `;
    }

    // Return all shares (owner + shared users)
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

  /**
   * Make a budget public
   * PERMANENTLY DELETES all direct shares in the same transaction
   * Public budgets use unlimited opt-in subscriptions instead of direct shares
   * Returns the number of shares that were deleted
   */
  async makeBudgetPublic(userId: string, budgetId: string): Promise<{ deletedShareCount: number }> {
    return this.executeInTransaction(async () => {
      // Verify user is the owner
      const budget = await this.findById(budgetId);
      if (!budget || budget.usr !== userId) {
        throw new Error('Only the budget owner can make it public');
      }

      // Check if already public
      const [existing] = await this.sqlClient<Array<{ is_public: boolean }>>`
        SELECT is_public FROM budgets WHERE id = ${budgetId}::uuid
      `;

      if (existing?.is_public) {
        throw new Error('Budget is already public');
      }

      // Get shared users BEFORE deletion (for SSE notifications)
      const sharedUsers = await this.getSharedUserIds(budgetId);

      // Count shares that will be deleted
      const [shareCount] = await this.sqlClient<Array<{ count: number }>>`
        SELECT COUNT(*)::int as count
        FROM budget_shares
        WHERE budget_id = ${budgetId}::uuid
      `;

      // Delete all shares for this budget
      await this.sqlClient`
        DELETE FROM budget_shares
        WHERE budget_id = ${budgetId}::uuid
      `;

      // Set budget to public and disable share details visibility
      await this.sqlClient`
        UPDATE budgets
        SET
          is_public = true,
          share_details_visible_to_all = false,
          updated_at = NOW()
        WHERE id = ${budgetId}::uuid
      `;

      // Publish event
      if (!this.firebaseUid) {
        throw new Error('[MAKE PUBLIC] Missing firebaseUid! Cannot route SSE events.');
      }

      await this.publishEvent(
        createBudgetChangeEvent(
          'updated',
          this.firebaseUid,
          budgetId,
          { ...budget, isPub: true },
          sharedUsers,
          this.correlationId
        )
      );

      return { deletedShareCount: shareCount?.count || 0 };
    });
  }

  /**
   * Make a budget private (remove public status)
   * Budget returns to owner-only access
   */
  async makeBudgetPrivate(userId: string, budgetId: string): Promise<void> {
    return this.executeInTransaction(async () => {
      // Verify user is the owner
      const budget = await this.findById(budgetId);
      if (!budget || budget.usr !== userId) {
        throw new Error('Only the budget owner can make it private');
      }

      // Check if already private
      const [existing] = await this.sqlClient<Array<{ is_public: boolean }>>`
        SELECT is_public FROM budgets WHERE id = ${budgetId}::uuid
      `;

      if (!existing?.is_public) {
        throw new Error('Budget is already private');
      }

      // Set budget to private
      await this.sqlClient`
        UPDATE budgets
        SET is_public = false, updated_at = NOW()
        WHERE id = ${budgetId}::uuid
      `;

      // Publish event (no shared users for private budget)
      if (!this.firebaseUid) {
        throw new Error('[MAKE PRIVATE] Missing firebaseUid! Cannot route SSE events.');
      }

      await this.publishEvent(
        createBudgetChangeEvent(
          'updated',
          this.firebaseUid,
          budgetId,
          { ...budget, isPub: false },
          [],
          this.correlationId
        )
      );
    });
  }

  /**
   * Add a public budget to user's list
   * Validates that budget is public and user is not the owner
   */
  async addPublicBudget(userId: string, budgetId: string): Promise<{ id: string }> {
    const [result] = await this.sqlClient<Array<{ fn_add_public_budget: string }>>`
      SELECT fn_add_public_budget(${userId}::uuid, ${budgetId}::uuid)
    `;

    if (!result) {
      throw new Error('Failed to add public budget');
    }

    return { id: result.fn_add_public_budget };
  }

  /**
   * Remove a public budget from user's list
   * Returns true if budget was removed, false if it wasn't in their list
   */
  async removePublicBudget(userId: string, budgetId: string): Promise<boolean> {
    const [result] = await this.sqlClient<Array<{ fn_remove_public_budget: boolean }>>`
      SELECT fn_remove_public_budget(${userId}::uuid, ${budgetId}::uuid)
    `;

    return result?.fn_remove_public_budget || false;
  }

  /**
   * Get public budget details (for unauthenticated viewing)
   * Only returns data if budget is public
   */
  async getPublicBudgetDetails(budgetId: string): Promise<Budget | null> {
    const [budget] = await this.sqlClient<Array<{
      id: string;
      user_id: string;
      name: string;
      currency: string;
      is_ai_generated: boolean | null;
      is_integrated_ai: boolean | null;
      is_public: boolean;
      updated_at: Date;
    }>>`
      SELECT
        id,
        user_id,
        name,
        currency,
        is_ai_generated,
        is_integrated_ai,
        is_public,
        updated_at
      FROM budgets
      WHERE id = ${budgetId}::uuid
        AND is_public = true
    `;

    if (!budget) {
      return null;
    }

    return {
      id: budget.id,
      usr: budget.user_id,
      nm: budget.name,
      cur: budget.currency,
      ...(budget.is_ai_generated && { ai: true }),
      ...(budget.is_integrated_ai && { int: true }),
      isPub: true,
      upd: budget.updated_at.toISOString()
    };
  }

  /**
   * Check if user has already added a public budget to their list
   */
  async hasAddedPublicBudget(userId: string, budgetId: string): Promise<boolean> {
    const [result] = await this.sqlClient<Array<{ exists: boolean }>>`
      SELECT EXISTS(
        SELECT 1
        FROM public_budget_users
        WHERE user_id = ${userId}::uuid
          AND budget_id = ${budgetId}::uuid
      ) as exists
    `;

    return result?.exists || false;
  }

  /**
   * Get budget visibility settings and public status
   */
  async getBudgetVisibilitySettings(budgetId: string): Promise<{
    shareDetailsVisibleToAll: boolean;
    isPublic: boolean;
    userId: string;
  } | null> {
    const [budget] = await this.sqlClient<Array<{
      share_details_visible_to_all: boolean;
      is_public: boolean;
      user_id: string;
    }>>`
      SELECT share_details_visible_to_all, is_public, user_id
      FROM budgets
      WHERE id = ${budgetId}::uuid
    `;

    if (!budget) {
      return null;
    }

    return {
      shareDetailsVisibleToAll: budget.share_details_visible_to_all || false,
      isPublic: budget.is_public || false,
      userId: budget.user_id
    };
  }

  /**
   * Revoke share by email (for pending invitations)
   */
  async revokeShareByEmail(budgetId: string, email: string): Promise<boolean> {
    const [deleted] = await this.sqlClient`
      DELETE FROM budget_shares
      WHERE budget_id = ${budgetId}::uuid
        AND shared_with_email = ${email}
      RETURNING *
    `;

    if (deleted) {
      this.emit('budget:share-revoked', { budgetId, email });

      // Note: For pending invitations (no user_id yet), we can't send SSE events
      // because SSE requires a Firebase UID for routing. The user will see the
      // updated state when they next load the app or if they accept after revocation.
    }

    return !!deleted;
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