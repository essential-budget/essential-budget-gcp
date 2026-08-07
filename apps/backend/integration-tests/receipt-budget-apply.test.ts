/**
 * Receipt budget proposal APPLY integration tests (receipt-first workflow,
 * slice 5, D10). Repo-direct against my_eb_app_test: real budgets, real
 * repositories, real transactions. Covers the slice's named matrix:
 *
 * - build: the confirmed selections become an account + expense categories +
 *   monthly flows due the 1st, with exact row shapes;
 * - idempotent re-apply: the same payload again creates NOTHING new and
 *   reports honest skips;
 * - atomicity: an induced failure (one bad revision target) rolls back the
 *   whole apply, including a category created earlier in the same call;
 * - TOCTOU: two concurrent applies of the same payload serialize on the
 *   budget lock; exactly one set of rows exists afterwards;
 * - edit permission: a 'view' member and a stranger both fail atomically
 *   (the lock embeds the permission) and write nothing;
 * - SSE emission: the per-entity events publish after commit with the
 *   caller's correlationId;
 * - version bumps: an amount revision bumps the flow's version through the
 *   canonical flow-update pipeline (concurrent editors get a clean 409)
 *   while preserving the schedule's id and timing.
 *
 *   DATABASE_URL=postgresql://localhost:5432/my_eb_app_test \
 *     bun test integration-tests/receipt-budget-apply.test.ts
 */

import { describe, test, expect, beforeAll, afterAll, spyOn } from 'bun:test';
import { sql } from '../src/db/config';
import { randomUUID } from 'crypto';
import { redisService } from '../src/services/redis';
import { applyBudgetProposal } from '../src/services/receipt-budget-apply.service';
import { ReceiptProposalApplyError } from '../src/errors/receipt.errors';
import { ApplyReceiptBudgetProposalResultSchema } from '@my-eb-app/shared/schemas/budget-tracker';

let ownerId: string;
let viewerId: string;
let strangerId: string;
/** The main build/update scenario budget. */
let buildBudgetId: string;
/** A second budget of the SAME owner: cross-budget revision target proof. */
let otherBudgetId: string;
let otherFlowId: string;
let otherScheduleId: string;
/** Fresh budget for the concurrent-apply race. */
let raceBudgetId: string;

const CORRELATION = `apply-itest-${randomUUID().slice(0, 8)}`;

const ownerOptions = () => ({
  firebaseUid: `firebase_${ownerId}`,
  correlationId: CORRELATION,
});

async function grantAccess(
  budgetId: string,
  userId: string,
  permission: 'view' | 'edit' | 'owner',
): Promise<void> {
  await sql`
    INSERT INTO budget_access
      (budget_id, shared_with_user_id, shared_with_email, permission, accepted_at)
    VALUES
      (${budgetId}, ${userId}, ${`apply-${userId}@example.com`}, ${permission}, NOW())
  `;
}

async function structureCounts(budgetId: string) {
  const [row] = await sql<
    Array<{ accounts: string; categories: string; flows: string }>
  >`
    SELECT
      (SELECT COUNT(*) FROM accounts WHERE budget_id = ${budgetId}::uuid) AS accounts,
      (SELECT COUNT(*) FROM categories WHERE budget_id = ${budgetId}::uuid) AS categories,
      (SELECT COUNT(*) FROM flows WHERE budget_id = ${budgetId}::uuid) AS flows
  `;
  return {
    accounts: Number(row.accounts),
    categories: Number(row.categories),
    flows: Number(row.flows),
  };
}

// Quiet + inspectable: publish is stubbed for the whole file (withTransaction
// swallows publish failures anyway; the SSE test asserts the calls).
let publishSpy: ReturnType<typeof spyOn>;

