/**
 * Bug batch R013: deleting a category requires a valid replacement, and never
 * deletes a flow.
 *
 * Before this fix a delete without a replacement deleted every flow filed
 * under the category (with their schedules and transactions), and any
 * replacement id the client sent was trusted, including one from another
 * budget. Against the real server and database this locks locked decision L3:
 *
 * - flows and no replacement: 409, nothing changes;
 * - a replacement that is the category itself, its child, in another budget
 *   (even one the caller owns), in a budget the caller cannot see, or of a
 *   different type: the same 400, nothing changes;
 * - a category with subcategories: 409; viewers: 403; a missing target: 200;
 * - ids match case-insensitively: an upper-case target or replacement is the
 *   same id, and an upper-case self-replacement is still refused;
 * - a valid replacement moves the flows and keeps their ids, schedules,
 *   transactions, event changes and receipt rules;
 * - concurrency: a flow inserted into the category by an uncommitted
 *   transaction is seen (the delete waits, then refuses), two opposite
 *   deletes (X into R and R into X) leave exactly one success, and a failure
 *   after the reassignment rolls every flow back into the category.
 */

import { describe, it, expect, beforeAll, afterAll } from 'bun:test';
import { randomUUID } from 'crypto';
import postgres from 'postgres';
import { sql } from '../src/db/config';
import { createCategoryRepository } from '../src/repositories/category.repository';
import {
  createTestUser,
  cleanupTestUsers,
  type TestUser,
} from './utils/test-auth';
import { apiRequest, acceptBudgetInvite, db } from './utils/test-helpers';

type ErrorBody = { error: string; code?: string; flowCount?: number };

