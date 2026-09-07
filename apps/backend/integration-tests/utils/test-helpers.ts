/**
 * Integration Test Helpers
 *
 * Common utilities for API integration testing
 */

import { TestUser } from './test-auth';
import type {
  Budget,
  Category,
  Flow,
  Account,
  Schedule,
  BudgetPermission,
} from '@my-eb-app/shared';

/**
 * Set username for a test user
 *
 * Required before the user can share budgets (business rule: username required for sharing).
 * This calls the real API endpoint but moderation will auto-approve in test environment
 * when Google Cloud credentials are not available.
 */
export async function setUsernameForTestUser(
  user: TestUser,
  username?: string,
): Promise<boolean> {
  // Generate a unique username if not provided
  // Format: alphanumeric with hyphens only, start/end with letter or number
  const timestamp = Date.now().toString(36);
  const finalUsername = username || `u${user.uid.slice(-6)}-${timestamp}`;

  // First ensure the user exists in PostgreSQL by logging in
  await apiRequest({
    method: 'POST',
    path: '/api/users/login',
    user,
    headers: { 'X-Client-Region': 'US' },
    testName: 'user-login-for-username',
  });

  // The username is set through the profile endpoint, which takes the
  // abbreviated Zod field `un`. There is no PUT /api/users/username: this
  // helper aimed at one for a long time and got a 404 every call (D-032).
  const response = await apiRequest<{ success?: boolean; error?: string }>({
    method: 'PUT',
    path: '/api/users/profile/me',
    user,
    body: { un: finalUsername },
    testName: 'set-username',
  });

  // THROW rather than warn. A fixture that fails quietly and returns false is
  // what let the 404 above go unnoticed: no test user had a username, and the
  // damage surfaced in four unrelated suites as null `sharedBy`, a null
  // bootstrap username, and USERNAME_REQUIRED on publish. A broken fixture
  // must fail where it breaks.
  if (response.status !== 200) {
    throw new Error(
      `setUsernameForTestUser failed for ${user.email}: ${response.status} ${JSON.stringify(response.data)}`,
    );
  }

  return true;
}

export async function acceptUGCConsentForTestUser(
  user: TestUser,
): Promise<boolean> {
  const response = await apiRequest<{ success?: boolean }>({
    method: 'POST',
    path: '/api/users/ugc-consent',
    user,
    testName: 'accept-ugc-consent',
  });
  return response.status === 200 && response.data.success === true;
}

/**
 * Accept a pending budget invite for a test user
 *
 * Must be called after the budget is shared with the user.
 * Returns true if successful, false otherwise.
 */
export async function acceptBudgetInvite(
  user: TestUser,
  budgetId: string,
): Promise<boolean> {
  // Note: No retries needed. PostgreSQL is ACID - once the share request returns 201,
  // the invite is committed and immediately visible. If this fails, it indicates
  // a real bug (share failed, wrong user, etc.) not a timing issue.

  // Get pending invites for this user
  const invitesResponse = await apiRequest<{
    invites: Array<{ inviteId: string; budgetId: string }>;
  }>({
    method: 'GET',
    path: '/api/invites',
    user,
    testName: 'get-pending-invites',
  });

  if (invitesResponse.status !== 200) {
    console.error(`Failed to get pending invites: ${invitesResponse.status}`);
    return false;
  }

  // Find the invite for this budget
  const invite = invitesResponse.data.invites?.find(
    (inv) => inv.budgetId === budgetId,
  );
  if (!invite) {
    console.error(`No pending invite found for budget ${budgetId}`);
    return false;
  }

  // Accept the invite
  const acceptResponse = await apiRequest<{
    success?: boolean;
    error?: string;
  }>({
    method: 'POST',
    path: `/api/invites/${invite.inviteId}/respond`,
    user,
    body: { action: 'accept' },
    testName: 'accept-invite',
  });

  if (acceptResponse.status !== 200) {
    console.error(
      `Failed to accept invite: ${acceptResponse.status}`,
      acceptResponse.data,
    );
    return false;
  }

  return true;
}

/**
 * Decline a pending budget invite AND block the inviter for a test user.
 * Mirrors the "Decline & block user" button on the budget-invite notification.
 * Returns true if successful, false otherwise.
 */
export async function declineAndBlockBudgetInvite(
  user: TestUser,
  budgetId: string,
): Promise<boolean> {
  const invitesResponse = await apiRequest<{
    invites: Array<{ inviteId: string; budgetId: string }>;
  }>({
    method: 'GET',
    path: '/api/invites',
    user,
    testName: 'get-pending-invites-for-decline-and-block',
  });

  if (invitesResponse.status !== 200) {
    console.error(`Failed to get pending invites: ${invitesResponse.status}`);
    return false;
  }

  const invite = invitesResponse.data.invites?.find(
    (inv) => inv.budgetId === budgetId,
  );
  if (!invite) {
    console.error(`No pending invite found for budget ${budgetId}`);
    return false;
  }

  const response = await apiRequest({
    method: 'POST',
    path: `/api/invites/${invite.inviteId}/respond`,
    user,
    body: { action: 'decline', blockUser: true },
    testName: 'decline-and-block-invite',
  });

  if (response.status !== 200) {
    console.error(
      `Failed to decline-and-block invite: ${response.status}`,
      response.data,
    );
    return false;
  }
  return true;
}

/**
 * Reject a pending budget invite for a test user
 *
 * Must be called after the budget is shared with the user.
 * Returns true if successful, false otherwise.
 */
export async function rejectBudgetInvite(
  user: TestUser,
  budgetId: string,
): Promise<boolean> {
  // Get pending invites for this user
  const invitesResponse = await apiRequest<{
    invites: Array<{ inviteId: string; budgetId: string }>;
  }>({
    method: 'GET',
    path: '/api/invites',
    user,
    testName: 'get-pending-invites-for-reject',
  });

  if (invitesResponse.status !== 200) {
    console.error(`Failed to get pending invites: ${invitesResponse.status}`);
    return false;
  }

  // Find the invite for this budget
  const invite = invitesResponse.data.invites?.find(
    (inv) => inv.budgetId === budgetId,
  );
  if (!invite) {
    console.error(`No pending invite found for budget ${budgetId}`);
    return false;
  }

  // Reject the invite
  const rejectResponse = await apiRequest<{
    success?: boolean;
    error?: string;
  }>({
    method: 'POST',
    path: `/api/invites/${invite.inviteId}/respond`,
    user,
    body: { action: 'decline' },
    testName: 'reject-invite',
  });

  if (rejectResponse.status !== 200) {
    console.error(
      `Failed to reject invite: ${rejectResponse.status}`,
      rejectResponse.data,
    );
    return false;
  }

  return true;
}

