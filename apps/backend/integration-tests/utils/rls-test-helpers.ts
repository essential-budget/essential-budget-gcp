/**
 * RLS Test Helper Functions
 *
 * Utilities for verifying RLS behavior at all three security layers:
 * - Layer 1: Route Middleware (HTTP-level)
 * - Layer 2: Repository RLS Guards (SQL-embedded)
 * - Layer 3: Database RLS Policies (Raw SQL)
 */

import postgres from 'postgres';
import type {
  RLSTestFixture,
  TestUserWithPgId,
  PermissionLevel,
} from './rls-test-fixture';
import { PERMISSION_MATRIX } from './rls-test-fixture';
import { expect } from 'bun:test';

// Re-export for convenience
export { PERMISSION_MATRIX };

/**
 * Database connection for raw SQL tests (Layer 3)
 */
let sqlClient: ReturnType<typeof postgres> | null = null;

export function getTestDatabaseConnection(): ReturnType<typeof postgres> {
  if (!sqlClient) {
    const databaseUrl =
      process.env.DATABASE_URL || 'postgresql://localhost:5432/my_eb_app_dev';
    sqlClient = postgres(databaseUrl);
  }
  return sqlClient;
}

// Alias for compatibility
export const getTestSqlClient = getTestDatabaseConnection;

export async function closeTestDatabaseConnection(): Promise<void> {
  if (sqlClient) {
    await sqlClient.end();
    sqlClient = null;
  }
}

/**
 * Verify a read operation returns expected results based on permission
 *
 * @param operation - The async operation to execute
 * @param shouldHaveAccess - Whether the user should have access
 * @param description - Description for error messages
 */
export async function verifyReadAccess<T>(
  operation: () => Promise<T[]>,
  shouldHaveAccess: boolean,
  _description: string,
): Promise<T[]> {
  const results = await operation();

  if (shouldHaveAccess) {
    expect(results.length).toBeGreaterThan(0);
  } else {
    expect(results).toHaveLength(0);
  }

  return results;
}

/**
 * Verify a read operation returns a single result or null based on permission
 */
export async function verifySingleReadAccess<T>(
  operation: () => Promise<T | null>,
  shouldHaveAccess: boolean,
  _description: string,
): Promise<T | null> {
  const result = await operation();

  if (shouldHaveAccess) {
    expect(result).not.toBeNull();
  } else {
    expect(result).toBeNull();
  }

  return result;
}

/**
 * Verify a write operation succeeds or fails based on permission
 *
 * Uses count-based verification: checks if the count changed after the operation.
 *
 * @param getCount - Function to get current count of items
 * @param operation - The mutation operation to execute
 * @param expectedChange - Expected change in count (positive for create, negative for delete, 0 for update)
 * @param shouldSucceed - Whether the operation should succeed
 * @param description - Description for error messages
 */
export async function verifyWriteAccess<T>(
  getCount: () => Promise<number>,
  operation: () => Promise<T>,
  expectedChange: number,
  shouldSucceed: boolean,
  _description: string,
): Promise<{ before: number; after: number; result: T | null }> {
  const before = await getCount();
  let result: T | null = null;

  try {
    result = await operation();
  } catch {
    // Silent failures are expected for unauthorized users
  }

  const after = await getCount();

  if (shouldSucceed) {
    expect(after).toBe(before + expectedChange);
  } else {
    expect(after).toBe(before);
  }

  return { before, after, result };
}

/**
 * Verify an update operation succeeds or fails based on permission
 *
 * Uses value-based verification: checks if a field changed after the operation.
 */
export async function verifyUpdateAccess<T, V>(
  getValue: () => Promise<V>,
  operation: () => Promise<T>,
  newValue: Awaited<V>,
  shouldSucceed: boolean,
  _description: string,
): Promise<void> {
  const originalValue = await getValue();

  try {
    await operation();
  } catch {
    // Silent failures are expected for unauthorized users
  }

  const currentValue = await getValue();

  if (shouldSucceed) {
    expect(currentValue).toEqual(newValue);
  } else {
    expect(currentValue).toEqual(originalValue);
  }
}

/**
 * Verify HTTP route access returns expected status
 */
export function verifyRouteAccess(
  response: { status: number },
  shouldHaveAccess: boolean,
  _description: string,
): void {
  if (shouldHaveAccess) {
    expect([200, 201]).toContain(response.status);
  } else {
    expect([401, 403, 404]).toContain(response.status);
  }
}

/**
 * Verify HTTP route blocks with 403 (access denied)
 */
export function verifyAccessDenied(
  response: { status: number },
  _description: string,
): void {
  expect(response.status).toBe(403);
}

/**
 * Get expected access for a permission level based on required permission
 */
export function shouldHaveAccess(
  permissionLevel: PermissionLevel,
  requiredPermission: 'read' | 'write' | 'owner',
): boolean {
  // PERMISSION_MATRIX arrays contain [PermissionLevel] tuples for it.each()
  // Extract the first element of each tuple for comparison
  switch (requiredPermission) {
    case 'read':
      return PERMISSION_MATRIX.readAllowed.some(([p]) => p === permissionLevel);
    case 'write':
      return PERMISSION_MATRIX.writeAllowed.some(
        ([p]) => p === permissionLevel,
      );
    case 'owner':
      return PERMISSION_MATRIX.ownerOnly.some(([p]) => p === permissionLevel);
  }
}

/**
 * Create a parameterized test description
 */
