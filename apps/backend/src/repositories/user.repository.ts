import { BaseRepository } from './base.repository';
import type { User, Settings } from '../types/frontend-types';
import type {
  UserViewResult,
  SettingsViewResult,
  CreateUserParams,
  UpdateUserParams,
  CreateUserResult,
} from '../types/repository-types';
import { createCompositeChangeEvent } from '../types/events';
import {
  createBudgetRepository,
  type BudgetRepository,
} from './budget.repository';
import { createReceiptRepository } from './receipt.repository';
import {
  contributorKey,
  resolveContributorSecret,
  CONTRIBUTOR_KEY_SECRET_ENV,
} from '../services/community-contributor-key';
import { scheduleReceiptImageCleanup } from '../services/receipt-storage.service';
import { enqueueStorageDeletions } from './storage-deletion.repository';

/**
 * A budget the deleted user belonged to, captured before fn_delete_user
 * cascades the user's budget_access rows away.
 */
interface BudgetAffectedByUserDeletion {
  budgetId: string;
  /** True when the user is the only owner: the budget cascade-deletes */
  willBeDeleted: boolean;
  /** Other members (and public subscribers) who must receive SSE events */
  members: Array<{ pgUserId: string; firebaseUid: string }>;
}

function mapUserViewResult(result: UserViewResult): User {
  return {
    ...(result as unknown as User),
    ugc: result.ugc_consent_accepted_at !== null,
  };
}

/**
 * UserRepository - Stateless backend repository for user operations
 *
 * Note: This repository is stateless and does not maintain any in-memory state.
 * For SSE (Server-Sent Events), the EventEmitter from BaseRepository can be used
 * to emit events that SSE endpoints can listen to.
 */
export class UserRepository extends BaseRepository<User> {
  /**
   * Find user by Firebase UID
   */
  async findByFirebaseUid(firebaseUid: string): Promise<User | null> {
    const results = await this.queryView<UserViewResult>('v_users', {
      firebase_uid: firebaseUid,
    });

    if (results.length === 0) {
      return null;
    }

    const user = mapUserViewResult(results[0]);

    // Load settings
    await this.loadSettings(user.id);

    // Emit event for SSE if needed
    this.emit('user:loaded', user);

    return user;
  }

  /**
   * Find user by ID
   */
  async findById(id: string): Promise<User | null> {
    const results = await this.queryView<UserViewResult>('v_users', { id });

    if (results.length === 0) {
      return null;
    }

    const user = mapUserViewResult(results[0]);
    return user;
  }

  /**
   * Find user by email address
   * Returns user with firebase_uid for SSE routing
   */
  async findByEmail(
    email: string,
  ): Promise<{ id: string; firebase_uid: string; email: string } | null> {
    // row-security-ignore: Internal user lookup for SSE routing and budget sharing
    const [user] = await this.sqlClient<
      Array<{ id: string; firebase_uid: string; email: string }>
    >`
      SELECT id, firebase_uid, email
      FROM users
      WHERE LOWER(email) = LOWER(${email})
    `;

    return user || null;
  }

  /**
   * Create new user with preferences and geo-blocking enforcement
   */
  async create(
    firebaseUid: string,
    email: string,
    timezone?: string,
    signupCountry?: string,
    signupIpAddress?: string,
    attestedUsResident?: boolean,
  ): Promise<User> {
    console.log('[USER REPO DEBUG] create() called with:', {
      firebaseUid,
      email,
      timezone,
      signupCountry,
      signupIpAddress,
      attestedUsResident,
    });

    const params: CreateUserParams & {
      p_signup_country?: string;
      p_signup_ip_address?: string | null;
      p_attested_us_resident?: boolean;
    } = {
      p_firebase_uid: firebaseUid,
      p_email: email,
      p_provider: 'google',
      p_locale: 'en-US',
      p_timezone: timezone || null,
      p_ai_preferences: null,
      p_signup_country: signupCountry || 'US',
      p_signup_ip_address: signupIpAddress || null,
      p_attested_us_resident:
        attestedUsResident !== undefined ? attestedUsResident : true,
    };

    console.log(
      '[USER REPO DEBUG] Calling fn_create_user with params:',
      JSON.stringify(params),
    );
    // row-security-ignore: User creation for authenticated Firebase user
    const result = await this.callProcedure<CreateUserResult[], typeof params>(
      'fn_create_user',
      params,
      true,
    );
    console.log('[USER REPO DEBUG] fn_create_user returned:', result);

    const userId = result[0].p_user_id;
    console.log('[USER REPO DEBUG] userId extracted:', userId);
    console.log('[USER REPO DEBUG] userId type:', typeof userId);
    console.log('[USER REPO DEBUG] userId length:', userId?.length);

    const user = await this.findById(userId);
    console.log(
      '[USER REPO DEBUG] findById returned user:',
      user ? JSON.stringify(user) : null,
    );

    if (!user) {
      console.error('[USER REPO DEBUG] Failed to find user after creation!');
      throw new Error('Failed to create user');
    }

    console.log(
      '[USER REPO DEBUG] User created successfully, user.id:',
      user.id,
    );

    // Emit event for SSE
    this.emit('user:created', user);
    return user;
  }