import type {
  CreateCategory,
  CreateFlow,
  CreateAccount,
} from '@my-eb-app/shared/schemas/budget-tracker';

export const TEST_BASE_URL =
  process.env.API_URL ||
  `http://localhost:${process.env.TEST_PORT || process.env.PORT || 3456}`;

/**
 * Generate a correlation ID for test requests
 */
function generateTestCorrelationId(testName?: string): string {
  const timestamp = Date.now();
  const random = Math.random().toString(36).substring(7);
  const prefix = testName
    ? testName.replace(/\s+/g, '-').toLowerCase()
    : 'test';
  return `${prefix}-${timestamp}-${random}`;
}

/**
 * API Request wrapper with better error handling
 */
export async function apiRequest<T = unknown>(options: {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  path: string;
  body?: unknown;
  headers?: Record<string, string>;
  user?: TestUser;
  correlationId?: string;
  testName?: string;
  timeout?: number; // Request timeout in milliseconds (default: 30000)
}): Promise<{
  status: number;
  data: T;
  headers: Headers;
  correlationId: string;
}> {
  const url = `${TEST_BASE_URL}${options.path}`;

  // Generate or use provided correlation ID
  const correlationId =
    options.correlationId || generateTestCorrelationId(options.testName);

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Correlation-Id': correlationId,
    ...options.headers,
  };

  if (options.user) {
    headers['Authorization'] = `Bearer ${options.user.token}`;
  }

  // Add timeout using AbortController to prevent indefinite hangs
  const timeoutMs = options.timeout ?? 30000; // Default 30 second timeout
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  const requestInit: RequestInit = {
    method: options.method,
    headers,
    signal: controller.signal,
  };

  if (options.body && options.method !== 'GET') {
    requestInit.body = JSON.stringify(options.body);
  }

  let response: Response;
  try {
    response = await fetch(url, requestInit);
  } catch (error) {
    globalThis.clearTimeout(timeoutId);
    if (error instanceof Error && error.name === 'AbortError') {
      throw new Error(
        `Request timeout after ${timeoutMs}ms: ${options.method} ${options.path} (correlationId: ${correlationId})`,
      );
    }
    throw error;
  } finally {
    globalThis.clearTimeout(timeoutId);
  }

  let data: unknown;
  const contentType = response.headers.get('content-type');

  if (contentType?.includes('application/json')) {
    data = await response.json();
  } else {
    // Default to text for all other content types (including errors without content-type)
    // This ensures error messages are readable instead of returning [object Blob]
    data = await response.text();
  }

  // Get the correlation ID from response headers
  const responseCorrelationId = response.headers.get('x-correlation-id');

  return {
    status: response.status,
    data: data as T,
    headers: response.headers,
    correlationId: responseCorrelationId || correlationId,
  };
}

/**
 * Assert helpers for common test scenarios
 */
export const assert = {
  /**
   * Assert response status
   */
  status(actual: number, expected: number, message?: string) {
    if (actual !== expected) {
      throw new Error(message || `Expected status ${expected}, got ${actual}`);
    }
  },

  /**
   * Assert response contains expected data
   */
  contains(data: unknown, expected: unknown, message?: string) {
    const dataStr = JSON.stringify(data);
    const expectedStr = JSON.stringify(expected);

    if (!dataStr.includes(expectedStr)) {
      throw new Error(
        message ||
          `Data does not contain expected value.\nData: ${dataStr}\nExpected: ${expectedStr}`,
      );
    }
  },

  /**
   * Assert object has expected properties
   */
  hasProperties(obj: unknown, properties: string[], message?: string) {
    const record = obj as Record<string, unknown>;
    for (const prop of properties) {
      if (!(prop in record)) {
        throw new Error(message || `Object missing property: ${prop}`);
      }
    }
  },

  /**
   * Assert arrays are equal (ignoring order)
   */
  arrayEquals(actual: unknown[], expected: unknown[], message?: string) {
    if (actual.length !== expected.length) {
      throw new Error(
        message ||
          `Array length mismatch. Expected ${expected.length}, got ${actual.length}`,
      );
    }

    const sortedActual = [...actual].sort();
    const sortedExpected = [...expected].sort();

    for (let i = 0; i < sortedActual.length; i++) {
      if (
        JSON.stringify(sortedActual[i]) !== JSON.stringify(sortedExpected[i])
      ) {
        throw new Error(message || `Arrays are not equal at index ${i}`);
      }
    }
  },

  /**
   * Assert that an error response has the expected structure
   */
  errorResponse(data: unknown, expectedMessage?: string) {
    const errorData = data as { error?: string };
    if (!errorData.error) {
      throw new Error('Response is not an error response');
    }

    if (expectedMessage && !errorData.error.includes(expectedMessage)) {
      throw new Error(
        `Error message "${errorData.error}" does not contain "${expectedMessage}"`,
      );
    }
  },

  /**
   * Assert access denied (403)
   */
  accessDenied(status: number, data: unknown) {
    this.status(status, 403, 'Expected access denied (403)');
    this.errorResponse(data, 'Access denied');
  },

  /**
   * Assert not found (404)
   */
  notFound(status: number, data: unknown) {
    this.status(status, 404, 'Expected not found (404)');
    this.errorResponse(data);
  },

  /**
   * Assert unauthorized (401)
   */
  unauthorized(status: number, data: unknown) {
    this.status(status, 401, 'Expected unauthorized (401)');
    this.errorResponse(data);
  },
};

/**
 * Wait for a condition to be true
 */