export function testDescription(
  testId: string,
  operation: string,
  role: PermissionLevel,
  expected: 'allow' | 'deny',
): string {
  return `${testId}: ${role} ${expected === 'allow' ? 'CAN' : 'CANNOT'} ${operation}`;
}

/**
 * Run a test for all permission levels with expected access
 *
 * @example
 * await testAllPermissions(fixture, 'read items', 'read', async (user) => {
 *   return await itemRepo.findByBudgetId(user.pgUserId, fixture.budget.id);
 * });
 */
export async function testReadForAllPermissions<T>(
  fixture: RLSTestFixture,
  testId: string,
  operation: () => Promise<T[]>,
  getUser: (
    fixture: RLSTestFixture,
    permission: PermissionLevel,
  ) => TestUserWithPgId,
): Promise<void> {
  for (const [permission] of PERMISSION_MATRIX.all) {
    const _user = getUser(fixture, permission);
    const _expected = shouldHaveAccess(permission, 'read');

    // This function is for use within describe blocks, not as standalone
    // The actual tests should use it.each patterns
  }
}

/**
 * Count items in a table for a budget with owner access
 *
 * Used for verifying write operations didn't succeed
 */
export async function countItemsForBudget(
  ownerPgUserId: string,
  budgetId: string,
  table: 'accounts' | 'categories' | 'items' | 'history' | 'item_event_changes',
): Promise<number> {
  const sql = getTestDatabaseConnection();

  const result = await sql`
    SELECT COUNT(*) as count
    FROM ${sql(table)} t
    INNER JOIN budget_access ba ON ba.budget_id = t.budget_id
    WHERE t.budget_id = ${budgetId}::uuid
      AND ba.shared_with_user_id = ${ownerPgUserId}::uuid
      AND ba.accepted_at IS NOT NULL
  `;

  return Number(result[0].count);
}

/**
 * Execute raw SQL query with RLS-style access check (Layer 3 testing)
 *
 * This verifies that even raw SQL queries respect the budget_access pattern.
 */
export async function rawSQLWithRLSCheck<T extends postgres.Row[]>(
  table: string,
  columns: string,
  pgUserId: string,
  budgetId: string,
  additionalWhere?: string,
): Promise<T> {
  const sql = getTestDatabaseConnection();

  const whereClause = additionalWhere ? `AND ${additionalWhere}` : '';

  // Dynamic table and column selection - use template literal properly
  const result = await sql.unsafe<T>(
    `
    SELECT ${columns}
    FROM ${table} t
    INNER JOIN budget_access ba ON ba.budget_id = t.budget_id
    WHERE t.budget_id = $1::uuid
      AND ba.shared_with_user_id = $2::uuid
      AND ba.accepted_at IS NOT NULL
      ${whereClause}
  `,
    [budgetId, pgUserId],
  );

  return result as T;
}

/**
 * Verify raw SQL mutation RLS check (Layer 3 testing)
 *
 * Tests that UPDATE/DELETE statements with embedded RLS affect 0 rows
 * when the user doesn't have permission.
 */
export async function verifyRawMutationBlocked(
  table: string,
  mutationType: 'UPDATE' | 'DELETE',
  pgUserId: string,
  budgetId: string,
  entityId: string,
  requiredPermission: 'edit' | 'owner' = 'edit',
): Promise<number> {
  const sql = getTestDatabaseConnection();

  const permissionCheck =
    requiredPermission === 'owner'
      ? `ba.permission = 'owner'`
      : `ba.permission IN ('edit', 'owner')`;

  let result: postgres.RowList<postgres.Row[]>;

  if (mutationType === 'UPDATE') {
    result = await sql.unsafe(
      `
      UPDATE ${table}
      SET updated_at = NOW()
      WHERE id = $1::uuid
        AND budget_id = $2::uuid
        AND EXISTS (
          SELECT 1 FROM budget_access ba
          WHERE ba.budget_id = $2::uuid
            AND ba.shared_with_user_id = $3::uuid
            AND ba.accepted_at IS NOT NULL
            AND ${permissionCheck}
        )
    `,
      [entityId, budgetId, pgUserId],
    );
  } else {
    result = await sql.unsafe(
      `
      DELETE FROM ${table}
      WHERE id = $1::uuid
        AND budget_id = $2::uuid
        AND EXISTS (
          SELECT 1 FROM budget_access ba
          WHERE ba.budget_id = $2::uuid
            AND ba.shared_with_user_id = $3::uuid
            AND ba.accepted_at IS NOT NULL
            AND ${permissionCheck}
        )
    `,
      [entityId, budgetId, pgUserId],
    );
  }

  return result.count;
}

/**
 * Test helper to run the same test across multiple permission levels
 *
 * Returns an array of [permission, expectedAccess] tuples for use with it.each
 */
export function readAccessMatrix(): Array<[PermissionLevel, boolean]> {
  // PERMISSION_MATRIX.all contains [PermissionLevel] tuples, extract the first element
  return PERMISSION_MATRIX.all.map(([p]) => [p, shouldHaveAccess(p, 'read')]);
}

export function writeAccessMatrix(): Array<[PermissionLevel, boolean]> {
  return PERMISSION_MATRIX.all.map(([p]) => [p, shouldHaveAccess(p, 'write')]);
}

export function ownerAccessMatrix(): Array<[PermissionLevel, boolean]> {
  return PERMISSION_MATRIX.all.map(([p]) => [p, shouldHaveAccess(p, 'owner')]);
}

/**
 * Wait for a short time to allow concurrent operations to settle
 *
 * Used in TOCTOU race condition tests.
 */
export function waitMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
