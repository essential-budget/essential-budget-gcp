/**
 * D-128: deleting an account validates its replacement account.
 *
 * `flows.account_id` is ON DELETE CASCADE, so the replacement decides whether
 * an account delete keeps the account's flows or destroys them. Before this
 * fix the replacement id was trusted: the account itself moved the flows onto
 * the account being deleted (and the cascade then deleted them), and another
 * budget's account pointed this budget's flows across budgets. Against the
 * real server and database this locks the plan's A1 to A4:
 *
 * - a replacement that is the account itself, in another budget (even one the
 *   caller owns), in a budget the caller cannot see, or missing: the same
 *   400, nothing changes; a non-UUID: 400 before anything runs;
 * - viewers: 403; a bank-linked account deleted by an editor: the owner-only
 *   403, nothing changes; an account outside the route's budget: untouched;
 * - a valid replacement moves every flow and transfer target and keeps flow
 *   ids, schedules, transactions, event changes and history; no replacement
 *   keeps today's behavior (the flows are deleted); a missing target is 200;
 * - ids match case-insensitively: an upper-case target or replacement is the
 *   same id, and an upper-case self-replacement is still refused;
 * - concurrency: two opposite deletes (A into B, B into A) end with one 200,
 *   one 400 and every flow (the outcome, not the lock order; see the test).
 */

import { describe, it, expect, beforeAll, afterAll } from 'bun:test';
import { randomUUID } from 'crypto';
import { sql } from '../src/db/config';
import {
  createTestUser,
  cleanupTestUsers,
  type TestUser,
} from './utils/test-auth';
import { apiRequest, acceptBudgetInvite, db } from './utils/test-helpers';

type ErrorBody = { error: string; code?: string; success?: boolean };

