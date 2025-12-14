import { BaseRepository } from './base.repository';
import { Budget } from '@my-eb-app/shared/types/budget-tracker';
import {
  createBudgetChangeEvent,
  createCompositeChangeEvent,
} from '../types/events';
import type { BudgetRow } from '../db/types.generated';

/**
 * BudgetRepository - Stateless backend repository for budget operations
 *
 * Note: This repository is stateless and does not maintain any in-memory state.
 * For SSE (Server-Sent Events), EventEmitter can be used to emit events.
 */
export class BudgetRepository extends BaseRepository<Budget> {
  /**
   * Auto-accept any pending budget access invitations for a user
   * Helper to eliminate code duplication
   */
  private async autoAcceptPendingInvitations(
    userId: string,
    userEmail: string,
    budgetId?: string,
  ): Promise<void> {
    if (!userEmail) {
      return; // Cannot auto-accept without email
    }

    if (budgetId) {
      // Accept for specific budget
      await this.sqlClient`
        UPDATE budget_access
        SET
          shared_with_user_id = ${userId}::uuid,
          accepted_at = NOW()
        WHERE budget_id = ${budgetId}::uuid
          AND LOWER(shared_with_email) = LOWER(${userEmail})
          AND accepted_at IS NULL
      `;
    } else {
      // Accept all pending invitations for this user
      await this.sqlClient`
        UPDATE budget_access
        SET
          shared_with_user_id = ${userId}::uuid,
          accepted_at = NOW()
        WHERE LOWER(shared_with_email) = LOWER(${userEmail})
          AND accepted_at IS NULL
      `;
    }
  }

  /**
   * Load all budgets for a user (owned and shared)
   * Returns data in exact frontend format, sorted by user's custom sort order
   */
  async findByUserId(userId: string, userEmail?: string): Promise<Budget[]> {
    // Auto-accept any pending invitations for this user
    if (userEmail) {
      await this.autoAcceptPendingInvitations(userId, userEmail);
    }

    // Query normalized tables and assemble into frontend format
    // Join with user_budget_sort to get user-specific sort order
    // NOTE: budgets.user_id removed - ownership determined by budget_access
    const budgets = await this.sqlClient<
      Array<
        Omit<BudgetRow, 'user_id'> & {
          sort_order: number;
          share_count: number;
          user_permission: string;
          share_details_visible_to_all: boolean;
          is_public: boolean;
          theme_id: string | null;
          icon_set_id: string | null;
          updated_at: Date;
        }
      >
    >`
      WITH budget_list AS (
        -- Budgets owned by user (via budget_access)
        SELECT
          b.id,
          b.name,
          b.currency,
          b.is_ai_generated,
          b.is_integrated_ai,
          b.share_details_visible_to_all,
          b.is_public,
          b.theme_id,
          b.icon_set_id,
          b.updated_at,
          ba.permission::text as user_permission
        FROM budgets b
        INNER JOIN budget_access ba ON b.id = ba.budget_id
        WHERE ba.shared_with_user_id = ${userId}
          AND ba.accepted_at IS NOT NULL

        UNION

        -- Public budgets user has subscribed to
        SELECT
          b.id,
          b.name,
          b.currency,
          b.is_ai_generated,
          b.is_integrated_ai,
          b.share_details_visible_to_all,
          b.is_public,
          b.theme_id,
          b.icon_set_id,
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
            FROM budget_access ba
            WHERE ba.budget_id = bl.id
              AND (ba.shared_with_user_id IS NULL OR ba.shared_with_user_id != ${userId}::uuid)
              AND (ba.expires_at IS NULL OR ba.expires_at > NOW())
          ),
          0
        ) as share_count
      FROM budget_list bl
      LEFT JOIN user_budget_sort ubs ON ubs.budget_id = bl.id AND ubs.user_id = ${userId}
      ORDER BY sort_order, bl.name
    `;

    // Transform to frontend format
    // NOTE: usr field removed - budget ownership is now in budget_access
    const transformed = budgets.map((b) => ({
      id: b.id,
      nm: b.name,
      cur: b.currency,
      sort: b.sort_order,
      ...(b.is_ai_generated && { ai: true }),
      ...(b.is_integrated_ai && { int: true }),
      ...(b.share_count > 0 && { shrCnt: b.share_count }),
      perm: b.user_permission as 'owner' | 'edit' | 'view',
      shrVis: b.share_details_visible_to_all || false,
      ...(b.is_public && { isPub: true }),
      ...(b.theme_id && { thmId: b.theme_id }),
      ...(b.icon_set_id && { icnSetId: b.icon_set_id }),
      upd: b.updated_at.toISOString(),
    }));

    // Don't publish events for read operations
    // this.emit('budgets:loaded', { userId, budgets: transformed });

    return transformed;
  }