beforeAll(async () => {
  ownerId = randomUUID();
  viewerId = randomUUID();
  strangerId = randomUUID();
  for (const id of [ownerId, viewerId, strangerId]) {
    await sql`
      INSERT INTO users (id, firebase_uid, email)
      VALUES (${id}, ${`firebase_${id}`}, ${`apply-${id}@example.com`})
    `;
  }

  buildBudgetId = randomUUID();
  otherBudgetId = randomUUID();
  raceBudgetId = randomUUID();
  for (const [id, name] of [
    [buildBudgetId, 'Apply Build'],
    [otherBudgetId, 'Apply Other'],
    [raceBudgetId, 'Apply Race'],
  ] as const) {
    await sql`
      INSERT INTO budgets (id, name, currency, receipts_first)
      VALUES (${id}, ${name}, 'USD', true)
    `;
    await grantAccess(id, ownerId, 'owner');
  }
  await grantAccess(buildBudgetId, viewerId, 'view');

  // The other budget carries a plain monthly chain the owner CAN edit; a
  // revision addressed to it through buildBudgetId's route must still fail.
  const otherAccountId = randomUUID();
  const otherCategoryId = randomUUID();
  otherFlowId = randomUUID();
  otherScheduleId = randomUUID();
  await sql`
    INSERT INTO accounts (id, budget_id, name)
    VALUES (${otherAccountId}, ${otherBudgetId}, 'Checking')
  `;
  await sql`
    INSERT INTO categories (id, budget_id, type, name)
    VALUES (${otherCategoryId}, ${otherBudgetId}, 'E', 'Produce')
  `;
  await sql`
    INSERT INTO flows (id, budget_id, account_id, category_id, name)
    VALUES (${otherFlowId}, ${otherBudgetId}, ${otherAccountId}, ${otherCategoryId}, 'Produce')
  `;
  await sql`
    INSERT INTO schedules (id, flow_id, amount, is_repeating, is_weekly, start_date)
    VALUES (${otherScheduleId}, ${otherFlowId}, 5000, true, false, '2026-06-01')
  `;

  publishSpy = spyOn(redisService, 'publish').mockImplementation(() =>
    Promise.resolve(1 as never),
  );
});

afterAll(async () => {
  publishSpy.mockRestore();
  for (const id of [buildBudgetId, otherBudgetId, raceBudgetId]) {
    await sql`DELETE FROM budgets WHERE id = ${id}::uuid`;
  }
  await sql`
    DELETE FROM users
    WHERE id IN (${ownerId}::uuid, ${viewerId}::uuid, ${strangerId}::uuid)
  `;
});

describe('build (initial apply)', () => {
  test('creates the account, categories, and monthly flows due the 1st', async () => {
    publishSpy.mockClear();

    const result = ApplyReceiptBudgetProposalResultSchema.parse(
      await applyBudgetProposal(
        ownerId,
        buildBudgetId,
        {
          selections: [
            { kind: 'category', dept: 'dairy-eggs', amountCents: 27200 },
            { kind: 'category', dept: 'produce', amountCents: 21800 },
          ],
          account: { kind: 'new', nm: 'Checking', balCents: 150000 },
        },
        ownerOptions(),
      ),
    );

    expect(result.accountCreated).toBe(true);
    expect(result.createdCategories).toBe(2);
    expect(result.reusedCategories).toBe(0);
    expect(result.createdFlows).toBe(2);
    expect(result.revisedFlows).toBe(0);
    expect(result.skipped).toEqual([]);

    // The manual account, exactly as confirmed (integer cents).
    const [account] = await sql<
      Array<{ id: string; name: string; balance: string; type: number }>
    >`
      SELECT id, name, balance, type FROM accounts
      WHERE budget_id = ${buildBudgetId}::uuid
    `;
    expect(account.id).toBe(result.accountId!);
    expect(account.name).toBe('Checking');
    expect(Number(account.balance)).toBe(150000);

    // Expense categories named from the taxonomy.
    const categories = await sql<Array<{ name: string; type: string }>>`
      SELECT name, type FROM categories
      WHERE budget_id = ${buildBudgetId}::uuid ORDER BY name
    `;
    expect(categories.map((c) => [c.name, c.type])).toEqual([
      ['Dairy & eggs', 'E'],
      ['Produce', 'E'],
    ]);

    // Monthly flows due the 1st: one plain monthly schedule each, amount as
    // confirmed, start date on a 1st that is not in the past.
    const flows = await sql<
      Array<{
        name: string;
        version: number;
        amount: string;
        is_repeating: boolean;
        is_weekly: boolean;
        interval_every: number | null;
        start_date: Date;
        days: number[] | null;
      }>
    >`
      SELECT i.name, i.version, s.amount, s.is_repeating, s.is_weekly,
             s.interval_every, s.start_date,
             (SELECT ARRAY_AGG(smd.day_of_month)
                FROM schedule_monthly_dates smd
                WHERE smd.schedule_id = s.id) AS days
      FROM flows i
      INNER JOIN schedules s ON s.flow_id = i.id
      WHERE i.budget_id = ${buildBudgetId}::uuid
      ORDER BY i.name
    `;
    expect(flows).toHaveLength(2);
    expect(flows.map((f) => [f.name, Number(f.amount)])).toEqual([
      ['Dairy & eggs', 27200],
      ['Produce', 21800],
    ]);
    for (const flow of flows) {
      expect(flow.version).toBe(1); // fresh create, no update ran
      expect(flow.is_repeating).toBe(true);
      expect(flow.is_weekly).toBe(false);
      expect(flow.days).toEqual([1]);
      expect(new Date(flow.start_date).getDate()).toBe(1);
      // Not already overdue at creation (today or later).
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      expect(new Date(flow.start_date).getTime()).toBeGreaterThanOrEqual(
        today.getTime(),
      );
    }
  });

  test('publishes the per-entity SSE events after commit with the correlationId', () => {
    interface PublishedEvent {
      eventType: string;
      operation: string;
      budgetId?: string;
      correlationId?: string;
    }
    const events = (publishSpy.mock.calls as unknown as Array<unknown[]>)
      .filter((call: unknown[]) => call[0] === 'data-changes')
      .map((call: unknown[]) => call[1] as PublishedEvent)
      .filter((event: PublishedEvent) => event.budgetId === buildBudgetId);
    // eventType is the field ALL entity events share (flow events carry no
    // entityType).
    const byType = events
      .map((e: PublishedEvent) => `${e.eventType}:${e.operation}`)
      .sort();
    expect(byType).toEqual([
      'account:created',
      'category:created',
      'category:created',
      'flow:created',
      'flow:created',
    ]);
    for (const event of events) {
      expect(event.correlationId).toBe(CORRELATION);
    }
  });

  test('re-applying the same payload creates nothing new (idempotent)', async () => {
    const before = await structureCounts(buildBudgetId);

    const result = await applyBudgetProposal(
      ownerId,
      buildBudgetId,
      {
        selections: [
          { kind: 'category', dept: 'dairy-eggs', amountCents: 27200 },
          { kind: 'category', dept: 'produce', amountCents: 21800 },
        ],
        account: { kind: 'new', nm: 'Checking', balCents: 150000 },
      },
      ownerOptions(),
    );

    expect(result.accountCreated).toBe(false); // same-name account reused
    expect(result.createdCategories).toBe(0);
    expect(result.createdFlows).toBe(0);
    expect(result.skipped).toEqual([
      { name: 'Dairy & eggs', reason: 'Already budgeted.' },
      { name: 'Produce', reason: 'Already budgeted.' },
    ]);
    expect(await structureCounts(buildBudgetId)).toEqual(before);
  });
});