  /**
   * Find or create user (handles race conditions with duplicate key retry)
   */
  async findOrCreate(
    firebaseUid: string,
    email: string,
    timezone?: string,
  ): Promise<User> {
    const existingUser = await this.findByFirebaseUid(firebaseUid);

    if (existingUser) {
      return existingUser;
    }

    try {
      // fn_create_user handles email-based deduplication: if a user with the same email
      // exists but different firebase_uid, it updates the existing record's firebase_uid
      return await this.create(firebaseUid, email, timezone);
    } catch (error: unknown) {
      // Handle race condition: if user was created between find and create
      // PostgreSQL error code 23505 = unique constraint violation
      if (
        error &&
        typeof error === 'object' &&
        'code' in error &&
        error.code === '23505'
      ) {
        // Check both firebase_uid and email in case the conflict was on the email unique index
        const retryUser = await this.findByFirebaseUid(firebaseUid);
        if (retryUser) {
          return retryUser;
        }
        if (email) {
          const emailUser = await this.findByEmail(email);
          if (emailUser) {
            // Return as User type via findById
            const fullUser = await this.findById(emailUser.id);
            if (fullUser) return fullUser;
          }
        }
      }
      console.error('[UserRepository] findOrCreate failed:', error);
      throw error;
    }
  }

  /**
   * Update user fields and preferences
   */
  async update(userId: string, updates: Partial<User>): Promise<User | null> {
    const params: UpdateUserParams = {
      p_user_id: userId,
      p_locale: updates.loc || null,
      p_timezone: null, // Timezone is now in settings
      p_ai_preferences: null, // AI preferences moved to settings
      p_settings: null,
    };

    await this.callProcedure<void, UpdateUserParams>(
      'fn_update_user',
      params,
      true,
    );

    const user = await this.findById(userId);

    if (user) {
      // Emit event for SSE
      this.emit('user:updated', user);
    }

    return user;
  }

  /**
   * Update user login timestamp (called on each login)
   * Only updates: last_login, provider
   */
  async updateLogin(userId: string, provider?: string): Promise<User | null> {
    const params = {
      p_user_id: userId,
      p_provider: provider || null,
    };

    await this.callProcedure<void, typeof params>(
      'fn_update_user_login',
      params,
      true,
    );

    const user = await this.findById(userId);

    if (user) {
      // Emit event for SSE
      this.emit('user:login', user);
    }

    return user;
  }

  /**
   * Update user settings
   */
  async updateSettings(
    userId: string,
    settings: Partial<Settings>,
  ): Promise<Settings> {
    const settingsJson = JSON.stringify(settings);

    const params: UpdateUserParams = {
      p_user_id: userId,
      p_locale: null,
      p_timezone: null,
      p_ai_preferences: null,
      p_settings: settingsJson,
    };

    await this.callProcedure<void, UpdateUserParams>(
      'fn_update_user',
      params,
      true,
    );

    const updatedSettings = await this.loadSettings(userId);

    if (updatedSettings) {
      // Emit event for SSE
      this.emit('settings:updated', updatedSettings);
    }

    return updatedSettings!;
  }

  /**
   * Load user settings
   */
  async loadSettings(userId: string): Promise<Settings | null> {
    const results = await this.queryView<SettingsViewResult>('v_settings', {
      user_id: userId,
    });

    if (results.length === 0) {
      return null;
    }

    const settings = results[0] as unknown as Settings;

    // Emit event for SSE if needed
    this.emit('settings:loaded', settings);

    return settings;
  }