describe('account delete validates its replacement (D-128)', () => {
  let owner: TestUser;
  let editor: TestUser;
  let viewer: TestUser;
  let outsider: TestUser;
  let ownerPgId: string;
  let budgetId: string;
  let secondBudgetId: string;
  let outsiderBudgetId: string;
  let expenseCategoryId: string;
  let transferCategoryId: string;
  let plaidItemId: string | undefined;
  const budgetsToDelete: Array<{ id: string; user: () => TestUser }> = [];

  async function call<T>(
    user: TestUser,
    method: 'GET' | 'POST' | 'PUT' | 'DELETE',
    path: string,
    body?: unknown,
  ) {
    return apiRequest<T>({ method, path, user, body });
  }

  async function createBudget(user: TestUser, nm: string): Promise<string> {
    const res = await call<{ id: string }>(user, 'POST', '/api/budgets', {
      nm,
    });
    expect(res.status).toBe(201);
    budgetsToDelete.push({ id: res.data.id, user: () => user });
    return res.data.id;
  }

  async function createAccount(
    user: TestUser,
    inBudget: string,
    nm: string,
  ): Promise<string> {
    const res = await call<{ id: string }>(
      user,
      'POST',
      `/api/budgets/${inBudget}/accounts`,
      { nm, bal: 100000, sort: 1 },
    );
    expect(res.status).toBe(201);
    return res.data.id;
  }

  async function createFlow(
    accountId: string,
    nm: string,
    transferToAccountId?: string,
  ): Promise<{ id: string; scheduleId: string }> {
    const res = await call<{ id: string; sch: Array<{ id: string }> }>(
      owner,
      'POST',
      `/api/budgets/${budgetId}/flows`,
      {
        nm,
        act: accountId,
        cat: transferToAccountId ? transferCategoryId : expenseCategoryId,
        ...(transferToAccountId ? { xfr: transferToAccountId } : {}),
        sch: [{ amt: 4500, rep: false, on: '2026-10-01' }],
      },
    );
    expect(res.status).toBe(201);
    return { id: res.data.id, scheduleId: res.data.sch[0].id };
  }

  function deleteAccount(
    user: TestUser,
    accountId: string,
    replacementAccountId?: string,
    inBudget = budgetId,
  ) {
    const query = replacementAccountId
      ? `?replacementAccountId=${replacementAccountId}`
      : '';
    return call<ErrorBody>(
      user,
      'DELETE',
      `/api/budgets/${inBudget}/accounts/${accountId}${query}`,
    );
  }

  /** Upper-case a uuid, failing loudly if that would not change it. */
  function upper(id: string): string {
    const shouted = id.toUpperCase();
    expect(shouted).not.toBe(id);
    return shouted;
  }

  async function accountExists(accountId: string): Promise<boolean> {
    const rows =
      await sql`SELECT 1 FROM accounts WHERE id = ${accountId}::uuid`;
    return rows.length === 1;
  }

  async function flowAccounts(
    flowId: string,
  ): Promise<{ account: string; transfer: string | null } | null> {
    const [row] = await sql<
      [{ account_id: string; transfer_to_account_id: string | null }?]
    >`
      SELECT account_id, transfer_to_account_id
      FROM flows WHERE id = ${flowId}::uuid
    `;
    return row
      ? { account: row.account_id, transfer: row.transfer_to_account_id }
      : null;
  }

  async function flowCountInBudget(): Promise<number> {
    const [row] = await sql<[{ n: number }]>`
      SELECT COUNT(*)::int AS n FROM flows WHERE budget_id = ${budgetId}::uuid
    `;
    return row.n;
  }

  beforeAll(async () => {
    const stamp = Date.now();
    [owner, editor, viewer, outsider] = await Promise.all(
      ['owner', 'editor', 'viewer', 'outsider'].map((role) =>
        createTestUser({
          email: `acct-delete-${role}-${stamp}@test.com`,
          displayName: `Account delete ${role}`,
        }),
      ),
    );
    budgetId = await createBudget(owner, `Account Delete ${stamp}`);
    // The Postgres user row exists once the owner's first request has run,
    // so premium (needed to share) is granted after it.
    ownerPgId = (await db.getUserRowByEmail(owner.email))!.id;
    await db.grantPremiumByFirebaseUid(owner.uid);
    secondBudgetId = await createBudget(owner, `Account Delete B ${stamp}`);
    outsiderBudgetId = await createBudget(outsider, `Outsider ${stamp}`);

    const expense = await call<{ id: string }>(
      owner,
      'POST',
      `/api/budgets/${budgetId}/categories`,
      { nm: 'Groceries', typ: 'E' },
    );
    expect(expense.status).toBe(201);
    expenseCategoryId = expense.data.id;
    const transfer = await call<{ id: string }>(
      owner,
      'POST',
      `/api/budgets/${budgetId}/categories`,
      { nm: 'Transfers', typ: 'T' },
    );
    expect(transfer.status).toBe(201);
    transferCategoryId = transfer.data.id;

    for (const [user, permission] of [
      [editor, 'edit'],
      [viewer, 'view'],
    ] as const) {
      const share = await call(
        owner,
        'POST',
        `/api/budgets/${budgetId}/share`,
        { email: user.email, permission },
      );
      expect(share.status).toBe(201);
      expect(await acceptBudgetInvite(user, budgetId)).toBe(true);
    }
  });

  afterAll(async () => {
    if (plaidItemId) {
      await sql`DELETE FROM plaid_accounts WHERE plaid_item_id = ${plaidItemId}::uuid`;
      await sql`DELETE FROM plaid_items WHERE id = ${plaidItemId}::uuid`;
    }
    for (const budget of budgetsToDelete) {
      await apiRequest({
        method: 'DELETE',
        path: `/api/budgets/${budget.id}`,
        user: budget.user(),
      });
    }
    await cleanupTestUsers([owner, editor, viewer, outsider]);
  });

  describe('refusals leave the account and every flow in place', () => {
    let target: string;
    let flow: { id: string; scheduleId: string };

    beforeAll(async () => {
      target = await createAccount(owner, budgetId, 'Old Checking');
      flow = await createFlow(target, 'Weekly shop');
    });

    async function expectUntouched() {
      expect(await accountExists(target)).toBe(true);
      expect((await flowAccounts(flow.id))?.account).toBe(target);
      const schedules = await sql`
        SELECT 1 FROM schedules WHERE id = ${flow.scheduleId}::uuid
      `;
      expect(schedules).toHaveLength(1);
    }

    it('the account as its own replacement: 400, the flows are not cascaded away', async () => {
      const res = await deleteAccount(owner, target, target);
      expect(res.status).toBe(400);
      expect(res.data.code).toBe('INVALID_REPLACEMENT_ACCOUNT');
      await expectUntouched();
    });

    it('the account as its own replacement in a different letter case: still 400', async () => {
      const res = await deleteAccount(owner, target, upper(target));
      expect(res.status).toBe(400);
      expect(res.data.code).toBe('INVALID_REPLACEMENT_ACCOUNT');
      await expectUntouched();
    });

    it('a replacement in another budget the caller owns: 400, flows stay on the account', async () => {
      const elsewhere = await createAccount(owner, secondBudgetId, 'Savings');
      const res = await deleteAccount(owner, target, elsewhere);
      expect(res.status).toBe(400);
      expect(res.data.code).toBe('INVALID_REPLACEMENT_ACCOUNT');
      await expectUntouched();
    });

    it('a budget the caller cannot see, or a random id: the same 400 body', async () => {
      const hidden = await createAccount(outsider, outsiderBudgetId, 'Hidden');
      const mine = await createAccount(owner, secondBudgetId, 'Savings 2');
      const hiddenRes = await deleteAccount(owner, target, hidden);
      const randomRes = await deleteAccount(owner, target, randomUUID());
      const mineRes = await deleteAccount(owner, target, mine);
      expect(hiddenRes.status).toBe(400);
      expect(randomRes.status).toBe(400);
      // Identical bodies: the answer never says whether the id exists.
      expect(hiddenRes.data).toEqual(mineRes.data);
      expect(randomRes.data).toEqual(mineRes.data);
      await expectUntouched();
    });

    it('a replacement id that is not a UUID: 400 before anything runs', async () => {
      const res = await call<ErrorBody>(
        owner,
        'DELETE',
        `/api/budgets/${budgetId}/accounts/${target}?replacementAccountId=nope`,
      );
      expect(res.status).toBe(400);
      expect(res.data.error).toBe('Invalid input');
      await expectUntouched();
    });

    it('a viewer: 403', async () => {
      const replacement = await createAccount(owner, budgetId, 'Viewer Dest');
      const res = await deleteAccount(viewer, target, replacement);
      expect(res.status).toBe(403);
      await expectUntouched();
    });

    it('an account outside the route budget is untouched', async () => {
      const foreign = await createAccount(owner, secondBudgetId, 'Foreign');
      const res = await deleteAccount(owner, foreign, target, budgetId);
      expect(res.status).toBe(200);
      expect(await accountExists(foreign)).toBe(true);
      await expectUntouched();
    });

    it('a bank-linked account deleted by an editor: still the owner-only 403, nothing changed', async () => {
      const linked = await createAccount(owner, budgetId, 'Linked Checking');
      const linkedFlow = await createFlow(linked, 'Card payment');
      const replacement = await createAccount(owner, budgetId, 'Linked Dest');
      const [item] = await sql<[{ id: string }]>`
        INSERT INTO plaid_items (user_id, access_token, item_id, institution_id, institution_name, status)
        VALUES (${ownerPgId}::uuid, 'encrypted-fake-token', ${`d128-${randomUUID()}`}, 'ins_test', 'Test Bank', 'active')
        RETURNING id
      `;
      plaidItemId = item.id;
      const [plaidAccount] = await sql<[{ id: string }]>`
        INSERT INTO plaid_accounts (plaid_item_id, account_id, name, official_name, type, subtype, mask)
        VALUES (${item.id}::uuid, ${`d128-${randomUUID()}`}, 'Linked Checking', 'CHECKING', 'depository', 'checking', '4321')
        RETURNING id
      `;
      await sql`UPDATE accounts SET plaid_account_id = ${plaidAccount.id}::uuid WHERE id = ${linked}::uuid`;

      const res = await deleteAccount(editor, linked, replacement);
      expect(res.status).toBe(403);
      expect(res.data.code).toBe('OWNER_REQUIRED_FOR_LINKED_ACCOUNT');
      expect(await accountExists(linked)).toBe(true);
      expect((await flowAccounts(linkedFlow.id))?.account).toBe(linked);
    });
  });

  describe('deletes that succeed', () => {
    it('a valid replacement moves flows and transfer targets and keeps everything attached to them', async () => {
      const from = await createAccount(editor, budgetId, 'Closing Account');
      const to = await createAccount(owner, budgetId, 'New Account');
      const other = await createAccount(owner, budgetId, 'Brokerage');
      const flow = await createFlow(from, 'Rent');
      const incoming = await createFlow(other, 'Top up', from);

      await sql`
        INSERT INTO flow_event_changes (budget_id, flow_id, schedule_id, position, amount, status)
        VALUES (${budgetId}::uuid, ${flow.id}::uuid, ${flow.scheduleId}::uuid, 1, 5000, 'P')
      `;
      await sql`
        INSERT INTO transactions (budget_id, flow_id, schedule_id, position, amount, date, description, hash, source)
        VALUES (${budgetId}::uuid, ${flow.id}::uuid, ${flow.scheduleId}::uuid, 1, -4500, '2026-10-01', 'Landlord', ${`d128${flow.id.slice(-8)}`}, 'bank-reconciled')
      `;
      const [history] = await sql<[{ id: string }]>`
        INSERT INTO history (budget_id, flow_id, position, status, due_date, name, amount, account_id, category_id)
        VALUES (${budgetId}::uuid, ${flow.id}::uuid, 1, 'R', '2026-09-01', 'Rent', 4500, ${from}::uuid, ${expenseCategoryId}::uuid)
        RETURNING id
      `;
      const before = await flowCountInBudget();

      // An editor may delete an unlinked account with a replacement.
      const res = await deleteAccount(editor, from, to);
      expect(res.status).toBe(200);

      expect(await accountExists(from)).toBe(false);
      expect(await flowCountInBudget()).toBe(before);
      expect(await flowAccounts(flow.id)).toEqual({
        account: to,
        transfer: null,
      });
      expect(await flowAccounts(incoming.id)).toEqual({
        account: other,
        transfer: to,
      });
      const [kept] = await sql<
        [{ schedules: number; changes: number; txs: number; history: number }]
      >`
        SELECT
          (SELECT COUNT(*)::int FROM schedules WHERE flow_id = ${flow.id}::uuid) AS schedules,
          (SELECT COUNT(*)::int FROM flow_event_changes WHERE flow_id = ${flow.id}::uuid) AS changes,
          (SELECT COUNT(*)::int FROM transactions WHERE flow_id = ${flow.id}::uuid) AS txs,
          (SELECT COUNT(*)::int FROM history WHERE id = ${history.id}::uuid AND flow_id = ${flow.id}::uuid) AS history
      `;
      expect(kept).toEqual({ schedules: 1, changes: 1, txs: 1, history: 1 });
    });

    it("no replacement keeps today's behavior: the flows are deleted with the account", async () => {
      const doomed = await createAccount(owner, budgetId, 'Doomed');
      const flow = await createFlow(doomed, 'Old subscription');
      const res = await deleteAccount(owner, doomed);
      expect(res.status).toBe(200);
      expect(await accountExists(doomed)).toBe(false);
      expect(await flowAccounts(flow.id)).toBeNull();
    });

    it('a missing target stays an idempotent 200', async () => {
      const res = await deleteAccount(owner, randomUUID());
      expect(res.status).toBe(200);
    });

    // Postgres returns uuids lower-case; an upper-case id in the URL is the
    // same id and must not read as "missing" (a 200 that deleted nothing).
    it('an upper-case target id deletes the account', async () => {
      const shouted = await createAccount(owner, budgetId, 'Shouted');
      const res = await deleteAccount(owner, upper(shouted));
      expect(res.status).toBe(200);
      expect(await accountExists(shouted)).toBe(false);
    });

    it('an upper-case valid replacement moves the flows', async () => {
      const from = await createAccount(owner, budgetId, 'Case From');
      const to = await createAccount(owner, budgetId, 'Case To');
      const flow = await createFlow(from, 'Case flow');
      const before = await flowCountInBudget();

      const res = await deleteAccount(owner, upper(from), upper(to));
      expect(res.status).toBe(200);
      expect(await accountExists(from)).toBe(false);
      expect(await flowCountInBudget()).toBe(before);
      expect((await flowAccounts(flow.id))?.account).toBe(to);
    });
  });

  describe('concurrency', () => {
    /**
     * Proves the outcome of two opposite deletes racing (A into B, B into A):
     * one 200 and one 400, with every flow kept on the surviving account. The
     * original D-128 code answered this race with a 500 and would fail here.
     * It does NOT prove the lock ordering itself; a lucky interleaving could
     * pass without it. The single id-ordered lock statement is pinned by the
     * unit test "locks the target and the replacement in one id-ordered
     * statement ..." in src/repositories/__tests__/account-delete-replacement.test.ts.
     */
    it('two opposite deletes (A into B, B into A) leave exactly one success', async () => {
      const a = await createAccount(owner, budgetId, 'Race A');
      const b = await createAccount(owner, budgetId, 'Race B');
      const fa = await createFlow(a, 'Race flow A');
      const fb = await createFlow(b, 'Race flow B');
      const before = await flowCountInBudget();

      const [first, second] = await Promise.all([
        deleteAccount(owner, a, b),
        deleteAccount(owner, b, a),
      ]);
      expect([first.status, second.status].sort()).toEqual([200, 400]);
      expect(await flowCountInBudget()).toBe(before);

      const survivor = first.status === 200 ? b : a;
      expect(await accountExists(survivor)).toBe(true);
      expect(await accountExists(survivor === a ? b : a)).toBe(false);
      expect((await flowAccounts(fa.id))?.account).toBe(survivor);
      expect((await flowAccounts(fb.id))?.account).toBe(survivor);
    });
  });
});