describe('update (amount revisions)', () => {
  let flowId: string;
  let scheduleId: string;

  beforeAll(async () => {
    const [row] = await sql<Array<{ flow_id: string; schedule_id: string }>>`
      SELECT i.id AS flow_id, s.id AS schedule_id
      FROM flows i INNER JOIN schedules s ON s.flow_id = i.id
      WHERE i.budget_id = ${buildBudgetId}::uuid AND i.name = 'Dairy & eggs'
    `;
    flowId = row.flow_id;
    scheduleId = row.schedule_id;
  });

  test('revises the amount through the flow-update pipeline and bumps the version', async () => {
    const result = await applyBudgetProposal(
      ownerId,
      buildBudgetId,
      {
        selections: [
          { kind: 'revision', flowId, scheduleId, amountCents: 30000 },
        ],
      },
      ownerOptions(),
    );
    expect(result.revisedFlows).toBe(1);
    expect(result.skipped).toEqual([]);

    const [row] = await sql<
      Array<{
        version: number;
        schedule_id: string;
        amount: string;
        is_repeating: boolean;
        is_weekly: boolean;
        days: number[] | null;
      }>
    >`
      SELECT i.version, s.id AS schedule_id, s.amount, s.is_repeating,
             s.is_weekly,
             (SELECT ARRAY_AGG(smd.day_of_month)
                FROM schedule_monthly_dates smd
                WHERE smd.schedule_id = s.id) AS days
      FROM flows i INNER JOIN schedules s ON s.flow_id = i.id
      WHERE i.id = ${flowId}::uuid
    `;
    expect(Number(row.amount)).toBe(30000);
    // Version bumped from 1: a concurrent editor holding version 1 now gets
    // a clean 409 instead of silently overwriting this revision.
    expect(row.version).toBe(2);
    // The schedule was revised IN PLACE: same id, timing untouched.
    expect(row.schedule_id).toBe(scheduleId);
    expect(row.is_repeating).toBe(true);
    expect(row.is_weekly).toBe(false);
    expect(row.days).toEqual([1]);
  });

  test('re-applying the same amount skips without a write or version churn', async () => {
    const result = await applyBudgetProposal(
      ownerId,
      buildBudgetId,
      {
        selections: [
          { kind: 'revision', flowId, scheduleId, amountCents: 30000 },
        ],
      },
      ownerOptions(),
    );
    expect(result.revisedFlows).toBe(0);
    expect(result.skipped).toEqual([
      { name: 'Dairy & eggs', reason: 'Already up to date.' },
    ]);
    const [row] = await sql<Array<{ version: number }>>`
      SELECT version FROM flows WHERE id = ${flowId}::uuid
    `;
    expect(row.version).toBe(2); // unchanged
  });

  test('a revision addressed to another budget of the same user fails and rolls back everything (atomicity)', async () => {
    const before = await structureCounts(buildBudgetId);

    // One perfectly valid new category plus one revision whose chain lives
    // in otherBudgetId (which the owner CAN edit): the chain check must
    // fail it, and the failure must take the category with it.
    const error = await applyBudgetProposal(
      ownerId,
      buildBudgetId,
      {
        selections: [
          { kind: 'category', dept: 'pet', amountCents: 5000 },
          {
            kind: 'revision',
            flowId: otherFlowId,
            scheduleId: otherScheduleId,
            amountCents: 9999,
          },
        ],
        account: { kind: 'new', nm: 'Checking', balCents: 0 },
      },
      ownerOptions(),
    ).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ReceiptProposalApplyError);
    expect((error as ReceiptProposalApplyError).statusCode).toBe(409);
    // Rolled back: no Pet category, no new flow, counts identical.
    expect(await structureCounts(buildBudgetId)).toEqual(before);
    const [otherSchedule] = await sql<Array<{ amount: string }>>`
      SELECT amount FROM schedules WHERE id = ${otherScheduleId}::uuid
    `;
    expect(Number(otherSchedule.amount)).toBe(5000); // untouched
  });
});