  /**
   * Delete user (hard delete with cascading)
   *
   * @param userId - PostgreSQL user ID
   * @param auditContext - Optional context for audit logging
   */
  async delete(
    userId: string,
    auditContext?: {
      ipAddress?: string;
      userAgent?: string;
      correlationId?: string;
    },
  ): Promise<void> {
    // Capture shared-budget membership BEFORE deletion: the cascade removes
    // the user's budget_access rows (and sole-owner budgets entirely), after
    // which the other members can no longer be enumerated
    const affectedBudgets = await this.getBudgetsAffectedByUserDeletion(userId);
    const deletedUserFirebaseUid = await this.getFirebaseUid(userId);

    // Receipt lifecycle (Plan 2.5): the user's sole-owned budgets cascade-delete
    // with the account, taking their receipt rows, but the Storage image objects
    // do not. Collect the image paths BEFORE deletion and schedule cleanup AFTER
    // it commits (an aborted delete must not lose images). Also purge the user's
    // staged community-price facts, keyed by the one-way contributor_key, since
    // facts for their receipts in budgets shared with another owner survive the
    // cascade. The weekly backstop is the safety net for both.
    const receiptRepository = createReceiptRepository({
      correlationId: this.correlationId,
      transactionClient: this.transactionClient,
      eventQueue: this.eventQueue,
      firebaseUid: this.firebaseUid,
    });
    const receiptImagePaths =
      await receiptRepository.listImagePathsForSoleOwnedBudgets(userId);
    await this.purgeStagedContributionFacts(userId);

    await this.executeInTransaction(async () => {
      // Budgets that die with the user take their notifications with them
      // (migration 155's trigger, reached through the last-owner cascade), so
      // who held one is read first, inside the same transaction. Built here
      // so it shares this transaction's client and event queue.
      const budgetRepo = this.createBudgetRepositoryForEvents();
      const notificationRecipients =
        await budgetRepo.findNotificationRecipientsForBudgetDeletion(
          userId,
          affectedBudgets.filter((b) => b.willBeDeleted).map((b) => b.budgetId),
        );

      // row-security-ignore: Called after route-level authorization validates user owns account
      await this.sqlClient`
        SELECT fn_delete_user(
          ${userId}::uuid,
          ${auditContext?.ipAddress ?? null},
          ${auditContext?.userAgent ?? null},
          ${auditContext?.correlationId ?? null}
        )
      `;
      // Durable image-deletion outbox (Fix A): enqueue the sole-owned budgets'
      // receipt object paths in the SAME transaction as the account cascade, so
      // an aborted delete never loses them and a committed one always has a
      // durable to-delete record the drain cron retries until Storage confirms.
      await enqueueStorageDeletions(this.sqlClient, receiptImagePaths);

      // Last, so a failed deletion queues nothing (flushed after commit).
      await budgetRepo.publishNotificationInvalidations(notificationRecipients);
    });

    // Post-commit best-effort immediate attempt (the drain cron is the
    // guarantee; the weekly orphan sweep is the defense-in-depth backstop).
    scheduleReceiptImageCleanup(receiptImagePaths);

    // Notify remaining members of shared budgets. publishEvent queues these
    // when an eventQueue is present (flushed post-commit) and publishes
    // immediately otherwise, so phantom events on rollback are not possible
    await this.publishBudgetEventsForDeletedUser(
      affectedBudgets,
      this.firebaseUid ?? deletedUserFirebaseUid ?? undefined,
    );
  }

  /**
   * Stamp the user's consent-log rows with their email and strip the fields
   * that must not outlive the account (IP address, user agent, correlation
   * id), so the rows that survive deletion retain only what is legally
   * necessary (D-012). Runs BEFORE the user row is deleted: the FK detaches
   * user_id to NULL on deletion, and the email is then the row's only
   * identity. COALESCE keeps the email recorded at acceptance; the join
   * fills rows written before the email column existed.
   */
  async retainConsentRecords(userId: string): Promise<void> {
    // row-security-ignore: account deletion, scoped to the deleting user's
    // own consent rows via the users join.
    await this.sqlClient`
      UPDATE ugc_consent_log ucl
      SET email = COALESCE(ucl.email, u.email),
          ip_address = NULL,
          user_agent = NULL,
          correlation_id = NULL
      FROM users u
      WHERE ucl.user_id = u.id
        AND u.id = ${userId}::uuid
    `;
  }