export async function waitFor(
  condition: () => Promise<boolean>,
  timeout: number = 5000,
  interval: number = 100,
): Promise<void> {
  const start = Date.now();

  while (Date.now() - start < timeout) {
    if (await condition()) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, interval));
  }

  throw new Error('Timeout waiting for condition');
}

/**
 * Generate test data
 */
export const testData = {
  /**
   * Generate a random budget name
   */
  budgetName(): string {
    return `Test Budget ${Date.now()}`;
  },

  /**
   * Generate a random category
   */
  category(type: 'I' | 'E' = 'E'): Partial<CreateCategory> {
    const timestamp = Date.now();
    return {
      nm: `Category ${timestamp}`,
      typ: type,
      des: `Test category ${timestamp}`,
    };
  },

  /**
   * Generate a random item
   */
  item(): Partial<CreateFlow> {
    const timestamp = Date.now();
    return {
      nm: `Flow ${timestamp}`,
      des: `Test item ${timestamp}`,
      auto: false,
      sort: 0,
    };
  },

  /**
   * Generate a random account
   */
  account(): Partial<CreateAccount> {
    const timestamp = Date.now();
    return {
      nm: `Account ${timestamp}`,
      des: `Test account ${timestamp}`,
      bal: Math.floor(Math.random() * 100000) / 100,
      sort: 0,
    };
  },

  /**
   * Generate a schedule
   */
  schedule(): Partial<Schedule> {
    return {
      amt: Math.floor(Math.random() * 10000) / 100,
      rep: true,
      weekly: false,
      evy: 1,
      beg: new Date(),
      dts: [1, 15],
    };
  },
};

/**
 * Database test utilities
 *
 * Uses the test database connection to set up test conditions
 * that cannot be achieved via API (e.g., setting plaid_data_present)
 */
import postgres from 'postgres';

// Lazy-initialize database connection
let sqlClient: ReturnType<typeof postgres> | null = null;

function getTestDatabaseConnection(): ReturnType<typeof postgres> {
  if (!sqlClient) {
    // Use same database as backend (defaults to dev database, not test)
    const databaseUrl =
      process.env.DATABASE_URL || 'postgresql://localhost:5432/my_eb_app_dev';
    sqlClient = postgres(databaseUrl, {
      max: 5, // Smaller pool for tests to avoid exhausting database connections
      idle_timeout: 10,
      connect_timeout: 10, // Fail fast if can't connect (don't wait 60s like backend)
      debug: process.env.DEBUG_TEST_DB === 'true',
    });
  }
  return sqlClient;
}

