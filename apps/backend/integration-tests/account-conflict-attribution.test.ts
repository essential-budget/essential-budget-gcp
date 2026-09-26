/**
 * Bug batch R005c: an account save that loses a race says who made the newer
 * change, and nothing else about them.
 *
 * Two halves, both against the real test database:
 *
 * 1. HTTP (real server, real Auth emulator users): the resolve path records its
 *    actor, the 409 body carries `modifiedBy` under locked decision L1 (self,
 *    a roster member's username or email, or unknown once they left), viewers
 *    and outsiders are refused, and no response body ever carries a user id.
 * 2. DB-direct (seeded users, the repository in-process): the migration 154
 *    trigger itself. A system/bank write records nobody, a no-op write changes
 *    neither `version` nor `last_modified_by`, deleting a user rewrites no
 *    account, and the actor setting is transaction-local, so a system write on
 *    the SAME connection after a user's transaction still records nobody.
 */

import { describe, it, expect, beforeAll, afterAll } from 'bun:test';
import { randomUUID } from 'crypto';
import postgres from 'postgres';
import { sql } from '../src/db/config';
import { createAccountRepository } from '../src/repositories/account.repository';
import { VersionConflictError } from '../src/errors/version-conflict.error';
import {
  createTestUser,
  cleanupTestUsers,
  type TestUser,
} from './utils/test-auth';
import {
  apiRequest,
  acceptBudgetInvite,
  setUsernameForTestUser,
  db,
} from './utils/test-helpers';

type AccountBody = { id: string; bal: number; ver: number };
type ConflictBody = {
  code: string;
  currentVersion: number;
  currentData: AccountBody;
  modifiedBy?: unknown;
};

// ---------------------------------------------------------------------------
// 1. HTTP
// ---------------------------------------------------------------------------

