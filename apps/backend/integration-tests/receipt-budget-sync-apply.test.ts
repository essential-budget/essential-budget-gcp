/**
 * Sync APPLY integration tests (slice S5; E5/E7/E8) - repo-direct against
 * my_eb_app_test: real budgets, real repositories, the REAL association/
 * posting engine and history machinery. Covers the slice's named matrix:
 *
 * - build: the confirmed review becomes an account + category + a flow at
 *   the proposed cadence with tracking ON and a backdated schedule (E5);
 * - backfill (E7): itemized actuals post per receipt (balance-inert,
 *   receipt-tagged, deterministic hash), fully past periods WITH receipts
 *   resolve into History with their ACTUAL spend (both the engine's
 *   over-budget auto-resolve and the explicit under-budget resolve), the
 *   gap period stays unresolved, the current period stays open, and
 *   out-of-cap evidence is neither posted nor attached;
 * - the account balance NEVER moves (the starting balance was measured
 *   after those past purchases happened);
 * - durable verdicts (E8): accepted-AI merchant route/skip + product skip
 *   rules; a covered merchant's spend never leaks into the backfill;
 * - idempotent re-apply: the same payload adopts the existing flow and
 *   writes NOTHING new;
 * - undo paths intact: undoing a backfilled resolve restores the event's
 *   transactions and unstamps the receipt;
 * - RLS: a view member is refused at the budget lock (404) with nothing
 *   written; a stranger cannot even see the cached build (409).
 *
 *   DATABASE_URL=postgresql://localhost:5432/my_eb_app_test \
 *     bun test integration-tests/receipt-budget-sync-apply.test.ts
 */

import { describe, test, expect, beforeAll, afterAll, spyOn } from 'bun:test';
import { sql } from '../src/db/config';
import { randomUUID } from 'crypto';
import { redisService } from '../src/services/redis';
import { createReceiptRepository } from '../src/repositories/receipt.repository';
import { createReceiptSyncRuleRepository } from '../src/repositories/receipt-sync-rule.repository';
import { createHistoryRepository } from '../src/repositories/history.repository';
import { applyReceiptSyncProposal } from '../src/services/receipt-budget-sync-apply.service';
import { ReceiptProposalApplyError } from '../src/errors/receipt.errors';
import { minusMonthsClamped } from '../src/services/receipt-budget-sync.core';
import { todayDateOnly } from '../src/utils/date-only';
import { ApplyReceiptSyncProposalResultSchema } from '@my-eb-app/shared/schemas/budget-tracker';
import type { ValidatedReceiptBudgetBuild } from '../src/services/receipt-budget-build.core';

const RUN_ID = randomUUID().slice(0, 8);
const RESIDUE_HASH = `itest-hash-${RUN_ID}`;

let ownerId: string;
let viewerId: string;
let strangerId: string;
let budgetId: string;
let householdFlowId: string;

const TODAY = todayDateOnly();
/** First day of the month `k` months before the current one. */
const monthStart = (k: number): string =>
  `${minusMonthsClamped(TODAY, k).slice(0, 7)}-01`;
/** A mid-month-ish date `k` months back (day clamped by the helper). */
const monthsBack = (k: number): string => minusMonthsClamped(TODAY, k);

// Receipt ids (filled in beforeAll).
let rP3 = ''; // 3 months back: backdated period, UNDER budget -> explicit resolve
let rP1 = ''; // 1 month back: backdated period, OVER budget -> engine auto-resolve
let rCur = ''; // today: current period, stays open
let rOld = ''; // 5 months back: beyond the E5 cap -> dropped
let rKroger = ''; // covered merchant: must never reach the backfill

let fpN = 0;
async function seedReceipt(
  mer: string,
  merN: string,
  date: string,
  totalCents: number,
): Promise<string> {
  const repo = createReceiptRepository({ firebaseUid: `firebase_${ownerId}` });
  fpN += 1;
  const receipt = await repo.create(ownerId, budgetId, {
    createdBy: ownerId,
    pst: 'C',
    review: false,
    mer,
    merN,
    dt: date,
    tot: totalCents,
    fp: `fp${fpN}-${RUN_ID}`,
  });
  expect(receipt).not.toBeNull();
  return receipt!.id;
}