export const db = {
  /**
   * Clear all test data from database (for test users only)
   */
  async clearTestData(_testUserIds: string[]): Promise<void> {
    // This would connect directly to test database and clean up
    // For now, we'll rely on the test database being recreated
    // Data cleanup for test users would happen here
  },

  /**
   * Verify database state
   */
  async verifyDatabaseState(
    _checks: Array<{
      table: string;
      condition: string;
      expected: number;
    }>,
  ): Promise<void> {
    // This would query the test database directly
    // For now, we'll rely on API responses
    // Database state verification not yet implemented
  },

  /**
   * Set plaid_data_present flag on a budget
   * Used for testing legal compliance that Plaid budgets cannot be made public
   */
  async setPlaidDataPresent(budgetId: string, value: boolean): Promise<void> {
    const sql = getTestDatabaseConnection();
    await sql`
      UPDATE budgets
      SET plaid_data_present = ${value}
      WHERE id = ${budgetId}::uuid
    `;
  },

  /**
   * Mark an icon set public directly. The publish endpoint validates the set
   * has generated icons, which integration tests cannot cheaply produce; the
   * UGC-consent gates under test only care that the set IS public.
   */
  async makeIconSetPublic(iconSetId: string): Promise<void> {
    const sql = getTestDatabaseConnection();
    await sql`
      UPDATE icon_sets
      SET is_public = TRUE
      WHERE id = ${iconSetId}::uuid
    `;
  },

  /**
   * Grant or revoke a beta feature flag (migration 044 `users.beta_features`)
   * for a user, the way the operator SQL in
   * `docs/implementation/beta-feature-flags.md` does. Idempotent: the flag
   * is removed before it is appended, so it never appears twice.
   */
  async setBetaFeatureByPgUserId(
    pgUserId: string,
    feature: string,
    enabled: boolean,
  ): Promise<void> {
    const sql = getTestDatabaseConnection();
    await sql`
      UPDATE users
      SET beta_features = CASE
        WHEN ${enabled}::boolean
          THEN array_append(array_remove(beta_features, ${feature}::text), ${feature}::text)
        ELSE array_remove(beta_features, ${feature}::text)
      END
      WHERE id = ${pgUserId}::uuid
    `;
  },

  /**
   * Set or clear the account-disable flag (migration 070) for a user.
   * Mirrors what the admin disable/enable endpoints do at the DB level.
   */
  async setUserDisabledByFirebaseUid(
    firebaseUid: string,
    disabled: boolean,
    reason = 'integration-test',
  ): Promise<void> {
    const sql = getTestDatabaseConnection();
    await sql`
      UPDATE users
      SET disabled_at = ${disabled ? sql`NOW()` : null},
          disabled_reason = ${disabled ? reason : null}
      WHERE firebase_uid = ${firebaseUid}
    `;
  },

  /**
   * Fetch raw user row fields needed by account-disable tests.
   */
  async getUserRowByEmail(email: string): Promise<{
    id: string;
    firebase_uid: string;
    disabled_at: Date | null;
  } | null> {
    const sql = getTestDatabaseConnection();
    // `deletion_warning_sent_at` used to be selected here. Migration 115
    // dropped the column with the D-020 removal of automated inactive-account
    // deletion, and every call has thrown since (D-032).
    const rows = await sql<
      Array<{
        id: string;
        firebase_uid: string;
        disabled_at: Date | null;
      }>
    >`
      SELECT id, firebase_uid, disabled_at
      FROM users
      WHERE LOWER(email) = LOWER(${email})
    `;
    return rows[0] ?? null;
  },

  /**
   * Run fn_create_user directly (simulates a signup with a given uid/email,
   * exercising the email-dedup rebind branch).
   */
  async runFnCreateUser(firebaseUid: string, email: string): Promise<void> {
    const sql = getTestDatabaseConnection();
    await sql`
      SELECT * FROM fn_create_user(
        ${firebaseUid}, ${email}, 'google.com', 'en-US', 'UTC', NULL
      )
    `;
  },

  /**
   * Grant premium subscription to a user by Firebase UID
   * Used for testing premium-only features like budget sharing and public budgets
   */
  async grantPremiumByFirebaseUid(firebaseUid: string): Promise<void> {
    const sql = getTestDatabaseConnection();
    // Get user ID from Firebase UID, then upsert subscription
    await sql`
      INSERT INTO subscriptions (user_id, tier, status)
      SELECT id, 'premium', 'active'
      FROM users
      WHERE firebase_uid = ${firebaseUid}
      ON CONFLICT (user_id) DO UPDATE SET
        tier = 'premium',
        status = 'active'
    `;
  },

  /**
   * Grant a Paddle-sourced premium subscription with a synthetic subscription ID.
   * Used to exercise paths that branch on `source === 'paddle'` and
   * `subscriptionId`, e.g. account-deletion's cancel-on-delete flow.
   *
   * @param status - Subscription status. Defaults to 'active'. Pass 'canceled'
   *   to exercise the defensive guard that skips re-cancelling an already
   *   cancelled subscription.
   */
  async grantPaddleSubscriptionByFirebaseUid(
    firebaseUid: string,
    subscriptionId: string,
    status: 'active' | 'canceled' = 'active',
  ): Promise<void> {
    const sql = getTestDatabaseConnection();
    await sql`
      INSERT INTO subscriptions (user_id, tier, status, source, subscription_id)
      SELECT id, 'premium', ${status}, 'paddle', ${subscriptionId}
      FROM users
      WHERE firebase_uid = ${firebaseUid}
      ON CONFLICT (user_id) DO UPDATE SET
        tier = 'premium',
        status = ${status},
        source = 'paddle',
        subscription_id = ${subscriptionId}
    `;
  },

  /**
   * Drop a paddle-sourced subscription row for the given user. Used by tests
   * that intentionally seed a synthetic subscription ID and then need to
   * clean up before the user-row teardown can run.
   */
  async clearPaddleSubscriptionByFirebaseUid(
    firebaseUid: string,
  ): Promise<void> {
    const sql = getTestDatabaseConnection();
    await sql`
      DELETE FROM subscriptions
      WHERE user_id IN (
        SELECT id FROM users WHERE firebase_uid = ${firebaseUid}
      )
    `;
  },

  /**
   * Seed a public icon set owned by the given user with N generated icons.
   * Returns the icon set ID. Each icon gets a deterministic key, name, and a
   * placeholder SVG so `fn_get_top_icon_sets`'s preview-icons aggregator
   * surfaces them. The icons are inserted with strictly increasing
   * created_at timestamps so the "first 5 created" preview ordering is
   * predictable.
   */
  async seedPublicIconSetForDiscover(
    firebaseUid: string,
    name: string,
    iconCount: number,
  ): Promise<string> {
    const sql = getTestDatabaseConnection();
    const rows = await sql<[{ id: string }]>`
      INSERT INTO icon_sets (creator_id, name, is_public, icon_count)
      SELECT id, ${name}, true, ${iconCount}
      FROM users WHERE firebase_uid = ${firebaseUid}
      RETURNING id
    `;
    const iconSetId = rows[0].id;
    for (let i = 0; i < iconCount; i++) {
      const key = `seed-icon-${i}`;
      await sql`
        INSERT INTO icon_set_items
          (icon_set_id, key, name, description, svg, status, created_at)
        VALUES (
          ${iconSetId}::uuid,
          ${key},
          ${`Seed Icon ${i}`},
          '',
          ${`<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/></svg>`},
          'generated',
          NOW() + (interval '1 microsecond' * ${i})
        )
      `;
    }
    return iconSetId;
  },

  /**
   * Add a non-generated (pending) icon to an icon set, used to verify the
   * Discover preview excludes pending / failed icons.
   */
  async addPendingIconToSet(iconSetId: string, key: string): Promise<void> {
    const sql = getTestDatabaseConnection();
    await sql`
      INSERT INTO icon_set_items (icon_set_id, key, name, description, status)
      VALUES (${iconSetId}::uuid, ${key}, ${key}, '', 'pending')
    `;
  },

  /**
   * Insert an icon_set_likes row by Firebase UID. The trigger on
   * icon_set_likes will bump the parent icon_sets.like_count, which is
   * required by fn_get_top_icon_sets's `like_count > 0` filter.
   */
  async likeIconSetByFirebaseUid(
    firebaseUid: string,
    iconSetId: string,
  ): Promise<void> {
    const sql = getTestDatabaseConnection();
    await sql`
      INSERT INTO icon_set_likes (user_id, icon_set_id)
      SELECT id, ${iconSetId}::uuid
      FROM users WHERE firebase_uid = ${firebaseUid}
      ON CONFLICT DO NOTHING
    `;
  },

  /**
   * Seed a public user_theme owned by the given Firebase user with a stub
   * theme_data JSONB whose `light.colors.palette` is the given array of
   * color strings. Used to verify the Discover page's palette preview.
   */
  async seedPublicThemeForDiscover(
    firebaseUid: string,
    name: string,
    paletteColors: string[],
  ): Promise<string> {
    const sql = getTestDatabaseConnection();
    const themeData = {
      light: { colors: { palette: paletteColors } },
      dark: { colors: { palette: paletteColors } },
    };
    const rows = await sql<[{ id: string }]>`
      INSERT INTO user_themes (user_id, name, theme_data, is_public)
      SELECT id, ${name}, ${sql.json(themeData)}, true
      FROM users WHERE firebase_uid = ${firebaseUid}
      RETURNING id
    `;
    return rows[0].id;
  },

  /**
   * Insert a theme_likes row by Firebase UID. The trigger on theme_likes
   * bumps the parent user_themes.like_count, which is required by
   * fn_get_top_themes's `like_count > 0` filter.
   */
  async likeThemeByFirebaseUid(
    firebaseUid: string,
    themeId: string,
  ): Promise<void> {
    const sql = getTestDatabaseConnection();
    await sql`
      INSERT INTO theme_likes (user_id, theme_id)
      SELECT id, ${themeId}::uuid
      FROM users WHERE firebase_uid = ${firebaseUid}
      ON CONFLICT DO NOTHING
    `;
  },

  /**
   * Check whether a budget row still exists in the database.
   * Used to assert that the AFTER DELETE on budget_access trigger has cleaned
   * up an orphaned budget after the last owner is removed.
   */
  async budgetExists(budgetId: string): Promise<boolean> {
    const sql = getTestDatabaseConnection();
    const rows = await sql<Array<{ exists: boolean }>>`
      SELECT EXISTS(SELECT 1 FROM budgets WHERE id = ${budgetId}::uuid) AS exists
    `;
    return rows[0]?.exists ?? false;
  },

  /**
   * Count the owner-permission rows on a budget. Used to assert the
   * fn_delete_budget_when_last_owner_removed trigger correctly deletes the
   * budget when the count would otherwise reach zero.
   */
  async countBudgetOwners(budgetId: string): Promise<number> {
    const sql = getTestDatabaseConnection();
    const rows = await sql<Array<{ count: number }>>`
      SELECT COUNT(*)::int AS count
      FROM budget_access
      WHERE budget_id = ${budgetId}::uuid
        AND permission = 'owner'
        AND accepted_at IS NOT NULL
    `;
    return rows[0]?.count ?? 0;
  },

  /**
   * Re-apply a committed migration file against the test database.
   * Used to prove a migration is idempotent (migrate-local already applied
   * it once; running it again must succeed and leave the schema intact).
   * The filename is validated against the migration naming convention so
   * this can never execute arbitrary files.
   */
  async applyMigrationFile(filename: string): Promise<void> {
    if (!/^\d{3}_[a-z0-9_]+\.sql$/.test(filename)) {
      throw new Error(`Not a migration filename: ${filename}`);
    }
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const migrationPath = join(import.meta.dir, '../../migrations', filename);
    const migrationSql = readFileSync(migrationPath, 'utf8');
    const sql = getTestDatabaseConnection();
    // No parameters, so postgres.js runs the whole multi-statement file via
    // the simple query protocol (same way migrate-local's psql applies it).
    await sql.unsafe(migrationSql);
  },

  /**
   * Revoke premium subscription from a user by Firebase UID
   */
  async revokePremiumByFirebaseUid(firebaseUid: string): Promise<void> {
    const sql = getTestDatabaseConnection();
    await sql`
      DELETE FROM subscriptions
      WHERE user_id IN (
        SELECT id FROM users WHERE firebase_uid = ${firebaseUid}
      )
    `;
  },

  /**
   * Clean up test users from PostgreSQL before test run
   * Prevents duplicate user issues from previous test runs
   */
  async cleanupTestUsers(): Promise<void> {
    const sql = getTestDatabaseConnection();
    // Delete from budget_creation_log first (FK reference to users)
    await sql`
      DELETE FROM budget_creation_log
      WHERE user_id IN (
        SELECT id FROM users
        WHERE email LIKE 'test-%@%'
           OR email = ''
           OR firebase_uid LIKE 'test-%'
      )
    `;
    await sql`
      DELETE FROM users
      WHERE email LIKE 'test-%@%'
         OR email = ''
         OR firebase_uid LIKE 'test-%'
    `;
  },

  /**
   * Close database connection (call in afterAll)
   */
  async close(): Promise<void> {
    if (sqlClient) {
      await sqlClient.end();
      sqlClient = null;
    }
  },

  /**
   * Create a notification directly in the database
   * Used for testing notification cleanup scenarios
   */
  async createNotification(
    firebaseUid: string,
    type: string,
    data: Record<string, unknown>,
  ): Promise<string> {
    const sql = getTestDatabaseConnection();
    // Use sql.json() for proper JSON handling instead of JSON.stringify()
    const results = await sql<{ id: string }[]>`
      INSERT INTO notifications (user_id, type, data)
      SELECT id, ${type}, ${sql.json(data as never)}
      FROM users
      WHERE firebase_uid = ${firebaseUid}
      RETURNING id
    `;
    if (results.length === 0) {
      throw new Error(
        `Cannot create notification: user with firebase_uid ${firebaseUid} not found in database`,
      );
    }
    return results[0].id;
  },

  /**
   * Get a notification by ID
   */
  async getNotification(notificationId: string): Promise<{
    id: string;
    type: string;
    data: Record<string, unknown>;
    actioned_at: Date | null;
    read_at: Date | null;
  } | null> {
    const sql = getTestDatabaseConnection();
    const [result] = await sql<
      [
        | {
            id: string;
            type: string;
            data: Record<string, unknown>;
            actioned_at: Date | null;
            read_at: Date | null;
          }
        | undefined,
      ]
    >`
      SELECT id, type, data, actioned_at, read_at
      FROM notifications
      WHERE id = ${notificationId}::uuid
    `;
    return result || null;
  },

  /**
   * Delete a budget_access record directly
   * Used for testing stale notification scenarios
   */
  async deleteBudgetAccess(budgetAccessId: string): Promise<boolean> {
    const sql = getTestDatabaseConnection();
    const result = await sql`
      DELETE FROM budget_access
      WHERE id = ${budgetAccessId}::uuid
    `;
    return result.count > 0;
  },

  /**
   * Get PostgreSQL user ID from Firebase UID
   */
  async getPostgresUserId(firebaseUid: string): Promise<string | null> {
    const sql = getTestDatabaseConnection();
    const [result] = await sql<[{ id: string } | undefined]>`
      SELECT id FROM users WHERE firebase_uid = ${firebaseUid}
    `;
    return result?.id || null;
  },

  /**
   * Delete all budgets owned by a user (for test cleanup)
   */
  async deleteAllBudgetsForUser(firebaseUid: string): Promise<number> {
    const sql = getTestDatabaseConnection();
    const result = await sql`
      DELETE FROM budgets
      WHERE id IN (
        SELECT ba.budget_id
        FROM budget_access ba
        INNER JOIN users u ON u.id = ba.shared_with_user_id
        WHERE u.firebase_uid = ${firebaseUid}
          AND ba.permission = 'owner'
      )
    `;
    return result.count;
  },

  /**
   * Trigger premium expiration handling for a user
   * Simulates what happens when a subscription is canceled via the Paddle webhook.
   *
   * @param firebaseUid - The Firebase UID of the user whose premium expired
   * @returns The result of the premium expiration handling
   */
  async triggerPremiumExpiration(firebaseUid: string): Promise<{
    budgetsProcessed: number;
    ownerDemotions: number;
    sharesRevoked: number;
    errors: string[];
  }> {
    // Import dynamically to avoid circular dependency issues
    const { handlePremiumExpiration } = await import(
      '../../src/lib/services/premium-expiration.service'
    );

    // Get the PostgreSQL user ID from Firebase UID
    const userId = await this.getPostgresUserId(firebaseUid);
    if (!userId) {
      throw new Error(`User with firebase_uid ${firebaseUid} not found`);
    }

    // Call the premium expiration handler
    return await handlePremiumExpiration(userId, {});
  },

  /**
   * Get budget access record for a user
   */
  async getBudgetAccess(
    budgetId: string,
    firebaseUid: string,
  ): Promise<{
    permission: string;
    acceptedAt: Date | null;
  } | null> {
    const sql = getTestDatabaseConnection();
    const [result] = await sql<
      [
        | {
            permission: string;
            accepted_at: Date | null;
          }
        | undefined,
      ]
    >`
      SELECT ba.permission, ba.accepted_at
      FROM budget_access ba
      INNER JOIN users u ON ba.shared_with_user_id = u.id
      WHERE ba.budget_id = ${budgetId}::uuid
        AND u.firebase_uid = ${firebaseUid}
    `;
    if (!result) return null;
    return {
      permission: result.permission,
      acceptedAt: result.accepted_at,
    };
  },

  /**
   * Check if user has access to a budget (any permission level)
   */
  async userHasBudgetAccess(
    budgetId: string,
    firebaseUid: string,
  ): Promise<boolean> {
    const access = await this.getBudgetAccess(budgetId, firebaseUid);
    return access !== null && access.acceptedAt !== null;
  },

  /**
   * Get all notifications for a user by type
   */
  async getNotificationsByType(
    firebaseUid: string,
    type: string,
  ): Promise<
    Array<{
      id: string;
      type: string;
      data: Record<string, unknown>;
      createdAt: Date;
    }>
  > {
    const sql = getTestDatabaseConnection();
    const results = await sql<
      Array<{
        id: string;
        type: string;
        data: Record<string, unknown>;
        created_at: Date;
      }>
    >`
      SELECT n.id, n.type, n.data, n.created_at
      FROM notifications n
      INNER JOIN users u ON n.user_id = u.id
      WHERE u.firebase_uid = ${firebaseUid}
        AND n.type = ${type}
      ORDER BY n.created_at DESC
    `;
    return results.map((r) => ({
      id: r.id,
      type: r.type,
      data: r.data,
      createdAt: r.created_at,
    }));
  },

  /**
   * Register an app version through the same database function used by the
   * CI/CD hook. Used to exercise notification merge behavior without needing
   * CRON_AUTH_TOKEN in integration tests.
   */
  async registerAppVersion(
    version: string,
    releaseNotes?: string,
  ): Promise<string> {
    const sql = getTestDatabaseConnection();
    const rows = await sql<Array<{ id: string }>>`
      SELECT fn_register_app_version(${version}, ${releaseNotes ?? null}) AS id
    `;
    return rows[0].id;
  },

  /**
   * Delete app update rows by version prefix and their dismissal rows.
   */
  async deleteAppVersionsByPrefix(versionPrefix: string): Promise<void> {
    const sql = getTestDatabaseConnection();
    const pattern = `${versionPrefix}%`;
    await sql`
      DELETE FROM user_app_update_dismissals
      WHERE app_update_id IN (
        SELECT id FROM app_updates WHERE version LIKE ${pattern}
      )
    `;
    await sql`
      DELETE FROM app_updates
      WHERE version LIKE ${pattern}
    `;
  },

  /**
   * Remove all non-owner shares for a budget (for test cleanup).
   * This removes editors and viewers but preserves owners.
   */
  async removeAllSharesForBudget(budgetId: string): Promise<number> {
    const sql = getTestDatabaseConnection();
    const result = await sql`
      DELETE FROM budget_access
      WHERE budget_id = ${budgetId}::uuid
        AND permission != 'owner'
    `;
    return result.count;
  },

  /**
   * Clear budget creation log for a user.
   * Used by tests that need to create many budgets without hitting the monthly limit.
   */
  async clearBudgetCreationLog(firebaseUid: string): Promise<void> {
    const sql = getTestDatabaseConnection();
    await sql`
      DELETE FROM budget_creation_log
      WHERE user_id IN (
        SELECT id FROM users WHERE firebase_uid = ${firebaseUid}
      )
    `;
  },

  /**
   * Set a user's subscription to canceled with a specific period end date.
   * Used for testing cancellation grace period logic.
   */
  async setCanceledWithPeriodEnd(
    firebaseUid: string,
    periodEnd: Date,
  ): Promise<void> {
    const sql = getTestDatabaseConnection();
    await sql`
      UPDATE subscriptions
      SET status = 'canceled',
          current_period_end = ${periodEnd}
      WHERE user_id IN (
        SELECT id FROM users WHERE firebase_uid = ${firebaseUid}
      )
    `;
  },
};

