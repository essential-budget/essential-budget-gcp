import { BaseRepository } from './base.repository';
import {
  Budget,
  BUDGET_SHARING_LIMITS,
  PublicBudgetDetails,
  AccessType,
  type BudgetPermission,
  ACCESS_TYPE,
} from '@my-eb-app/shared';
import {
  createBudgetChangeEvent,
  createCompositeChangeEvent,
  createNotificationsInvalidatedEvent,
} from '../types/events';
import type { BudgetRow } from '../db/types.generated';
import { VersionConflictError } from '../errors/version-conflict.error';
import { createReceiptRepository } from './receipt.repository';
import { scheduleReceiptImageCleanup } from '../services/receipt-storage.service';
import { enqueueStorageDeletions } from './storage-deletion.repository';
import { isBudgetCreationLimitRelaxed } from '../utils/resource-limits';

/**
 * A user whose notification list changes when a budget is deleted, and the
 * budget that changes it. Only users with a Firebase UID are listed: the UID is
 * the SSE routing key and nothing else is done with the row.
 */
export interface BudgetDeletionNotificationRecipient {
  budgetId: string;
  firebaseUid: string;
}

/**
 * BudgetRepository - Stateless backend repository for budget operations
 *
 * Note: This repository is stateless and does not maintain any in-memory state.
 * For SSE (Server-Sent Events), EventEmitter can be used to emit events.
 *
 * SECURITY MODEL:
 * Budget access is controlled via budget_access table (not budgets.user_id).
 * Most methods receive userId parameter and JOIN/filter through budget_access.
 * Internal helper methods may query users table via JOINs (for SSE routing).
 *
 * row-security-ignore: Queries use budget_access JOINs with user_id filter
 */
