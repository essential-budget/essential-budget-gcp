/**
 * Receipt budget proposal integration tests (receipt-first workflow).
 *
 * Repo-direct against my_eb_app_test: seeds real receipts, line items, and
 * budget structure (categories/flows/schedules), then asserts the RLS-scoped
 * service returns the right `collecting | ready | built` payload with
 * hand-computed D9 amounts. Covers:
 * - the D8 unlock floors against the live eligibility query (needs-review
 *   receipts and refunds never count toward progress);
 * - the exact early-estimate amounts on a real seeded window;
 * - built mode: the update diff (amount revision via a cleanly matched
 *   category -> flow -> monthly schedule chain) read from real rows, while
 *   matched QUARTERLY (interval_every = 3) and twice-a-month
 *   (schedule_monthly_dates) chains are never revised with a monthly amount;
 * - RLS isolation: a stranger gets empty progress and no structure, never
 *   another user's data.
 *
 *   DATABASE_URL=postgresql://localhost:5432/my_eb_app_test \
 *     bun test integration-tests/receipt-budget-proposal.test.ts
 */

import { describe, test, expect, beforeAll, afterAll } from 'bun:test';
import { sql } from '../src/db/config';
import { randomUUID } from 'crypto';
import { createReceiptRepository } from '../src/repositories/receipt.repository';
import { buildBudgetProposal } from '../src/services/receipt-budget.service';
import { ReceiptBudgetProposalSchema } from '@my-eb-app/shared/schemas/budget-tracker';

const RUN_ID = randomUUID().slice(0, 8);

let userId: string;
let strangerId: string;
/** Empty structure, receipts below the unlock. */
let collectingBudgetId: string;
/** Empty structure, receipts across every floor. */
let readyBudgetId: string;
/** Existing structure: category + flow + monthly schedule. */
let builtBudgetId: string;
let builtCategoryId: string;
let builtFlowId: string;
let builtScheduleId: string;

let fpN = 0;

async function seedReceipts(
  budgetId: string,
  seeds: Array<{
    date: string;
    totalCents: number;
    prod: string;
    review?: boolean;
  }>,
): Promise<void> {
  const repo = createReceiptRepository({ firebaseUid: `firebase_${userId}` });
  for (const seed of seeds) {
    fpN += 1;
    const receipt = await repo.create(userId, budgetId, {
      createdBy: userId,
      pst: 'C',
      review: seed.review ?? false,
      mer: 'Kroger',
      merN: 'KROGER',
      dt: seed.date,
      tot: seed.totalCents,
      fp: `fp${fpN}-${RUN_ID}`,
    });
    await repo.insertLineItems(userId, budgetId, receipt!.id, [
      {
        line: 1,
        raw: seed.prod.toUpperCase(),
        nm: seed.prod,
        prod: seed.prod,
        qty: 1,
        tot: seed.totalCents,
      },
    ]);
  }
}