// ============================================
// Redis Test Utilities
// ============================================

import type Redis from 'ioredis';

// Lazy-initialize Redis connection for tests
let redisClient: Redis | null = null;

async function getTestRedisConnection(): Promise<Redis> {
  if (!redisClient) {
    const RedisConstructor = (await import('ioredis')).default;
    redisClient = new RedisConstructor({
      host: process.env.REDIS_HOST || 'localhost',
      port: parseInt(process.env.REDIS_PORT || '6379', 10),
      password: process.env.REDIS_AUTH_TOKEN,
      lazyConnect: true,
    });
    await redisClient.connect();
  }
  return redisClient;
}

/**
 * Redis test utilities for SSE reliability testing
 */
export const redis = {
  /**
   * Get pending events for a user from Redis
   * Uses SCAN instead of KEYS for production safety
   */
  async getPendingEvents(
    firebaseUid: string,
  ): Promise<Array<{ eventId: string; event: unknown }>> {
    const client = await getTestRedisConnection();
    const pattern = `event:pending:${firebaseUid}:*`;
    const keys: string[] = [];

    // Use SCAN for safe key iteration
    let cursor = '0';
    do {
      const [newCursor, foundKeys] = await client.scan(
        cursor,
        'MATCH',
        pattern,
        'COUNT',
        100,
      );
      cursor = newCursor;
      keys.push(...foundKeys);
    } while (cursor !== '0');

    if (keys.length === 0) return [];

    const events = await client.mget(keys);
    return keys.map((key, index) => ({
      eventId: key.split(':').pop()!,
      event: events[index] ? JSON.parse(events[index]!) : null,
    }));
  },

  /**
   * Check if a specific pending event exists
   */
  async hasPendingEvent(
    firebaseUid: string,
    eventId: string,
  ): Promise<boolean> {
    const client = await getTestRedisConnection();
    const key = `event:pending:${firebaseUid}:${eventId}`;
    const exists = await client.exists(key);
    return exists === 1;
  },

  /**
   * Get TTL of a pending event
   */
  async getPendingEventTTL(
    firebaseUid: string,
    eventId: string,
  ): Promise<number> {
    const client = await getTestRedisConnection();
    const key = `event:pending:${firebaseUid}:${eventId}`;
    return await client.ttl(key);
  },

  /**
   * Clear all pending events for a user (for test cleanup)
   */
  async clearPendingEvents(firebaseUid: string): Promise<number> {
    const client = await getTestRedisConnection();
    const pattern = `event:pending:${firebaseUid}:*`;
    const keys: string[] = [];

    let cursor = '0';
    do {
      const [newCursor, foundKeys] = await client.scan(
        cursor,
        'MATCH',
        pattern,
        'COUNT',
        100,
      );
      cursor = newCursor;
      keys.push(...foundKeys);
    } while (cursor !== '0');

    if (keys.length === 0) return 0;
    return await client.del(...keys);
  },

  /**
   * Clear rate limit keys for a user (use in beforeEach for rate-limited endpoints)
   */
  async clearRateLimits(pattern: string): Promise<number> {
    const client = await getTestRedisConnection();
    let cursor = '0';
    const keys: string[] = [];
    do {
      const [nextCursor, foundKeys] = await client.scan(
        cursor,
        'MATCH',
        `ratelimit:${pattern}`,
        'COUNT',
        100,
      );
      cursor = nextCursor;
      keys.push(...foundKeys);
    } while (cursor !== '0');

    if (keys.length === 0) return 0;
    return await client.del(...keys);
  },

  /**
   * Close Redis connection (call in afterAll)
   */
  async close(): Promise<void> {
    if (redisClient) {
      await redisClient.quit();
      redisClient = null;
    }
  },
};