describe('account conflict attribution over HTTP (R005c)', () => {
  let owner: TestUser;
  let editor: TestUser;
  let viewer: TestUser;
  let outsider: TestUser;
  const usernames: Record<string, string> = {};
  const pgIds: string[] = [];
  let budgetId: string;
  let accountId: string;
  let categoryId: string;
  /** Every account read, save and conflict body, to prove no id leaks. */
  const accountBodies: unknown[] = [];

  async function call<T>(
    user: TestUser,
    method: 'GET' | 'POST' | 'PUT' | 'DELETE',
    path: string,
    body?: unknown,
  ) {
    return apiRequest<T>({ method, path, user, body });
  }

  async function readAccount(): Promise<AccountBody> {
    const res = await call<{ accounts: AccountBody[] }>(
      owner,
      'GET',
      `/api/budgets/${budgetId}/accounts`,
    );
    expect(res.status).toBe(200);
    accountBodies.push(res.data);
    return res.data.accounts.find((a) => a.id === accountId)!;
  }

  async function putAccount(user: TestUser, fields: Record<string, unknown>) {
    const res = await call<ConflictBody & AccountBody>(
      user,
      'PUT',
      `/api/budgets/${budgetId}/accounts/${accountId}`,
      fields,
    );
    accountBodies.push(res.data);
    return res;
  }

  async function share(user: TestUser, permission: 'edit' | 'view') {
    const res = await call(owner, 'POST', `/api/budgets/${budgetId}/share`, {
      email: user.email,
      permission,
    });
    expect(res.status).toBe(201);
    expect(await acceptBudgetInvite(user, budgetId)).toBe(true);
  }

  beforeAll(async () => {
    const stamp = Date.now();
    [owner, editor, viewer, outsider] = await Promise.all(
      ['owner', 'editor', 'viewer', 'outsider'].map((role) =>
        createTestUser({
          email: `conflict-attr-${role}-${stamp}@test.com`,
          displayName: `Conflict ${role}`,
        }),
      ),
    );
    for (const [role, user] of Object.entries({
      owner,
      editor,
      viewer,
      outsider,
    })) {
      usernames[role] = `ca-${role}-${stamp.toString(36)}`;
      await setUsernameForTestUser(user, usernames[role]);
      await db.grantPremiumByFirebaseUid(user.uid);
      pgIds.push((await db.getUserRowByEmail(user.email))!.id);
    }

    const budget = await call<{ id: string }>(owner, 'POST', '/api/budgets', {
      nm: `Conflict Attribution ${stamp}`,
    });
    expect(budget.status).toBe(201);
    budgetId = budget.data.id;
    const account = await call<AccountBody>(
      owner,
      'POST',
      `/api/budgets/${budgetId}/accounts`,
      { nm: 'Checking', bal: 100000, sort: 1 },
    );
    expect(account.status).toBe(201);
    accountId = account.data.id;
    const category = await call<{ id: string }>(
      owner,
      'POST',
      `/api/budgets/${budgetId}/categories`,
      { nm: 'Phone', typ: 'E' },
    );
    expect(category.status).toBe(201);
    categoryId = category.data.id;

    await share(editor, 'edit');
    await share(viewer, 'view');
  });

  afterAll(async () => {
    if (budgetId) {
      await apiRequest({
        method: 'DELETE',
        path: `/api/budgets/${budgetId}`,
        user: owner,
      });
    }
    await cleanupTestUsers([owner, editor, viewer, outsider]);
  });

  it('resolve bumps the version and records its actor; the editor’s stale save names the owner', async () => {
    const before = await readAccount();

    const on = new Date().toISOString().slice(0, 10);
    const flow = await call<{
      id: string;
      sch: Array<{ id: string; on: string }>;
    }>(owner, 'POST', `/api/budgets/${budgetId}/flows`, {
      nm: 'Phone bill',
      act: accountId,
      cat: categoryId,
      sch: [{ amt: 250, rep: false, on }],
    });
    expect(flow.status).toBe(201);

    // A resolve with no transactions moves the balance in the history path.
    const resolved = await call<{ accounts: AccountBody[] }>(
      owner,
      'POST',
      `/api/budgets/${budgetId}/flows/${flow.data.id}/resolve-event`,
      {
        flowEvent: {
          schId: flow.data.sch[0].id,
          pos: 1,
          dueOn: flow.data.sch[0].on,
          amt: 250,
          item: { id: flow.data.id, act: accountId, cat: categoryId },
        },
        status: 'R',
      },
    );
    expect(resolved.status).toBe(200);
    const reread = resolved.data.accounts[0];
    expect(reread.ver).toBeGreaterThan(before.ver);

    // The editor still holds the pre-resolve version: refused, balance kept,
    // and the dialog can name the owner by the roster label (username).
    const stale = await putAccount(editor, { bal: 1, ver: before.ver });
    expect(stale.status).toBe(409);
    expect(stale.data.code).toBe('VERSION_CONFLICT');
    expect(stale.data.modifiedBy).toEqual({
      kind: 'member',
      label: usernames.owner,
    });
    expect((await readAccount()).bal).toBe(before.bal - 250);

    // The owner's own other tab, on the same stale version, is told it was them.
    const ownTab = await putAccount(owner, { bal: 1, ver: before.ver });
    expect(ownTab.status).toBe(409);
    expect(ownTab.data.modifiedBy).toEqual({ kind: 'self' });

    // Saving with the version resolve returned succeeds.
    const fresh = await putAccount(owner, { bal: 90000, ver: reread.ver });
    expect(fresh.status).toBe(200);
    expect(fresh.data.ver).toBe(reread.ver + 1);
  });

  it('falls back to the member’s email when they have no username (L1 roster rule)', async () => {
    const opened = await readAccount();
    const saved = await putAccount(owner, { bal: 80000, ver: opened.ver });
    expect(saved.status).toBe(200);

    await sql`UPDATE users SET username = NULL WHERE id = ${pgIds[0]}::uuid`;
    try {
      const stale = await putAccount(editor, { bal: 2, ver: opened.ver });
      expect(stale.status).toBe(409);
      expect(stale.data.modifiedBy).toEqual({
        kind: 'member',
        label: owner.email,
      });
    } finally {
      await sql`UPDATE users SET username = ${usernames.owner} WHERE id = ${pgIds[0]}::uuid`;
    }
  });

  it('refuses viewers and outsiders before any conflict is computed', async () => {
    const { ver } = await readAccount();
    for (const user of [viewer, outsider]) {
      const res = await putAccount(user, { bal: 3, ver: ver - 1 });
      expect(res.status).toBe(403);
      expect(res.data.modifiedBy).toBeUndefined();
    }
  });

  it('reads a departed member as unknown', async () => {
    const opened = await readAccount();
    const byEditor = await putAccount(editor, { bal: 70000, ver: opened.ver });
    expect(byEditor.status).toBe(200);

    const revoke = await call(
      owner,
      'DELETE',
      `/api/budgets/${budgetId}/share/${encodeURIComponent(editor.email)}`,
    );
    expect(revoke.status).toBe(200);

    const stale = await putAccount(owner, { bal: 4, ver: opened.ver });
    expect(stale.status).toBe(409);
    expect(stale.data.modifiedBy).toEqual({ kind: 'unknown' });
    expect((await readAccount()).bal).toBe(70000);
  });

  it('never puts a user id in any account or conflict body', () => {
    expect(accountBodies.length).toBeGreaterThan(10);
    const all = JSON.stringify(accountBodies);
    for (const id of pgIds) expect(all).not.toContain(id);
    for (const user of [owner, editor, viewer, outsider]) {
      expect(all).not.toContain(user.uid);
    }
  });
});