beforeAll(async () => {
  userId = randomUUID();
  strangerId = randomUUID();
  for (const id of [userId, strangerId]) {
    await sql`
      INSERT INTO users (id, firebase_uid, email)
      VALUES (${id}, ${`firebase_${id}`}, ${`proposal-${id}@example.com`})
    `;
  }

  collectingBudgetId = randomUUID();
  readyBudgetId = randomUUID();
  builtBudgetId = randomUUID();
  for (const [id, name] of [
    [collectingBudgetId, 'Proposal Collecting'],
    [readyBudgetId, 'Proposal Ready'],
    [builtBudgetId, 'Proposal Built'],
  ] as const) {
    await sql`
      INSERT INTO budgets (id, name, currency, receipts_first)
      VALUES (${id}, ${name}, 'USD', true)
    `;
    await sql`
      INSERT INTO budget_access (budget_id, shared_with_user_id, shared_with_email, permission, accepted_at)
      VALUES (${id}, ${userId}, ${`proposal-${userId}@example.com`}, 'owner', NOW())
    `;
  }
  // strangerId deliberately has NO budget_access row anywhere.

  // Collecting: 3 milk receipts over 5 days, plus a needs-review receipt
  // that must NOT count toward progress (the reports' eligibility).
  await seedReceipts(collectingBudgetId, [
    { date: '2026-06-01', totalCents: 2500, prod: 'milk' },
    { date: '2026-06-03', totalCents: 2500, prod: 'milk' },
    { date: '2026-06-05', totalCents: 2500, prod: 'milk' },
    { date: '2026-06-04', totalCents: 9999, prod: 'milk', review: true },
  ]);

  // Ready: 5 milk (2500) + 5 apples (2000), 2026-06-01..06-14 inclusive.
  await seedReceipts(readyBudgetId, [
    { date: '2026-06-01', totalCents: 2500, prod: 'milk' },
    { date: '2026-06-02', totalCents: 2500, prod: 'milk' },
    { date: '2026-06-03', totalCents: 2500, prod: 'milk' },
    { date: '2026-06-04', totalCents: 2500, prod: 'milk' },
    { date: '2026-06-05', totalCents: 2500, prod: 'milk' },
    { date: '2026-06-10', totalCents: 2000, prod: 'apples' },
    { date: '2026-06-11', totalCents: 2000, prod: 'apples' },
    { date: '2026-06-12', totalCents: 2000, prod: 'apples' },
    { date: '2026-06-13', totalCents: 2000, prod: 'apples' },
    { date: '2026-06-14', totalCents: 2000, prod: 'apples' },
  ]);

  // Built: real structure rows (category -> flow -> monthly schedule), the
  // exact chain the update diff must walk.
  builtCategoryId = randomUUID();
  await sql`
    INSERT INTO categories (id, budget_id, type, name)
    VALUES (${builtCategoryId}, ${builtBudgetId}, 'E', 'Dairy & eggs')
  `;
  const accountId = randomUUID();
  await sql`
    INSERT INTO accounts (id, budget_id, name)
    VALUES (${accountId}, ${builtBudgetId}, 'Checking')
  `;
  builtFlowId = randomUUID();
  await sql`
    INSERT INTO flows (id, budget_id, account_id, category_id, name)
    VALUES (${builtFlowId}, ${builtBudgetId}, ${accountId}, ${builtCategoryId}, 'Dairy & eggs')
  `;
  builtScheduleId = randomUUID();
  await sql`
    INSERT INTO schedules (id, flow_id, amount, is_repeating, is_weekly, start_date)
    VALUES (${builtScheduleId}, ${builtFlowId}, 5000, true, false, '2026-06-01')
  `;

  // Two more cleanly matched chains whose CADENCE must protect them from a
  // monthly-computed revision: a quarterly schedule (Produce, $900 every 3
  // months) and a twice-a-month schedule (Bakery & grains, $50 on the 1st
  // and the 15th).
  const quarterlyCategoryId = randomUUID();
  await sql`
    INSERT INTO categories (id, budget_id, type, name)
    VALUES (${quarterlyCategoryId}, ${builtBudgetId}, 'E', 'Produce')
  `;
  const quarterlyFlowId = randomUUID();
  await sql`
    INSERT INTO flows (id, budget_id, account_id, category_id, name)
    VALUES (${quarterlyFlowId}, ${builtBudgetId}, ${accountId}, ${quarterlyCategoryId}, 'Produce')
  `;
  await sql`
    INSERT INTO schedules (id, flow_id, amount, is_repeating, is_weekly, interval_every, start_date)
    VALUES (${randomUUID()}, ${quarterlyFlowId}, 90000, true, false, 3, '2026-06-01')
  `;
  const twiceMonthlyCategoryId = randomUUID();
  await sql`
    INSERT INTO categories (id, budget_id, type, name)
    VALUES (${twiceMonthlyCategoryId}, ${builtBudgetId}, 'E', 'Bakery & grains')
  `;
  const twiceMonthlyFlowId = randomUUID();
  await sql`
    INSERT INTO flows (id, budget_id, account_id, category_id, name)
    VALUES (${twiceMonthlyFlowId}, ${builtBudgetId}, ${accountId}, ${twiceMonthlyCategoryId}, 'Bakery & grains')
  `;
  const twiceMonthlyScheduleId = randomUUID();
  await sql`
    INSERT INTO schedules (id, flow_id, amount, is_repeating, is_weekly, start_date)
    VALUES (${twiceMonthlyScheduleId}, ${twiceMonthlyFlowId}, 5000, true, false, '2026-06-01')
  `;
  await sql`
    INSERT INTO schedule_monthly_dates (schedule_id, day_of_month)
    VALUES (${twiceMonthlyScheduleId}, 1), (${twiceMonthlyScheduleId}, 15)
  `;

  // 4 receipts per department over 4 days: every department proposable, far
  // from the unlock.
  await seedReceipts(builtBudgetId, [
    { date: '2026-06-01', totalCents: 2500, prod: 'milk' },
    { date: '2026-06-02', totalCents: 2500, prod: 'milk' },
    { date: '2026-06-03', totalCents: 2500, prod: 'milk' },
    { date: '2026-06-04', totalCents: 2500, prod: 'milk' },
    { date: '2026-06-01', totalCents: 2000, prod: 'apples' },
    { date: '2026-06-02', totalCents: 2000, prod: 'apples' },
    { date: '2026-06-03', totalCents: 2000, prod: 'apples' },
    { date: '2026-06-04', totalCents: 2000, prod: 'apples' },
    { date: '2026-06-01', totalCents: 1000, prod: 'bread' },
    { date: '2026-06-02', totalCents: 1000, prod: 'bread' },
    { date: '2026-06-03', totalCents: 1000, prod: 'bread' },
    { date: '2026-06-04', totalCents: 1000, prod: 'bread' },
  ]);
});

