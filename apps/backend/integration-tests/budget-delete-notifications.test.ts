/**
 * Bug batch R010 (D-121): deleting a budget deletes its notifications.
 *
 * Notifications name their budget inside JSON `data`, so nothing cascaded and
 * every member kept invitations, access changes and bill reminders about a
 * budget that no longer existed. Migration 155 adds a BEFORE DELETE trigger on
 * budgets. Against the real server and database this pins locked decision L4
 * and requirement R010:
 *
 * - an owner's delete removes every notification about the budget, for every
 *   user (owner, editor, a never-accepted invitee), and keeps other budgets',
 *   system and bank rows;
 * - bill digests lose only the deleted budget's bills: below the 50-bill cap
 *   the total is recomputed and an emptied digest is deleted; at the cap the
 *   removed amounts are subtracted and the digest stays;
 * - an editor's delete (403), a refused delete (two owners) and a transaction
 *   that deletes and then fails change nothing; revoking access is not a
 *   deletion (the rows stay and access_revoked arrives);
 * - account deletion and removing the last owner's access reach the same
 *   trigger;
 * - each affected user gets one "refetch" event after commit and none on
 *   rollback;
 * - two budgets deleted at once cannot resurrect each other's digest bills.
 */

import {
  describe,
  it,
  expect,
  beforeAll,
  beforeEach,
  afterAll,
  afterEach,
  spyOn,
} from 'bun:test';
import { randomUUID } from 'crypto';
import postgres from 'postgres';
import { sql } from '../src/db/config';
import { redisService } from '../src/services/redis';
import { createBudgetRepository } from '../src/repositories/budget.repository';
import {
  createTestUser,
  cleanupTestUsers,
  type TestUser,
} from './utils/test-auth';
import { apiRequest, acceptBudgetInvite, db } from './utils/test-helpers';

interface NotificationRow {
  id: string;
  user_id: string;
  type: string;
  data: Record<string, unknown>;
}

interface Bill {
  budgetId: string;
  budgetName: string;
  itemId: string;
  itemName: string;
  amount: number;
  dueDate: string;
}