/**
 * Test scenario builders
 */
export const scenarios = {
  /**
   * Create a budget with categories and items
   */
  async createFullBudget(user: TestUser): Promise<{
    budget: Budget;
    categories: Category[];
    items: Flow[];
    accounts: Account[];
  }> {
    // Create budget
    const budgetRes = await apiRequest<Budget>({
      method: 'POST',
      path: '/api/budgets',
      user,
      body: { nm: testData.budgetName() },
    });

    const budget = budgetRes.data;

    // Create accounts
    const accounts = [];
    for (let i = 0; i < 2; i++) {
      const accountRes = await apiRequest<Account>({
        method: 'POST',
        path: '/api/accounts',
        user,
        body: { ...testData.account(), bgt: budget.id },
      });
      accounts.push(accountRes.data);
    }

    // Create categories
    const categories = [];
    for (let i = 0; i < 3; i++) {
      const categoryRes = await apiRequest<Category>({
        method: 'POST',
        path: '/api/categories',
        user,
        body: { ...testData.category(), bgt: budget.id },
      });
      categories.push(categoryRes.data);
    }

    // Create items
    const items = [];
    for (let i = 0; i < 5; i++) {
      const itemData = {
        ...testData.item(),
        bgt: budget.id,
        cat: categories[i % categories.length].id,
        act: accounts[i % accounts.length].id,
        sch: [testData.schedule()],
      };

      const itemRes = await apiRequest<Flow>({
        method: 'POST',
        path: '/api/items',
        user,
        body: itemData,
      });
      items.push(itemRes.data);
    }

    return { budget, categories, items, accounts };
  },

  /**
   * Share a budget between users
   */
  async shareBudget(
    owner: TestUser,
    budgetId: string,
    shareWith: TestUser,
    permission: BudgetPermission,
  ): Promise<void> {
    await apiRequest({
      method: 'POST',
      path: `/api/budgets/${budgetId}/share`,
      user: owner,
      body: {
        userId: shareWith.uid,
        permission,
      },
    });
  },
};