  /**
   * Check if a user has access to a budget (owned or shared)
   * Also automatically accepts pending invitations
   */
  async userHasAccess(
    userId: string,
    budgetId: string,
    userEmail?: string,
  ): Promise<boolean> {
    // Auto-accept any pending invitations for this budget
    if (userEmail) {
      await this.autoAcceptPendingInvitations(userId, userEmail, budgetId);
    }

    // Now check access via budget_access or public subscription
    // NOTE: budgets.user_id removed - budget_access is the only source of truth
    const [result] = await this.sqlClient`
      SELECT EXISTS(
        -- User has access via budget_access (any permission level)
        SELECT 1 FROM budget_access ba
        WHERE ba.budget_id = ${budgetId}::uuid
          AND ba.shared_with_user_id = ${userId}::uuid
          AND ba.accepted_at IS NOT NULL
          AND (ba.expires_at IS NULL OR ba.expires_at > NOW())

        UNION

        -- User has access via public budget subscription
        SELECT 1 FROM budgets b
        INNER JOIN public_budget_users pbu ON b.id = pbu.budget_id
        WHERE b.id = ${budgetId}::uuid
          AND pbu.user_id = ${userId}::uuid
          AND b.is_public = true
      ) as has_access
    `;
    return result?.has_access || false;
  }

  /**
   * Find a single budget by ID
   * Note: Does NOT include user-specific sort order - use findByUserId for that
   * @param budgetId Budget ID to find
   * @param forUserId Optional user ID - if provided, includes share count excluding this user
   */
  async findById(budgetId: string, forUserId?: string): Promise<Budget | null> {
    // NOTE: budgets.user_id removed - budget ownership is now in budget_access
    // row-security-ignore: Generic lookup function - access verification is caller's responsibility
    const [budget] = await this.sqlClient<
      Array<{
        id: string;
        name: string;
        currency: string;
        is_ai_generated: boolean | null;
        is_integrated_ai: boolean | null;
        share_details_visible_to_all: boolean | null;
        is_public: boolean | null;
        theme_id: string | null;
        icon_set_id: string | null;
        updated_at: Date;
        share_count?: number;
      }>
    >`
      SELECT
        b.id,
        b.name,
        b.currency,
        b.is_ai_generated,
        b.is_integrated_ai,
        b.share_details_visible_to_all,
        b.is_public,
        b.theme_id,
        b.icon_set_id,
        b.updated_at
        ${
          forUserId
            ? this.sqlClient`, COALESCE(
          (
            SELECT COUNT(*)::int
            FROM budget_access ba
            WHERE ba.budget_id = b.id
              AND (ba.shared_with_user_id IS NULL OR ba.shared_with_user_id != ${forUserId}::uuid)
              AND (ba.expires_at IS NULL OR ba.expires_at > NOW())
          ),
          0
        ) as share_count`
            // row-security-ignore: Empty SQL fragment for conditional column - main query has no access check because it's a generic lookup
            : this.sqlClient``
        }
      FROM budgets b
      WHERE b.id = ${budgetId}
    `;

    if (!budget) {
      return null;
    }

    // Transform to frontend format (no sort field when fetching by ID)
    // NOTE: usr field removed
    const transformed = {
      id: budget.id,
      nm: budget.name,
      cur: budget.currency,
      ...(budget.is_ai_generated && { ai: true }),
      ...(budget.is_integrated_ai && { int: true }),
      ...(forUserId &&
        budget.share_count !== undefined &&
        budget.share_count > 0 && { shrCnt: budget.share_count }),
      shrVis: budget.share_details_visible_to_all || false,
      ...(budget.is_public && { isPub: true }),
      ...(budget.theme_id && { thmId: budget.theme_id }),
      ...(budget.icon_set_id && { icnSetId: budget.icon_set_id }),
      upd: budget.updated_at.toISOString(),
    };

    // Don't publish events for read operations
    // this.emit('budget:loaded', transformed);

    return transformed;
  }

  /**
   * Validate that a theme exists and the user has access to it
   * Theme must belong to user OR be public
   */
  private async validateThemeAccess(userId: string, themeId: string): Promise<boolean> {
    const [result] = await this.sqlClient<[{ exists: boolean }]>`
      SELECT EXISTS(
        SELECT 1 FROM user_themes
        WHERE id = ${themeId}::uuid
          AND (user_id = ${userId}::uuid OR is_public = TRUE)
      ) as exists
    `;
    return result?.exists ?? false;
  }

  /**
   * Validate that an icon set exists and the user has access to it
   * Icon set must belong to user OR be public
   */
  private async validateIconSetAccess(userId: string, iconSetId: string): Promise<boolean> {
    const [result] = await this.sqlClient<[{ exists: boolean }]>`
      SELECT EXISTS(
        SELECT 1 FROM icon_sets
        WHERE id = ${iconSetId}::uuid
          AND (creator_id = ${userId}::uuid OR is_public = TRUE)
      ) as exists
    `;
    return result?.exists ?? false;
  }