  /**
   * Purge the deleted user's staged community-price facts, keyed by the one-way
   * contributor_key (the facts table has no user FK). Best-effort: no
   * contributor secret means no pool in this environment, and a transient
   * failure must not block account deletion; the weekly backstop is the
   * guarantee. Published, k-anonymized rollups are unaffected (decision 8).
   */
  private async purgeStagedContributionFacts(userId: string): Promise<void> {
    if (!process.env[CONTRIBUTOR_KEY_SECRET_ENV]) return; // no pool in this env
    try {
      const key = contributorKey(userId, resolveContributorSecret());
      // row-security-ignore: facts carry no user FK; keyed by the one-way HMAC
      // of the deleted user's id.
      await this.sqlClient`
        DELETE FROM shared_price_facts WHERE contributor_key = ${key}
      `;
    } catch (error) {
      console.error('[UserRepository] staged-fact purge on delete failed', {
        error,
      });
    }
  }

  /**
   * Enumerate budgets the user belongs to and the OTHER members who must be
   * notified when this user's account is deleted.
   * A budget cascade-deletes with the user when no other accepted owner
   * exists (fn_delete_budget_when_last_owner_removed trigger); otherwise it
   * survives and only the user's access row is removed.
   */
  private async getBudgetsAffectedByUserDeletion(
    userId: string,
  ): Promise<BudgetAffectedByUserDeletion[]> {
    // row-security-ignore: Enumerates the user's own budget access rows for SSE fan-out
    const budgets = await this.sqlClient<
      Array<{ budget_id: string; has_other_owner: boolean }>
    >`
      SELECT
        ba.budget_id,
        EXISTS (
          SELECT 1 FROM budget_access oa
          WHERE oa.budget_id = ba.budget_id
            AND oa.shared_with_user_id != ${userId}::uuid
            AND oa.permission = 'owner'
            AND oa.accepted_at IS NOT NULL
        ) AS has_other_owner
      FROM budget_access ba
      WHERE ba.shared_with_user_id = ${userId}::uuid
        AND ba.accepted_at IS NOT NULL
    `;

    if (budgets.length === 0) {
      return [];
    }

    const budgetIds = budgets.map((b) => b.budget_id);

    // Other members with direct access, plus public budget subscribers
    // (subscribers lose access when a sole-owner public budget cascades away)
    // row-security-ignore: Members of budgets the deleted user belongs to, for SSE routing only
    const members = await this.sqlClient<
      Array<{ budget_id: string; user_id: string; firebase_uid: string }>
    >`
      SELECT ba.budget_id, u.id AS user_id, u.firebase_uid
      FROM budget_access ba
      INNER JOIN users u ON u.id = ba.shared_with_user_id
      WHERE ba.budget_id = ANY(${budgetIds}::uuid[])
        AND ba.shared_with_user_id != ${userId}::uuid
        AND ba.accepted_at IS NOT NULL
        AND (ba.expires_at IS NULL OR ba.expires_at > NOW())

      UNION

      SELECT pbu.budget_id, u.id AS user_id, u.firebase_uid
      FROM public_budget_users pbu
      INNER JOIN users u ON u.id = pbu.user_id
      WHERE pbu.budget_id = ANY(${budgetIds}::uuid[])
        AND pbu.user_id != ${userId}::uuid
    `;

    return budgets.map((b) => ({
      budgetId: b.budget_id,
      willBeDeleted: !b.has_other_owner,
      members: members
        .filter((m) => m.budget_id === b.budget_id)
        .map((m) => ({ pgUserId: m.user_id, firebaseUid: m.firebase_uid })),
    }));
  }