function cannedBuild(): ValidatedReceiptBudgetBuild {
  return {
    newCategories: [
      {
        index: 1,
        name: 'Groceries',
        parentCategoryId: null,
        parentNewIndex: null,
      },
    ],
    flows: [
      {
        index: 1,
        name: 'Fresh Mart',
        categoryId: null,
        newCategoryIndex: 1,
        cadence: 'monthly',
        amountBasis: 'variable',
      },
    ],
    rules: [
      {
        kind: 'merchant',
        key: 'FRESHMART',
        existingFlowId: null,
        newFlowIndex: 1,
      },
      {
        kind: 'merchant',
        key: 'ONEOFF',
        existingFlowId: null,
        newFlowIndex: null,
      },
      {
        kind: 'product',
        key: 'sofa',
        existingFlowId: null,
        newFlowIndex: null,
      },
    ],
  };
}

const applyRequest = () => ({
  residueHash: RESIDUE_HASH,
  account: { kind: 'new' as const, nm: 'Sync Wallet', balCents: 50000 },
  flows: [{ ref: 1, amountCents: 3500 }],
  rules: [
    { kind: 'merchant' as const, key: 'FRESHMART' },
    { kind: 'merchant' as const, key: 'ONEOFF' },
    { kind: 'product' as const, key: 'sofa' },
  ],
  revisions: [],
  removals: [],
});

const ownerOptions = () => ({
  firebaseUid: `firebase_${ownerId}`,
  correlationId: `sync-apply-itest-${RUN_ID}`,
});

let publishSpy: ReturnType<typeof spyOn>;

beforeAll(async () => {
  ownerId = randomUUID();
  viewerId = randomUUID();
  strangerId = randomUUID();
  for (const id of [ownerId, viewerId, strangerId]) {
    await sql`
      INSERT INTO users (id, firebase_uid, email)
      VALUES (${id}, ${`firebase_${id}`}, ${`sync-apply-${id}@example.com`})
    `;
  }

  budgetId = randomUUID();
  await sql`
    INSERT INTO budgets (id, name, currency, receipts_first)
    VALUES (${budgetId}, 'Sync Apply', 'USD', true)
  `;
  await sql`
    INSERT INTO budget_access (budget_id, shared_with_user_id, shared_with_email, permission, accepted_at)
    VALUES (${budgetId}, ${ownerId}, ${`sync-apply-${ownerId}@example.com`}, 'owner', NOW())
  `;
  await sql`
    INSERT INTO budget_access (budget_id, shared_with_user_id, shared_with_email, permission, accepted_at)
    VALUES (${budgetId}, ${viewerId}, ${`sync-apply-${viewerId}@example.com`}, 'view', NOW())
  `;

  // Existing structure: KROGER is covered by a stored USER routing rule to a
  // real flow, so its spend must never leak into the backfilled evidence.
  const categoryId = randomUUID();
  const accountId = randomUUID();
  householdFlowId = randomUUID();
  await sql`
    INSERT INTO categories (id, budget_id, type, name)
    VALUES (${categoryId}, ${budgetId}, 'E', 'Household')
  `;
  await sql`
    INSERT INTO accounts (id, budget_id, name, balance)
    VALUES (${accountId}, ${budgetId}, 'Checking', 0)
  `;
  await sql`
    INSERT INTO flows (id, budget_id, account_id, category_id, name)
    VALUES (${householdFlowId}, ${budgetId}, ${accountId}, ${categoryId}, 'Household')
  `;
  const stored = await createReceiptSyncRuleRepository().upsertUserRule(
    ownerId,
    budgetId,
    { kind: 'M', key: 'KROGER', flowId: householdFlowId },
  );
  expect(stored).not.toBeNull();

  // Evidence: FRESHMART receipts in P3 (under budget), P1 (over budget),
  // the current period, and one BEYOND the 3-period cap. P2 stays empty.
  rP3 = await seedReceipt('Fresh Mart', 'FRESHMART', monthsBack(3), 3000);
  rP1 = await seedReceipt('Fresh Mart', 'FRESHMART', monthsBack(1), 4000);
  rCur = await seedReceipt('Fresh Mart', 'FRESHMART', TODAY, 2000);
  rOld = await seedReceipt('Fresh Mart', 'FRESHMART', monthsBack(5), 9999);
  rKroger = await seedReceipt('Kroger', 'KROGER', monthsBack(1), 99900);

  // The reviewed proposal, cached under the echoed residue hash (what the
  // Sync job would have stored after a validated model call).
  await createReceiptSyncRuleRepository().storeCachedBuild(
    ownerId,
    budgetId,
    RESIDUE_HASH,
    'fake-pro',
    cannedBuild(),
  );

  publishSpy = spyOn(redisService, 'publish').mockImplementation(() =>
    Promise.resolve(1 as never),
  );
});