  /**
   * Create a new budget
   * Note: Automatically creates owner entry in budget_access and user_budget_sort via triggers
   */
  async create(
    userId: string,
    data: { nm: string; cur?: string; thmId?: string; icnSetId?: string },
  ): Promise<Budget> {
    return this.executeInTransaction(async () => {
      // Validate theme exists and user has access
      if (data.thmId) {
        const hasAccess = await this.validateThemeAccess(userId, data.thmId);
        if (!hasAccess) {
          throw new Error(`Theme not found or not accessible: ${data.thmId}`);
        }
      }

      // Validate icon set exists and user has access
      if (data.icnSetId) {
        const hasAccess = await this.validateIconSetAccess(userId, data.icnSetId);
        if (!hasAccess) {
          throw new Error(`Icon set not found or not accessible: ${data.icnSetId}`);
        }
      }

      // Insert budget (user_id removed - ownership established via budget_access)
      // Explicitly generate UUID since some DB configurations may not have uuid-ossp DEFAULT working
      const budgetId = crypto.randomUUID();
      const [created] = await this.sqlClient<
        Array<{
          id: string;
          name: string;
          currency: string;
          is_ai_generated: boolean;
          is_integrated_ai: boolean;
          theme_id: string | null;
          icon_set_id: string | null;
          updated_at: Date;
        }>
      >`
        INSERT INTO budgets (
          id,
          name,
          currency,
          is_ai_generated,
          is_integrated_ai,
          theme_id,
          icon_set_id
        ) VALUES (
          ${budgetId}::uuid,
          ${data.nm},
          ${data.cur || 'USD'},
          false,
          false,
          ${data.thmId || null}::uuid,
          ${data.icnSetId || null}::uuid
        )
        RETURNING *
      `;

      // Get user's email for budget_access entry
      const [user] = await this.sqlClient<Array<{ email: string }>>`
        SELECT email FROM users WHERE id = ${userId}::uuid
      `;

      if (!user) {
        throw new Error(`[BUDGET CREATE] User not found: ${userId}`);
      }

      // Create owner entry in budget_access (establishes ownership)
      await this.sqlClient`
        INSERT INTO budget_access (
          budget_id,
          shared_by_user_id,
          shared_with_email,
          shared_with_user_id,
          permission,
          accepted_at,
          created_at
        ) VALUES (
          ${created.id}::uuid,
          ${userId}::uuid,
          ${user.email},
          ${userId}::uuid,
          'owner',
          NOW(),
          NOW()
        )
      `;

      // Update user's last selected budget
      await this.sqlClient`
        UPDATE user_settings
        SET last_selected_budget_id = ${created.id}, updated_at = NOW()
        WHERE user_id = ${userId}
      `;

      const budget = {
        id: created.id,
        nm: created.name,
        cur: created.currency,
        ...(created.is_ai_generated && { ai: true }),
        ...(created.is_integrated_ai && { int: true }),
        ...(created.theme_id && { thmId: created.theme_id }),
        ...(created.icon_set_id && { icnSetId: created.icon_set_id }),
        upd: created.updated_at.toISOString(),
      };

      // Publish event to Pub/Sub for SSE distribution (will be queued in transaction)
      // MUST use Firebase UID for SSE routing (SSE connections are keyed by Firebase UID)
      if (!this.firebaseUid) {
        throw new Error(
          `[BUDGET CREATE] Missing firebaseUid! Cannot route SSE events. PostgreSQL ID (${userId}) won't work.`,
        );
      }
      await this.publishEvent(
        createBudgetChangeEvent(
          'created',
          this.firebaseUid,
          budget.id,
          budget,
          undefined, // No other shared users yet for new budgets
          this.correlationId,
        ),
      );

      return budget;
    });
  }