  /**
   * Publish budget SSE events to the remaining members of budgets the
   * deleted user belonged to:
   * - Budgets without another owner cascade-delete with the user; remaining
   *   members get the same composite cascade-delete event the budget delete
   *   path publishes (BudgetRepository.delete)
   * - Budgets with another owner survive; remaining members get personalized
   *   'updated' events (share count and sharing state changed)
   */
  private async publishBudgetEventsForDeletedUser(
    affectedBudgets: BudgetAffectedByUserDeletion[],
    actorFirebaseUid: string | undefined,
  ): Promise<void> {
    const budgetRepo = this.createBudgetRepositoryForEvents();

    for (const affected of affectedBudgets) {
      if (affected.members.length === 0) {
        continue;
      }

      if (affected.willBeDeleted) {
        await this.publishEvent(
          createCompositeChangeEvent(
            'deleted',
            {
              budgets: [affected.budgetId],
              // fn_delete_user cascades all related data
            },
            {
              action: 'budget-cascade-delete',
              primaryEntityId: affected.budgetId,
              description: 'Budget and all related data deleted',
            },
            actorFirebaseUid,
            affected.budgetId,
            affected.members.map((m) => m.firebaseUid),
            this.correlationId,
          ),
        );
      } else {
        // Any remaining member's pgUserId satisfies the RLS check inside
        // publishBudgetUpdateToAllUsers (the deleted user's row is gone)
        await budgetRepo.publishBudgetUpdateToAllUsers(
          'updated',
          affected.members[0].pgUserId,
          affected.budgetId,
        );
      }
    }
  }

  /**
   * Create a BudgetRepository sharing this repository's context (transaction
   * client, event queue, correlation ID, firebase UID) for SSE fan-out.
   * Protected so tests can substitute a stub.
   */
  protected createBudgetRepositoryForEvents(): BudgetRepository {
    return createBudgetRepository({
      correlationId: this.correlationId,
      transactionClient: this.transactionClient,
      eventQueue: this.eventQueue,
      firebaseUid: this.firebaseUid,
    });
  }

  /**
   * Find user by identifier (Firebase UID or PostgreSQL ID)
   * Tries Firebase UID first, then falls back to PostgreSQL ID
   */
  async findByIdentifier(identifier: string): Promise<User | null> {
    // Check if identifier is a valid UUID format to enable index usage on id column
    const isUuid =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        identifier,
      );

    // row-security-ignore: Internal user lookup by Firebase UID or PostgreSQL ID
    const [user] = await this.sqlClient<
      Array<{
        id: string;
      }>
    >`
      SELECT id
      FROM users
      WHERE firebase_uid = ${identifier}
         ${isUuid ? this.sqlClient`OR id = ${identifier}::uuid` : this.sqlClient``}
    `;

    if (!user) {
      return null;
    }