afterAll(async () => {
  publishSpy.mockRestore();
  await sql`DELETE FROM budgets WHERE id = ${budgetId}::uuid`;
  await sql`
    DELETE FROM users
    WHERE id IN (${ownerId}::uuid, ${viewerId}::uuid, ${strangerId}::uuid)
  `;
});

let syncFlowId = '';
let syncScheduleId = '';

describe('apply (structure + rules + backfill)', () => {
  test('builds the structure and files past periods into History', async () => {
    const result = ApplyReceiptSyncProposalResultSchema.parse(
      await applyReceiptSyncProposal(
        ownerId,
        budgetId,
        applyRequest(),
        ownerOptions(),
      ),
    );

    expect(result.accountCreated).toBe(true);
    expect(result.createdCategories).toBe(1);
    expect(result.createdFlows).toBe(1);
    expect(result.adoptedFlows).toBe(0);
    expect(result.skipped).toEqual([]);
    expect(result.rulesWritten).toBe(3);
    expect(result.backfill).toEqual({
      postedTransactions: 3,
      resolvedPeriods: 2,
      attachedReceipts: 3,
      droppedReceipts: 1,
    });

    // The flow: proposed cadence (monthly on the 1st), tracking ON, the
    // schedule backdated to the oldest supported period (E5).
    const [flow] = await sql<
      Array<{
        id: string;
        show_progress: boolean;
        spans_period: boolean;
        schedule_id: string;
        amount: string;
        is_repeating: boolean;
        is_weekly: boolean;
        interval_every: number | null;
        start_date: Date;
        days: number[] | null;
      }>
    >`
      SELECT i.id, i.show_progress, i.spans_period,
             s.id AS schedule_id, s.amount, s.is_repeating, s.is_weekly,
             s.interval_every, s.start_date,
             (SELECT ARRAY_AGG(smd.day_of_month)
                FROM schedule_monthly_dates smd
                WHERE smd.schedule_id = s.id) AS days
      FROM flows i
      INNER JOIN schedules s ON s.flow_id = i.id
      WHERE i.budget_id = ${budgetId}::uuid AND i.name = 'Fresh Mart'
    `;
    expect(flow).toBeDefined();
    syncFlowId = flow.id;
    syncScheduleId = flow.schedule_id;
    expect(flow.show_progress).toBe(true);
    expect(flow.spans_period).toBe(true);
    expect(Number(flow.amount)).toBe(3500);
    expect(flow.is_repeating).toBe(true);
    expect(flow.is_weekly).toBe(false);
    expect(flow.days).toEqual([1]);
    expect(new Date(flow.start_date).toISOString().slice(0, 10)).toBe(
      monthStart(3),
    );

    // The category, under the new-category placement.
    const [category] = await sql<
      Array<{ type: string; parent_id: string | null }>
    >`
      SELECT type, parent_id FROM categories
      WHERE budget_id = ${budgetId}::uuid AND name = 'Groceries'
    `;
    expect(category.type).toBe('E');
    expect(category.parent_id).toBeNull();

    // Itemized actuals: one transaction per in-cap receipt, receipt-tagged,
    // BALANCE-INERT (balance_applied false), deterministic 16-char hash.
    const transactions = await sql<
      Array<{
        receipt_id: string;
        amount: string;
        position: number;
        in_history: boolean;
        balance_applied: boolean | null;
        hash: string;
        source: string;
      }>
    >`
      SELECT t.receipt_id, t.amount, t.position, t.in_history,
             t.balance_applied, t.hash, t.source
      FROM transactions t
      WHERE t.budget_id = ${budgetId}::uuid AND t.flow_id = ${syncFlowId}::uuid
      ORDER BY t.position
    `;
    expect(transactions).toHaveLength(3);
    const byReceipt = new Map(transactions.map((t) => [t.receipt_id, t]));
    expect(Number(byReceipt.get(rP3)?.amount)).toBe(3000);
    expect(Number(byReceipt.get(rP1)?.amount)).toBe(4000);
    expect(Number(byReceipt.get(rCur)?.amount)).toBe(2000);
    for (const t of transactions) {
      expect(t.balance_applied).toBe(false);
      expect(t.source).toBe('manual');
      expect(t.hash).toMatch(/^[0-9a-f]{16}$/);
    }
    // Out-of-cap and covered-merchant receipts never posted.
    expect(byReceipt.has(rOld)).toBe(false);
    const [krogerTx] = await sql<Array<{ id: string }>>`
      SELECT id FROM transactions
      WHERE budget_id = ${budgetId}::uuid AND receipt_id = ${rKroger}::uuid
    `;
    expect(krogerTx).toBeUndefined();

    // History: the two backdated periods WITH receipts are Resolved with
    // their ACTUAL spend against the budgeted 3500; the empty P2 period and
    // the current period have NO history row.
    const history = await sql<
      Array<{
        position: number;
        status: string;
        amount: string;
        budgeted_amount: string | null;
        due_date: Date;
      }>
    >`
      SELECT position, status, amount, budgeted_amount, due_date
      FROM history
      WHERE budget_id = ${budgetId}::uuid AND flow_id = ${syncFlowId}::uuid
      ORDER BY position
    `;
    expect(history).toHaveLength(2);
    // pos 1 = the P3 period (explicit under-budget resolve, actual 3000);
    // pos 3 = the P1 period (engine auto-resolve, over budget, actual 4000).
    expect(history[0].position).toBe(1);
    expect(Number(history[0].amount)).toBe(3000);
    expect(Number(history[0].budgeted_amount)).toBe(3500);
    expect(new Date(history[0].due_date).toISOString().slice(0, 10)).toBe(
      monthStart(3),
    );
    expect(history[1].position).toBe(3);
    expect(Number(history[1].amount)).toBe(4000);
    for (const row of history) expect(row.status).toBe('R');

    // Resolved positions: 1 and 3; the gap period (2) and the current (4)
    // stay open (E7).
    const resolved = await sql<Array<{ position: number }>>`
      SELECT position FROM schedule_resolved_positions
      WHERE schedule_id = ${syncScheduleId}::uuid ORDER BY position
    `;
    expect(resolved.map((r) => r.position)).toEqual([1, 3]);

    // Transactions of resolved periods are archived; the current period's
    // transaction stays active.
    expect(byReceipt.get(rP3)?.in_history).toBe(true);
    expect(byReceipt.get(rP1)?.in_history).toBe(true);
    expect(byReceipt.get(rCur)?.in_history).toBe(false);

    // Receipts: attached to their period's event; resolved periods stamped
    // with their history row; the out-of-cap receipt untouched (E5).
    const receipts = await sql<
      Array<{
        id: string;
        schedule_id: string | null;
        position: number | null;
        history_id: string | null;
      }>
    >`
      SELECT id, schedule_id, "position", history_id FROM receipts
      WHERE budget_id = ${budgetId}::uuid
    `;
    const receiptById = new Map(receipts.map((r) => [r.id, r]));
    expect(receiptById.get(rP3)?.schedule_id).toBe(syncScheduleId);
    expect(receiptById.get(rP3)?.position).toBe(1);
    expect(receiptById.get(rP3)?.history_id).not.toBeNull();
    expect(receiptById.get(rP1)?.position).toBe(3);
    expect(receiptById.get(rP1)?.history_id).not.toBeNull();
    expect(receiptById.get(rCur)?.position).toBe(4);
    expect(receiptById.get(rCur)?.history_id).toBeNull();
    expect(receiptById.get(rOld)?.schedule_id).toBeNull();
    expect(receiptById.get(rOld)?.history_id).toBeNull();

    // Provenance snapshots exist for every posted (receipt, flow).
    const compositions = await sql<Array<{ receipt_id: string }>>`
      SELECT receipt_id FROM receipt_transaction_lines
      WHERE budget_id = ${budgetId}::uuid AND flow_id = ${syncFlowId}::uuid
    `;
    expect(new Set(compositions.map((c) => c.receipt_id))).toEqual(
      new Set([rP3, rP1, rCur]),
    );

    // BALANCE-INERT: months of backfilled history must never rewrite the
    // just-entered starting balance.
    const [wallet] = await sql<Array<{ balance: string }>>`
      SELECT balance FROM accounts
      WHERE budget_id = ${budgetId}::uuid AND name = 'Sync Wallet'
    `;
    expect(Number(wallet.balance)).toBe(50000);

    // Durable verdicts (E8): accepted-AI rules, user rule untouched.
    const rules = await sql<
      Array<{
        kind: string;
        rule_key: string;
        flow_id: string | null;
        source: string;
      }>
    >`
      SELECT kind, rule_key, flow_id, source FROM receipt_sync_rules
      WHERE budget_id = ${budgetId}::uuid ORDER BY kind, rule_key
    `;
    expect([...rules]).toEqual([
      { kind: 'M', rule_key: 'FRESHMART', flow_id: syncFlowId, source: 'A' },
      { kind: 'M', rule_key: 'KROGER', flow_id: householdFlowId, source: 'M' },
      { kind: 'M', rule_key: 'ONEOFF', flow_id: null, source: 'A' },
      { kind: 'P', rule_key: 'sofa', flow_id: null, source: 'A' },
    ]);
  });

  test('re-applying the same payload adopts the flow and writes nothing new', async () => {
    const counts = async () => {
      const [row] = await sql<
        Array<{ txs: string; hist: string; flows: string; cats: string }>
      >`
        SELECT
          (SELECT COUNT(*) FROM transactions WHERE budget_id = ${budgetId}::uuid) AS txs,
          (SELECT COUNT(*) FROM history WHERE budget_id = ${budgetId}::uuid) AS hist,
          (SELECT COUNT(*) FROM flows WHERE budget_id = ${budgetId}::uuid) AS flows,
          (SELECT COUNT(*) FROM categories WHERE budget_id = ${budgetId}::uuid) AS cats
      `;
      return row;
    };
    const before = await counts();

    const result = await applyReceiptSyncProposal(
      ownerId,
      budgetId,
      applyRequest(),
      ownerOptions(),
    );
    expect(result.createdFlows).toBe(0);
    expect(result.adoptedFlows).toBe(1);
    expect(result.accountCreated).toBe(false); // same-name account reused
    expect(result.backfill.postedTransactions).toBe(0);
    expect(result.backfill.resolvedPeriods).toBe(0);
    expect(result.backfill.attachedReceipts).toBe(0);

    expect(await counts()).toEqual(before);
    const [wallet] = await sql<Array<{ balance: string }>>`
      SELECT balance FROM accounts
      WHERE budget_id = ${budgetId}::uuid AND name = 'Sync Wallet'
    `;
    expect(Number(wallet.balance)).toBe(50000);
  });

  test('undo restores a backfilled resolve (transactions active, receipt unstamped)', async () => {
    const [histRow] = await sql<Array<{ id: string }>>`
      SELECT id FROM history
      WHERE budget_id = ${budgetId}::uuid
        AND flow_id = ${syncFlowId}::uuid AND position = 1
    `;
    const historyRepo = createHistoryRepository({
      firebaseUid: `firebase_${ownerId}`,
    });
    const undone = await historyRepo.undoHistoryItem(
      ownerId,
      budgetId,
      histRow.id,
    );
    expect(undone.success).toBe(true);

    const [tx] = await sql<Array<{ in_history: boolean }>>`
      SELECT in_history FROM transactions
      WHERE budget_id = ${budgetId}::uuid AND receipt_id = ${rP3}::uuid
    `;
    expect(tx.in_history).toBe(false);
    const [receipt] = await sql<Array<{ history_id: string | null }>>`
      SELECT history_id FROM receipts WHERE id = ${rP3}::uuid
    `;
    expect(receipt.history_id).toBeNull();
    const resolved = await sql<Array<{ position: number }>>`
      SELECT position FROM schedule_resolved_positions
      WHERE schedule_id = ${syncScheduleId}::uuid ORDER BY position
    `;
    expect(resolved.map((r) => r.position)).toEqual([3]);
    // The balance never moved, so the undo moved nothing back.
    const [wallet] = await sql<Array<{ balance: string }>>`
      SELECT balance FROM accounts
      WHERE budget_id = ${budgetId}::uuid AND name = 'Sync Wallet'
    `;
    expect(Number(wallet.balance)).toBe(50000);
  });
});