afterAll(async () => {
  for (const id of [collectingBudgetId, readyBudgetId, builtBudgetId]) {
    await sql`DELETE FROM budgets WHERE id = ${id}::uuid`;
  }
  await sql`DELETE FROM users WHERE id IN (${userId}::uuid, ${strangerId}::uuid)`;
});

describe('collecting state', () => {
  test('progress counts only eligible receipts (needs-review excluded)', async () => {
    const result = ReceiptBudgetProposalSchema.parse(
      await buildBudgetProposal(userId, collectingBudgetId, sql),
    );
    expect(result.state).toBe('collecting');
    expect(result.cur).toBe('USD');
    // 3 eligible receipts (the needs-review one never counts), 06-01..06-05.
    expect(result.progress).toEqual({
      receipts: 3,
      spanDays: 5,
      proposableDepartments: 0,
    });
    expect(result.proposals).toEqual([]);
    expect(result.update).toBeNull();
  });
});

describe('ready state', () => {
  test('unlocks at the floors with exact hand-computed early amounts', async () => {
    const result = ReceiptBudgetProposalSchema.parse(
      await buildBudgetProposal(userId, readyBudgetId, sql),
    );
    expect(result.state).toBe('ready');
    expect(result.progress).toEqual({
      receipts: 10,
      spanDays: 14,
      proposableDepartments: 2,
    });
    // Milk 12500c over 14 days: 12500 * (365/12) / 14 = 27157.74 -> $272.
    // Apples 10000c: 10000 * (365/12) / 14 = 21726.19 -> $218.
    expect(
      result.proposals.map((p) => [
        p.dept,
        p.amountCents,
        p.observedTotalCents,
      ]),
    ).toEqual([
      ['dairy-eggs', 27200, 12500],
      ['produce', 21800, 10000],
    ]);
    expect(result.proposals[0].basis).toEqual({
      receipts: 5,
      firstDate: '2026-06-01',
      lastDate: '2026-06-14',
      spanDays: 14,
      method: 'early',
      months: 0,
    });
    expect(result.update).toBeNull();
  });
});

describe('built state', () => {
  test('revises only the plain monthly chain, never other cadences', async () => {
    const result = ReceiptBudgetProposalSchema.parse(
      await buildBudgetProposal(userId, builtBudgetId, sql),
    );
    expect(result.state).toBe('built');
    expect(result.proposals).toEqual([]);
    // Produce (quarterly) and Bakery & grains (twice a month) match cleanly
    // by name but carry non-monthly cadences: no new-category row (the
    // categories exist) and NO revision (their amounts are per quarter /
    // per occurrence, so the monthly amount below would corrupt them).
    expect(result.update!.newCategories).toEqual([]);
    // Milk 10000c over 4 days: 10000 * (365/12) / 4 = 76041.67 -> $761.
    expect(result.update!.amountRevisions).toEqual([
      {
        dept: 'dairy-eggs',
        categoryName: 'Dairy & eggs',
        categoryId: builtCategoryId,
        flowId: builtFlowId,
        flowName: 'Dairy & eggs',
        scheduleId: builtScheduleId,
        currentAmountCents: 5000,
        proposedAmountCents: 76100,
        basis: {
          receipts: 4,
          firstDate: '2026-06-01',
          lastDate: '2026-06-04',
          spanDays: 4,
          method: 'early',
          months: 0,
        },
      },
    ]);
  });
});

describe('RLS', () => {
  test('a stranger gets empty progress and no structure, never data', async () => {
    for (const budgetId of [readyBudgetId, builtBudgetId]) {
      const result = ReceiptBudgetProposalSchema.parse(
        await buildBudgetProposal(strangerId, budgetId, sql),
      );
      // Without budget_access, neither receipts nor structure are visible:
      // the payload is indistinguishable from a brand-new empty budget.
      expect(result).toEqual({
        state: 'collecting',
        cur: 'USD',
        progress: { receipts: 0, spanDays: 0, proposableDepartments: 0 },
        proposals: [],
        update: null,
      });
    }
  });
});