    // Use findById to get the full user object in correct format
    return this.findById(user.id);
  }

  /**
   * Get the username for a user
   */
  async getUsername(userId: string): Promise<string | null> {
    // row-security-ignore: Internal user lookup for display purposes
    const [result] = await this.sqlClient<[{ username: string | null }]>`
      SELECT username FROM users WHERE id = ${userId}
    `;
    return result?.username ?? null;
  }

  /**
   * Get whether the user has already received signup credits.
   */
  async getReceivedSignupCredits(userId: string): Promise<boolean> {
    // row-security-ignore: Internal user lookup for bootstrap/subscription state
    const [result] = await this.sqlClient<
      [{ received_signup_credits: boolean | null }]
    >`
      SELECT received_signup_credits FROM users WHERE id = ${userId}
    `;

    return result?.received_signup_credits ?? false;
  }

  /**
   * Epoch of the user's lifetime free receipt-scan grant (v2 pricing D1/D2,
   * migration 125). Free-tier scan/attempt counts read receipt_scan_usage
   * rows at/after it. Null only for a missing user row; callers treat that
   * as "count everything" (the conservative direction).
   */
  async getFreeScanGrantAt(pgUserId: string): Promise<Date | null> {
    // row-security-ignore: Internal lookup of the caller's own grant epoch
    const [result] = await this.sqlClient<
      [{ free_scan_grant_at: Date | null }]
    >`
      SELECT free_scan_grant_at FROM users WHERE id = ${pgUserId}
    `;
    return result?.free_scan_grant_at ?? null;
  }

  /**
   * Get the Firebase UID for a user by their PostgreSQL ID
   * Used for SSE event routing when we only have the PG ID
   */
  async getFirebaseUid(pgUserId: string): Promise<string | null> {
    // row-security-ignore: Internal user lookup for SSE routing
    const [result] = await this.sqlClient<[{ firebase_uid: string }]>`
      SELECT firebase_uid FROM users WHERE id = ${pgUserId}
    `;
    return result?.firebase_uid ?? null;
  }

  /**
   * Check if a username is available
   */
  async isUsernameAvailable(
    username: string,
    excludeUserId?: string,
  ): Promise<boolean> {
    // row-security-ignore: Public username availability check
    const [result] = await this.sqlClient<[{ is_available: boolean }]>`
      SELECT fn_is_username_available(${username}, ${excludeUserId ?? null}::uuid) as is_available
    `;
    return result?.is_available ?? false;
  }

  /**
   * Set the username for a user
   * Returns true if successful, false if username is taken
   */
  async setUsername(userId: string, username: string): Promise<boolean> {
    // row-security-ignore: Called after route-level authorization validates user owns account
    const [result] = await this.sqlClient<[{ success: boolean }]>`
      SELECT fn_set_username(${userId}::uuid, ${username}) as success
    `;
    return result?.success ?? false;
  }

  /**
   * Check if a username exists (for profile lookup)
   */
  async usernameExists(username: string): Promise<boolean> {
    // row-security-ignore: Public username existence check for profile lookup
    const [result] = await this.sqlClient<[{ exists: boolean }]>`
      SELECT EXISTS(SELECT 1 FROM users WHERE LOWER(username) = LOWER(${username})) as exists
    `;
    return result?.exists ?? false;
  }

  /**
   * Update user profile (username, visibility settings)
   */
  async updateProfile(
    userId: string,
    profile: {
      username?: string;
      profileVisible?: boolean;
      budgetsVisible?: boolean;
      themesVisible?: boolean;
      iconSetsVisible?: boolean;
    },
  ): Promise<void> {
    // row-security-ignore: Called after route-level authorization validates user owns account
    await this.sqlClient`
      SELECT fn_update_user_profile(
        ${userId}::uuid,
        ${profile.username ?? null},
        ${profile.profileVisible ?? null},
        ${profile.budgetsVisible ?? null},
        ${profile.themesVisible ?? null},
        ${profile.iconSetsVisible ?? null}
      )
    `;

    // Emit event for SSE
    this.emit('user:profile-updated', { userId, ...profile });
  }

  /**
   * Get public profile info for a username
   * Returns null if user not found.
   * Returns profile with profileVisible=false if hidden (unless viewer is the owner).
   * For owners viewing their own profile, always returns the profile info.
   */
  async getPublicProfile(
    username: string,
    viewerId?: string,
  ): Promise<{
    username: string;
    profileVisible: boolean;
    visThemes: boolean;
    visIconSets: boolean;
    visBudgets: boolean;
    isOwnProfile: boolean;
  } | null> {
    // row-security-ignore: Public profile lookup by username
    const [result] = await this.sqlClient<
      [
        | {
            id: string;
            username: string;
            profile_visible: boolean;
            themes_visible: boolean;
            icon_sets_visible: boolean;
            budgets_visible: boolean;
          }
        | undefined,
      ]
    >`
      SELECT id, username, profile_visible, themes_visible, icon_sets_visible, budgets_visible
      FROM users
      WHERE LOWER(username) = LOWER(${username})
    `;

    if (!result) {
      return null;
    }

    const isOwnProfile = viewerId ? result.id === viewerId : false;

    // If profile is hidden and viewer is not the owner, return null (treat as not found)
    if (!result.profile_visible && !isOwnProfile) {
      return null;
    }

    return {
      username: result.username,
      profileVisible: result.profile_visible,
      visThemes: result.themes_visible,
      visIconSets: result.icon_sets_visible,
      visBudgets: result.budgets_visible,
      isOwnProfile,
    };
  }

  /**
   * Record user's acceptance of UGC consent
   * Sets the timestamp to NOW() if not already set
   */
  async acceptUGCConsent(userId: string): Promise<void> {
    // row-security-ignore: User update by authenticated user_id
    await this.sqlClient`
      UPDATE users
      SET ugc_consent_accepted_at = COALESCE(ugc_consent_accepted_at, NOW())
      WHERE id = ${userId}::uuid
    `;
  }
}

// Export singleton instance for backend use (deprecated - use factory function instead)

/**
 * Factory function to create a new UserRepository instance with options
 * Use this in route handlers to ensure request isolation
 */
export function createUserRepository(
  options?: import('./base.repository').RepositoryOptions,
): UserRepository {
  return new UserRepository(options);
}