describe('permissions (RLS)', () => {
  test('a view member is refused at the budget lock and writes nothing', async () => {
    const error = await applyReceiptSyncProposal(
      viewerId,
      budgetId,
      applyRequest(),
      { firebaseUid: `firebase_${viewerId}` },
    ).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ReceiptProposalApplyError);
    expect((error as ReceiptProposalApplyError).statusCode).toBe(404);
  });

  test('a stranger cannot even see the cached build (409, no leak)', async () => {
    const error = await applyReceiptSyncProposal(
      strangerId,
      budgetId,
      applyRequest(),
      { firebaseUid: `firebase_${strangerId}` },
    ).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ReceiptProposalApplyError);
    expect((error as ReceiptProposalApplyError).statusCode).toBe(409);
  });

  test('an unknown residue hash is refused (409) before any write', async () => {
    const error = await applyReceiptSyncProposal(
      ownerId,
      budgetId,
      { ...applyRequest(), residueHash: 'no-such-hash' },
      ownerOptions(),
    ).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ReceiptProposalApplyError);
    expect((error as ReceiptProposalApplyError).statusCode).toBe(409);
  });
});

// --- update-mode selections (S6 -> S7): real chains, real RLS ----------------

describe('update-mode selections (revisions + removals)', () => {
  const updateOnly = (
    overrides: Partial<{
      revisions: Array<{
        flowId: string;
        scheduleId: string;
        amountCents: number;
      }>;
      removals: Array<{ flowId: string; scheduleId: string }>;
    }> = {},
  ) => ({
    residueHash: 'no-cache-row-needed',
    flows: [],
    rules: [],
    revisions: overrides.revisions ?? [],
    removals: overrides.removals ?? [],
  });

  test('a revision changes ONLY the amount; timing, dates, and history survive', async () => {
    const [before] = await sql<
      Array<{ start_date: Date; days: number[] | null }>
    >`
      SELECT s.start_date,
             (SELECT ARRAY_AGG(smd.day_of_month)
                FROM schedule_monthly_dates smd
                WHERE smd.schedule_id = s.id) AS days
      FROM schedules s WHERE s.id = ${syncScheduleId}::uuid
    `;

    const result = ApplyReceiptSyncProposalResultSchema.parse(
      await applyReceiptSyncProposal(
        ownerId,
        budgetId,
        updateOnly({
          revisions: [
            {
              flowId: syncFlowId,
              scheduleId: syncScheduleId,
              amountCents: 4200,
            },
          ],
        }),
        ownerOptions(),
      ),
    );
    expect(result.revisedFlows).toBe(1);
    expect(result.backfill.resolvedPeriods).toBe(0);

    const [after] = await sql<
      Array<{
        amount: string;
        is_repeating: boolean;
        is_weekly: boolean;
        interval_every: number | null;
        start_date: Date;
        days: number[] | null;
      }>
    >`
      SELECT s.amount, s.is_repeating, s.is_weekly, s.interval_every,
             s.start_date,
             (SELECT ARRAY_AGG(smd.day_of_month)
                FROM schedule_monthly_dates smd
                WHERE smd.schedule_id = s.id) AS days
      FROM schedules s WHERE s.id = ${syncScheduleId}::uuid
    `;
    expect(Number(after.amount)).toBe(4200);
    expect(after.is_repeating).toBe(true);
    expect(after.is_weekly).toBe(false);
    expect(after.days).toEqual(before.days);
    expect(new Date(after.start_date).toISOString()).toBe(
      new Date(before.start_date).toISOString(),
    );
    // The backfilled resolves are untouched by an amount revision.
    const resolved = await sql<Array<{ position: number }>>`
      SELECT position FROM schedule_resolved_positions
      WHERE schedule_id = ${syncScheduleId}::uuid ORDER BY position
    `;
    expect(resolved.map((r) => r.position)).toEqual([3]);
  });

  test('re-applying the same revision is an idempotent skip', async () => {
    const result = await applyReceiptSyncProposal(
      ownerId,
      budgetId,
      updateOnly({
        revisions: [
          { flowId: syncFlowId, scheduleId: syncScheduleId, amountCents: 4200 },
        ],
      }),
      ownerOptions(),
    );
    expect(result.revisedFlows).toBe(0);
    expect(result.skipped).toEqual([
      { name: 'Fresh Mart', reason: 'Already up to date.' },
    ]);
  });

  test("another budget's chain cannot be revised or removed through this budget", async () => {
    // A second budget owned by the STRANGER, with a real flow chain.
    const otherBudgetId = randomUUID();
    const otherAccountId = randomUUID();
    const otherCategoryId = randomUUID();
    const otherFlowId = randomUUID();
    const otherScheduleId = randomUUID();
    await sql`
      INSERT INTO budgets (id, name, currency)
      VALUES (${otherBudgetId}, 'Not Yours', 'USD')
    `;
    await sql`
      INSERT INTO budget_access (budget_id, shared_with_user_id, shared_with_email, permission, accepted_at)
      VALUES (${otherBudgetId}, ${strangerId}, ${`sync-apply-${strangerId}@example.com`}, 'owner', NOW())
    `;
    await sql`
      INSERT INTO accounts (id, budget_id, name, balance, sort_order)
      VALUES (${otherAccountId}, ${otherBudgetId}, 'Other Checking', 0, 0)
    `;
    await sql`
      INSERT INTO categories (id, budget_id, name, type, sort_order)
      VALUES (${otherCategoryId}, ${otherBudgetId}, 'Other Bills', 'E', 0)
    `;
    await sql`
      INSERT INTO flows (id, budget_id, account_id, category_id, name, sort_order)
      VALUES (${otherFlowId}, ${otherBudgetId}, ${otherAccountId}, ${otherCategoryId}, 'Other Rent', 0)
    `;
    await sql`
      INSERT INTO schedules (id, flow_id, amount, is_repeating, is_weekly, interval_every)
      VALUES (${otherScheduleId}, ${otherFlowId}, 99900, true, false, 1)
    `;
    try {
      // Revision through the OWNER's budget: the chain query scopes to this
      // budget, so the foreign chain reads as gone (409) and nothing changes.
      const error = await applyReceiptSyncProposal(
        ownerId,
        budgetId,
        updateOnly({
          revisions: [
            {
              flowId: otherFlowId,
              scheduleId: otherScheduleId,
              amountCents: 100,
            },
          ],
        }),
        ownerOptions(),
      ).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ReceiptProposalApplyError);
      expect((error as ReceiptProposalApplyError).statusCode).toBe(409);

      // Removal: idempotent skip, and the foreign flow SURVIVES.
      const removal = await applyReceiptSyncProposal(
        ownerId,
        budgetId,
        updateOnly({
          removals: [{ flowId: otherFlowId, scheduleId: otherScheduleId }],
        }),
        ownerOptions(),
      );
      expect(removal.removedFlows).toBe(0);

      const [foreign] = await sql<Array<{ amount: string }>>`
        SELECT amount FROM schedules WHERE id = ${otherScheduleId}::uuid
      `;
      expect(Number(foreign.amount)).toBe(99900);
      const [flowRow] = await sql<Array<{ id: string }>>`
        SELECT id FROM flows WHERE id = ${otherFlowId}::uuid
      `;
      expect(flowRow).toBeDefined();
    } finally {
      await sql`DELETE FROM schedules WHERE id = ${otherScheduleId}::uuid`;
      await sql`DELETE FROM flows WHERE id = ${otherFlowId}::uuid`;
      await sql`DELETE FROM categories WHERE id = ${otherCategoryId}::uuid`;
      await sql`DELETE FROM accounts WHERE id = ${otherAccountId}::uuid`;
      await sql`DELETE FROM budget_access WHERE budget_id = ${otherBudgetId}::uuid`;
      await sql`DELETE FROM budgets WHERE id = ${otherBudgetId}::uuid`;
    }
  });

  test('a removal deletes the flow and the transactions filed with it; the category and the history rows stay', async () => {
    // What the canonical delete is about to touch: the History rows the
    // backfill resolved for this flow, and the receipt transactions filed
    // with those past events.
    const historyBefore = await sql<Array<{ id: string }>>`
      SELECT id FROM history
      WHERE budget_id = ${budgetId}::uuid AND flow_id = ${syncFlowId}::uuid
    `;
    expect(historyBefore.length).toBeGreaterThan(0);
    const txBefore = await sql<Array<{ id: string }>>`
      SELECT id FROM transactions
      WHERE budget_id = ${budgetId}::uuid AND flow_id = ${syncFlowId}::uuid
    `;
    expect(txBefore.length).toBeGreaterThan(0);

    const result = ApplyReceiptSyncProposalResultSchema.parse(
      await applyReceiptSyncProposal(
        ownerId,
        budgetId,
        updateOnly({
          removals: [{ flowId: syncFlowId, scheduleId: syncScheduleId }],
        }),
        ownerOptions(),
      ),
    );
    expect(result.removedFlows).toBe(1);

    const flows = await sql<Array<{ id: string }>>`
      SELECT id FROM flows WHERE id = ${syncFlowId}::uuid
    `;
    expect(flows).toHaveLength(0);
    // The category survives a flow removal (E9's contract).
    const [category] = await sql<Array<{ id: string }>>`
      SELECT id FROM categories
      WHERE budget_id = ${budgetId}::uuid AND name = 'Groceries'
    `;
    expect(category).toBeDefined();
    // The SAME history rows survive (flow reference SET NULL by the canonical
    // delete), so a row keeps the total it was resolved at.
    const historyAfter = await sql<
      Array<{ id: string; flow_id: string | null }>
    >`
      SELECT id, flow_id FROM history
      WHERE budget_id = ${budgetId}::uuid
        AND id = ANY(${historyBefore.map((h) => h.id)}::uuid[])
    `;
    expect(historyAfter.map((h) => h.id).sort()).toEqual(
      historyBefore.map((h) => h.id).sort(),
    );
    for (const row of historyAfter) expect(row.flow_id).toBeNull();
    // But the transactions filed with those past events go WITH the flow:
    // fk_tx_active_item is ON DELETE CASCADE, kept deliberately in migration
    // 071. A history row therefore loses the itemized detail behind it, and
    // undo ends for it. The user-facing pages must say exactly that
    // (flows.md "Deleting a flow", receipt-based-budgeting.md "No Longer in
    // Your Receipts"); they once promised the transactions stayed.
    const txAfter = await sql<Array<{ id: string }>>`
      SELECT id FROM transactions
      WHERE budget_id = ${budgetId}::uuid
        AND id = ANY(${txBefore.map((t) => t.id)}::uuid[])
    `;
    expect(txAfter).toHaveLength(0);

    // Removing it again: an idempotent skip, never a failure.
    const again = await applyReceiptSyncProposal(
      ownerId,
      budgetId,
      updateOnly({
        removals: [{ flowId: syncFlowId, scheduleId: syncScheduleId }],
      }),
      ownerOptions(),
    );
    expect(again.removedFlows).toBe(0);
    expect(again.skipped).toEqual([
      { name: 'A removed flow', reason: 'Already removed.' },
    ]);
  });
});