  /**
   * Update a budget
   * All fields are optional - only provided fields will be updated
   * Note: sort order is now managed separately via user_budget_sort table
   */
  async update(
    userId: string,
    budgetId: string,
    updates: Partial<{
      nm: string;
      cur: string;
      ai?: boolean;
      int?: boolean;
      shrVis?: boolean;
      thmId?: string | null;
      icnSetId?: string | null;
    }>,
  ): Promise<Budget | null> {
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

      // Handle theme_id and icon_set_id updates separately (not in fn_update_budget yet)
      if (updates.thmId !== undefined || updates.icnSetId !== undefined) {
        // Verify user has edit permission before updating
        const hasAccess = await this.checkAccess(userId, budgetId, 'edit');
        if (!hasAccess) {
          throw new Error('User does not have permission to edit this budget');
        }

        // Update theme_id if provided (validate it exists first, unless setting to null)
        if (updates.thmId !== undefined) {
          if (updates.thmId !== null) {
            const themeExists = await this.validateThemeAccess(userId, updates.thmId);
            if (!themeExists) {
              throw new Error(`Theme not found or not accessible: ${updates.thmId}`);
            }
          }
          await this.sqlClient`
            UPDATE budgets b
            SET theme_id = ${updates.thmId}::uuid, updated_at = NOW()
            WHERE b.id = ${budgetId}::uuid
              AND EXISTS (
                SELECT 1 FROM budget_access ba
                WHERE ba.budget_id = b.id
                  AND ba.shared_with_user_id = ${userId}::uuid
                  AND ba.permission IN ('owner', 'edit')
                  AND ba.accepted_at IS NOT NULL
              )
          `;
        }

        // Update icon_set_id if provided (validate it exists first, unless setting to null)
        if (updates.icnSetId !== undefined) {
          if (updates.icnSetId !== null) {
            const iconSetExists = await this.validateIconSetAccess(userId, updates.icnSetId);
            if (!iconSetExists) {
              throw new Error(`Icon set not found or not accessible: ${updates.icnSetId}`);
            }
          }
          await this.sqlClient`
            UPDATE budgets b
            SET icon_set_id = ${updates.icnSetId}::uuid, updated_at = NOW()
            WHERE b.id = ${budgetId}::uuid
              AND EXISTS (
                SELECT 1 FROM budget_access ba
                WHERE ba.budget_id = b.id
                  AND ba.shared_with_user_id = ${userId}::uuid
                  AND ba.permission IN ('owner', 'edit')
                  AND ba.accepted_at IS NOT NULL
              )
          `;
        }
      }

      // Publish personalized SSE events to all users with access
      if (!this.firebaseUid) {
        throw new Error(
          `[BUDGET UPDATE] Missing firebaseUid! Cannot route SSE events. PostgreSQL ID (${userId}) won't work.`,
        );
      }

      await this.publishBudgetUpdateToAllUsers('updated', budgetId);

      // Return the budget for the requesting user with their personalized share count
      return await this.findById(budgetId, userId);
    });
  }

  /**
   * Get the count of accepted owners for a budget
   * Used for ownership rule validation
   */
  async getOwnerCount(budgetId: string): Promise<number> {
    const [result] = await this.sqlClient<Array<{ count: number }>>`
      SELECT COUNT(*)::int as count
      FROM budget_access
      WHERE budget_id = ${budgetId}::uuid
        AND permission = 'owner'
        AND accepted_at IS NOT NULL
    `;
    return result?.count || 0;
  }

  /**
   * Get list of budgets where user is the sole/last owner
   * Used for account deletion warnings
   */
  async getSoleOwnedBudgets(userId: string): Promise<
    Array<{
      id: string;
      name: string;
      accountCount: number;
      categoryCount: number;
      itemCount: number;
    }>
  > {
    const budgets = await this.sqlClient<
      Array<{
        id: string;
        name: string;
        account_count: number;
        category_count: number;
        item_count: number;
      }>
    >`
      SELECT
        b.id,
        b.name,
        (SELECT COUNT(*)::int FROM accounts WHERE budget_id = b.id) as account_count,
        (SELECT COUNT(*)::int FROM categories WHERE budget_id = b.id) as category_count,
        (SELECT COUNT(*)::int FROM items WHERE budget_id = b.id) as item_count
      FROM budgets b
      WHERE EXISTS (
        -- User is an owner of this budget
        SELECT 1 FROM budget_access ba
        WHERE ba.budget_id = b.id
          AND ba.shared_with_user_id = ${userId}::uuid
          AND ba.permission = 'owner'
          AND ba.accepted_at IS NOT NULL
      )
      AND NOT EXISTS (
        -- No other owners exist
        SELECT 1 FROM budget_access ba2
        WHERE ba2.budget_id = b.id
          AND ba2.shared_with_user_id != ${userId}::uuid
          AND ba2.permission = 'owner'
          AND ba2.accepted_at IS NOT NULL
      )
      ORDER BY b.name
    `;

    return budgets.map((b) => ({
      id: b.id,
      name: b.name,
      accountCount: b.account_count,
      categoryCount: b.category_count,
      itemCount: b.item_count,
    }));
  }

  /**
   * Check if a budget access record is for an accepted owner
   * Used to prevent modification of other accepted owners
   */
  async isAcceptedOwner(
    budgetId: string,
    sharedWithUserId: string,
  ): Promise<boolean> {
    const [result] = await this.sqlClient<Array<{ is_owner: boolean }>>`
      SELECT EXISTS(
        SELECT 1 FROM budget_access
        WHERE budget_id = ${budgetId}::uuid
          AND shared_with_user_id = ${sharedWithUserId}::uuid
          AND permission = 'owner'
          AND accepted_at IS NOT NULL
      ) as is_owner
    `;
    return result?.is_owner || false;
  }

  /**
   * Hard delete a budget (with cascading)
   * RULE: Can only delete if user is the ONLY owner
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
        throw new Error(
          `[BUDGET DELETE] Missing firebaseUid! Cannot route SSE events. PostgreSQL ID (${userId}) won't work.`,
        );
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
          this.correlationId,
        ),
      );
    });
  }

  /**
   * Update user's sort order for a budget
   * This is a user preference and does NOT require budget edit permission
   */
  async updateUserBudgetSort(
    userId: string,
    budgetId: string,
    newSort: number,
  ): Promise<void> {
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
      FROM budget_access ba
      INNER JOIN users u ON u.id = ba.shared_with_user_id
      WHERE ba.budget_id = ${budgetId}::uuid
        AND ba.shared_with_user_id IS NOT NULL
        AND ba.accepted_at IS NOT NULL
        AND (ba.expires_at IS NULL OR ba.expires_at > NOW())
    `;

    return shares.map((s) => s.firebase_uid);
  }

  /**
   * Get mapping of Firebase UIDs to PostgreSQL user IDs for users with budget access
   * Used to send personalized SSE events with user-specific share counts
   */
  private async getSharedUserMapping(
    budgetId: string,
  ): Promise<Map<string, string>> {
    const shares = await this.sqlClient<
      Array<{ firebase_uid: string; user_id: string }>
    >`
      SELECT DISTINCT u.firebase_uid, u.id as user_id
      FROM budget_access ba
      INNER JOIN users u ON u.id = ba.shared_with_user_id
      WHERE ba.budget_id = ${budgetId}::uuid
        AND ba.shared_with_user_id IS NOT NULL
        AND ba.accepted_at IS NOT NULL
        AND (ba.expires_at IS NULL OR ba.expires_at > NOW())
    `;

    return new Map(shares.map((s) => [s.firebase_uid, s.user_id]));
  }

  /**
   * Publish personalized budget update events to all users with access
   * Each user receives the budget with a share count that excludes themselves
   */
  private async publishBudgetUpdateToAllUsers(
    operation: 'created' | 'updated' | 'deleted',
    budgetId: string,
    additionalUserIds: string[] = [],
  ): Promise<void> {
    // Get Firebase UID to PostgreSQL ID mapping for all users with access
    const userMapping = await this.getSharedUserMapping(budgetId);

    // Include additional users (e.g., removed users who need to know about deletion)
    const allFirebaseUids = [...userMapping.keys(), ...additionalUserIds];

    // Send personalized event to each user
    for (const firebaseUid of allFirebaseUids) {
      const pgUserId = userMapping.get(firebaseUid);

      // Fetch budget with user-specific share count (if user has access)
      const budget = pgUserId
        ? await this.findById(budgetId, pgUserId)
        : await this.findById(budgetId);

      if (budget) {
        await this.publishEvent(
          createBudgetChangeEvent(
            operation,
            firebaseUid, // Send to this specific user
            budgetId,
            budget,
            [firebaseUid], // Only this user receives this event
            this.correlationId,
          ),
        );
      }
    }
  }

  /**
   * Check if user can access budget with specific permission
   * Also automatically accepts pending invitations
   *
   * Delegates to fn_user_can_access_budget() for authorization logic (single source of truth)
   */
  async canAccess(
    userId: string,
    budgetId: string,
    permission: 'view' | 'edit' | 'owner' = 'view',
    userEmail?: string,
  ): Promise<boolean> {
    // Auto-accept any pending invitations for this budget
    if (userEmail) {
      await this.autoAcceptPendingInvitations(userId, userEmail, budgetId);
    }

    // Delegate to inherited checkAccess() which calls fn_user_can_access_budget()
    // This ensures we use the single source of truth for authorization logic
    return this.checkAccess(userId, budgetId, permission);
  }

  /**
   * Share a budget with another user (deprecated - use shareBudgetWithUser)
   */
  async shareBudget(
    budgetId: string,
    sharedByUserId: string,
    email: string,
    permission: 'view' | 'edit' | 'owner' = 'view',
  ) {
    // Check if user exists by email
    // row-security-ignore: User lookup by email for sharing - access verified in shareBudgetWithUser
    const [sharedWithUser] = await this.sqlClient`
      SELECT id FROM users WHERE LOWER(email) = LOWER(${email})
    `;

    return this.shareBudgetWithUser(
      budgetId,
      sharedByUserId,
      email,
      sharedWithUser?.id || null,
      permission,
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
    permission: 'view' | 'edit' | 'owner' = 'view',
  ) {
    // Check if this is an update to an existing share
    const [existingShare] = await this.sqlClient`
      SELECT id FROM budget_access
      WHERE budget_id = ${budgetId}::uuid
        AND LOWER(shared_with_email) = LOWER(${email})
    `;

    // Only check share limit if this is a new share (not an update)
    if (!existingShare) {
      // Enforce 100 user limit for direct budget sharing (performance constraint)
      // For > 100 users, use Public Budgets feature instead
      const [shareCount] = await this.sqlClient<Array<{ count: number }>>`
        SELECT COUNT(*)::int as count
        FROM budget_access
        WHERE budget_id = ${budgetId}::uuid
          AND shared_with_user_id IS NOT NULL
          AND accepted_at IS NOT NULL
          AND (expires_at IS NULL OR expires_at > NOW())
      `;

      if (shareCount && shareCount.count >= 100) {
        throw new Error(
          'Budget sharing limit reached (100 users maximum). For unlimited sharing, convert this budget to a Public Budget. See documentation for details.',
        );
      }
    }

    const shareData = {
      budget_id: budgetId,
      shared_by_user_id: sharedByUserId,
      shared_with_email: email,
      shared_with_user_id: sharedWithUserId,
      permission,
      accepted_at: sharedWithUserId ? new Date() : null, // Auto-accept if user exists
    };

    const [share] = await this.sqlClient`
      INSERT INTO budget_access (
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
        shared_with_user_id = COALESCE(EXCLUDED.shared_with_user_id, budget_access.shared_with_user_id),
        accepted_at = CASE
          WHEN EXCLUDED.shared_with_user_id IS NOT NULL AND budget_access.shared_with_user_id IS NULL
          THEN NOW()  -- Set accepted when user is linked for first time
          ELSE COALESCE(budget_access.accepted_at, EXCLUDED.accepted_at)
        END
      RETURNING *
    `;

    this.emit('budget:shared', {
      budgetId,
      sharedWithEmail: email,
      permission,
      sharedWithUserId,
    });

    // Publish personalized SSE events to all users with access
    if (!this.firebaseUid) {
      throw new Error(
        '[SHARE BUDGET] Missing firebaseUid! Cannot route SSE events.',
      );
    }

    await this.publishBudgetUpdateToAllUsers('updated', budgetId);

    return share;
  }

  /**
   * Accept a budget share invitation
   */
  async acceptShare(budgetId: string, userId: string, email: string) {
    const [updated] = await this.sqlClient`
      UPDATE budget_access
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
   * NOTE: Database trigger prevents modifying other accepted owners' permissions
   * (fn_prevent_owner_modification trigger on budget_access table)
   */
  async updateSharePermission(
    budgetId: string,
    sharedWithUserId: string,
    permission: 'view' | 'edit' | 'owner',
  ) {
    const [updated] = await this.sqlClient`
      UPDATE budget_access
      SET permission = ${permission}
      WHERE budget_id = ${budgetId}::uuid
      AND shared_with_user_id = ${sharedWithUserId}::uuid
      RETURNING *
    `;

    if (updated) {
      this.emit('budget:share-updated', {
        budgetId,
        sharedWithUserId,
        permission,
      });

      // Publish personalized SSE events to all users with access
      if (!this.firebaseUid) {
        throw new Error(
          '[UPDATE SHARE PERMISSION] Missing firebaseUid! Cannot route SSE events.',
        );
      }

      await this.publishBudgetUpdateToAllUsers('updated', budgetId);
    }

    return updated;
  }

  /**
   * Revoke budget share (remove user's access)
   * NOTE: Database triggers enforce ownership rules:
   * - fn_prevent_owner_modification: Prevents removing other accepted owners
   * - fn_delete_budget_when_last_owner_removed: Auto-deletes budget when last owner is removed
   */
  async revokeShare(budgetId: string, sharedWithUserId: string) {
    // Get removed user's Firebase UID before deletion
    const [removedUser] = await this.sqlClient<Array<{ firebase_uid: string }>>`
      SELECT u.firebase_uid
      FROM users u
      WHERE u.id = ${sharedWithUserId}::uuid
    `;

    const [deleted] = await this.sqlClient`
      DELETE FROM budget_access
      WHERE budget_id = ${budgetId}::uuid
      AND shared_with_user_id = ${sharedWithUserId}::uuid
      RETURNING *
    `;

    if (deleted) {
      this.emit('budget:share-revoked', { budgetId, sharedWithUserId });

      // Publish personalized SSE events to notify all remaining users plus the removed user
      if (!this.firebaseUid) {
        throw new Error(
          '[REVOKE SHARE] Missing firebaseUid! Cannot route SSE events.',
        );
      }

      // Include removed user's Firebase UID so they get notified (budget will disappear from their list)
      const additionalUserIds = removedUser ? [removedUser.firebase_uid] : [];
      await this.publishBudgetUpdateToAllUsers(
        'deleted',
        budgetId,
        additionalUserIds,
      );
    }

    return deleted;
  }

  /**
   * Get all shares for a budget
   * NOTE: Budget owners are now regular entries in budget_access (no synthetic owner needed)
   * @param budgetId Budget ID
   * @param filterUserId Optional: Only return shares for this specific user
   */
  async getBudgetShares(budgetId: string, filterUserId?: string) {
    if (filterUserId) {
      // Filter to only return the specified user's share
      return await this.sqlClient`
        SELECT
          ba.id,
          ba.budget_id,
          ba.shared_by_user_id,
          ba.shared_with_user_id,
          ba.shared_with_email,
          ba.permission,
          ba.created_at,
          ba.accepted_at,
          ba.expires_at,
          u.email as user_email,
          u.display_name as user_name,
          shared_by.email as shared_by_email,
          shared_by.display_name as shared_by_name
        FROM budget_access ba
        LEFT JOIN users u ON u.id = ba.shared_with_user_id
        LEFT JOIN users shared_by ON shared_by.id = ba.shared_by_user_id
        WHERE ba.budget_id = ${budgetId}::uuid
          AND ba.shared_with_user_id = ${filterUserId}::uuid
      `;
    }

    // Return all shares (including owners - they're in budget_access now)
    return await this.sqlClient`
      SELECT
        ba.id,
        ba.budget_id,
        ba.shared_by_user_id,
        ba.shared_with_user_id,
        ba.shared_with_email,
        ba.permission,
        ba.created_at,
        ba.accepted_at,
        ba.expires_at,
        u.email as user_email,
        u.display_name as user_name,
        shared_by.email as shared_by_email,
        shared_by.display_name as shared_by_name
      FROM budget_access ba
      LEFT JOIN users u ON u.id = ba.shared_with_user_id
      LEFT JOIN users shared_by ON shared_by.id = ba.shared_by_user_id
      WHERE ba.budget_id = ${budgetId}::uuid
      ORDER BY
        CASE permission
          WHEN 'owner' THEN 1
          WHEN 'edit' THEN 2
          WHEN 'view' THEN 3
        END,
        created_at ASC
    `;
  }

  /**
   * Get the current user's permission level for a budget
   * Returns 'owner' if user owns the budget, otherwise returns their share permission
   *
   * Uses the shared authorization logic (fn_user_can_access_budget) to determine permission
   */
  async getUserPermission(
    userId: string,
    budgetId: string,
    userEmail?: string,
  ): Promise<'view' | 'edit' | 'owner'> {
    // Auto-accept any pending invitations for this budget
    if (userEmail) {
      await this.autoAcceptPendingInvitations(userId, userEmail, budgetId);
    }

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
   * Public budgets are accessible to anyone with the link (read-only access)
   * Direct shares (owner/edit/view) are preserved and work alongside public access
   * This allows public read-only access while maintaining a team of editors
   */
  async makeBudgetPublic(userId: string, budgetId: string): Promise<void> {
    return this.executeInTransaction(async () => {
      // Verify user is an owner (via budget_access)
      const isOwner = await this.checkAccess(userId, budgetId, 'owner');
      if (!isOwner) {
        throw new Error('Only budget owners can make it public');
      }

      // Check if already public
      const [existing] = await this.sqlClient<Array<{ is_public: boolean }>>`
        SELECT is_public FROM budgets WHERE id = ${budgetId}::uuid
      `;

      if (existing?.is_public) {
        throw new Error('Budget is already public');
      }

      // Set budget to public (shares are preserved)
      // row-security-ignore: Access verified via checkAccess(userId, budgetId, 'owner') on line 990
      await this.sqlClient`
        UPDATE budgets
        SET
          is_public = true,
          updated_at = NOW()
        WHERE id = ${budgetId}::uuid
      `;

      // Publish personalized SSE events to all users with access
      if (!this.firebaseUid) {
        throw new Error(
          '[MAKE PUBLIC] Missing firebaseUid! Cannot route SSE events.',
        );
      }

      await this.publishBudgetUpdateToAllUsers('updated', budgetId);
    });
  }

  /**
   * Make a budget private (remove public status)
   * Budget returns to owner-only access
   */
  async makeBudgetPrivate(userId: string, budgetId: string): Promise<void> {
    return this.executeInTransaction(async () => {
      // Verify user is an owner (via budget_access)
      const isOwner = await this.checkAccess(userId, budgetId, 'owner');
      if (!isOwner) {
        throw new Error('Only budget owners can make it private');
      }

      // Check if already private
      const [existing] = await this.sqlClient<Array<{ is_public: boolean }>>`
        SELECT is_public FROM budgets WHERE id = ${budgetId}::uuid
      `;

      if (!existing?.is_public) {
        throw new Error('Budget is already private');
      }

      // Set budget to private
      // row-security-ignore: Access verified via checkAccess(userId, budgetId, 'owner') on line 1031
      await this.sqlClient`
        UPDATE budgets
        SET is_public = false, updated_at = NOW()
        WHERE id = ${budgetId}::uuid
      `;

      // Publish personalized SSE events to all users with access
      if (!this.firebaseUid) {
        throw new Error(
          '[MAKE PRIVATE] Missing firebaseUid! Cannot route SSE events.',
        );
      }

      await this.publishBudgetUpdateToAllUsers('updated', budgetId);
    });
  }

  /**
   * Add a public budget to user's list
   * Validates that budget is public and user is not the owner
   */
  async addPublicBudget(
    userId: string,
    budgetId: string,
  ): Promise<{ id: string }> {
    const [result] = await this.sqlClient<
      Array<{ fn_add_public_budget: string }>
    >`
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
    const [result] = await this.sqlClient<
      Array<{ fn_remove_public_budget: boolean }>
    >`
      SELECT fn_remove_public_budget(${userId}::uuid, ${budgetId}::uuid)
    `;

    return result?.fn_remove_public_budget || false;
  }

  /**
   * Get public budget details (for unauthenticated viewing)
   * Only returns data if budget is public
   */
  async getPublicBudgetDetails(budgetId: string): Promise<Budget | null> {
    const [budget] = await this.sqlClient<
      Array<{
        id: string;
        name: string;
        currency: string;
        is_ai_generated: boolean | null;
        is_integrated_ai: boolean | null;
        is_public: boolean;
        theme_id: string | null;
        icon_set_id: string | null;
        updated_at: Date;
      }>
    >`
      SELECT
        id,
        name,
        currency,
        is_ai_generated,
        is_integrated_ai,
        is_public,
        theme_id,
        icon_set_id,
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
      nm: budget.name,
      cur: budget.currency,
      ...(budget.is_ai_generated && { ai: true }),
      ...(budget.is_integrated_ai && { int: true }),
      isPub: true,
      ...(budget.theme_id && { thmId: budget.theme_id }),
      ...(budget.icon_set_id && { icnSetId: budget.icon_set_id }),
      upd: budget.updated_at.toISOString(),
    };
  }

  /**
   * Check if user has already added a public budget to their list
   */
  async hasAddedPublicBudget(
    userId: string,
    budgetId: string,
  ): Promise<boolean> {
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
   * NOTE: userId removed - use getBudgetShares to get owners
   */
  async getBudgetVisibilitySettings(budgetId: string): Promise<{
    shareDetailsVisibleToAll: boolean;
    isPublic: boolean;
  } | null> {
    const [budget] = await this.sqlClient<
      Array<{
        share_details_visible_to_all: boolean;
        is_public: boolean;
      }>
    >`
      SELECT share_details_visible_to_all, is_public
      FROM budgets
      WHERE id = ${budgetId}::uuid
    `;

    if (!budget) {
      return null;
    }

    return {
      shareDetailsVisibleToAll: budget.share_details_visible_to_all || false,
      isPublic: budget.is_public || false,
    };
  }

  /**
   * Revoke share by email (for pending invitations)
   */
  async revokeShareByEmail(budgetId: string, email: string): Promise<boolean> {
    const [deleted] = await this.sqlClient`
      DELETE FROM budget_access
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

  // ============================================================================
  // BULK RESTORE METHODS (for AtomicOperations service - no SSE events)
  // ============================================================================

  /**
   * Create a budget for restore operations
   * Does not emit SSE events - caller handles event publishing
   * Returns the created budget ID
   * Note: Caller must create budget_access and user_budget_sort entries separately
   */
  async createForRestore(
    userId: string,
    data: {
      name: string;
      currency: string;
      sortOrder: number;
    },
  ): Promise<string> {
    // Explicitly generate UUID since some DB configurations may not have uuid-ossp DEFAULT working
    const budgetId = crypto.randomUUID();
    // row-security-ignore: INSERT creates new budget, ownership established via budget_access below
    await this.sqlClient`
      INSERT INTO budgets (
        id, name, currency
      ) VALUES (
        ${budgetId}::uuid,
        ${data.name},
        ${data.currency}
      )
    `;

    // Get user's email for budget_access entry
    const [user] = await this.sqlClient<Array<{ email: string }>>`
      SELECT email FROM users WHERE id = ${userId}::uuid
    `;

    if (!user) {
      throw new Error(`[BUDGET RESTORE] User not found: ${userId}`);
    }

    // Create owner entry in budget_access (establishes ownership)
    await this.sqlClient`
      INSERT INTO budget_access (
        budget_id,
        shared_by_user_id,
        shared_with_email,
        shared_with_user_id,
        permission,
        accepted_at,
        created_at
      ) VALUES (
        ${budgetId}::uuid,
        ${userId}::uuid,
        ${user.email},
        ${userId}::uuid,
        'owner',
        NOW(),
        NOW()
      )
    `;

    // Create user_budget_sort entry for the owner
    // row-security-ignore: INSERT with explicit user_id parameter from authenticated userId
    await this.sqlClient`
      INSERT INTO user_budget_sort (
        user_id, budget_id, sort_order
      ) VALUES (
        ${userId}::uuid,
        ${budgetId}::uuid,
        ${data.sortOrder}
      )
    `;

    return budgetId;
  }

  /**
   * Update budget entity counts
   * Used after bulk operations to sync totals
   */
  async updateTotals(budgetId: string): Promise<void> {
    await this.sqlClient`
      UPDATE budgets
      SET
        total_accounts = (SELECT COUNT(*) FROM accounts WHERE budget_id = ${budgetId}),
        total_categories = (SELECT COUNT(*) FROM categories WHERE budget_id = ${budgetId}),
        total_items = (SELECT COUNT(*) FROM items WHERE budget_id = ${budgetId}),
        updated_at = NOW()
      WHERE id = ${budgetId}
    `;
  }
}

// Export singleton instance for backend use (deprecated - use factory function instead)

/**
 * Factory function to create a new BudgetRepository instance with options
 * Use this in route handlers to ensure request isolation
 */
export function createBudgetRepository(
  options?: import('./base.repository').RepositoryOptions,
): BudgetRepository {
  return new BudgetRepository(options);
}