/**
 * Test result reporter
 */
interface TestResult {
  name: string;
  status: 'passed' | 'failed' | 'skipped';
  duration: number;
  error?: string;
}

export class TestReporter {
  private tests: TestResult[] = [];

  startTest(name: string): () => void {
    const start = Date.now();

    return () => {
      const duration = Date.now() - start;
      this.tests.push({ name, status: 'passed', duration });
    };
  }

  recordFailure(name: string, error: Error): void {
    const existing = this.tests.find((t) => t.name === name);
    if (existing) {
      existing.status = 'failed';
      existing.error = error.message;
    } else {
      this.tests.push({
        name,
        status: 'failed',
        duration: 0,
        error: error.message,
      });
    }
  }

  skip(name: string): void {
    this.tests.push({
      name,
      status: 'skipped',
      duration: 0,
    });
  }

  getSummary(): {
    total: number;
    passed: number;
    failed: number;
    skipped: number;
    tests: TestResult[];
  } {
    return {
      total: this.tests.length,
      passed: this.tests.filter((t) => t.status === 'passed').length,
      failed: this.tests.filter((t) => t.status === 'failed').length,
      skipped: this.tests.filter((t) => t.status === 'skipped').length,
      tests: this.tests,
    };
  }

  printSummary(): void {
    const summary = this.getSummary();

    console.log('\n========== Test Results ==========');
    console.log(`Total: ${summary.total}`);
    console.log(`✅ Passed: ${summary.passed}`);
    console.log(`❌ Failed: ${summary.failed}`);
    console.log(`⏭️  Skipped: ${summary.skipped}`);

    if (summary.failed > 0) {
      console.log('\nFailed Tests:');
      this.tests
        .filter((t) => t.status === 'failed')
        .forEach((t) => {
          console.log(`  ❌ ${t.name}`);
          if (t.error) {
            console.log(`     Error: ${t.error}`);
          }
        });
    }

    console.log('==================================\n');
  }
}

