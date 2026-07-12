/**
 * RLS Test Fixture Factory
 *
 * Creates a complete test environment with users at every permission level.
 * Use this for all RLS integration tests to ensure consistency.
 *
 * Permission Levels:
 * - owner: Budget creator with full control
 * - editor: Shared with edit permission (can create/update/delete)
 * - viewer: Shared with view-only permission (read only)
 * - pending: Invited but hasn't accepted yet
 * - rejected: Explicitly declined the invite
 * - revoked: Previously had access, now removed
 * - outsider: No relationship to the budget
 */

import { createTestUser, cleanupTestUsers } from './test-auth';
import {
  apiRequest,
  setUsernameForTestUser,
  acceptBudgetInvite,
  rejectBudgetInvite,
  db,
} from './test-helpers';
import type { TestUser } from './test-auth';

export interface TestUserWithPgId extends TestUser {
  pgUserId: string;
  /** Alias for uid (Firebase UID) - used by repository options */
  firebaseUid: string;
}

export interface RLSTestFixture {
  /** The shared budget being tested (access via budget_access) */
  budget: { id: string; name: string };

  /** The public budget being tested (access via public_budget_users) */
  publicBudget: { id: string; name: string };

  /** Test users with different permission levels */
  owner: TestUserWithPgId;
  editor: TestUserWithPgId;
  viewer: TestUserWithPgId;
  pending: TestUserWithPgId;
  rejected: TestUserWithPgId;
  revoked: TestUserWithPgId;
  outsider: TestUserWithPgId;
  /** User who subscribed to public budget (access via public_budget_users, NOT budget_access) */
  publicViewer: TestUserWithPgId;

  /** Test data created by owner in shared budget */
  accounts: Array<{ id: string; nm: string }>;
  categories: Array<{ id: string; nm: string }>;
  items: Array<{
    id: string;
    nm: string;
    cat: string;
    act: string;
    scheduleId?: string;
  }>;

  /** Test data created by owner in public budget */
  publicAccounts: Array<{ id: string; nm: string }>;
  publicCategories: Array<{ id: string; nm: string }>;
  publicItems: Array<{
    id: string;
    nm: string;
    cat: string;
    act: string;
    scheduleId?: string;
  }>;
}

/** All permission levels for shared budgets (via budget_access) */
export const ALL_PERMISSIONS = [
  'owner',
  'editor',
  'viewer',
  'pending',
  'rejected',
  'revoked',
  'outsider',
  'publicViewer',
] as const;

export type PermissionLevel = (typeof ALL_PERMISSIONS)[number];

/**
 * Permission level matrix for parameterized tests
 *
 * Use with it.each() to test all permission levels:
 * @example
 * it.each(PERMISSION_MATRIX.readAllowed)('%s can read', async ([role]) => {
 *   const user = fixture[role];
 *   const result = await repo.findById(user.pgUserId, id);
 *   expect(result).not.toBeNull();
 * });
 */
export const PERMISSION_MATRIX = {
  /** Users who should have read access to SHARED budgets (via budget_access) */
  readAllowed: [['owner'], ['editor'], ['viewer']] as [PermissionLevel][],

  /** Users who should NOT have read access to SHARED budgets */
  readDenied: [
    ['pending'],
    ['rejected'],
    ['revoked'],
    ['outsider'],
    ['publicViewer'],
  ] as [PermissionLevel][],

  /** Users who should have write access (edit or owner permission) */
  writeAllowed: [['owner'], ['editor']] as [PermissionLevel][],

  /** Users who should NOT have write access */
  writeDenied: [
    ['viewer'],
    ['pending'],
    ['rejected'],
    ['revoked'],
    ['outsider'],
    ['publicViewer'],
  ] as [PermissionLevel][],

  /** Users with owner-only access */
  ownerOnly: [['owner']] as [PermissionLevel][],

  /** Users denied owner-only operations */
  ownerDenied: [
    ['editor'],
    ['viewer'],
    ['pending'],
    ['rejected'],
    ['revoked'],
    ['outsider'],
    ['publicViewer'],
  ] as [PermissionLevel][],

  /** All permission levels for comprehensive testing */
  all: [
    ['owner'],
    ['editor'],
    ['viewer'],
    ['pending'],
    ['rejected'],
    ['revoked'],
    ['outsider'],
    ['publicViewer'],
  ] as [PermissionLevel][],

  // =========================================================================
  // PUBLIC BUDGET PERMISSION MATRIX
  // Public budgets use public_budget_users table, NOT budget_access
  // =========================================================================

  /** Users who should have read access to PUBLIC budgets (via public_budget_users) */
  publicReadAllowed: [['owner'], ['publicViewer']] as [PermissionLevel][],

  /** Users who should NOT have read access to PUBLIC budgets (not subscribed) */
  publicReadDenied: [['outsider']] as [PermissionLevel][],

  /** Public budgets are always read-only - no one can write except owner */
  publicWriteAllowed: [['owner']] as [PermissionLevel][],

  /** Users who cannot write to PUBLIC budgets (read-only for non-owners) */
  publicWriteDenied: [['publicViewer'], ['outsider']] as [PermissionLevel][],
};