// ---------------------------------------------------------------------------
// 2. DB-direct: the migration 154 trigger
// ---------------------------------------------------------------------------

describe('accounts.last_modified_by trigger (migration 154)', () => {
  const RUN = randomUUID().slice(0, 8);
  const firebaseUid = (id: string) => `firebase_${id}`;
  let ownerId: string;
  let memberId: string;
  let budgetId: string;

  async function makeUser(label: string): Promise<string> {
    const id = randomUUID();
    await sql`
      INSERT INTO users (id, firebase_uid, email)
      VALUES (${id}, ${firebaseUid(id)}, ${`attr-${label}-${RUN}@example.com`})
    `;
    return id;
  }

  async function makeAccount(name: string): Promise<string> {
    const [row] = await sql<[{ id: string }]>`
      INSERT INTO accounts (budget_id, name, balance, sort_order)
      VALUES (${budgetId}, ${`${name} ${RUN}`}, 10000, 1)
      RETURNING id
    `;
    return row.id;
  }

  async function state(accountId: string) {
    const [row] = await sql<
      [{ version: number; last_modified_by: string | null; balance: number }]
    >`
      SELECT version, last_modified_by, balance::int AS balance
      FROM accounts WHERE id = ${accountId}
    `;
    return row;
  }

  /** The real repository, as the given user, in its own transaction. */
  const repoAs = (pgUserId: string) =>
    createAccountRepository({
      firebaseUid: firebaseUid(pgUserId),
      suppressEvents: true,
    });

  async function staleSaveBy(pgUserId: string, accountId: string) {
    const error = await repoAs(pgUserId)
      .update(pgUserId, accountId, { bal: 1, ver: 1 })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(VersionConflictError);
    return (error as VersionConflictError).modifiedBy;
  }

  beforeAll(async () => {
    ownerId = await makeUser('owner');
    memberId = await makeUser('member');
    budgetId = randomUUID();
    await sql`INSERT INTO budgets (id, name, currency) VALUES (${budgetId}, ${`Attr ${RUN}`}, 'USD')`;
    await sql`
      INSERT INTO budget_access (budget_id, shared_with_user_id, shared_with_email, permission, accepted_at)
      VALUES
        (${budgetId}, ${ownerId}, ${`attr-owner-${RUN}@example.com`}, 'owner', NOW()),
        (${budgetId}, ${memberId}, ${`attr-member-${RUN}@example.com`}, 'edit', NOW())
    `;
  });

  afterAll(async () => {
    await sql`DELETE FROM budgets WHERE id = ${budgetId}`;
    await sql`DELETE FROM users WHERE id IN (${ownerId}, ${memberId})`;
  });

  it('a system or bank write records nobody, and the next conflict is unknown', async () => {
    const accountId = await makeAccount('System');
    await repoAs(memberId).update(memberId, accountId, { bal: 20000, ver: 1 });
    expect((await state(accountId)).last_modified_by).toBe(memberId);

    // The bank-seed statement shape (plaid-budget.helpers.ts), no actor set.
    await sql`UPDATE accounts a SET balance = 30000 WHERE a.id = ${accountId}`;
    const after = await state(accountId);
    expect(after.version).toBe(3);
    expect(after.last_modified_by).toBeNull();

    expect(await staleSaveBy(ownerId, accountId)).toEqual({ kind: 'unknown' });
  });

  it('a no-op system write changes neither the version nor the attribution', async () => {
    const accountId = await makeAccount('NoOp');
    await repoAs(memberId).update(memberId, accountId, { bal: 20000, ver: 1 });
    const before = await state(accountId);

    // A bank sync writing the balance the row already has.
    await sql`UPDATE accounts a SET balance = ${before.balance} WHERE a.id = ${accountId}`;

    const after = await state(accountId);
    expect(after.version).toBe(before.version);
    expect(after.last_modified_by).toBe(memberId);
  });

  it('deleting the writer rewrites no account, and the conflict reads unknown', async () => {
    const leaverId = await makeUser('leaver');
    await sql`
      INSERT INTO budget_access (budget_id, shared_with_user_id, shared_with_email, permission, accepted_at)
      VALUES (${budgetId}, ${leaverId}, ${`attr-leaver-${RUN}@example.com`}, 'edit', NOW())
    `;
    const accountId = await makeAccount('Leaver');
    await repoAs(leaverId).update(leaverId, accountId, { bal: 20000, ver: 1 });
    const before = await state(accountId);
    expect(before.last_modified_by).toBe(leaverId);

    await sql`DELETE FROM budget_access WHERE shared_with_user_id = ${leaverId}`;
    await sql`DELETE FROM users WHERE id = ${leaverId}`;

    // No foreign key: the row is untouched, so no version bump for anyone.
    const after = await state(accountId);
    expect(after.version).toBe(before.version);
    expect(after.last_modified_by).toBe(leaverId);
    expect(await staleSaveBy(ownerId, accountId)).toEqual({ kind: 'unknown' });
  });

  it('the actor is transaction-local: a later system write on the SAME connection records nobody', async () => {
    const accountId = await makeAccount('SameConnection');
    // One connection, so the system write below runs where the user's
    // transaction ran. A session-scoped set_config would still be set here.
    const solo = postgres(process.env.DATABASE_URL!, { max: 1 });
    try {
      await solo.begin((tx) =>
        createAccountRepository({
          transactionClient: tx,
          eventQueue: [],
          suppressEvents: true,
          firebaseUid: firebaseUid(memberId),
        }).update(memberId, accountId, { bal: 20000, ver: 1 }),
      );
      expect((await state(accountId)).last_modified_by).toBe(memberId);

      await solo`UPDATE accounts a SET balance = balance + 1 WHERE a.id = ${accountId}`;

      const after = await state(accountId);
      expect(after.version).toBe(3);
      expect(after.last_modified_by).toBeNull();
    } finally {
      await solo.end();
    }
  });
});