describe('permissions (RLS)', () => {
  test('a view member cannot apply and nothing is written', async () => {
    const before = await structureCounts(buildBudgetId);
    const error = await applyBudgetProposal(
      viewerId,
      buildBudgetId,
      {
        selections: [{ kind: 'category', dept: 'frozen', amountCents: 4000 }],
        account: { kind: 'new', nm: 'Viewer Wallet', balCents: 0 },
      },
      { firebaseUid: `firebase_${viewerId}` },
    ).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ReceiptProposalApplyError);
    expect((error as ReceiptProposalApplyError).statusCode).toBe(404);
    expect(await structureCounts(buildBudgetId)).toEqual(before);
  });

  test('a stranger cannot apply and nothing is written', async () => {
    const before = await structureCounts(buildBudgetId);
    const error = await applyBudgetProposal(
      strangerId,
      buildBudgetId,
      {
        selections: [{ kind: 'category', dept: 'frozen', amountCents: 4000 }],
        account: { kind: 'new', nm: 'Intruder', balCents: 0 },
      },
      { firebaseUid: `firebase_${strangerId}` },
    ).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ReceiptProposalApplyError);
    expect((error as ReceiptProposalApplyError).statusCode).toBe(404);
    expect(await structureCounts(buildBudgetId)).toEqual(before);
  });
});

describe('concurrency (TOCTOU)', () => {
  test('two concurrent applies serialize on the budget lock: one set of rows', async () => {
    const request = {
      selections: [
        { kind: 'category', dept: 'household', amountCents: 12000 } as const,
      ],
      account: { kind: 'new', nm: 'Wallet', balCents: 0 } as const,
    };
    const [first, second] = await Promise.all([
      applyBudgetProposal(ownerId, raceBudgetId, request, ownerOptions()),
      applyBudgetProposal(ownerId, raceBudgetId, request, ownerOptions()),
    ]);

    // Both succeed; between them exactly ONE create happened and the other
    // saw the winner's rows and skipped.
    expect(first.createdFlows + second.createdFlows).toBe(1);
    expect(first.skipped.length + second.skipped.length).toBe(1);
    expect([...first.skipped, ...second.skipped].map((s) => s.reason)).toEqual([
      'Already budgeted.',
    ]);

    expect(await structureCounts(raceBudgetId)).toEqual({
      accounts: 1,
      categories: 1,
      flows: 1,
    });
  });
});