/**
 * Create a complete RLS test fixture with all permission levels
 *
 * This creates:
 * - 8 test users (owner, editor, viewer, pending, rejected, revoked, outsider, publicViewer)
 * - 1 shared budget owned by owner (access via budget_access)
 * - 1 public budget owned by owner (access via public_budget_users)
 * - 3 accounts, 3 categories, 3 items in each budget
 *
 * @param testName - Prefix for user display names (for debugging)
 * @returns A complete test fixture ready for RLS testing
 */
export async function createRLSTestFixture(
  testName: string,
): Promise<RLSTestFixture> {
  await db.cleanupTestUsers();

  // Create all test users
  const owner = await createTestUser({ displayName: `${testName} Owner` });
  const editor = await createTestUser({ displayName: `${testName} Editor` });
  const viewer = await createTestUser({ displayName: `${testName} Viewer` });
  const pending = await createTestUser({ displayName: `${testName} Pending` });
  const rejected = await createTestUser({
    displayName: `${testName} Rejected`,
  });
  const revoked = await createTestUser({ displayName: `${testName} Revoked` });
  const outsider = await createTestUser({
    displayName: `${testName} Outsider`,
  });
  const publicViewer = await createTestUser({
    displayName: `${testName} PublicViewer`,
  });

  // Set usernames (required for sharing)
  await Promise.all([
    setUsernameForTestUser(owner),
    setUsernameForTestUser(editor),
    setUsernameForTestUser(viewer),
    setUsernameForTestUser(pending),
    setUsernameForTestUser(rejected),
    setUsernameForTestUser(revoked),
    setUsernameForTestUser(outsider),
    setUsernameForTestUser(publicViewer),
  ]);

  // Grant premium to owner (required for sharing and public budgets)
  await db.grantPremiumByFirebaseUid(owner.uid);

  // Get PostgreSQL user IDs
  const ownerPgUserId = await db.getPostgresUserId(owner.uid);
  const editorPgUserId = await db.getPostgresUserId(editor.uid);
  const viewerPgUserId = await db.getPostgresUserId(viewer.uid);
  const pendingPgUserId = await db.getPostgresUserId(pending.uid);
  const rejectedPgUserId = await db.getPostgresUserId(rejected.uid);
  const revokedPgUserId = await db.getPostgresUserId(revoked.uid);
  const outsiderPgUserId = await db.getPostgresUserId(outsider.uid);
  const publicViewerPgUserId = await db.getPostgresUserId(publicViewer.uid);

  // Verify all users have PostgreSQL IDs
  if (
    !ownerPgUserId ||
    !editorPgUserId ||
    !viewerPgUserId ||
    !pendingPgUserId ||
    !rejectedPgUserId ||
    !revokedPgUserId ||
    !outsiderPgUserId ||
    !publicViewerPgUserId
  ) {
    throw new Error('Failed to get PostgreSQL user IDs for all test users');
  }

  // Create budget via API
  const budgetRes = await apiRequest<{ id: string }>({
    method: 'POST',
    path: '/api/budgets',
    user: owner,
    body: { nm: `${testName} Test Budget` },
    testName: `${testName}-create-budget`,
  });

  if (budgetRes.status !== 201) {
    throw new Error(`Failed to create budget: ${budgetRes.status}`);
  }
  const budgetId = budgetRes.data.id;

  // Create test data: accounts
  const accounts: Array<{ id: string; nm: string }> = [];
  for (let i = 1; i <= 3; i++) {
    const res = await apiRequest<{ id: string }>({
      method: 'POST',
      path: `/api/budgets/${budgetId}/accounts`,
      user: owner,
      body: { nm: `Account ${i}`, bal: 1000 * i, sort: i },
      testName: `${testName}-create-account-${i}`,
    });
    if (res.status !== 201) {
      throw new Error(`Failed to create account ${i}: ${res.status}`);
    }
    accounts.push({ id: res.data.id, nm: `Account ${i}` });
  }

  // Create test data: categories
  const categories: Array<{ id: string; nm: string }> = [];
  for (let i = 1; i <= 3; i++) {
    const res = await apiRequest<{ id: string }>({
      method: 'POST',
      path: `/api/budgets/${budgetId}/categories`,
      user: owner,
      body: { nm: `Category ${i}`, typ: 'E', sort: i },
      testName: `${testName}-create-category-${i}`,
    });
    if (res.status !== 201) {
      throw new Error(`Failed to create category ${i}: ${res.status}`);
    }
    categories.push({ id: res.data.id, nm: `Category ${i}` });
  }

  // Create test data: items
  // Item response includes sch (schedules) array, each with id
  type ItemResponse = { id: string; sch?: Array<{ id: string }> };
  const items: Array<{
    id: string;
    nm: string;
    cat: string;
    act: string;
    scheduleId?: string;
  }> = [];
  for (let i = 1; i <= 3; i++) {
    const catIdx = (i - 1) % categories.length;
    const actIdx = (i - 1) % accounts.length;
    const res = await apiRequest<ItemResponse>({
      method: 'POST',
      path: `/api/budgets/${budgetId}/flows`,
      user: owner,
      body: {
        nm: `Item ${i}`,
        cat: categories[catIdx].id,
        act: accounts[actIdx].id,
        auto: false,
        sort: i,
      },
      testName: `${testName}-create-item-${i}`,
    });
    if (res.status !== 201) {
      throw new Error(`Failed to create item ${i}: ${res.status}`);
    }
    items.push({
      id: res.data.id,
      nm: `Item ${i}`,
      cat: categories[catIdx].id,
      act: accounts[actIdx].id,
      scheduleId: res.data.sch?.[0]?.id,
    });
  }

  // Share with editor (edit permission)
  const shareEditorRes = await apiRequest({
    method: 'POST',
    path: `/api/budgets/${budgetId}/share`,
    user: owner,
    body: { email: editor.email, permission: 'edit' },
    testName: `${testName}-share-editor`,
  });
  if (shareEditorRes.status !== 201) {
    throw new Error(`Failed to share with editor: ${shareEditorRes.status}`);
  }
  const editorAccepted = await acceptBudgetInvite(editor, budgetId);
  if (!editorAccepted) {
    throw new Error('Editor failed to accept invite');
  }

  // Share with viewer (view permission)
  const shareViewerRes = await apiRequest({
    method: 'POST',
    path: `/api/budgets/${budgetId}/share`,
    user: owner,
    body: { email: viewer.email, permission: 'view' },
    testName: `${testName}-share-viewer`,
  });
  if (shareViewerRes.status !== 201) {
    throw new Error(`Failed to share with viewer: ${shareViewerRes.status}`);
  }
  const viewerAccepted = await acceptBudgetInvite(viewer, budgetId);
  if (!viewerAccepted) {
    throw new Error('Viewer failed to accept invite');
  }

  // Share with pending (don't accept)
  const sharePendingRes = await apiRequest({
    method: 'POST',
    path: `/api/budgets/${budgetId}/share`,
    user: owner,
    body: { email: pending.email, permission: 'view' },
    testName: `${testName}-share-pending`,
  });
  if (sharePendingRes.status !== 201) {
    throw new Error(`Failed to share with pending: ${sharePendingRes.status}`);
  }
  // Do NOT accept - leave as pending

  // Share with rejected (then reject)
  const shareRejectedRes = await apiRequest({
    method: 'POST',
    path: `/api/budgets/${budgetId}/share`,
    user: owner,
    body: { email: rejected.email, permission: 'view' },
    testName: `${testName}-share-rejected`,
  });
  if (shareRejectedRes.status !== 201) {
    throw new Error(
      `Failed to share with rejected: ${shareRejectedRes.status}`,
    );
  }
  const rejectedResult = await rejectBudgetInvite(rejected, budgetId);
  if (!rejectedResult) {
    throw new Error('Failed to reject invite');
  }

  // Share with revoked (accept then revoke)
  const shareRevokedRes = await apiRequest({
    method: 'POST',
    path: `/api/budgets/${budgetId}/share`,
    user: owner,
    body: { email: revoked.email, permission: 'edit' },
    testName: `${testName}-share-revoked`,
  });
  if (shareRevokedRes.status !== 201) {
    throw new Error(`Failed to share with revoked: ${shareRevokedRes.status}`);
  }
  const revokedAccepted = await acceptBudgetInvite(revoked, budgetId);
  if (!revokedAccepted) {
    throw new Error('Revoked user failed to accept invite');
  }

  // Now revoke the access
  const revokeRes = await apiRequest({
    method: 'DELETE',
    path: `/api/budgets/${budgetId}/share/${revokedPgUserId}`,
    user: owner,
    testName: `${testName}-revoke-access`,
  });
  if (revokeRes.status !== 200) {
    throw new Error(`Failed to revoke access: ${revokeRes.status}`);
  }

  // outsider - no sharing relationship at all

  // =========================================================================
  // PUBLIC BUDGET SETUP
  // This tests the separate access path via public_budget_users table
  // =========================================================================

  // Create public budget via API
  const publicBudgetRes = await apiRequest<{ id: string }>({
    method: 'POST',
    path: '/api/budgets',
    user: owner,
    body: { nm: `${testName} Public Budget` },
    testName: `${testName}-create-public-budget`,
  });

  if (publicBudgetRes.status !== 201) {
    throw new Error(
      `Failed to create public budget: ${publicBudgetRes.status}`,
    );
  }
  const publicBudgetId = publicBudgetRes.data.id;

  // Create test data in public budget: accounts
  const publicAccounts: Array<{ id: string; nm: string }> = [];
  for (let i = 1; i <= 3; i++) {
    const res = await apiRequest<{ id: string }>({
      method: 'POST',
      path: `/api/budgets/${publicBudgetId}/accounts`,
      user: owner,
      body: { nm: `Public Account ${i}`, bal: 1000 * i, sort: i },
      testName: `${testName}-create-public-account-${i}`,
    });
    if (res.status !== 201) {
      throw new Error(`Failed to create public account ${i}: ${res.status}`);
    }
    publicAccounts.push({ id: res.data.id, nm: `Public Account ${i}` });
  }

  // Create test data in public budget: categories
  const publicCategories: Array<{ id: string; nm: string }> = [];
  for (let i = 1; i <= 3; i++) {
    const res = await apiRequest<{ id: string }>({
      method: 'POST',
      path: `/api/budgets/${publicBudgetId}/categories`,
      user: owner,
      body: { nm: `Public Category ${i}`, typ: 'E', sort: i },
      testName: `${testName}-create-public-category-${i}`,
    });
    if (res.status !== 201) {
      throw new Error(`Failed to create public category ${i}: ${res.status}`);
    }
    publicCategories.push({ id: res.data.id, nm: `Public Category ${i}` });
  }

  // Create test data in public budget: items
  const publicItems: Array<{
    id: string;
    nm: string;
    cat: string;
    act: string;
    scheduleId?: string;
  }> = [];
  for (let i = 1; i <= 3; i++) {
    const catIdx = (i - 1) % publicCategories.length;
    const actIdx = (i - 1) % publicAccounts.length;
    const res = await apiRequest<ItemResponse>({
      method: 'POST',
      path: `/api/budgets/${publicBudgetId}/flows`,
      user: owner,
      body: {
        nm: `Public Item ${i}`,
        cat: publicCategories[catIdx].id,
        act: publicAccounts[actIdx].id,
        auto: false,
        sort: i,
      },
      testName: `${testName}-create-public-item-${i}`,
    });
    if (res.status !== 201) {
      throw new Error(`Failed to create public item ${i}: ${res.status}`);
    }
    publicItems.push({
      id: res.data.id,
      nm: `Public Item ${i}`,
      cat: publicCategories[catIdx].id,
      act: publicAccounts[actIdx].id,
      scheduleId: res.data.sch?.[0]?.id,
    });
  }

  // Make the budget public (owner-only operation)
  // Note: Access level changes use dedicated endpoints, not PUT with acc field
  const makePublicRes = await apiRequest({
    method: 'POST',
    path: `/api/budgets/${publicBudgetId}/make-public`,
    user: owner,
    testName: `${testName}-make-budget-public`,
  });
  if (makePublicRes.status !== 200) {
    throw new Error(`Failed to make budget public: ${makePublicRes.status}`);
  }

  // PublicViewer subscribes to the public budget (adds to public_budget_users)
  const subscribeRes = await apiRequest({
    method: 'POST',
    path: `/api/budgets/${publicBudgetId}/add-public`,
    user: publicViewer,
    testName: `${testName}-subscribe-public-budget`,
  });
  if (subscribeRes.status !== 200 && subscribeRes.status !== 201) {
    throw new Error(
      `Failed to subscribe to public budget: ${subscribeRes.status}`,
    );
  }

  return {
    budget: { id: budgetId, name: `${testName} Test Budget` },
    publicBudget: { id: publicBudgetId, name: `${testName} Public Budget` },
    owner: { ...owner, pgUserId: ownerPgUserId, firebaseUid: owner.uid },
    editor: { ...editor, pgUserId: editorPgUserId, firebaseUid: editor.uid },
    viewer: { ...viewer, pgUserId: viewerPgUserId, firebaseUid: viewer.uid },
    pending: {
      ...pending,
      pgUserId: pendingPgUserId,
      firebaseUid: pending.uid,
    },
    rejected: {
      ...rejected,
      pgUserId: rejectedPgUserId,
      firebaseUid: rejected.uid,
    },
    revoked: {
      ...revoked,
      pgUserId: revokedPgUserId,
      firebaseUid: revoked.uid,
    },
    outsider: {
      ...outsider,
      pgUserId: outsiderPgUserId,
      firebaseUid: outsider.uid,
    },
    publicViewer: {
      ...publicViewer,
      pgUserId: publicViewerPgUserId,
      firebaseUid: publicViewer.uid,
    },
    accounts,
    categories,
    items,
    publicAccounts,
    publicCategories,
    publicItems,
  };
}