export class BudgetRepository extends BaseRepository<Budget> {
  /**
   * Load all budgets for a user (owned and shared)
   * Returns data in exact frontend format, sorted by user's custom sort order
   * Note: Only returns budgets where the user has accepted the invitation (accepted_at IS NOT NULL)
   */
  async findByUserId(userId: string, _userEmail?: string): Promise<Budget[]> {
    // Query normalized tables and assemble into frontend format
    // Join with user_budget_sort to get user-specific sort order
    // Join with user_themes and icon_sets to get names (avoid extra API calls)
    // NOTE: budgets.user_id removed - ownership determined by budget_access
    // toctou-ignore: Read-only query for display purposes - returns user's budgets filtered by budget_access
    const budgets = await this.sqlClient<
      Array<
        Omit<BudgetRow, 'user_id'> & {
          sort_order: number;
          share_count: number;
          user_permission: string;
          share_details_visible_to_all: boolean;
          access_type: number;
          theme_id: string | null;
          theme_name: string | null;
          icon_set_id: string | null;
          icon_set_name: string | null;
          version: number;
          updated_at: Date;
          has_premium_owner: boolean;
          plaid_data_present: boolean;
          shared_by_name: string | null;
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
          b.receipts_first,
          b.share_details_visible_to_all,
          b.access_type,
          b.plaid_data_present,
          b.theme_id,
          b.icon_set_id,
          b.version,
          b.updated_at,
          ba.permission::text as user_permission,
          ba.shared_by_user_id
        FROM budgets b
        INNER JOIN budget_access ba ON b.id = ba.budget_id
        WHERE ba.shared_with_user_id = ${userId}
          AND ba.accepted_at IS NOT NULL

        UNION

        -- Public budgets user has subscribed to (exclude if already has access via budget_access)
        SELECT
          b.id,
          b.name,
          b.currency,
          b.is_ai_generated,
          b.receipts_first,
          b.share_details_visible_to_all,
          b.access_type,
          b.plaid_data_present,
          b.theme_id,
          b.icon_set_id,
          b.version,
          b.updated_at,
          'view'::text as user_permission,
          b.made_public_by_user_id as shared_by_user_id
        FROM budgets b
        INNER JOIN public_budget_users pbu ON b.id = pbu.budget_id
        WHERE pbu.user_id = ${userId}
          AND b.access_type = ${ACCESS_TYPE.PUBLIC}
          AND NOT EXISTS (
            SELECT 1 FROM budget_access ba
            WHERE ba.budget_id = b.id
              AND ba.shared_with_user_id = ${userId}
              AND ba.accepted_at IS NOT NULL
          )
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
        ) as share_count,
        t.name as theme_name,
        ics.name as icon_set_name,
        CASE
          WHEN bl.access_type = ${ACCESS_TYPE.PUBLIC} THEN u_shared.username
          ELSE u_shared.email
        END as shared_by_name,
        fn_budget_has_premium_owner(bl.id) as has_premium_owner
      FROM budget_list bl
      LEFT JOIN user_budget_sort ubs ON ubs.budget_id = bl.id AND ubs.user_id = ${userId}
      LEFT JOIN user_themes t ON t.id = bl.theme_id
      LEFT JOIN icon_sets ics ON ics.id = bl.icon_set_id
      LEFT JOIN users u_shared ON u_shared.id = bl.shared_by_user_id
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
      ...(b.receipts_first && { receiptsFirst: true }),
      ...(b.share_count > 0 && { shrCnt: b.share_count }),
      perm: b.user_permission as 'owner' | 'edit' | 'view',
      shrVis: b.share_details_visible_to_all || false,
      // Access type: 1 = Private, 2 = Shared, 3 = Public
      acc: b.access_type as AccessType,
      // Premium restricted: shared budget with no premium owner
      ...(b.share_count > 0 && !b.has_premium_owner && { premRst: true }),
      // Plaid data present: budget contains Plaid-imported data (cannot be made public)
      ...(b.plaid_data_present && { plaid: true }),
      ...(b.theme_id && { thmId: b.theme_id }),
      ...(b.theme_name && { thmNm: b.theme_name }),
      ...(b.icon_set_id && { icnSetId: b.icon_set_id }),
      ...(b.icon_set_name && { icnSetNm: b.icon_set_name }),
      // Shared by name (for disambiguation) - only if not owner and name exists
      ...(b.user_permission !== 'owner' &&
        b.shared_by_name && { sharedBy: b.shared_by_name }),
      upd: b.updated_at.toISOString(),
      ver: b.version,
    }));

    // Don't publish events for read operations
    // this.emit('budgets:loaded', { userId, budgets: transformed });

    return transformed;
  }

  /**
   * Check if a user has access to a budget (owned or shared)
   * Note: Pending invitations must be explicitly accepted via the notification panel
   */
  async userHasAccess(
    userId: string,
    budgetId: string,
    _userEmail?: string,
  ): Promise<boolean> {
    // Check access via budget_access or public subscription
    // NOTE: budgets.user_id removed - budget_access is the only source of truth
    // toctou-ignore: Read-only access check for authorization - returns boolean, no state mutation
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
          AND b.access_type = ${ACCESS_TYPE.PUBLIC}
      ) as has_access
    `;
    return result?.has_access || false;
  }

  /**
   * Find a single budget by ID
   * Note: Does NOT include user-specific sort order - use findByUserId for that
   * @param budgetId Budget ID to find
   * @param forUserId Optional user ID - if provided, verifies access and includes share count
   */
  async findById(budgetId: string, forUserId?: string): Promise<Budget | null> {
    // NOTE: budgets.user_id removed - budget ownership is now in budget_access
    // toctou-ignore: Read-only query; no mutation follows
    const [budget] = await this.sqlClient<
      Array<{
        id: string;
        name: string;
        currency: string;
        is_ai_generated: boolean | null;
        receipts_first: boolean;
        share_details_visible_to_all: boolean | null;
        access_type: number;
        plaid_data_present: boolean | null;
        theme_id: string | null;
        theme_name: string | null;
        icon_set_id: string | null;
        icon_set_name: string | null;
        version: number;
        updated_at: Date;
        share_count?: number;
        user_permission?: string;
        has_premium_owner?: boolean;
        shared_by_name?: string | null;
      }>
    >`
      SELECT
        b.id,
        b.name,
        b.currency,
        b.is_ai_generated,
        b.receipts_first,
        b.share_details_visible_to_all,
        b.access_type,
        b.plaid_data_present,
        b.theme_id,
        t.name as theme_name,
        b.icon_set_id,
        ics.name as icon_set_name,
        b.version,
        b.updated_at
        ${
          forUserId
            ? // toctou-ignore: Read-only query for display - share count computed for UI, not for authorization
              this.sqlClient`, COALESCE(
          (
            SELECT COUNT(*)::int
            FROM budget_access ba
            WHERE ba.budget_id = b.id
              AND (ba.shared_with_user_id IS NULL OR ba.shared_with_user_id != ${forUserId}::uuid)
              AND (ba.expires_at IS NULL OR ba.expires_at > NOW())
          ),
          0
        ) as share_count,
        (
          SELECT ba.permission::text
          FROM budget_access ba
          WHERE ba.budget_id = b.id
            AND ba.shared_with_user_id = ${forUserId}::uuid
            AND ba.accepted_at IS NOT NULL
          LIMIT 1
        ) as user_permission,
        CASE
          WHEN b.access_type = ${ACCESS_TYPE.PUBLIC} THEN (
            SELECT u.username
            FROM users u
            WHERE u.id = b.made_public_by_user_id
          )
          ELSE (
            SELECT u.email
            FROM budget_access ba
            INNER JOIN users u ON u.id = ba.shared_by_user_id
            WHERE ba.budget_id = b.id
              AND ba.shared_with_user_id = ${forUserId}::uuid
              AND ba.accepted_at IS NOT NULL
            LIMIT 1
          )
        END as shared_by_name,
        fn_budget_has_premium_owner(b.id) as has_premium_owner`
            : // row-security-ignore: Internal use only - callers without forUserId must verify access first
              this.sqlClient``
        }
      FROM budgets b
      LEFT JOIN user_themes t ON t.id = b.theme_id
      LEFT JOIN icon_sets ics ON ics.id = b.icon_set_id
      WHERE b.id = ${budgetId}
      ${
        forUserId
          ? // toctou-ignore: Read-only access filter for display - budget returned only if user has access
            this.sqlClient`AND (
            -- User has accepted access to this budget
            EXISTS (
              SELECT 1 FROM budget_access ba
              WHERE ba.budget_id = b.id
                AND ba.shared_with_user_id = ${forUserId}::uuid
                AND ba.accepted_at IS NOT NULL
                AND (ba.expires_at IS NULL OR ba.expires_at > NOW())
            )
            -- Or budget is public
            OR b.access_type = ${ACCESS_TYPE.PUBLIC}
          )`
          : this.sqlClient``
      }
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
      ...(budget.receipts_first && { receiptsFirst: true }),
      ...(forUserId &&
        budget.share_count !== undefined &&
        budget.share_count > 0 && { shrCnt: budget.share_count }),
      ...(forUserId &&
        budget.user_permission && {
          perm: budget.user_permission as 'owner' | 'edit' | 'view',
        }),
      shrVis: budget.share_details_visible_to_all || false,
      // Access type: 1 = Private, 2 = Shared, 3 = Public
      acc: budget.access_type as AccessType,
      // Premium restricted: shared budget with no premium owner
      ...(forUserId &&
        budget.share_count !== undefined &&
        budget.share_count > 0 &&
        budget.has_premium_owner === false && { premRst: true }),
      // Plaid data present: budget contains Plaid-imported data (cannot be made public)
      ...(budget.plaid_data_present && { plaid: true }),
      ...(budget.theme_id && { thmId: budget.theme_id }),
      ...(budget.theme_name && { thmNm: budget.theme_name }),
      ...(budget.icon_set_id && { icnSetId: budget.icon_set_id }),
      ...(budget.icon_set_name && { icnSetNm: budget.icon_set_name }),
      // Shared by name (for disambiguation) - only if not owner and name exists
      ...(forUserId &&
        budget.user_permission !== 'owner' &&
        budget.shared_by_name && { sharedBy: budget.shared_by_name }),
      upd: budget.updated_at.toISOString(),
      ver: budget.version,
    };

    // Don't publish events for read operations
    // this.emit('budget:loaded', transformed);

    return transformed;
  }

  /**
   * Validate that a theme exists and the user has access to it
   * Theme must belong to user OR be public
   */
  private async validateThemeAccess(
    userId: string,
    themeId: string,
  ): Promise<boolean> {
    // toctou-ignore: Validation before use in transaction - if theme deleted between check and use, FK constraint catches it
    // row-security-ignore: Existence check for theme validation - checks user_id OR is_public, not bypassing RLS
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
  private async validateIconSetAccess(
    userId: string,
    iconSetId: string,
  ): Promise<boolean> {
    // toctou-ignore: Validation before use in transaction - if icon set deleted between check and use, FK constraint catches it
    // row-security-ignore: Existence check for icon set validation - checks creator_id OR is_public, not bypassing RLS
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
    data: {
      nm: string;
      cur?: string;
      thmId?: string;
      icnSetId?: string;
      // Receipts-first container (D2): set only at creation by the
      // receipt-first entry points; update() has no path to flip it.
      receiptsFirst?: boolean;
    },
    isPremium?: boolean,
  ): Promise<Budget> {
    return this.executeInTransaction(async () => {
      // Atomically check budget creation limit inside transaction
      // Uses FOR UPDATE-style locking via counting within the transaction.
      // The e2e harness relaxes this anti-abuse cap (long-lived DB, fixed
      // users) - production and the integration suite never set the flag.
      if (isPremium !== undefined && !isBudgetCreationLimitRelaxed()) {
        const [limitRow] = await this.sqlClient<
          Array<{ allowed: boolean; used: number; limit_val: number }>
        >`
          SELECT * FROM fn_check_budget_creation_limit(${userId}::uuid, ${isPremium})
        `;
        if (!limitRow.allowed) {
          throw new Error(
            `Monthly budget creation limit reached (${limitRow.used}/${limitRow.limit_val}). Limit resets next month.${isPremium ? '' : ' Upgrade to premium for up to 10 per month.'}`,
          );
        }
      }

      // Validate theme exists and user has access
      if (data.thmId) {
        const hasAccess = await this.validateThemeAccess(userId, data.thmId);
        if (!hasAccess) {
          throw new Error(`Theme not found or not accessible: ${data.thmId}`);
        }
      }

      // Validate icon set exists and user has access
      if (data.icnSetId) {
        const hasAccess = await this.validateIconSetAccess(
          userId,
          data.icnSetId,
        );
        if (!hasAccess) {
          throw new Error(
            `Icon set not found or not accessible: ${data.icnSetId}`,
          );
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
          receipts_first: boolean;
          theme_id: string | null;
          icon_set_id: string | null;
          version: number;
          updated_at: Date;
        }>
      >`
        INSERT INTO budgets (
          id,
          name,
          currency,
          is_ai_generated,
          receipts_first,
          theme_id,
          icon_set_id
        ) VALUES (
          ${budgetId}::uuid,
          ${data.nm},
          ${data.cur || 'USD'},
          false,
          ${data.receiptsFirst ?? false},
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
      // toctou-ignore: User updating own settings; no authorization race possible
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
        ...(created.receipts_first && { receiptsFirst: true }),
        ...(created.theme_id && { thmId: created.theme_id }),
        ...(created.icon_set_id && { icnSetId: created.icon_set_id }),
        upd: created.updated_at.toISOString(),
        ver: created.version,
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

      // Log creation inside transaction for atomic limit tracking
      await this.sqlClient`
        INSERT INTO budget_creation_log (user_id, action)
        VALUES (${userId}::uuid, 'create')
      `;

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
      ver?: number;
    }>,
  ): Promise<Budget | null> {
    return this.executeInTransaction(async () => {
      // Extract version for optimistic locking (if provided)
      const expectedVersion = updates.ver;

      // Check for version conflict if version is provided
      if (expectedVersion !== undefined) {
        const [current] = await this.sqlClient<Array<{ version: number }>>`
          SELECT b.version FROM budgets b
          INNER JOIN budget_access ba ON ba.budget_id = b.id
          WHERE b.id = ${budgetId}::uuid
            AND ba.shared_with_user_id = ${userId}::uuid
            AND ba.accepted_at IS NOT NULL
            AND ba.permission IN ('edit', 'owner')
          FOR UPDATE OF b
        `;
        if (!current) {
          throw new Error('Budget not found or access denied');
        }
        if (current.version !== expectedVersion) {
          const currentBudget = await this.findById(budgetId, userId);
          throw new VersionConflictError(
            'Budget was modified by another user. Please refresh and try again.',
            current.version,
            currentBudget,
          );
        }
      }

      // Use database function for safe updates (single UPDATE statement)
      // Note: shrVis is owner-only, so we don't pass it to fn_update_budget
      // Only call fn_update_budget if at least one of its fields is being updated,
      // to avoid a no-op UPDATE that still sets updated_at = NOW() and triggers a version bump
      const hasFnFields =
        updates.nm !== undefined ||
        updates.cur !== undefined ||
        updates.ai !== undefined;

      if (hasFnFields) {
        await this.sqlClient`
          SELECT fn_update_budget(
            ${userId}::uuid,
            ${budgetId}::uuid,
            ${updates.nm || null}::text,
            ${updates.cur || null}::text,
            ${updates.ai ?? null}::boolean,
            ${null}::boolean
          )
        `;
      }

      // Handle share_details_visible_to_all update (owner-only setting)
      // Only check ownership and update if the value is actually changing
      // This allows non-owners to send updates that include the current shrVis value
      if (updates.shrVis !== undefined) {
        // row-security-ignore: Fetching current value before update within authorized context
        const [currentShrVis] = await this.sqlClient<
          Array<{ share_details_visible_to_all: boolean }>
        >`
          SELECT share_details_visible_to_all FROM budgets WHERE id = ${budgetId}::uuid
        `;
        const isShrVisChanging =
          updates.shrVis !== currentShrVis?.share_details_visible_to_all;

        if (isShrVisChanging) {
          // Atomically update only if user is owner (embed check in WHERE)
          // toctou-ignore: UPDATE with atomic EXISTS check embedded
          // Note: Don't set updated_at here — the version trigger handles the bump,
          // and fn_update_budget (if it ran) already set updated_at. This avoids double version bumps.
          const result = await this.sqlClient`
            UPDATE budgets b
            SET share_details_visible_to_all = ${updates.shrVis}::boolean
            WHERE b.id = ${budgetId}::uuid
              AND EXISTS (
                SELECT 1 FROM budget_access ba
                WHERE ba.budget_id = b.id
                  AND ba.shared_with_user_id = ${userId}::uuid
                  AND ba.permission = 'owner'
                  AND ba.accepted_at IS NOT NULL
              )
          `;
          if (result.count === 0) {
            throw new Error(
              'Only budget owners can change share visibility settings',
            );
          }
        }
      }

      // Handle theme_id and icon_set_id updates separately (not in fn_update_budget yet)
      if (updates.thmId !== undefined || updates.icnSetId !== undefined) {
        // Verify user has owner permission before updating (only owners can edit budget settings)
        // toctou-ignore: Auth check throws early; subsequent UPDATEs all have atomic EXISTS checks embedded
        const hasAccess = await this.checkAccess(userId, budgetId, 'owner');
        if (!hasAccess) {
          throw new Error('Only budget owners can edit budget settings');
        }

        // Fetch current theme_id and icon_set_id to check if values are actually changing
        // This allows shared budget users to keep existing values they don't have direct access to
        // row-security-ignore: Fetching current value before update within authorized context
        const [currentValues] = await this.sqlClient<
          Array<{ theme_id: string | null; icon_set_id: string | null }>
        >`
          SELECT theme_id, icon_set_id FROM budgets WHERE id = ${budgetId}::uuid
        `;

        // Update theme_id if provided and changed (validate it exists first, unless setting to null)
        if (updates.thmId !== undefined) {
          const isThemeChanging = updates.thmId !== currentValues?.theme_id;
          if (isThemeChanging && updates.thmId !== null) {
            // toctou-ignore: Validation check for FK constraint; actual write below is atomic with EXISTS
            const themeExists = await this.validateThemeAccess(
              userId,
              updates.thmId,
            );
            if (!themeExists) {
              throw new Error(
                `Theme not found or not accessible: ${updates.thmId}`,
              );
            }
          }
          if (isThemeChanging) {
            // toctou-ignore: UPDATE with atomic EXISTS check embedded
            // Note: Don't set updated_at here — the version trigger handles the bump,
            // and fn_update_budget (if it ran) already set updated_at. This avoids double version bumps.
            await this.sqlClient`
              UPDATE budgets b
              SET theme_id = ${updates.thmId}::uuid
              WHERE b.id = ${budgetId}::uuid
                AND EXISTS (
                  SELECT 1 FROM budget_access ba
                  WHERE ba.budget_id = b.id
                    AND ba.shared_with_user_id = ${userId}::uuid
                    AND ba.permission = 'owner'
                    AND ba.accepted_at IS NOT NULL
                )
            `;
          }
        }

        // Update icon_set_id if provided and changed (validate it exists first, unless setting to null)
        if (updates.icnSetId !== undefined) {
          const isIconSetChanging =
            updates.icnSetId !== currentValues?.icon_set_id;
          if (isIconSetChanging && updates.icnSetId !== null) {
            // toctou-ignore: Validation check for FK constraint; actual write below is atomic with EXISTS
            const iconSetExists = await this.validateIconSetAccess(
              userId,
              updates.icnSetId,
            );
            if (!iconSetExists) {
              throw new Error(
                `Icon set not found or not accessible: ${updates.icnSetId}`,
              );
            }
          }
          if (isIconSetChanging) {
            // toctou-ignore: UPDATE with atomic EXISTS check embedded
            // Note: Don't set updated_at here — the version trigger handles the bump,
            // and fn_update_budget (if it ran) already set updated_at. This avoids double version bumps.
            await this.sqlClient`
              UPDATE budgets b
              SET icon_set_id = ${updates.icnSetId}::uuid
              WHERE b.id = ${budgetId}::uuid
                AND EXISTS (
                  SELECT 1 FROM budget_access ba
                  WHERE ba.budget_id = b.id
                    AND ba.shared_with_user_id = ${userId}::uuid
                    AND ba.permission = 'owner'
                    AND ba.accepted_at IS NOT NULL
                )
            `;
          }
        }
      }

      // Publish personalized SSE events to all users with access
      // Note: access_type changes are handled via dedicated endpoints (makeBudgetShared, makeBudgetPrivate, makeBudgetPublic)
      if (!this.firebaseUid) {
        throw new Error(
          `[BUDGET UPDATE] Missing firebaseUid! Cannot route SSE events. PostgreSQL ID (${userId}) won't work.`,
        );
      }

      await this.publishBudgetUpdateToAllUsers('updated', userId, budgetId);

      // Return the budget for the requesting user with their personalized share count
      return await this.findById(budgetId, userId);
    });
  }

  /**
   * Get the count of accepted owners for a budget
   * Used for ownership rule validation
   */
  async getOwnerCount(budgetId: string): Promise<number> {
    // Note: Callers must lock the budget row (FOR UPDATE) before calling this
    // to prevent TOCTOU race conditions when using count for ownership decisions
    // toctou-ignore: Caller is responsible for locking budget row with FOR UPDATE before calling this method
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
   * Get a user's accepted share details for a budget
   * Returns null if no accepted share exists
   * Used for permission pre-checks in route handlers
   */
  async getAcceptedShare(
    budgetId: string,
    userId: string,
  ): Promise<{ permission: BudgetPermission } | null> {
    const [share] = await this.sqlClient<
      Array<{ permission: BudgetPermission }>
    >`
      SELECT permission
      FROM budget_access
      WHERE budget_id = ${budgetId}::uuid
        AND shared_with_user_id = ${userId}::uuid
        AND accepted_at IS NOT NULL
    `;
    return share ?? null;
  }

  async getShare(
    budgetId: string,
    userId: string,
  ): Promise<{ permission: BudgetPermission; accepted: boolean } | null> {
    const [share] = await this.sqlClient<
      Array<{ permission: BudgetPermission; accepted: boolean }>
    >`
      SELECT permission, (accepted_at IS NOT NULL) AS accepted
      FROM budget_access
      WHERE budget_id = ${budgetId}::uuid
        AND shared_with_user_id = ${userId}::uuid
    `;
    return share ?? null;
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
      flowCount: number;
    }>
  > {
    // toctou-ignore: Read-only query for display/warning purposes only, not an authorization check
    const budgets = await this.sqlClient<
      Array<{
        id: string;
        name: string;
        account_count: number;
        category_count: number;
        flow_count: number;
      }>
    >`
      SELECT
        b.id,
        b.name,
        (SELECT COUNT(*)::int FROM accounts WHERE budget_id = b.id) as account_count,
        (SELECT COUNT(*)::int FROM categories WHERE budget_id = b.id) as category_count,
        (SELECT COUNT(*)::int FROM flows WHERE budget_id = b.id) as flow_count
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
      flowCount: b.flow_count,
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
    // toctou-ignore: Read-only ownership check, actual enforcement done by database triggers (fn_prevent_owner_modification)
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

  // ============================================================================
  // PREMIUM EXPIRATION METHODS
  // ============================================================================

  /**
   * Get all budgets where user is an accepted owner
   * Used for premium expiration handling
   */
  async getBudgetsWhereUserIsOwner(
    userId: string,
  ): Promise<Array<{ id: string; name: string }>> {
    // toctou-ignore: Read-only query for premium expiration handling, not an authorization check
    const budgets = await this.sqlClient<Array<{ id: string; name: string }>>`
      SELECT b.id, b.name
      FROM budgets b
      INNER JOIN budget_access ba ON ba.budget_id = b.id
      WHERE ba.shared_with_user_id = ${userId}::uuid
        AND ba.permission = 'owner'
        AND ba.accepted_at IS NOT NULL
      ORDER BY b.name
    `;
    return budgets;
  }

  /**
   * Get other owners of a budget (excluding the specified user)
   * Used to check if other premium owners exist
   */
  async getOtherOwners(
    budgetId: string,
    excludeUserId: string,
  ): Promise<Array<{ userId: string }>> {
    const owners = await this.sqlClient<Array<{ user_id: string }>>`
      SELECT shared_with_user_id as user_id
      FROM budget_access
      WHERE budget_id = ${budgetId}::uuid
        AND shared_with_user_id != ${excludeUserId}::uuid
        AND permission = 'owner'
        AND accepted_at IS NOT NULL
    `;
    return owners.map((o) => ({ userId: o.user_id }));
  }

  /**
   * Demote an owner to editor
   * Used when owner's premium expires but other premium owners exist
   *
   * NOTE: Sets app.user_id to the user being demoted so the
   * fn_prevent_owner_modification() trigger recognizes this as a self-demotion.
   */
  async demoteOwnerToEditor(budgetId: string, userId: string): Promise<void> {
    // MUST be a single transaction so set_config persists to the UPDATE statement
    // The trigger checks if OLD.shared_with_user_id = current_setting('app.user_id')
    await this.executeInTransaction(async () => {
      // Set the user context so the trigger recognizes this as self-demotion
      await this.sqlClient`SELECT set_config('app.user_id', ${userId}, true)`;

      await this.sqlClient`
        UPDATE budget_access
        SET permission = 'edit'
        WHERE budget_id = ${budgetId}::uuid
          AND shared_with_user_id = ${userId}::uuid
          AND permission = 'owner'
          AND accepted_at IS NOT NULL
      `;

      // Publish personalized 'updated' events to every member so the demoted
      // owner loses owner UI and other members see the permission change.
      // Runs in webhook context (no acting firebaseUid); events are routed
      // per recipient, so this.firebaseUid is not required. Events queue via
      // eventQueue and flush after commit.
      await this.publishBudgetUpdateToAllUsers('updated', userId, budgetId);
    });
  }

  /**
   * Revoke all non-owner shares for a budget
   * Used when no premium owners remain
   * Returns the list of revoked shares for notification purposes
   * @param ownerUserId - PostgreSQL ID of a remaining owner (the user whose
   *   premium expired); used for the RLS-checked SSE fan-out to remaining members
   */
  async revokeAllNonOwnerShares(
    budgetId: string,
    ownerUserId: string,
  ): Promise<Array<{ userId: string; firebaseUid: string | null }>> {
    // Wrap in transaction with FOR UPDATE to prevent TOCTOU race condition
    const affectedUsers = await this.executeInTransaction(async () => {
      // Lock and get the users who will be affected (for notifications)
      // row-security-ignore: Looking up users via budget_access JOIN - not direct user query
      const users = await this.sqlClient<
        Array<{ user_id: string; firebase_uid: string | null }>
      >`
        SELECT ba.shared_with_user_id as user_id, u.firebase_uid
        FROM budget_access ba
        INNER JOIN users u ON u.id = ba.shared_with_user_id
        WHERE ba.budget_id = ${budgetId}::uuid
          AND ba.permission != 'owner'
          AND ba.accepted_at IS NOT NULL
        FOR UPDATE OF ba
      `;

      // Delete the shares (same rows that were locked)
      await this.sqlClient`
        DELETE FROM budget_access
        WHERE budget_id = ${budgetId}::uuid
          AND permission != 'owner'
          AND accepted_at IS NOT NULL
      `;

      // Send 'deleted' to each revoked user so the budget disappears from
      // their list (mirrors revokeShare). Runs in webhook context (no acting
      // firebaseUid); events are routed per recipient. Events queue via
      // eventQueue and flush after commit.
      const budget = await this.findById(budgetId);
      if (budget) {
        for (const user of users) {
          if (user.firebase_uid) {
            await this.publishEvent(
              createBudgetChangeEvent(
                'deleted',
                user.firebase_uid,
                budgetId,
                budget,
                [user.firebase_uid],
                this.correlationId,
              ),
            );
          }
        }
      }

      // Send personalized 'updated' events to the remaining members (the
      // owners) so share counts and sharing state refresh
      await this.publishBudgetUpdateToAllUsers(
        'updated',
        ownerUserId,
        budgetId,
      );

      return users;
    });

    return affectedUsers.map((u) => ({
      userId: u.user_id,
      firebaseUid: u.firebase_uid,
    }));
  }

  /**
   * Hard delete a budget (with cascading)
   * RULE: Can only delete if user is the ONLY owner
   */
  async delete(userId: string, budgetId: string): Promise<void> {
    // Get budget users BEFORE deletion (otherwise they'll be gone!)
    // Uses getBudgetUserIds to include both shared users and public subscribers
    const sharedUsers = await this.getBudgetUserIds(userId, budgetId);

    // Receipt lifecycle hook (receipt plan 1 section 6): receipt rows go
    // with the budget cascade, but their Storage image objects do not -
    // collect the paths before the rows disappear, enqueue cleanup after
    // commit (never before: an aborted delete must not lose images).
    let receiptImagePaths: string[] = [];

    await this.executeInTransaction(async () => {
      const receiptRepository = createReceiptRepository({
        transactionClient: this.transactionClient,
        firebaseUid: this.firebaseUid,
        correlationId: this.correlationId,
        eventQueue: this.eventQueue,
      });
      receiptImagePaths = await receiptRepository.listImagePaths(
        userId,
        budgetId,
      );

      // Migration 155's trigger deletes every notification about the budget
      // inside fn_delete_budget, so who held one must be read first.
      const notificationRecipients =
        await this.findNotificationRecipientsForBudgetDeletion(userId, [
          budgetId,
        ]);

      // Delete the budget (cascades to accounts, which sets
      // plaid_accounts.budget_account_id = NULL via ON DELETE SET NULL).
      // Plaid Items/accounts are NOT deleted — they are user-level resources
      // that persist across budgets so the user can create new budgets from them.
      await this.sqlClient`
        SELECT fn_delete_budget(
          ${userId}::uuid,
          ${budgetId}::uuid
        )
      `;

      // Durable image-deletion outbox (Fix A): enqueue the derived receipt
      // object paths in the SAME transaction as the cascade, so an aborted
      // delete never loses them and a committed delete always has a durable
      // to-delete record the drain cron retries until Storage confirms.
      await enqueueStorageDeletions(this.sqlClient, receiptImagePaths);

      // Log deletion inside transaction for atomic limit tracking
      await this.sqlClient`
        INSERT INTO budget_creation_log (user_id, action)
        VALUES (${userId}::uuid, 'delete')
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

      // Last in the transaction, so a delete that fails at any step above
      // queues nothing; the queue is flushed only after commit.
      await this.publishNotificationInvalidations(notificationRecipients);
    });

    // Post-commit: best-effort image cleanup (orphan sweep is the backstop)
    scheduleReceiptImageCleanup(receiptImagePaths);
  }

  /**
   * Who must refetch notifications when these budgets are deleted: every user
   * holding a notification about one of them (owners, members, invitees and
   * former members alike), matched with the same SQL predicate the delete
   * trigger uses (`fn_notification_references_budget`, migration 155).
   *
   * Owner-gated in SQL: only budgets `pgUserId` owns (accepted) are read.
   * Call inside the deleting transaction and BEFORE the delete: the trigger
   * removes the rows this reads.
   */
  async findNotificationRecipientsForBudgetDeletion(
    pgUserId: string,
    budgetIds: string[],
  ): Promise<BudgetDeletionNotificationRecipient[]> {
    if (budgetIds.length === 0) return [];

    // row-security-ignore: Reads other users' notification rows only to route a
    // refetch signal (Firebase UID); returns no notification content. Gated by
    // the caller's accepted owner row in budget_access for each budget.
    const rows = await this.sqlClient<
      Array<{ budget_id: string; firebase_uid: string }>
    >`
      SELECT DISTINCT ba.budget_id, u.firebase_uid
      FROM budget_access ba
      INNER JOIN notifications n
        ON fn_notification_references_budget(n.type, n.data, ba.budget_id)
      INNER JOIN users u ON u.id = n.user_id
      WHERE ba.budget_id = ANY(${budgetIds}::uuid[])
        AND ba.shared_with_user_id = ${pgUserId}::uuid
        AND ba.permission = 'owner'
        AND ba.accepted_at IS NOT NULL
        AND u.firebase_uid IS NOT NULL
    `;

    return rows.map((row) => ({
      budgetId: row.budget_id,
      firebaseUid: row.firebase_uid,
    }));
  }

  /**
   * Queue one "notifications changed" event per recipient (routed to that
   * user alone). Inside a transaction the events wait for commit, so a
   * rolled-back delete never tells anyone to refresh.
   */
  async publishNotificationInvalidations(
    recipients: BudgetDeletionNotificationRecipient[],
  ): Promise<void> {
    for (const recipient of recipients) {
      await this.publishEvent(
        createNotificationsInvalidatedEvent(
          recipient.firebaseUid,
          recipient.budgetId,
          this.correlationId,
        ),
      );
    }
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
   * Get list of Firebase UIDs for users with direct budget access (via budget_access table)
   * Use this for private/shared budgets only.
   * For public budgets, use getBudgetUserIds() instead.
   * Defense-in-depth: Verifies caller has access before revealing shared users
   * @param pgUserId - PostgreSQL user ID for RLS verification
   */
  async getSharedUserIds(
    pgUserId: string,
    budgetId: string,
  ): Promise<string[]> {
    // Verify caller has access, then return shared users
    // row-security-ignore: EXISTS subquery verifies caller has budget access before returning shared user list
    const shares = await this.sqlClient<Array<{ firebase_uid: string }>>`
      SELECT DISTINCT u.firebase_uid
      FROM budget_access ba
      INNER JOIN users u ON u.id = ba.shared_with_user_id
      WHERE ba.budget_id = ${budgetId}::uuid
        AND ba.shared_with_user_id IS NOT NULL
        AND ba.accepted_at IS NOT NULL
        AND (ba.expires_at IS NULL OR ba.expires_at > NOW())
        AND EXISTS (
          SELECT 1 FROM budget_access caller_ba
          WHERE caller_ba.budget_id = ${budgetId}::uuid
            AND caller_ba.shared_with_user_id = ${pgUserId}::uuid
            AND caller_ba.accepted_at IS NOT NULL
        )
    `;
    return shares.map((s) => s.firebase_uid);
  }

  /**
   * Get list of Firebase UIDs for ALL users who should receive SSE events for a budget.
   * - For private/shared budgets: returns budget_access users (owners + shared users)
   * - For public budgets: returns budget_access users (owner) + public_budget_users (subscribers)
   * CRITICAL: Returns Firebase UIDs for SSE routing.
   * Defense-in-depth: Verifies caller has access before revealing shared users
   * @param pgUserId - PostgreSQL user ID for RLS verification
   */
  async getBudgetUserIds(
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
      // Public budget: owner (from budget_access) + subscribers (from public_budget_users)
      const users = await this.sqlClient<Array<{ firebase_uid: string }>>`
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
      return users.map((u) => u.firebase_uid);
    } else {
      // Private/shared budget: just budget_access users
      return this.getSharedUserIds(pgUserId, budgetId);
    }
  }

  /**
   * Get Firebase UIDs of users who have subscribed to a public budget
   * CRITICAL: Returns Firebase UIDs for SSE routing
   * Used to notify subscribers when budget becomes private/shared
   * Defense-in-depth: Verifies caller has access before revealing subscribers
   * @param pgUserId - PostgreSQL user ID for RLS verification
   */
  async getPublicBudgetSubscriberFirebaseUids(
    pgUserId: string,
    budgetId: string,
  ): Promise<string[]> {
    // Verify caller has access (owner/shared), then return subscribers
    // row-security-ignore: EXISTS subquery verifies caller has budget access before returning subscriber list
    const subscribers = await this.sqlClient<Array<{ firebase_uid: string }>>`
      SELECT u.firebase_uid
      FROM public_budget_users pbu
      INNER JOIN users u ON u.id = pbu.user_id
      WHERE pbu.budget_id = ${budgetId}::uuid
        AND EXISTS (
          SELECT 1 FROM budget_access ba
          WHERE ba.budget_id = ${budgetId}::uuid
            AND ba.shared_with_user_id = ${pgUserId}::uuid
            AND ba.accepted_at IS NOT NULL
        )
    `;

    return subscribers.map((s) => s.firebase_uid);
  }

  /**
   * Get mapping of Firebase UIDs to PostgreSQL user IDs for users with direct budget access
   * Use this for private/shared budgets only.
   * Defense-in-depth: Verifies caller has access before revealing shared users
   * @param pgUserId - PostgreSQL user ID for RLS verification
   */
  private async getSharedUserMapping(
    pgUserId: string,
    budgetId: string,
  ): Promise<Map<string, string>> {
    // Verify caller has access, then return shared users
    // row-security-ignore: EXISTS subquery verifies caller has budget access before returning shared user mapping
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
        AND EXISTS (
          SELECT 1 FROM budget_access caller_ba
          WHERE caller_ba.budget_id = ${budgetId}::uuid
            AND caller_ba.shared_with_user_id = ${pgUserId}::uuid
            AND caller_ba.accepted_at IS NOT NULL
        )
    `;
    return new Map(shares.map((s) => [s.firebase_uid, s.user_id]));
  }

  /**
   * Get mapping of Firebase UIDs to PostgreSQL user IDs for ALL users who should receive SSE events.
   * - For private/shared budgets: returns budget_access users
   * - For public budgets: returns budget_access users + public_budget_users
   * Defense-in-depth: Verifies caller has access before revealing shared users
   * @param pgUserId - PostgreSQL user ID for RLS verification
   */
  private async getBudgetUserMapping(
    pgUserId: string,
    budgetId: string,
  ): Promise<Map<string, string>> {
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
      // Caller doesn't have access - return empty map
      return new Map();
    }

    if (budget.access_type === ACCESS_TYPE.PUBLIC) {
      // Public budget: owner + subscribers
      const users = await this.sqlClient<
        Array<{ firebase_uid: string; user_id: string }>
      >`
        SELECT DISTINCT u.firebase_uid, u.id as user_id
        FROM budget_access ba
        INNER JOIN users u ON u.id = ba.shared_with_user_id
        WHERE ba.budget_id = ${budgetId}::uuid
          AND ba.shared_with_user_id IS NOT NULL
          AND ba.accepted_at IS NOT NULL
          AND (ba.expires_at IS NULL OR ba.expires_at > NOW())

        UNION

        SELECT DISTINCT u.firebase_uid, u.id as user_id
        FROM public_budget_users pbu
        INNER JOIN users u ON u.id = pbu.user_id
        WHERE pbu.budget_id = ${budgetId}::uuid
      `;
      return new Map(users.map((u) => [u.firebase_uid, u.user_id]));
    } else {
      // Private/shared budget
      return this.getSharedUserMapping(pgUserId, budgetId);
    }
  }

  /**
   * Publish personalized budget update events to all users with access
   * Each user receives the budget with a share count that excludes themselves
   * Uses getBudgetUserMapping to include public budget subscribers when applicable
   *
   * Public so other repositories (e.g. user deletion) can fan out budget
   * updates without duplicating the personalization logic.
   */
  async publishBudgetUpdateToAllUsers(
    operation: 'created' | 'updated' | 'deleted',
    pgUserId: string,
    budgetId: string,
    additionalUserIds: string[] = [],
  ): Promise<void> {
    // Get Firebase UID to PostgreSQL ID mapping for all users with access
    // This includes public budget subscribers for public budgets
    const userMapping = await this.getBudgetUserMapping(pgUserId, budgetId);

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
   * Note: Pending invitations must be explicitly accepted via the notification panel
   *
   * Delegates to fn_user_can_access_budget() for authorization logic (single source of truth)
   */
  async canAccess(
    userId: string,
    budgetId: string,
    permission: BudgetPermission = 'view',
    _userEmail?: string,
  ): Promise<boolean> {
    // Delegate to inherited checkAccess() which calls fn_user_can_access_budget()
    // This ensures we use the single source of truth for authorization logic
    return this.checkAccess(userId, budgetId, permission);
  }

  /**
   * Check if user has direct access via budget_access table (owner/edit/read)
   * This is different from public access via public_budget_users.
   * Used to determine which repository method to use for public budgets.
   */
  /**
   * Check if a budget is public (access_type = PUBLIC).
   * Used for operations that should be allowed on public budgets
   * without requiring budget_access records (e.g., flagging).
   */
  async isPublic(budgetId: string): Promise<boolean> {
    // row-security-ignore: Read-only check on access_type, no user data exposed
    const [result] = await this.sqlClient<Array<{ exists: boolean }>>`
      SELECT EXISTS(
        SELECT 1 FROM budgets
        WHERE id = ${budgetId}::uuid
          AND access_type = ${ACCESS_TYPE.PUBLIC}
      ) as exists
    `;
    return result?.exists ?? false;
  }

  async hasDirectAccess(userId: string, budgetId: string): Promise<boolean> {
    // toctou-ignore: Read-only routing check used in GET handlers to determine public vs direct access path
    // No mutation follows; this method only returns a boolean for code path selection
    const [result] = await this.sqlClient<Array<{ exists: boolean }>>`
      SELECT EXISTS(
        SELECT 1 FROM budget_access
        WHERE budget_id = ${budgetId}::uuid
          AND shared_with_user_id = ${userId}::uuid
          AND accepted_at IS NOT NULL
          AND (expires_at IS NULL OR expires_at > NOW())
      ) as exists
    `;
    return result?.exists ?? false;
  }

  /**
   * Check if user has any budgets (accepted access)
   * Used for onboarding to determine if sample budget should be offered
   */
  async hasAnyBudgets(userId: string): Promise<boolean> {
    // toctou-ignore: Read-only check for onboarding UI - no mutation follows
    const [result] = await this.sqlClient<Array<{ exists: boolean }>>`
      SELECT EXISTS (
        SELECT 1 FROM budget_access ba
        WHERE ba.shared_with_user_id = ${userId}::uuid
          AND ba.accepted_at IS NOT NULL
      ) as exists
    `;
    return result?.exists ?? false;
  }

  /**
   * Set the user's last selected budget
   * Used during sample budget creation to auto-select the new budget
   */
  async setLastSelectedBudget(userId: string, budgetId: string): Promise<void> {
    // toctou-ignore: User updating own settings; no authorization race possible
    await this.sqlClient`
      UPDATE user_settings
      SET last_selected_budget_id = ${budgetId}::uuid, updated_at = NOW()
      WHERE user_id = ${userId}::uuid
    `;
  }

  /**
   * Share a budget with another user (deprecated - use shareBudgetWithUser)
   */
  async shareBudget(
    budgetId: string,
    sharedByUserId: string,
    email: string,
    permission: BudgetPermission = 'view',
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
   * Enforces maximum of 5 shares per budget
   * Legal requirement: Public budgets cannot have direct shares
   */
  async shareBudgetWithUser(
    budgetId: string,
    sharedByUserId: string,
    email: string,
    sharedWithUserId: string | null,
    permission: BudgetPermission = 'view',
  ) {
    // Wrap in transaction with FOR UPDATE to prevent race conditions on share limit
    const share = await this.executeInTransaction(async () => {
      // Lock budget row to serialize all share operations for this budget
      // row-security-ignore: Internal lookup within authorized transaction
      const [budgetStatus] = await this.sqlClient<
        Array<{ access_type: number }>
      >`
        SELECT access_type FROM budgets WHERE id = ${budgetId}::uuid FOR UPDATE
      `;

      if (!budgetStatus) {
        throw new Error('Budget not found');
      }

      // Legal requirement: Public budgets cannot have direct shares (except owners)
      if (budgetStatus.access_type === ACCESS_TYPE.PUBLIC) {
        throw new Error(
          'Cannot share a public budget. Public budgets are accessible to anyone with the link (read-only). ' +
            'To share with specific users, first make the budget private.',
        );
      }

      // Check if this is an update to an existing active share. Rejected
      // rows must be treated as new for cap purposes -- the cap query below
      // already excludes rejected_at IS NOT NULL rows, and skipping the cap
      // check on a rejected row would let an inviter clear rejected_at via
      // the ON CONFLICT path and push the budget over the limit.
      const [existingShare] = await this.sqlClient`
        SELECT id FROM budget_access
        WHERE budget_id = ${budgetId}::uuid
          AND LOWER(shared_with_email) = LOWER(${email})
          AND rejected_at IS NULL
      `;

      // Only check share limit if this is a new share (not an update)
      if (!existingShare) {
        // Enforce user limit for direct budget sharing
        // For unlimited sharing, use Public Budgets feature instead
        const maxShares = BUDGET_SHARING_LIMITS.MAX_SHARED_USERS;
        // toctou-ignore: Budget row locked with FOR UPDATE above (line 1202) serializes all share
        // operations for this budget, so count is accurate and no concurrent insert can occur.
        // Rejected rows free the slot (matches getBudgetShares filtering). Decline & block
        // routes through the same rejected_at path as a plain decline, so the inviter cannot
        // distinguish the two outcomes from cap behavior.
        const [shareCount] = await this.sqlClient<Array<{ count: number }>>`
          SELECT COUNT(*)::int as count
          FROM budget_access ba
          WHERE ba.budget_id = ${budgetId}::uuid
            AND ba.rejected_at IS NULL
        `;

        if (shareCount && shareCount.count >= maxShares) {
          throw new Error(
            `Budget sharing limit reached (${maxShares} users maximum). For unlimited sharing, convert this budget to a Public Budget.`,
          );
        }
      }

      // Defense-in-depth: INSERT with atomic RLS check via INSERT...SELECT
      // Verifies sharedByUserId has 'owner' permission before allowing share
      // toctou-ignore: This is an atomic INSERT...SELECT, not a separate SELECT then INSERT.
      // The EXISTS check and INSERT happen in a single statement.
      const [share] = await this.sqlClient`
        INSERT INTO budget_access (
          budget_id, shared_by_user_id, shared_with_email,
          shared_with_user_id, permission, accepted_at
        )
        SELECT
          ${budgetId}::uuid,
          ${sharedByUserId}::uuid,
          ${email},
          ${sharedWithUserId}::uuid,
          ${permission},
          NULL
        WHERE EXISTS (
          SELECT 1 FROM budget_access ba
          WHERE ba.budget_id = ${budgetId}::uuid
            AND ba.shared_with_user_id = ${sharedByUserId}::uuid
            AND ba.permission = 'owner'
            AND ba.accepted_at IS NOT NULL
        )
        ON CONFLICT (budget_id, shared_with_email)
        DO UPDATE SET
          permission = EXCLUDED.permission,
          shared_with_user_id = COALESCE(EXCLUDED.shared_with_user_id, budget_access.shared_with_user_id),
          -- Reset rejected_at and accepted_at when re-inviting - user must accept the new invitation
          rejected_at = NULL,
          accepted_at = NULL
        -- Defense-in-depth: Also verify permission on UPDATE path
        WHERE EXISTS (
          SELECT 1 FROM budget_access ba
          WHERE ba.budget_id = ${budgetId}::uuid
            AND ba.shared_with_user_id = ${sharedByUserId}::uuid
            AND ba.permission = 'owner'
            AND ba.accepted_at IS NOT NULL
        )
        RETURNING *
      `;

      if (!share) {
        throw new Error('Only budget owners can share budgets');
      }

      return share;
    });

    // Events outside transaction - only emit if transaction succeeded
    if (share) {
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

      await this.publishBudgetUpdateToAllUsers(
        'updated',
        sharedByUserId,
        budgetId,
      );
    }

    return share;
  }

  /**
   * Update share permission
   * NOTE: Database trigger prevents modifying other accepted owners' permissions
   * (fn_prevent_owner_modification trigger on budget_access table)
   * @param requestingUserId - The user making the request (for owner verification)
   */
  async updateSharePermission(
    budgetId: string,
    sharedWithUserId: string,
    permission: BudgetPermission,
    requestingUserId?: string,
  ) {
    // Check if this is a self-demotion (owner demoting themselves)
    const isSelfDemotion =
      permission !== 'owner' && requestingUserId === sharedWithUserId;

    // All checks and updates in a single transaction with FOR UPDATE to prevent TOCTOU
    const [updated] = await this.executeInTransaction(async () => {
      // Defense-in-depth: verify requesting user is owner (if provided)
      // Must be inside transaction to prevent race conditions
      // toctou-ignore: Transaction serializes access; FOR UPDATE below locks budget row atomically
      if (requestingUserId) {
        const isOwner = await this.checkAccess(
          requestingUserId,
          budgetId,
          'owner',
        );
        if (!isOwner) {
          throw new Error('Only budget owners can update share permissions');
        }
      }

      if (isSelfDemotion) {
        // Lock the budget row to serialize ALL owner permission changes
        // This prevents race condition where multiple owners demote themselves concurrently
        // row-security-ignore: Budget access already verified by requireBudgetAccess middleware at route level
        await this
          .sqlClient`SELECT id FROM budgets WHERE id = ${budgetId}::uuid FOR UPDATE`;

        // Now check current permission safely
        const [currentShare] = await this.sqlClient<
          Array<{ permission: string }>
        >`
          SELECT permission FROM budget_access
          WHERE budget_id = ${budgetId}::uuid
            AND shared_with_user_id = ${sharedWithUserId}::uuid
            AND accepted_at IS NOT NULL
        `;

        if (currentShare?.permission === 'owner') {
          // Count owners (budget is locked, so count is accurate)
          const ownerCount = await this.getOwnerCount(budgetId);
          if (ownerCount <= 1) {
            throw new Error(
              'Cannot demote yourself: you are the only owner. Promote another user to owner first.',
            );
          }
        }

        // Set app.user_id so the trigger recognizes it as self-modification
        await this
          .sqlClient`SELECT set_config('app.user_id', ${sharedWithUserId}, true)`;
      }

      const [result] = await this.sqlClient`
        UPDATE budget_access
        SET permission = ${permission}
        WHERE budget_id = ${budgetId}::uuid
        AND shared_with_user_id = ${sharedWithUserId}::uuid
        RETURNING *
      `;
      return [result];
    });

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

      // Use sharedWithUserId as fallback for self-demotion case
      await this.publishBudgetUpdateToAllUsers(
        'updated',
        requestingUserId || sharedWithUserId,
        budgetId,
      );
    }

    return updated;
  }

  /**
   * Revoke budget share (remove user's access)
   * NOTE: Database triggers enforce ownership rules:
   * - fn_prevent_owner_modification: Prevents removing other accepted owners
   * - fn_delete_budget_when_last_owner_removed: Auto-deletes budget when last owner is removed
   * @param requestingUserId - The user making the request (for owner verification)
   */
  async revokeShare(
    budgetId: string,
    sharedWithUserId: string,
    requestingUserId?: string,
  ) {
    // Defense-in-depth: verify requesting user is owner (if provided)
    // toctou-ignore: Auth check throws early; DELETE trigger (fn_prevent_owner_modification) enforces authorization atomically
    if (requestingUserId) {
      const isOwner = await this.checkAccess(
        requestingUserId,
        budgetId,
        'owner',
      );
      if (!isOwner) {
        throw new Error('Only budget owners can revoke shares');
      }
    }

    // Get removed user's Firebase UID before deletion
    // row-security-ignore: Fetching user info for notification after removal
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

      // Publish SSE events to notify users
      if (!this.firebaseUid) {
        throw new Error(
          '[REVOKE SHARE] Missing firebaseUid! Cannot route SSE events.',
        );
      }

      // Send 'updated' to remaining users (share count changed, budget still exists for them)
      // Use sharedWithUserId as fallback for self-removal (user leaving the budget)
      await this.publishBudgetUpdateToAllUsers(
        'updated',
        requestingUserId || sharedWithUserId,
        budgetId,
      );

      // Send 'deleted' only to the removed user (budget disappears from their list)
      if (removedUser) {
        const budget = await this.findById(budgetId);
        if (budget) {
          await this.publishEvent(
            createBudgetChangeEvent(
              'deleted',
              removedUser.firebase_uid,
              budgetId,
              budget,
              [removedUser.firebase_uid],
              this.correlationId,
            ),
          );
        }
      }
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
      // Filter to only return the specified user's share (excludes rejected invites)
      // Note: Only email is returned for shared users (privacy), username for shared_by
      // row-security-ignore: Direct user lookup by username, intentional for sharing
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
          shared_by.email as shared_by_email,
          shared_by.username as shared_by_username
        FROM budget_access ba
        LEFT JOIN users u ON u.id = ba.shared_with_user_id
        LEFT JOIN users shared_by ON shared_by.id = ba.shared_by_user_id
        WHERE ba.budget_id = ${budgetId}::uuid
          AND ba.shared_with_user_id = ${filterUserId}::uuid
          AND ba.rejected_at IS NULL
      `;
    }

    // Return all shares (including owners - they're in budget_access now)
    // Excludes rejected invites (declined or blocked) - owner just sees them disappear
    // Note: Only email is returned for shared users (privacy), username for shared_by
    // row-security-ignore: Direct user lookup by email, intentional for sharing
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
        shared_by.email as shared_by_email,
        shared_by.username as shared_by_username
      FROM budget_access ba
      LEFT JOIN users u ON u.id = ba.shared_with_user_id
      LEFT JOIN users shared_by ON shared_by.id = ba.shared_by_user_id
      WHERE ba.budget_id = ${budgetId}::uuid
        AND ba.rejected_at IS NULL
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
   * Roster of budget members a list item can be ASSIGNED to (plan slice 7.1b,
   * D12 model C: anyone-assigns-anyone). Purpose-built for assignment only - it
   * does NOT touch the `shareDetailsVisibleToAll` privacy feature behind
   * `getBudgetShares` (D12 guardrail 1).
   *
   * Security (D12 guardrail 2): the caller's EDIT access is embedded ATOMICALLY
   * in the query via `EXISTS (budget_access ... permission IN ('edit','owner'))`
   * keyed to the SAME `budgetId`, so a non-editor (or non-member) gets an empty
   * roster from the query itself, never a leak - a second defence layer behind
   * the route's `requireBudgetAccess('edit')` gate (no check-then-act). Returns
   * the minimal identity (D12 guardrail 3): the stable `pgUserId` and a display
   * `label` (public username when set, else email). Only accepted members are
   * included (pending/rejected invites are not assignable).
   *
   * `pgUserId` is the caller; never the firebaseUid (which is SSE-only).
   */
  async getAssignableMembers(
    budgetId: string,
    pgUserId: string,
  ): Promise<Array<{ pgUserId: string; label: string }>> {
    // row-security-ignore: the `users` JOIN is a label lookup, not a data read.
    // The roster is read from `budget_access` (the RLS table), and the whole
    // query is gated by the atomic caller-EXISTS below (caller must have
    // edit/owner on the SAME budget), so `users` only resolves display names for
    // members already authorized via budget_access. There is no per-user data
    // table here to filter by user_id. Same sanctioned pattern as
    // getBudgetShares' `LEFT JOIN users` above; proven by the RLS matrix in
    // integration-tests/assignable-members.test.ts (outsider/viewer -> empty).
    const rows = await this.sqlClient<
      Array<{ pg_user_id: string; label: string }>
    >`
      SELECT
        ba.shared_with_user_id AS pg_user_id,
        COALESCE(u.username, u.email) AS label
      FROM budget_access ba
      INNER JOIN users u ON u.id = ba.shared_with_user_id
      WHERE ba.budget_id = ${budgetId}::uuid
        AND ba.accepted_at IS NOT NULL
        AND ba.rejected_at IS NULL
        AND ba.shared_with_user_id IS NOT NULL
        AND EXISTS (
          SELECT 1 FROM budget_access caller
          WHERE caller.budget_id = ${budgetId}::uuid
            AND caller.shared_with_user_id = ${pgUserId}::uuid
            AND caller.accepted_at IS NOT NULL
            AND caller.rejected_at IS NULL
            AND caller.permission IN ('edit', 'owner')
        )
      ORDER BY
        CASE ba.permission
          WHEN 'owner' THEN 1
          WHEN 'edit' THEN 2
          WHEN 'view' THEN 3
        END,
        label ASC
    `;
    return rows.map((r) => ({ pgUserId: r.pg_user_id, label: r.label }));
  }

  /**
   * Get the current user's permission level for a budget
   * Returns 'owner' if user owns the budget, otherwise returns their share permission
   * Note: Pending invitations must be explicitly accepted via the notification panel
   *
   * Uses the shared authorization logic (fn_user_can_access_budget) to determine permission
   */
  async getUserPermission(
    userId: string,
    budgetId: string,
    _userEmail?: string,
  ): Promise<BudgetPermission> {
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
   * Legal requirement: Shared budgets cannot be made public (data entered by
   * shared users could be published without their consent)
   * Budgets with Plaid data cannot be made public
   */
  async makeBudgetPublic(
    userId: string,
    budgetId: string,
  ): Promise<{ deletedShareCount: number }> {
    return this.executeInTransaction(async () => {
      // Atomic RLS: Lock budget AND ownership rows in single query
      // FOR UPDATE OF b, ba prevents TOCTOU - no other transaction can modify
      // the budget or revoke our ownership until we commit
      const [lockedBudget] = await this.sqlClient<Array<{ id: string }>>`
        SELECT b.id FROM budgets b
        INNER JOIN budget_access ba ON ba.budget_id = b.id
        WHERE b.id = ${budgetId}::uuid
          AND ba.shared_with_user_id = ${userId}::uuid
          AND ba.permission = 'owner'
          AND ba.accepted_at IS NOT NULL
        FOR UPDATE OF b, ba
      `;

      if (!lockedBudget) {
        throw new Error('Only budget owners can make it public');
      }

      // Get shared users BEFORE making public (for SSE notifications)
      // Safe to call now - ownership verified above
      const sharedUsersBefore = await this.getSharedUserIds(userId, budgetId);

      // Use database function which enforces additional compliance rules:
      // - Checks budget is not already public
      // - Checks budget has no Plaid data
      // - Checks no non-owner shares exist (legal requirement)
      // - Sets access_type = 3 (PUBLIC)
      // - Deletes non-owner shares atomically
      const [result] = await this.sqlClient<
        Array<{ deleted_share_count: number }>
      >`
        SELECT * FROM fn_make_budget_public(${userId}::uuid, ${budgetId}::uuid)
      `;

      const deletedShareCount = result?.deleted_share_count || 0;

      // Publish personalized SSE events to all users with access
      if (!this.firebaseUid) {
        throw new Error(
          '[MAKE PUBLIC] Missing firebaseUid! Cannot route SSE events.',
        );
      }

      // Get remaining shared users (owners only after making public)
      const sharedUsersAfter = await this.getSharedUserIds(userId, budgetId);

      // Send 'updated' event to remaining users (owners)
      await this.publishBudgetUpdateToAllUsers('updated', userId, budgetId);

      // Send 'deleted' event to users whose access was revoked
      // (they were in sharedUsersBefore but not in sharedUsersAfter)
      const revokedUsers = sharedUsersBefore.filter(
        (uid) => !sharedUsersAfter.includes(uid),
      );

      for (const revokedFirebaseUid of revokedUsers) {
        const budget = await this.findById(budgetId);
        if (budget) {
          await this.publishEvent(
            createBudgetChangeEvent(
              'deleted',
              revokedFirebaseUid,
              budgetId,
              budget,
              [revokedFirebaseUid],
              this.correlationId,
            ),
          );
        }
      }

      return { deletedShareCount };
    });
  }

  /**
   * Make a budget private (remove public/shared status)
   * Budget returns to owner-only access
   * When transitioning from public, notifies subscribers that budget was removed
   */
  async makeBudgetPrivate(userId: string, budgetId: string): Promise<void> {
    // Get public budget subscribers BEFORE the change (so we can notify them)
    // These users will lose access when the budget becomes private
    const subscriberFirebaseUids =
      await this.getPublicBudgetSubscriberFirebaseUids(userId, budgetId);

    return this.executeInTransaction(async () => {
      // Use database function which enforces all rules:
      // - Verifies user is owner
      // - Sets access_type = 1 (Private)
      // - Removes public_budget_users records if transitioning from public
      await this.sqlClient`
        SELECT * FROM fn_make_budget_private(${userId}::uuid, ${budgetId}::uuid)
      `;

      // Publish personalized SSE events to all users with access
      if (!this.firebaseUid) {
        throw new Error(
          '[MAKE PRIVATE] Missing firebaseUid! Cannot route SSE events.',
        );
      }

      await this.publishBudgetUpdateToAllUsers('updated', userId, budgetId);

      // Send 'deleted' event to public budget subscribers who lost access
      // They need to remove this budget from their list
      for (const subscriberFirebaseUid of subscriberFirebaseUids) {
        await this.publishEvent(
          createBudgetChangeEvent(
            'deleted',
            subscriberFirebaseUid,
            budgetId,
            { id: budgetId } as Budget, // Minimal budget info for deletion
            [subscriberFirebaseUid],
            this.correlationId,
          ),
        );
      }
    });
  }

  /**
   * Make a budget shared (enable direct user sharing)
   * Only owners can change access level
   * When transitioning from public, notifies subscribers that budget was removed
   */
  async makeBudgetShared(userId: string, budgetId: string): Promise<void> {
    // Get public budget subscribers BEFORE the change (so we can notify them)
    // These users will lose access when the budget becomes shared (invite-only)
    const subscriberFirebaseUids =
      await this.getPublicBudgetSubscriberFirebaseUids(userId, budgetId);

    return this.executeInTransaction(async () => {
      // Use database function which enforces all rules:
      // - Verifies user is owner
      // - Sets access_type = 2 (Shared)
      // - Removes public_budget_users records if transitioning from public
      await this.sqlClient`
        SELECT * FROM fn_make_budget_shared(${userId}::uuid, ${budgetId}::uuid)
      `;

      // Publish personalized SSE events to all users with access
      if (!this.firebaseUid) {
        throw new Error(
          '[MAKE SHARED] Missing firebaseUid! Cannot route SSE events.',
        );
      }

      await this.publishBudgetUpdateToAllUsers('updated', userId, budgetId);

      // Send 'deleted' event to public budget subscribers who lost access
      // They need to remove this budget from their list
      for (const subscriberFirebaseUid of subscriberFirebaseUids) {
        await this.publishEvent(
          createBudgetChangeEvent(
            'deleted',
            subscriberFirebaseUid,
            budgetId,
            { id: budgetId } as Budget, // Minimal budget info for deletion
            [subscriberFirebaseUid],
            this.correlationId,
          ),
        );
      }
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

    // Send 'created' SSE event to the user so the budget appears in their
    // list on all of their devices (mirrors removePublicBudget)
    if (!this.firebaseUid) {
      throw new Error(
        '[ADD PUBLIC BUDGET] Missing firebaseUid! Cannot route SSE events.',
      );
    }

    const budget = await this.findById(budgetId, userId);
    if (budget) {
      await this.publishEvent(
        createBudgetChangeEvent(
          'created',
          this.firebaseUid,
          budgetId,
          budget,
          [this.firebaseUid],
          this.correlationId,
        ),
      );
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

    const removed = result?.fn_remove_public_budget || false;

    if (removed) {
      // Send 'deleted' SSE event to the user so budget disappears from their list
      if (!this.firebaseUid) {
        throw new Error(
          '[REMOVE PUBLIC BUDGET] Missing firebaseUid! Cannot route SSE events.',
        );
      }

      await this.publishEvent(
        createBudgetChangeEvent(
          'deleted',
          this.firebaseUid,
          budgetId,
          { id: budgetId } as Budget, // Minimal budget info for deletion
          [this.firebaseUid],
          this.correlationId,
        ),
      );
    }

    return removed;
  }

  /**
   * Get public budget details (for unauthenticated viewing)
   * Only returns data if budget is public
   */
  async getPublicBudgetDetails(
    budgetId: string,
    currentUserId?: string,
  ): Promise<PublicBudgetDetails | null> {
    // Note: Only username is returned for privacy (not display_name)
    // row-security-ignore: Public budget lookup, intentional for download/copy
    const [budget] = await this.sqlClient<
      Array<{
        id: string;
        name: string;
        currency: string;
        is_ai_generated: boolean | null;
        theme_id: string | null;
        icon_set_id: string | null;
        updated_at: Date;
        made_public_at: Date | null;
        made_public_by_user_id: string | null;
        owner_username: string | null;
      }>
    >`
      SELECT
        b.id,
        b.name,
        b.currency,
        b.is_ai_generated,
        b.theme_id,
        b.icon_set_id,
        b.updated_at,
        b.made_public_at,
        b.made_public_by_user_id,
        u.username AS owner_username
      FROM budgets b
      LEFT JOIN users u ON u.id = b.made_public_by_user_id
      WHERE b.id = ${budgetId}::uuid
        AND b.access_type = ${ACCESS_TYPE.PUBLIC}
    `;

    if (!budget) {
      return null;
    }

    // Check if current user is an owner via budget_access table (if authenticated)
    // This handles the case where a different owner made it public but other owners exist
    let isOwner: boolean | undefined = undefined;
    if (currentUserId) {
      isOwner = await this.checkAccess(currentUserId, budgetId, 'owner');
    }

    return {
      id: budget.id,
      nm: budget.name,
      cur: budget.currency,
      ...(budget.is_ai_generated && { ai: true }),
      acc: ACCESS_TYPE.PUBLIC, // profile budgets are always public
      ...(budget.theme_id && { thmId: budget.theme_id }),
      ...(budget.icon_set_id && { icnSetId: budget.icon_set_id }),
      upd: budget.updated_at.toISOString(),
      ownerUsername: budget.owner_username,
      madePublicAt: budget.made_public_at?.toISOString() ?? null,
      ...(isOwner !== undefined && { isOwner }),
    };
  }

  /**
   * Get public budgets published by a specific username
   * Used for profile pages to show a creator's public budgets
   */
  async findPublicByUsername(
    username: string,
    viewerId: string,
  ): Promise<
    Array<{
      id: string;
      nm: string;
      cur: string;
      ai?: boolean;
      int?: boolean;
      acc: typeof ACCESS_TYPE.PUBLIC; // profile budgets are always public
      thmId?: string;
      icnSetId?: string;
      upd: string;
      ownerUsername: string;
      madePublicAt: string | null;
      isBookmarked?: boolean;
      isLiked?: boolean;
      likeCnt?: number;
      subCnt?: number;
    }>
  > {
    // toctou-ignore: Read-only query for display purposes only, not an authorization check
    // row-security-ignore: Public budgets query - WHERE access_type = 3, no budget_access needed; users JOIN is for owner username only
    const budgets = await this.sqlClient<
      Array<{
        id: string;
        name: string;
        currency: string;
        is_ai_generated: boolean | null;
        theme_id: string | null;
        icon_set_id: string | null;
        updated_at: Date;
        made_public_at: Date | null;
        owner_username: string;
        is_bookmarked: boolean;
        is_liked: boolean;
        like_count: number;
        subscriber_count: number;
      }>
    >`
      SELECT
        b.id,
        b.name,
        b.currency,
        b.is_ai_generated,
        b.theme_id,
        b.icon_set_id,
        b.updated_at,
        b.made_public_at,
        b.like_count,
        u.username AS owner_username,
        EXISTS(
          SELECT 1 FROM public_budget_users pbu
          WHERE pbu.budget_id = b.id AND pbu.user_id = ${viewerId}::uuid
        ) AS is_bookmarked,
        EXISTS(
          SELECT 1 FROM budget_likes bl
          WHERE bl.budget_id = b.id AND bl.user_id = ${viewerId}::uuid
        ) AS is_liked,
        COALESCE((SELECT COUNT(*)::int FROM public_budget_users pbu WHERE pbu.budget_id = b.id), 0) AS subscriber_count
      FROM budgets b
      INNER JOIN users u ON u.id = b.made_public_by_user_id
      WHERE b.access_type = ${ACCESS_TYPE.PUBLIC}
        AND LOWER(u.username) = LOWER(${username})
      ORDER BY b.made_public_at DESC NULLS LAST
    `;

    return budgets.map((budget) => ({
      id: budget.id,
      nm: budget.name,
      cur: budget.currency,
      ...(budget.is_ai_generated && { ai: true }),
      acc: ACCESS_TYPE.PUBLIC, // profile budgets are always public
      ...(budget.theme_id && { thmId: budget.theme_id }),
      ...(budget.icon_set_id && { icnSetId: budget.icon_set_id }),
      upd: budget.updated_at.toISOString(),
      ownerUsername: budget.owner_username,
      madePublicAt: budget.made_public_at?.toISOString() ?? null,
      isBookmarked: budget.is_bookmarked,
      isLiked: budget.is_liked,
      likeCnt: budget.like_count,
      subCnt: budget.subscriber_count,
    }));
  }

  /**
   * Check if user has already added a public budget to their list
   */
  async hasAddedPublicBudget(
    userId: string,
    budgetId: string,
  ): Promise<boolean> {
    // toctou-ignore: Read-only existence check for display purposes, not an authorization check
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
    // row-security-ignore: Delete operation within authorized transaction
    const [budget] = await this.sqlClient<
      Array<{
        share_details_visible_to_all: boolean;
        access_type: number;
      }>
    >`
      SELECT share_details_visible_to_all, access_type
      FROM budgets
      WHERE id = ${budgetId}::uuid
    `;

    if (!budget) {
      return null;
    }

    return {
      shareDetailsVisibleToAll: budget.share_details_visible_to_all || false,
      isPublic: budget.access_type === ACCESS_TYPE.PUBLIC,
    };
  }

  /**
   * Revoke share by email (for pending invitations)
   * @param requestingUserId - The user making the request (for owner verification)
   */
  async revokeShareByEmail(
    budgetId: string,
    email: string,
    requestingUserId?: string,
  ): Promise<boolean> {
    // Defense-in-depth: verify requesting user is owner (if provided)
    // toctou-ignore: Auth check throws early; DELETE only affects pending invites (no sensitive data)
    if (requestingUserId) {
      const isOwner = await this.checkAccess(
        requestingUserId,
        budgetId,
        'owner',
      );
      if (!isOwner) {
        throw new Error('Only budget owners can revoke invitations');
      }
    }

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
  // RATE LIMITING METHODS
  // ============================================================================

  /**
   * Count recent share invitations by a user for a specific budget
   * Used for rate limiting share operations
   * @param userId - The user who sent the invitations
   * @param budgetId - The budget being shared
   * @param windowMinutes - Time window in minutes (default: 60)
   */
  async countRecentShareInvites(
    userId: string,
    budgetId: string,
    windowMinutes: number = 60,
  ): Promise<number> {
    // toctou-ignore: Counting aggregate for rate limiting, not an authorization check
    const [result] = await this.sqlClient<Array<{ count: number }>>`
      SELECT COUNT(*)::int as count
      FROM budget_access
      WHERE shared_by_user_id = ${userId}::uuid
        AND budget_id = ${budgetId}::uuid
        AND created_at > NOW() - INTERVAL '1 minute' * ${windowMinutes}
    `;
    return result?.count || 0;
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
    // toctou-ignore: Counting aggregates for display totals only, not an authorization check
    await this.sqlClient`
      UPDATE budgets
      SET
        total_accounts = (SELECT COUNT(*) FROM accounts WHERE budget_id = ${budgetId}),
        total_categories = (SELECT COUNT(*) FROM categories WHERE budget_id = ${budgetId}),
        total_items = (SELECT COUNT(*) FROM flows WHERE budget_id = ${budgetId}),
        updated_at = NOW()
      WHERE id = ${budgetId}
    `;
  }

  // ============================================================================
  // INVITE MANAGEMENT METHODS
  // ============================================================================

  /**
   * Get pending invites for a user
   * Returns invites where accepted_at IS NULL AND rejected_at IS NULL
   */
  async getPendingInvites(userId: string): Promise<
    Array<{
      inviteId: string;
      budgetId: string;
      budgetName: string;
      inviterUserId: string;
      inviterUsername: string;
      inviterEmail: string;
      permission: BudgetPermission;
      createdAt: string;
    }>
  > {
    // row-security-ignore: User lookup for budget access management
    const rows = await this.sqlClient<
      Array<{
        invite_id: string;
        budget_id: string;
        budget_name: string;
        inviter_user_id: string;
        inviter_username: string | null;
        inviter_email: string;
        permission: BudgetPermission;
        created_at: Date;
      }>
    >`
      SELECT
        ba.id as invite_id,
        ba.budget_id,
        b.name as budget_name,
        ba.shared_by_user_id as inviter_user_id,
        inviter.username as inviter_username,
        inviter.email as inviter_email,
        ba.permission,
        ba.created_at
      FROM budget_access ba
      JOIN budgets b ON b.id = ba.budget_id
      JOIN users inviter ON inviter.id = ba.shared_by_user_id
      WHERE ba.shared_with_user_id = ${userId}
        AND ba.accepted_at IS NULL
        AND ba.rejected_at IS NULL
      ORDER BY ba.created_at DESC
    `;

    return rows.map((row) => ({
      inviteId: row.invite_id,
      budgetId: row.budget_id,
      budgetName: row.budget_name,
      inviterUserId: row.inviter_user_id,
      inviterUsername: row.inviter_username || 'Unknown',
      inviterEmail: row.inviter_email,
      permission: row.permission,
      createdAt: row.created_at.toISOString(),
    }));
  }

  /**
   * Get pending invites from a specific inviter
   * Used when unblocking a user to send notifications for their pending invites
   */
  async getPendingInvitesFromUser(
    userId: string,
    inviterUserId: string,
  ): Promise<
    Array<{
      inviteId: string;
      budgetId: string;
      budgetName: string;
      inviterUserId: string;
      inviterUsername: string;
      inviterEmail: string;
      permission: BudgetPermission;
      createdAt: string;
    }>
  > {
    // row-security-ignore: User lookup for budget access management
    const rows = await this.sqlClient<
      Array<{
        invite_id: string;
        budget_id: string;
        budget_name: string;
        inviter_user_id: string;
        inviter_username: string | null;
        inviter_email: string;
        permission: BudgetPermission;
        created_at: Date;
      }>
    >`
      SELECT
        ba.id as invite_id,
        ba.budget_id,
        b.name as budget_name,
        ba.shared_by_user_id as inviter_user_id,
        inviter.username as inviter_username,
        inviter.email as inviter_email,
        ba.permission,
        ba.created_at
      FROM budget_access ba
      JOIN budgets b ON b.id = ba.budget_id
      JOIN users inviter ON inviter.id = ba.shared_by_user_id
      WHERE ba.shared_with_user_id = ${userId}
        AND ba.shared_by_user_id = ${inviterUserId}
        AND ba.accepted_at IS NULL
        AND ba.rejected_at IS NULL
      ORDER BY ba.created_at DESC
    `;

    return rows.map((row) => ({
      inviteId: row.invite_id,
      budgetId: row.budget_id,
      budgetName: row.budget_name,
      inviterUserId: row.inviter_user_id,
      inviterUsername: row.inviter_username || 'Unknown',
      inviterEmail: row.inviter_email,
      permission: row.permission,
      createdAt: row.created_at.toISOString(),
    }));
  }

  /**
   * Get a specific invite by ID
   * Only returns if the invite belongs to the specified user
   */
  async getInviteById(
    inviteId: string,
    userId: string,
  ): Promise<{
    inviteId: string;
    budgetId: string;
    budgetName: string;
    inviterUserId: string;
    inviterUsername: string;
    permission: BudgetPermission;
  } | null> {
    // row-security-ignore: User lookup for budget access management
    const [row] = await this.sqlClient<
      [
        | {
            invite_id: string;
            budget_id: string;
            budget_name: string;
            inviter_user_id: string;
            inviter_username: string | null;
            permission: BudgetPermission;
          }
        | undefined,
      ]
    >`
      SELECT
        ba.id as invite_id,
        ba.budget_id,
        b.name as budget_name,
        ba.shared_by_user_id as inviter_user_id,
        inviter.username as inviter_username,
        ba.permission
      FROM budget_access ba
      JOIN budgets b ON b.id = ba.budget_id
      JOIN users inviter ON inviter.id = ba.shared_by_user_id
      WHERE ba.id = ${inviteId}
        AND ba.shared_with_user_id = ${userId}
        AND ba.accepted_at IS NULL
        AND ba.rejected_at IS NULL
    `;

    if (!row) {
      return null;
    }

    return {
      inviteId: row.invite_id,
      budgetId: row.budget_id,
      budgetName: row.budget_name,
      inviterUserId: row.inviter_user_id,
      inviterUsername: row.inviter_username || 'Unknown',
      permission: row.permission,
    };
  }

  /**
   * Accept a budget invite
   * Returns the budget ID for the caller to use
   */
  async acceptInvite(inviteId: string, userId: string): Promise<string> {
    const [result] = await this.sqlClient<[{ budget_id: string } | undefined]>`
      UPDATE budget_access
      SET accepted_at = NOW()
      WHERE id = ${inviteId}
        AND shared_with_user_id = ${userId}
        AND accepted_at IS NULL
        AND rejected_at IS NULL
      RETURNING budget_id
    `;

    if (!result) {
      throw new Error('Invite not found or already responded to');
    }

    const budgetId = result.budget_id;

    // Emit local event
    this.emit('invite:accepted', { inviteId, userId, budgetId });

    // Publish SSE event to all users with budget access so they see the updated share list
    if (this.firebaseUid) {
      await this.publishBudgetUpdateToAllUsers('updated', userId, budgetId);
    }

    return budgetId;
  }

  /**
   * Decline a budget invite
   * Returns the budget ID for the caller to use
   */
  async declineInvite(inviteId: string, userId: string): Promise<string> {
    const [result] = await this.sqlClient<[{ budget_id: string } | undefined]>`
      UPDATE budget_access
      SET rejected_at = NOW()
      WHERE id = ${inviteId}
        AND shared_with_user_id = ${userId}
        AND accepted_at IS NULL
        AND rejected_at IS NULL
      RETURNING budget_id
    `;

    if (!result) {
      throw new Error('Invite not found or already responded to');
    }

    const budgetId = result.budget_id;

    // Emit local event
    this.emit('invite:declined', { inviteId, userId, budgetId });

    // Publish SSE event to all users with budget access so they see the updated share list
    if (this.firebaseUid) {
      await this.publishBudgetUpdateToAllUsers('updated', userId, budgetId);
    }

    return budgetId;
  }

  // ============================================================================
  // PREMIUM STATUS METHODS
  // ============================================================================

  /**
   * Check if any owner of the budget has an active premium subscription
   * Used to determine if shared budgets should be in read-only mode
   */
  async hasPremiumOwner(budgetId: string): Promise<boolean> {
    const [result] = await this.sqlClient<[{ has_premium: boolean }]>`
      SELECT fn_budget_has_premium_owner(${budgetId}::uuid) as has_premium
    `;
    return result?.has_premium ?? false;
  }

  /**
   * Get PostgreSQL user IDs of all accepted owners for a budget
   * Used for sending notifications when users leave
   */
  async getOwnerIds(budgetId: string): Promise<string[]> {
    const owners = await this.sqlClient<Array<{ shared_with_user_id: string }>>`
      SELECT shared_with_user_id
      FROM budget_access
      WHERE budget_id = ${budgetId}::uuid
        AND permission = 'owner'
        AND accepted_at IS NOT NULL
    `;
    return owners.map((o) => o.shared_with_user_id);
  }

  /**
   * Like a public budget
   * Users cannot like their own budgets or non-public budgets
   */
  async likeBudget(userId: string, budgetId: string): Promise<void> {
    // Verify budget is public and user is not the owner
    // toctou-ignore: Read-only check for business rule validation - INSERT uses ON CONFLICT DO NOTHING for atomicity
    const [budget] = await this.sqlClient<
      Array<{ access_type: number; is_owner: boolean }>
    >`
      SELECT
        b.access_type,
        EXISTS(
          SELECT 1 FROM budget_access ba
          WHERE ba.budget_id = b.id
            AND ba.shared_with_user_id = ${userId}::uuid
            AND ba.permission = 'owner'
        ) AS is_owner
      FROM budgets b
      WHERE b.id = ${budgetId}::uuid
    `;

    if (!budget) {
      throw new Error('Budget not found');
    }

    if (budget.access_type !== 3) {
      throw new Error('Cannot like non-public budgets');
    }

    if (budget.is_owner) {
      throw new Error('Cannot like your own budget');
    }

    await this.sqlClient`
      INSERT INTO budget_likes (user_id, budget_id)
      VALUES (${userId}::uuid, ${budgetId}::uuid)
      ON CONFLICT (user_id, budget_id) DO NOTHING
    `;
  }

  /**
   * Unlike a public budget
   */
  async unlikeBudget(userId: string, budgetId: string): Promise<void> {
    await this.sqlClient`
      DELETE FROM budget_likes
      WHERE user_id = ${userId}::uuid AND budget_id = ${budgetId}::uuid
    `;
  }

  /**
   * Check if user has liked a budget
   */
  async hasLikedBudget(userId: string, budgetId: string): Promise<boolean> {
    const [result] = await this.sqlClient<Array<{ exists: boolean }>>`
      SELECT EXISTS(
        SELECT 1 FROM budget_likes
        WHERE user_id = ${userId}::uuid AND budget_id = ${budgetId}::uuid
      ) AS exists
    `;
    return result?.exists ?? false;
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