describe('budget deletion removes its notifications (R010)', () => {
  let owner: TestUser; // U1: owns A and B
  let editor: TestUser; // U2: editor of A and B
  let invitee: TestUser; // U3: invited to A, never accepted
  let ownerPg: string;
  let editorPg: string;
  let inviteePg: string;
  const createdBudgets: string[] = [];

  // Per-test fixture
  let budgetA: string;
  let budgetB: string;
  const ids: Record<string, string> = {};

  function call<T>(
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
    createdBudgets.push(res.data.id);
    return res.data.id;
  }

  async function share(
    from: TestUser,
    budgetId: string,
    to: TestUser,
    permission: 'edit' | 'view',
  ) {
    const res = await call(from, 'POST', `/api/budgets/${budgetId}/share`, {
      email: to.email,
      permission,
    });
    expect(res.status).toBe(201);
  }

  async function seed(
    userId: string,
    type: string,
    data: Record<string, unknown>,
  ): Promise<string> {
    const [row] = await sql<[{ id: string }]>`
      INSERT INTO notifications (user_id, type, data)
      VALUES (${userId}::uuid, ${type}, ${sql.json(data as never)})
      RETURNING id
    `;
    return row.id;
  }

  function bill(budgetId: string, amount: number, n: number): Bill {
    return {
      budgetId,
      budgetName: budgetId === budgetA ? 'Road Trip' : 'Household',
      itemId: randomUUID(),
      itemName: `Bill ${n}`,
      amount,
      dueDate: '2026-10-01',
    };
  }

  function digest(digestDate: string, bills: Bill[], totalAmount: number) {
    return { digestDate, leadDays: 1, totalAmount, bills };
  }

  async function rowsFor(...userIds: string[]): Promise<NotificationRow[]> {
    return sql<NotificationRow[]>`
      SELECT id, user_id, type, data FROM notifications
      WHERE user_id = ANY(${userIds}::uuid[])
      ORDER BY id
    `;
  }

  async function row(id: string): Promise<NotificationRow | undefined> {
    const [found] = await sql<NotificationRow[]>`
      SELECT id, user_id, type, data FROM notifications WHERE id = ${id}::uuid
    `;
    return found;
  }

  /** Rows (for any of our users) that still name budget A. */
  async function rowsAboutA(): Promise<NotificationRow[]> {
    return sql<NotificationRow[]>`
      SELECT id, user_id, type, data FROM notifications
      WHERE user_id = ANY(${[ownerPg, editorPg, inviteePg]}::uuid[])
        AND fn_notification_references_budget(type, data, ${budgetA}::uuid)
    `;
  }

  async function budgetExists(budgetId: string): Promise<boolean> {
    const rows = await sql`SELECT 1 FROM budgets WHERE id = ${budgetId}::uuid`;
    return rows.length === 1;
  }

  beforeAll(async () => {
    const stamp = Date.now();
    [owner, editor, invitee] = await Promise.all(
      ['owner', 'editor', 'invitee'].map((role) =>
        createTestUser({
          email: `r010-${role}-${stamp}@test.com`,
          displayName: `R010 ${role}`,
        }),
      ),
    );
    // A first request creates each Postgres user row (sharing by email
    // resolves the recipient through it).
    for (const user of [owner, editor, invitee]) {
      expect((await call(user, 'GET', '/api/budgets')).status).toBe(200);
    }
    ownerPg = (await db.getUserRowByEmail(owner.email))!.id;
    editorPg = (await db.getUserRowByEmail(editor.email))!.id;
    inviteePg = (await db.getUserRowByEmail(invitee.email))!.id;
    await db.grantPremiumByFirebaseUid(owner.uid);
  });

  beforeEach(async () => {
    // Test hygiene only: every test creates two budgets, so the owner's
    // monthly creation count is reset rather than exhausted.
    await sql`DELETE FROM budget_creation_log WHERE user_id = ${ownerPg}::uuid`;
    await sql`
      DELETE FROM notifications
      WHERE user_id = ANY(${[ownerPg, editorPg, inviteePg]}::uuid[])
    `;

    budgetA = await createBudget(owner, 'Road Trip');
    budgetB = await createBudget(owner, 'Household');
    await share(owner, budgetA, editor, 'edit');
    expect(await acceptBudgetInvite(editor, budgetA)).toBe(true);
    await share(owner, budgetB, editor, 'edit');
    expect(await acceptBudgetInvite(editor, budgetB)).toBe(true);
    // The invitee's budget_invite row for A is created by the real share.
    await share(owner, budgetA, invitee, 'view');

    const [invite] = await sql<[{ id: string }]>`
      SELECT id FROM notifications
      WHERE user_id = ${inviteePg}::uuid AND type = 'budget_invite'
        AND data->>'budgetId' = ${budgetA}
    `;
    expect(invite).toBeDefined();
    ids.inviteeInviteA = invite.id;

    ids.ownerPriceLowA = await seed(ownerPg, 'receipt_price_low', {
      budgetId: budgetA,
      product: 'milk',
      productName: 'Milk',
      priceCents: 299,
      currency: 'USD',
    });
    ids.ownerRecapB = await seed(ownerPg, 'receipt_recap_annual', {
      budgetId: budgetB,
      year: '2026',
    });
    ids.ownerUserLeftA = await seed(ownerPg, 'user_left', {
      budgetId: budgetA,
      budgetName: 'Road Trip',
      leftByUserId: editorPg,
      leftByUsername: 'someone',
    });
    ids.ownerSystem = await seed(ownerPg, 'system', {
      title: 'Welcome',
      message: 'Hello',
    });
    ids.ownerOnlyADigest = await seed(
      ownerPg,
      'bill_due_digest',
      digest('2026-10-01', [bill(budgetA, 700, 1)], 700),
    );

    ids.editorAccessChangedA = await seed(editorPg, 'access_changed', {
      budgetId: budgetA,
      budgetName: 'Road Trip',
      newPermission: 'edit',
      changedByUsername: 'owner',
    });
    ids.editorUpdatedB = await seed(editorPg, 'budget_updated', {
      budgetId: budgetB,
      budgetName: 'Household',
    });
    ids.editorSystem = await seed(editorPg, 'system', {
      title: 'Maintenance',
      message: 'Tonight',
    });
    ids.editorPlaid = await seed(editorPg, 'plaid_reauth_required', {
      itemId: randomUUID(),
      institutionName: 'Test Bank',
      reason: 'login_required',
    });
    ids.editorDeletionNotice = await seed(editorPg, 'budget_deleted', {
      budgetName: 'Older budget',
      deletedByUsername: 'someone',
    });
    // Below the cap: A 1500, B 2500, B 1000.
    ids.editorMixedDigest = await seed(
      editorPg,
      'bill_due_digest',
      digest(
        '2026-10-02',
        [
          bill(budgetA, 1500, 1),
          bill(budgetB, 2500, 2),
          bill(budgetB, 1000, 3),
        ],
        5000,
      ),
    );
    // At the cap: 20 A bills of 100 and 30 B bills of 200 listed, 5000 more
    // counted in the total than the list could hold.
    ids.editorCappedDigest = await seed(
      editorPg,
      'bill_due_digest',
      digest(
        '2026-10-03',
        [
          ...Array.from({ length: 20 }, (_, i) => bill(budgetA, 100, i)),
          ...Array.from({ length: 30 }, (_, i) => bill(budgetB, 200, 20 + i)),
        ],
        20 * 100 + 30 * 200 + 5000,
      ),
    );
  });

  afterEach(async () => {
    // Direct deletes run the same trigger; budgets already gone are no-ops.
    await sql`DELETE FROM budgets WHERE id = ANY(${createdBudgets}::uuid[])`;
    createdBudgets.length = 0;
  });

  afterAll(async () => {
    await sql`
      DELETE FROM notifications
      WHERE user_id = ANY(${[ownerPg, editorPg, inviteePg]}::uuid[])
    `;
    await cleanupTestUsers([owner, editor, invitee]);
  });

  it('an owner delete removes every A notification for every user and keeps the rest', async () => {
    const res = await call(owner, 'DELETE', `/api/budgets/${budgetA}`);
    expect(res.status).toBe(200);
    expect(await budgetExists(budgetA)).toBe(false);

    expect(await rowsAboutA()).toEqual([]);
    for (const gone of [
      ids.inviteeInviteA,
      ids.ownerPriceLowA,
      ids.ownerUserLeftA,
      ids.editorAccessChangedA,
      ids.ownerOnlyADigest, // below the cap and left with no bills
    ]) {
      expect(await row(gone)).toBeUndefined();
    }
    for (const kept of [
      ids.ownerRecapB,
      ids.ownerSystem,
      ids.editorUpdatedB,
      ids.editorSystem,
      ids.editorPlaid,
      ids.editorDeletionNotice,
    ]) {
      expect(await row(kept)).toBeDefined();
    }
    // The editor's accepted invite for B (created by the real share) stays.
    const [inviteB] = await sql`
      SELECT 1 FROM notifications
      WHERE user_id = ${editorPg}::uuid AND type = 'budget_invite'
        AND data->>'budgetId' = ${budgetB}
    `;
    expect(inviteB).toBeDefined();
  });

  it('prunes a mixed digest below the cap and recomputes its total from the remaining bills', async () => {
    const res = await call(owner, 'DELETE', `/api/budgets/${budgetA}`);
    expect(res.status).toBe(200);

    const pruned = (await row(ids.editorMixedDigest))!;
    const bills = pruned.data.bills as Bill[];
    expect(bills.map((b) => [b.budgetId, b.amount])).toEqual([
      [budgetB, 2500],
      [budgetB, 1000],
    ]);
    expect(pruned.data.totalAmount).toBe(3500);
    expect(pruned.data.digestDate).toBe('2026-10-02');
    expect(pruned.data.leadDays).toBe(1);
  });

  it('keeps a digest at the cap, subtracting the removed amounts from its total', async () => {
    const res = await call(owner, 'DELETE', `/api/budgets/${budgetA}`);
    expect(res.status).toBe(200);

    const capped = (await row(ids.editorCappedDigest))!;
    const bills = capped.data.bills as Bill[];
    expect(bills).toHaveLength(30);
    expect(bills.every((b) => b.budgetId === budgetB)).toBe(true);
    // 13000 counted, 20 x 100 listed for A removed: the unlisted 5000 stays.
    expect(capped.data.totalAmount).toBe(11000);
  });

  it('keeps an at-cap digest whose listed bills were all the deleted budget, clamping at 0', async () => {
    const onlyA = await seed(
      editorPg,
      'bill_due_digest',
      digest(
        '2026-10-04',
        Array.from({ length: 50 }, (_, i) => bill(budgetA, 100, i)),
        4000, // less than the 5000 listed: never below 0
      ),
    );

    expect(
      (await call(owner, 'DELETE', `/api/budgets/${budgetA}`)).status,
    ).toBe(200);

    const kept = (await row(onlyA))!;
    expect(kept.data.bills).toEqual([]);
    expect(kept.data.totalAmount).toBe(0);
  });

  it('a digest already pruned at the cap keeps counting its unlisted bills when another budget is deleted', async () => {
    expect(
      (await call(owner, 'DELETE', `/api/budgets/${budgetA}`)).status,
    ).toBe(200);
    // Now 30 listed (under the cap), but the total still counts 5000 of
    // bills the list never held, so deleting B must subtract, not recompute.
    expect(
      (await call(owner, 'DELETE', `/api/budgets/${budgetB}`)).status,
    ).toBe(200);

    const capped = (await row(ids.editorCappedDigest))!;
    expect(capped.data.bills).toEqual([]);
    expect(capped.data.totalAmount).toBe(5000);
  });

  it('an editor cannot delete the budget: 403 and nothing changes', async () => {
    const before = await rowsFor(ownerPg, editorPg, inviteePg);

    const res = await call(editor, 'DELETE', `/api/budgets/${budgetA}`);
    expect(res.status).toBe(403);

    expect(await budgetExists(budgetA)).toBe(true);
    expect(await rowsFor(ownerPg, editorPg, inviteePg)).toEqual(before);
  });

  it('a budget with two owners refuses deletion and nothing changes', async () => {
    await sql`
      UPDATE budget_access SET permission = 'owner'
      WHERE budget_id = ${budgetA}::uuid
        AND shared_with_user_id = ${editorPg}::uuid
    `;
    const before = await rowsFor(ownerPg, editorPg, inviteePg);

    const res = await call(owner, 'DELETE', `/api/budgets/${budgetA}`);
    expect(res.status).toBe(500);
    expect(JSON.stringify(res.data)).toContain('multiple owners');

    expect(await budgetExists(budgetA)).toBe(true);
    expect(await rowsFor(ownerPg, editorPg, inviteePg)).toEqual(before);
  });

  it('revoking access is not a deletion: the rows stay and access_revoked arrives', async () => {
    const before = await rowsFor(editorPg);

    const res = await call(
      owner,
      'DELETE',
      `/api/budgets/${budgetA}/share/${editorPg}`,
    );
    expect(res.status).toBe(200);
    expect(await budgetExists(budgetA)).toBe(true);

    const after = await rowsFor(editorPg);
    for (const kept of before) {
      expect(after.find((r) => r.id === kept.id)).toEqual(kept);
    }
    const revoked = after.filter((r) => r.type === 'access_revoked');
    expect(revoked).toHaveLength(1);
    expect(revoked[0].data.budgetId).toBe(budgetA);
  });

  it('a transaction that deletes the budget and then fails keeps every notification', async () => {
    const before = await rowsFor(ownerPg, editorPg, inviteePg);

    await expect(
      sql.begin(async (tx) => {
        await tx`SELECT fn_delete_budget(${ownerPg}::uuid, ${budgetA}::uuid)`;
        // The delete (and the trigger) did run inside this transaction...
        const [gone] = await tx`
          SELECT COUNT(*)::int AS n FROM notifications
          WHERE fn_notification_references_budget(type, data, ${budgetA}::uuid)
        `;
        expect(gone.n).toBe(0);
        throw new Error('fail after delete');
      }),
    ).rejects.toThrow('fail after delete');

    // ...and rolled back with it.
    expect(await budgetExists(budgetA)).toBe(true);
    expect(await rowsFor(ownerPg, editorPg, inviteePg)).toEqual(before);
  });

  it('the repository publishes one refetch event per affected user after commit, and none on rollback', async () => {
    const publish = spyOn(redisService, 'publish').mockResolvedValue(
      undefined as never,
    );
    try {
      const notificationEvents = () =>
        publish.mock.calls
          .map(([, event]) => event as { eventType?: string; userId?: string })
          .filter((event) => event.eventType === 'notification');

      // Rollback: without a Firebase UID the delete throws after
      // fn_delete_budget, inside the transaction.
      await expect(
        createBudgetRepository({}).delete(ownerPg, budgetA),
      ).rejects.toThrow('Missing firebaseUid');
      expect(notificationEvents()).toEqual([]);
      expect(await budgetExists(budgetA)).toBe(true);
      expect((await rowsAboutA()).length).toBeGreaterThan(0);

      await createBudgetRepository({ firebaseUid: owner.uid }).delete(
        ownerPg,
        budgetA,
      );

      const events = notificationEvents() as Array<{
        userId: string;
        operation: string;
        data: unknown;
        budgetId?: string;
      }>;
      expect(events.map((e) => e.userId).sort()).toEqual(
        [owner.uid, editor.uid, invitee.uid].sort(),
      );
      for (const event of events) {
        expect(event.operation).toBe('deleted');
        expect(event.data).toEqual({
          reason: 'budget-deleted',
          budgetId: budgetA,
        });
        expect(event.budgetId).toBeUndefined();
      }
    } finally {
      publish.mockRestore();
    }
  });

  it('removing the last owner directly deletes the budget and its notifications', async () => {
    await sql`
      DELETE FROM budget_access
      WHERE budget_id = ${budgetA}::uuid
        AND shared_with_user_id = ${ownerPg}::uuid
    `;

    expect(await budgetExists(budgetA)).toBe(false);
    expect(await rowsAboutA()).toEqual([]);
    expect(await row(ids.editorSystem)).toBeDefined();
    expect(
      ((await row(ids.editorMixedDigest))!.data.bills as Bill[]).length,
    ).toBe(2);
  });

  it("two budgets deleted at once cannot put each other's bills back in a shared digest", async () => {
    // Transaction 1 deletes A and holds the digest row it rewrote. The
    // request deleting B then has to wait for that row, and must prune from
    // the committed version, not from the copy it could read before.
    const solo = postgres(process.env.DATABASE_URL!, { max: 1 });
    let settled = false;
    let deleteB: Promise<{ status: number }> | undefined;
    try {
      await solo.begin(async (tx) => {
        await tx`SELECT fn_delete_budget(${ownerPg}::uuid, ${budgetA}::uuid)`;
        deleteB = call(owner, 'DELETE', `/api/budgets/${budgetB}`).then(
          (res) => {
            settled = true;
            return res;
          },
        );
        await new Promise((resolve) => setTimeout(resolve, 750));
        expect(settled).toBe(false);
      });
    } finally {
      await solo.end();
    }
    expect((await deleteB!).status).toBe(200);

    // Both budgets' bills are gone: the mixed digest listed only A and B
    // (below the cap), so it is deleted; the capped one keeps no bills.
    expect(await row(ids.editorMixedDigest)).toBeUndefined();
    const capped = (await row(ids.editorCappedDigest))!;
    expect(capped.data.bills).toEqual([]);
    expect(capped.data.totalAmount).toBe(5000);
  });

  describe('account deletion', () => {
    let soleOwner: TestUser;
    let soleOwnerPg: string;
    let budgetD: string;

    beforeAll(async () => {
      soleOwner = await createTestUser({
        email: `r010-sole-owner-${Date.now()}@test.com`,
        displayName: 'R010 sole owner',
      });
      expect((await call(soleOwner, 'GET', '/api/budgets')).status).toBe(200);
      soleOwnerPg = (await db.getUserRowByEmail(soleOwner.email))!.id;
      await db.grantPremiumByFirebaseUid(soleOwner.uid);
    });

    afterAll(async () => {
      await cleanupTestUsers([soleOwner]);
    });

    it("deleting the only owner's account removes that budget's notifications for the editor and the invitee", async () => {
      const res = await call<{ id: string }>(
        soleOwner,
        'POST',
        '/api/budgets',
        {
          nm: 'Cabin',
        },
      );
      expect(res.status).toBe(201);
      budgetD = res.data.id;
      await share(soleOwner, budgetD, editor, 'edit');
      expect(await acceptBudgetInvite(editor, budgetD)).toBe(true);
      await share(soleOwner, budgetD, invitee, 'view');
      const dDigest = await seed(
        editorPg,
        'bill_due_digest',
        digest(
          '2026-10-05',
          [bill(budgetB, 900, 1), bill(budgetD, 400, 2)],
          1300,
        ),
      );

      const deleted = await call(soleOwner, 'DELETE', '/api/users/account');
      expect(deleted.status).toBe(200);
      expect(await budgetExists(budgetD)).toBe(false);
      expect(
        await sql`SELECT 1 FROM users WHERE id = ${soleOwnerPg}::uuid`,
      ).toHaveLength(0);

      const aboutD = await sql<Array<{ id: string }>>`
        SELECT id FROM notifications
        WHERE user_id = ANY(${[editorPg, inviteePg]}::uuid[])
          AND fn_notification_references_budget(type, data, ${budgetD}::uuid)
      `;
      expect(aboutD.map((r) => r.id)).toEqual([]);
      // The editor's unrelated rows survive, and the shared digest keeps B.
      for (const kept of [
        ids.editorSystem,
        ids.editorPlaid,
        ids.editorUpdatedB,
      ]) {
        expect(await row(kept)).toBeDefined();
      }
      const pruned = (await row(dDigest))!;
      expect((pruned.data.bills as Bill[]).map((b) => b.budgetId)).toEqual([
        budgetB,
      ]);
      expect(pruned.data.totalAmount).toBe(900);
      // Budget A (not the deleted user's) is untouched.
      expect((await rowsAboutA()).length).toBeGreaterThan(0);
    });
  });
});