/**
 * Create a minimal fixture with just owner and outsider
 *
 * Use this for tests that don't need all permission levels.
 */
export async function createMinimalRLSFixture(
  testName: string,
): Promise<
  Pick<
    RLSTestFixture,
    'budget' | 'owner' | 'outsider' | 'accounts' | 'categories' | 'items'
  >
> {
  await db.cleanupTestUsers();

  const owner = await createTestUser({ displayName: `${testName} Owner` });
  const outsider = await createTestUser({
    displayName: `${testName} Outsider`,
  });

  await Promise.all([
    setUsernameForTestUser(owner),
    setUsernameForTestUser(outsider),
  ]);

  const ownerPgUserId = await db.getPostgresUserId(owner.uid);
  const outsiderPgUserId = await db.getPostgresUserId(outsider.uid);

  if (!ownerPgUserId || !outsiderPgUserId) {
    throw new Error('Failed to get PostgreSQL user IDs');
  }

  // Create budget
  const budgetRes = await apiRequest<{ id: string }>({
    method: 'POST',
    path: '/api/budgets',
    user: owner,
    body: { nm: `${testName} Test Budget` },
    testName: `${testName}-create-budget`,
  });

  if (budgetRes.status !== 201) {
    throw new Error(`Failed to create budget: ${budgetRes.status}`);
  }
  const budgetId = budgetRes.data.id;

  // Create minimal test data
  const accountRes = await apiRequest<{ id: string }>({
    method: 'POST',
    path: `/api/budgets/${budgetId}/accounts`,
    user: owner,
    body: { nm: 'Test Account', bal: 5000, sort: 1 },
    testName: `${testName}-create-account`,
  });

  const categoryRes = await apiRequest<{ id: string }>({
    method: 'POST',
    path: `/api/budgets/${budgetId}/categories`,
    user: owner,
    body: { nm: 'Test Category', typ: 'E', sort: 1 },
    testName: `${testName}-create-category`,
  });

  const itemRes = await apiRequest<{ id: string }>({
    method: 'POST',
    path: `/api/budgets/${budgetId}/flows`,
    user: owner,
    body: {
      nm: 'Test Item',
      cat: categoryRes.data.id,
      act: accountRes.data.id,
      auto: false,
      sort: 1,
    },
    testName: `${testName}-create-item`,
  });

  return {
    budget: { id: budgetId, name: `${testName} Test Budget` },
    owner: { ...owner, pgUserId: ownerPgUserId, firebaseUid: owner.uid },
    outsider: {
      ...outsider,
      pgUserId: outsiderPgUserId,
      firebaseUid: outsider.uid,
    },
    accounts: [{ id: accountRes.data.id, nm: 'Test Account' }],
    categories: [{ id: categoryRes.data.id, nm: 'Test Category' }],
    items: [
      {
        id: itemRes.data.id,
        nm: 'Test Item',
        cat: categoryRes.data.id,
        act: accountRes.data.id,
      },
    ],
  };
}

/**
 * Cleanup a test fixture by deleting all test users
 *
 * Note: Budgets and related data are automatically cleaned up
 * due to CASCADE constraints when users are deleted.
 */
export async function cleanupRLSTestFixture(
  fixture: RLSTestFixture,
): Promise<void> {
  await cleanupTestUsers([
    fixture.owner,
    fixture.editor,
    fixture.viewer,
    fixture.pending,
    fixture.rejected,
    fixture.revoked,
    fixture.outsider,
    fixture.publicViewer,
  ]);
  await db.close();
}

/**
 * Get a user from the fixture by permission level name
 */
export function getUserByPermission(
  fixture: RLSTestFixture,
  permission: PermissionLevel,
): TestUserWithPgId {
  return fixture[permission];
}