/**
 * SSE Event Listener for testing real-time events
 *
 * Connects to the SSE endpoint and collects events for verification.
 */
export interface SSEEventMetadata {
  eventId: string;
  source: 'api' | 'batch-job' | 'migration' | 'admin';
  version: string;
  skipPendingStorage?: boolean;
}

export interface SSEEvent {
  eventType: string;
  operation: string;
  entityId?: string;
  budgetId?: string;
  data: unknown;
  timestamp: string;
  correlationId?: string;
  metadata?: SSEEventMetadata;
}

export class SSEEventListener {
  private controller: AbortController;
  private events: SSEEvent[] = [];
  private connected = false;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private reader: any = null;
  private buffer = '';

  constructor(
    private user: TestUser,
    private baseUrl = TEST_BASE_URL,
  ) {
    this.controller = new AbortController();
  }

  /**
   * Connect to SSE endpoint and start collecting events
   */
  async connect(): Promise<boolean> {
    try {
      const response = await fetch(`${this.baseUrl}/api/sse/stream`, {
        headers: {
          Accept: 'text/event-stream',
          Authorization: `Bearer ${this.user.token}`,
          'X-Correlation-Id': `sse-test-${Date.now()}`,
        },
        signal: this.controller.signal,
      });

      if (response.status !== 200) {
        console.log(`SSE connection failed: ${response.status}`);
        return false;
      }

      this.connected = true;
      this.reader = response.body?.getReader() || null;

      // Start reading in background
      this.readLoop();

      return true;
    } catch (error) {
      if ((error as Error).name !== 'AbortError') {
        console.log('SSE connect error:', error);
      }
      return false;
    }
  }

  /**
   * Background loop to read and parse SSE events
   */
  private async readLoop(): Promise<void> {
    if (!this.reader) return;

    const decoder = new TextDecoder();

    try {
      while (this.connected) {
        const { done, value } = await this.reader.read();
        if (done) break;

        this.buffer += decoder.decode(value, { stream: true });
        this.parseBuffer();
      }
    } catch (error) {
      if ((error as Error).name !== 'AbortError') {
        // Connection closed
      }
    }
  }

  /**
   * Parse SSE format from buffer
   */
  private parseBuffer(): void {
    const lines = this.buffer.split('\n');
    let currentEvent: Partial<{ event: string; data: string }> = {};

    for (let i = 0; i < lines.length - 1; i++) {
      const line = lines[i];

      if (line.startsWith('event:')) {
        currentEvent.event = line.slice(6).trim();
      } else if (line.startsWith('data:')) {
        currentEvent.data = line.slice(5).trim();
      } else if (line === '' && currentEvent.data) {
        // End of event
        try {
          const parsed = JSON.parse(currentEvent.data);
          if (parsed.eventType && parsed.eventType !== 'heartbeat') {
            this.events.push(parsed as SSEEvent);
          }
        } catch {
          // Not JSON, skip
        }
        currentEvent = {};
      }
    }

    // Keep incomplete last line in buffer
    this.buffer = lines[lines.length - 1];
  }

  /**
   * Wait for a specific event type and operation
   */
  async waitForEvent(
    eventType: string,
    operation: string,
    options: {
      timeout?: number;
      entityId?: string;
      budgetId?: string;
    } = {},
  ): Promise<SSEEvent | null> {
    const timeout = options.timeout || 5000;
    const startTime = Date.now();

    while (Date.now() - startTime < timeout) {
      const event = this.events.find(
        (e) =>
          e.eventType === eventType &&
          e.operation === operation &&
          (!options.entityId || e.entityId === options.entityId) &&
          (!options.budgetId || e.budgetId === options.budgetId),
      );

      if (event) {
        return event;
      }

      await new Promise((resolve) => setTimeout(resolve, 50));
    }

    return null;
  }

  /**
   * Get all collected events
   */
  getEvents(): SSEEvent[] {
    return [...this.events];
  }

  /**
   * Get events of a specific type
   */
  getEventsByType(eventType: string): SSEEvent[] {
    return this.events.filter((e) => e.eventType === eventType);
  }

  /**
   * Clear collected events
   */
  clearEvents(): void {
    this.events = [];
  }

  /**
   * Disconnect from SSE
   */
  disconnect(): void {
    this.connected = false;
    this.controller.abort();
    if (this.reader) {
      this.reader.cancel().catch(() => {});
    }
  }
}

/**
 * Create an SSE listener for a test user
 */
export function createSSEListener(user: TestUser): SSEEventListener {
  return new SSEEventListener(user);
}

export default {
  apiRequest,
  assert,
  waitFor,
  testData,
  db,
  redis,
  scenarios,
  TestReporter,
  TEST_BASE_URL,
  setUsernameForTestUser,
  acceptUGCConsentForTestUser,
  acceptBudgetInvite,
  rejectBudgetInvite,
  createSSEListener,
  SSEEventListener,
};