describe('category delete requires a valid replacement (R013)', () => {
  let owner: TestUser;
  let viewer: TestUser;
  let outsider: TestUser;
  let ownerPgId: string;
  let budgetId: string;
  let secondBudgetId: string;
  let outsiderBudgetId: string;
  let accountId: string;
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

  async function createCategory(
    user: TestUser,
    inBudget: string,
    nm: string,
    typ: 'E' | 'I' | 'T' = 'E',
    par?: string,
  ): Promise<string> {
    const res = await call<{ id: string }>(
      user,
      'POST',
      `/api/budgets/${inBudget}/categories`,
      { nm, typ, ...(par ? { par } : {}) },
    );
    expect(res.status).toBe(201);
    return res.data.id;
  }

  async function createFlow(
    categoryId: string,
    nm: string,
  ): Promise<{ id: string; scheduleId: string }> {
    const res = await call<{ id: string; sch: Array<{ id: string }> }>(
      owner,
      'POST',
      `/api/budgets/${budgetId}/flows`,
      {
        nm,
        act: accountId,
        cat: categoryId,
        sch: [{ amt: 4500, rep: false, on: '2026-10-01' }],
      },
    );
    expect(res.status).toBe(201);
    return { id: res.data.id, scheduleId: res.data.sch[0].id };
  }

  function deleteCategory(
    user: TestUser,
    categoryId: string,
    replacementCategoryId?: string,
    inBudget = budgetId,
  ) {
    const query = replacementCategoryId
      ? `?replacementCategoryId=${replacementCategoryId}`
      : '';
    return call<ErrorBody & { success?: boolean }>(
      user,
      'DELETE',
      `/api/budgets/${inBudget}/categories/${categoryId}${query}`,
    );
  }

  /** Upper-case a uuid, failing loudly if that would not change it. */
  function upper(id: string): string {
    const shouted = id.toUpperCase();
    expect(shouted).not.toBe(id);
    return shouted;
  }

  async function categoryExists(categoryId: string): Promise<boolean> {
    const rows =
      await sql`SELECT 1 FROM categories WHERE id = ${categoryId}::uuid`;
    return rows.length === 1;
  }

  async function flowCategory(flowId: string): Promise<string | null> {
    const [row] = await sql<[{ category_id: string }?]>`
      SELECT category_id FROM flows WHERE id = ${flowId}::uuid
    `;
    return row?.category_id ?? null;
  }

  async function flowCountInBudget(): Promise<number> {
    const [row] = await sql<[{ n: number }]>`
      SELECT COUNT(*)::int AS n FROM flows WHERE budget_id = ${budgetId}::uuid
    `;
    return row.n;
  }

  beforeAll(async () => {
    const stamp = Date.now();
    [owner, viewer, outsider] = await Promise.all(
      ['owner', 'viewer', 'outsider'].map((role) =>
        createTestUser({
          email: `cat-delete-${role}-${stamp}@test.com`,
          displayName: `Category delete ${role}`,
        }),
      ),
    );
    budgetId = await createBudget(owner, `Category Delete ${stamp}`);
    // The Postgres user row exists once the owner's first request has run,
    // so premium (needed to share with the viewer) is granted after it.
    ownerPgId = (await db.getUserRowByEmail(owner.email))!.id;
    await db.grantPremiumByFirebaseUid(owner.uid);
    secondBudgetId = await createBudget(owner, `Category Delete B ${stamp}`);
    outsiderBudgetId = await createBudget(outsider, `Outsider ${stamp}`);

    const account = await call<{ id: string }>(
      owner,
      'POST',
      `/api/budgets/${budgetId}/accounts`,
      { nm: 'Checking', bal: 100000, sort: 1 },
    );
    expect(account.status).toBe(201);
    accountId = account.data.id;

    const share = await call(owner, 'POST', `/api/budgets/${budgetId}/share`, {
      email: viewer.email,
      permission: 'view',
    });
    expect(share.status).toBe(201);
    expect(await acceptBudgetInvite(viewer, budgetId)).toBe(true);
  });

  afterAll(async () => {
    for (const budget of budgetsToDelete) {
      await apiRequest({
        method: 'DELETE',
        path: `/api/budgets/${budget.id}`,
        user: budget.user(),
      });
    }
    await cleanupTestUsers([owner, viewer, outsider]);
  });

  describe('refusals leave the category and every flow in place', () => {
    let target: string;
    let flow: { id: string; scheduleId: string };
    let childParent: string;
    let child: string;

    beforeAll(async () => {
      target = await createCategory(owner, budgetId, 'Groceries');
      flow = await createFlow(target, 'Weekly shop');
      childParent = await createCategory(owner, budgetId, 'Household');
      child = await createCategory(
        owner,
        budgetId,
        'Cleaning',
        'E',
        childParent,
      );
      await createFlow(childParent, 'Supplies');
    });

    async function expectUntouched() {
      expect(await categoryExists(target)).toBe(true);
      expect(await flowCategory(flow.id)).toBe(target);
      const schedules = await sql`
        SELECT 1 FROM schedules WHERE id = ${flow.scheduleId}::uuid
      `;
      expect(schedules).toHaveLength(1);
    }

    it('flows and no replacement: 409 with the flow count', async () => {
      const res = await deleteCategory(owner, target);
      expect(res.status).toBe(409);
      expect(res.data.code).toBe('CATEGORY_REPLACEMENT_REQUIRED');
      expect(res.data.flowCount).toBe(1);
      await expectUntouched();
    });

    it('the category as its own replacement: 400', async () => {
      const res = await deleteCategory(owner, target, target);
      expect(res.status).toBe(400);
      expect(res.data.code).toBe('INVALID_REPLACEMENT_CATEGORY');
      await expectUntouched();
    });

    it('the category as its own replacement in a different letter case: still 400', async () => {
      const res = await deleteCategory(owner, upper(target), target);
      expect(res.status).toBe(400);
      expect(res.data.code).toBe('INVALID_REPLACEMENT_CATEGORY');
      await expectUntouched();
    });

    it('a child of the category as the replacement: 400', async () => {
      const res = await deleteCategory(owner, childParent, child);
      expect(res.status).toBe(400);
      expect(res.data.code).toBe('INVALID_REPLACEMENT_CATEGORY');
      expect(await categoryExists(childParent)).toBe(true);
      expect(await categoryExists(child)).toBe(true);
    });

    it('a replacement in another budget the caller owns: the same 400', async () => {
      const elsewhere = await createCategory(owner, secondBudgetId, 'Food');
      const res = await deleteCategory(owner, target, elsewhere);
      expect(res.status).toBe(400);
      expect(res.data.code).toBe('INVALID_REPLACEMENT_CATEGORY');
      await expectUntouched();
    });

    it('a replacement in a budget the caller cannot see: the same 400 shape', async () => {
      const hidden = await createCategory(outsider, outsiderBudgetId, 'Food');
      const mine = await createCategory(owner, secondBudgetId, 'Food 2');
      const hiddenRes = await deleteCategory(owner, target, hidden);
      const mineRes = await deleteCategory(owner, target, mine);
      expect(hiddenRes.status).toBe(400);
      // Identical body: the answer never says whether the id exists.
      expect(hiddenRes.data).toEqual(mineRes.data);
      await expectUntouched();
    });

    it('a replacement of a different type: 400', async () => {
      const income = await createCategory(owner, budgetId, 'Salary', 'I');
      const res = await deleteCategory(owner, target, income);
      expect(res.status).toBe(400);
      expect(res.data.code).toBe('INVALID_REPLACEMENT_CATEGORY');
      await expectUntouched();
    });

    it('a viewer: 403', async () => {
      const replacement = await createCategory(owner, budgetId, 'Food 3');
      const res = await deleteCategory(viewer, target, replacement);
      expect(res.status).toBe(403);
      await expectUntouched();
    });

    it('a category with subcategories: 409, the subcategory is kept', async () => {
      const parent = await createCategory(owner, budgetId, 'Transport');
      const sub = await createCategory(owner, budgetId, 'Fuel', 'E', parent);
      const res = await deleteCategory(owner, parent);
      expect(res.status).toBe(409);
      expect(res.data.code).toBe('CATEGORY_HAS_SUBCATEGORIES');
      expect(await categoryExists(parent)).toBe(true);
      expect(await categoryExists(sub)).toBe(true);
    });

    it('a replacement id that is not a UUID: 400 before anything runs', async () => {
      const res = await call<ErrorBody>(
        owner,
        'DELETE',
        `/api/budgets/${budgetId}/categories/${target}?replacementCategoryId=nope`,
      );
      expect(res.status).toBe(400);
      expect(res.data.error).toBe('Invalid input');
      await expectUntouched();
    });
  });

  describe('deletes that succeed', () => {
    it('no flows and no replacement: 200', async () => {
      const empty = await createCategory(owner, budgetId, 'Unused');
      const res = await deleteCategory(owner, empty);
      expect(res.status).toBe(200);
      expect(await categoryExists(empty)).toBe(false);
    });

    it('a missing target stays an idempotent 200', async () => {
      const res = await deleteCategory(owner, randomUUID());
      expect(res.status).toBe(200);
    });

    // Postgres returns uuids lower-case; an upper-case id in the URL is the
    // same id and must not read as "missing" (a 200 that deleted nothing).
    it('an upper-case target id deletes the category', async () => {
      const shouted = await createCategory(owner, budgetId, 'Shouted');
      const res = await deleteCategory(owner, upper(shouted));
      expect(res.status).toBe(200);
      expect(await categoryExists(shouted)).toBe(false);
    });

    it('an upper-case valid replacement moves the flows', async () => {
      const from = await createCategory(owner, budgetId, 'Case From');
      const to = await createCategory(owner, budgetId, 'Case To');
      const flow = await createFlow(from, 'Case flow');

      const res = await deleteCategory(owner, upper(from), upper(to));
      expect(res.status).toBe(200);
      expect(await categoryExists(from)).toBe(false);
      expect(await flowCategory(flow.id)).toBe(to);
    });

    it('a valid replacement moves the flows and keeps everything attached to them', async () => {
      const from = await createCategory(owner, budgetId, 'Dining');
      const to = await createCategory(owner, budgetId, 'Eating Out');
      const flow = await createFlow(from, 'Friday dinner');

      await sql`
        INSERT INTO flow_event_changes (budget_id, flow_id, schedule_id, position, amount, status)
        VALUES (${budgetId}::uuid, ${flow.id}::uuid, ${flow.scheduleId}::uuid, 1, 5000, 'P')
      `;
      await sql`
        INSERT INTO transactions (budget_id, flow_id, schedule_id, position, amount, date, description, hash, source)
        VALUES (${budgetId}::uuid, ${flow.id}::uuid, ${flow.scheduleId}::uuid, 1, -4500, '2026-10-01', 'Bistro', ${`r013${flow.id.slice(-8)}`}, 'bank-reconciled')
      `;
      await sql`
        INSERT INTO receipt_sync_rules (budget_id, kind, rule_key, flow_id)
        VALUES (${budgetId}::uuid, 'M', ${`BISTRO-${flow.id}`}, ${flow.id}::uuid)
      `;

      const res = await deleteCategory(owner, from, to);
      expect(res.status).toBe(200);

      expect(await categoryExists(from)).toBe(false);
      expect(await flowCategory(flow.id)).toBe(to);
      const [kept] = await sql<
        [{ schedules: number; changes: number; txs: number; rules: number }]
      >`
        SELECT
          (SELECT COUNT(*)::int FROM schedules WHERE flow_id = ${flow.id}::uuid) AS schedules,
          (SELECT COUNT(*)::int FROM flow_event_changes WHERE flow_id = ${flow.id}::uuid) AS changes,
          (SELECT COUNT(*)::int FROM transactions WHERE flow_id = ${flow.id}::uuid) AS txs,
          (SELECT COUNT(*)::int FROM receipt_sync_rules WHERE flow_id = ${flow.id}::uuid) AS rules
      `;
      expect(kept).toEqual({ schedules: 1, changes: 1, txs: 1, rules: 1 });
    });
  });

  describe('concurrency', () => {
    it('sees a flow inserted by a transaction still open when the delete starts', async () => {
      const target = await createCategory(owner, budgetId, 'Pets');
      const flowId = randomUUID();
      const solo = postgres(process.env.DATABASE_URL!, { max: 1 });
      let settled = false;
      let deletion: Promise<{ status: number; data: ErrorBody }> | undefined;
      try {
        await solo.begin(async (tx) => {
          await tx`
            INSERT INTO flows (id, budget_id, account_id, category_id, name)
            VALUES (${flowId}::uuid, ${budgetId}::uuid, ${accountId}::uuid, ${target}::uuid, 'Vet')
          `;
          deletion = deleteCategory(owner, target).then((res) => {
            settled = true;
            return res;
          });
          await new Promise((resolve) => setTimeout(resolve, 750));
          // The insert's foreign key holds a lock on the category, so the
          // delete is still waiting when this transaction commits.
          expect(settled).toBe(false);
        });
      } finally {
        await solo.end();
      }
      const res = await deletion!;
      expect(res.status).toBe(409);
      expect(res.data.code).toBe('CATEGORY_REPLACEMENT_REQUIRED');
      expect(await categoryExists(target)).toBe(true);
      expect(await flowCategory(flowId)).toBe(target);
    });

    it('two opposite deletes (X into R, R into X) leave exactly one success', async () => {
      const x = await createCategory(owner, budgetId, 'Books');
      const r = await createCategory(owner, budgetId, 'Magazines');
      const fx = await createFlow(x, 'Novel');
      const fr = await createFlow(r, 'Weekly paper');
      const before = await flowCountInBudget();

      const [a, b] = await Promise.all([
        deleteCategory(owner, x, r),
        deleteCategory(owner, r, x),
      ]);
      expect([a.status, b.status].sort()).toEqual([200, 400]);
      expect(await flowCountInBudget()).toBe(before);

      const survivor = a.status === 200 ? r : x;
      expect(await categoryExists(survivor)).toBe(true);
      expect(await categoryExists(survivor === r ? x : r)).toBe(false);
      expect(await flowCategory(fx.id)).toBe(survivor);
      expect(await flowCategory(fr.id)).toBe(survivor);
    });

    it('a failure after the reassignment rolls the flows back into the category', async () => {
      const from = await createCategory(owner, budgetId, 'Gifts');
      const to = await createCategory(owner, budgetId, 'Presents');
      const flow = await createFlow(from, 'Birthday');

      // No Firebase UID: the delete moves the flows and removes the category,
      // then refuses to publish its event, which throws inside the
      // transaction after both writes.
      const repo = createCategoryRepository({});
      await expect(repo.delete(ownerPgId, budgetId, from, to)).rejects.toThrow(
        'Missing firebaseUid',
      );

      expect(await categoryExists(from)).toBe(true);
      expect(await flowCategory(flow.id)).toBe(from);
    });
  });
});
