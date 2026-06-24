/**
 * Receipt-driven itemized posting (product-budget-item-mapping + tracked-posting
 * plan, Step 3). Proves the additive posting path end to end against a real DB +
 * the shared ItemEventCalculator + the real accumulate-then-resolve engine:
 *
 *   - a receipt's mapped product lines post ONE transaction per tracking Item,
 *     grouped (amount = sum of that Item's line totals), against the Item's open
 *     event for the receipt's period, source='manual' + receipt_id;
 *   - it accumulates (event stays open while sum < budgeted);
 *   - re-parsing the same receipt is a no-op (deterministic hash);
 *   - a non-tracking mapped Item posts nothing (M6); unmapped products post nothing.
 *
 * DB-direct. Time is frozen so the calculator's "today" is deterministic and the
 * receipt date lands inside an open monthly period.
 */

process.env.TZ = 'UTC';

import {
  describe,
  test,
  expect,
  beforeAll,
  afterAll,
  beforeEach,
  afterEach,
  spyOn,
  setSystemTime,
} from 'bun:test';
import { sql } from '../src/db/config';
import { randomUUID } from 'crypto';
import { postReceiptToTrackedItems } from '../src/services/receipt-itemized-posting.service';
import { reverseReceiptPostings } from '../src/services/receipt-posting-reversal';
import { detectSettlementCandidates } from '../src/services/receipt-reconcile.service';
import { createReceiptRepository } from '../src/repositories/receipt.repository';
import { redisService } from '../src/services/redis';

const RUN = randomUUID().slice(0, 8);
const FROZEN_NOW = new Date('2026-06-15T12:00:00.000Z');
const RECEIPT_DATE = '2026-06-10'; // inside the open June period

let userId: string;
let budgetId: string;
let accountId: string;
let categoryId: string;
let trackItemId: string; // track_actuals = true, monthly $200 budget
let nonTrackItemId: string; // track_actuals = false
let receiptId: string;
let publishSpy: ReturnType<typeof spyOn>;

async function txnsForReceipt(): Promise<
  Array<{
    item_id: string;
    amount: number;
    source: string;
    in_history: boolean;
  }>
> {
  return sql`
    SELECT item_id, amount::int AS amount, source, in_history
    FROM transactions WHERE receipt_id = ${receiptId}::uuid
    ORDER BY item_id
  ` as unknown as Promise<
    Array<{
      item_id: string;
      amount: number;
      source: string;
      in_history: boolean;
    }>
  >;
}

beforeAll(async () => {
  userId = randomUUID();
  budgetId = randomUUID();
  accountId = randomUUID();
  categoryId = randomUUID();
  trackItemId = randomUUID();
  nonTrackItemId = randomUUID();
  receiptId = randomUUID();

  await sql`INSERT INTO users (id, firebase_uid, email) VALUES (${userId}, ${'fb_' + userId}, ${`rip-${RUN}@example.com`})`;
  await sql`INSERT INTO budgets (id, name, currency) VALUES (${budgetId}, 'RIP', 'USD')`;
  await sql`
    INSERT INTO budget_access (budget_id, shared_with_user_id, shared_with_email, permission, accepted_at)
    VALUES (${budgetId}, ${userId}, ${`rip-${RUN}@example.com`}, 'owner', NOW())
  `;
  await sql`INSERT INTO accounts (id, budget_id, name, balance, sort_order) VALUES (${accountId}, ${budgetId}, 'Checking', 0, 0)`;
  await sql`INSERT INTO categories (id, budget_id, name, type, sort_order) VALUES (${categoryId}, ${budgetId}, 'Groceries', 'E', 0)`;

  // Tracking item with a monthly $200 schedule starting Jan 1 (so June is open).
  await sql`
    INSERT INTO items (id, budget_id, account_id, category_id, name, track_actuals, sort_order)
    VALUES (${trackItemId}, ${budgetId}, ${accountId}, ${categoryId}, 'Groceries', true, 0)
  `;
  const schId = randomUUID();
  await sql`
    INSERT INTO schedules (id, item_id, amount, is_repeating, is_weekly, interval_every, start_date, has_end, starting_position)
    VALUES (${schId}, ${trackItemId}, 20000, true, false, 1, '2026-01-01', false, 1)
  `;
  await sql`INSERT INTO schedule_monthly_dates (schedule_id, day_of_month) VALUES (${schId}, 1)`;

  // Non-tracking item (a product maps here but it must not post, M6).
  await sql`
    INSERT INTO items (id, budget_id, account_id, category_id, name, track_actuals, sort_order)
    VALUES (${nonTrackItemId}, ${budgetId}, ${accountId}, ${categoryId}, 'Paper Goods', false, 1)
  `;

  // Receipt + lines: milk + bread -> tracking item (800c), towels -> non-tracking
  // (1200c), a discount line that must be excluded.
  await sql`INSERT INTO receipts (id, budget_id, receipt_date, merchant_raw, merchant_normalized, total_amount) VALUES (${receiptId}, ${budgetId}, ${RECEIPT_DATE}, 'Walmart', 'WALMART', 1900)`;
  await sql`
    INSERT INTO receipt_line_items (receipt_id, budget_id, line_no, raw_text, product_canonical, taxonomy_version, total_price, is_discount)
    VALUES
      (${receiptId}, ${budgetId}, 1, 'MILK', 'milk', 1, 500, false),
      (${receiptId}, ${budgetId}, 2, 'BREAD', 'bread', 1, 300, false),
      (${receiptId}, ${budgetId}, 3, 'TOWELS', 'paper towels', 1, 1200, false),
      (${receiptId}, ${budgetId}, 4, 'COUPON', 'milk', 1, -100, true)
  `;
  await sql`
    INSERT INTO product_budget_mappings (budget_id, product_canonical, taxonomy_version, item_id, source)
    VALUES
      (${budgetId}, 'milk', 1, ${trackItemId}, 'M'),
      (${budgetId}, 'bread', 1, ${trackItemId}, 'M'),
      (${budgetId}, 'paper towels', 1, ${nonTrackItemId}, 'M')
  `;
});

afterAll(async () => {
  await sql`DELETE FROM transactions WHERE budget_id = ${budgetId}`;
  await sql`DELETE FROM transaction_hashes th USING items i WHERE th.item_id = i.id AND i.budget_id = ${budgetId}`;
  await sql`DELETE FROM budgets WHERE id = ${budgetId}`;
  await sql`DELETE FROM users WHERE id = ${userId}`;
});

beforeEach(() => {
  setSystemTime(FROZEN_NOW);
  publishSpy = spyOn(redisService, 'publish').mockImplementation(
    () => Promise.resolve() as Promise<never>,
  );
});
afterEach(() => {
  setSystemTime();
  publishSpy.mockRestore();
});

describe('receipt itemized posting', () => {
  test('posts one grouped transaction for the tracking Item, none for non-tracking', async () => {
    const result = await postReceiptToTrackedItems({
      pgUserId: userId,
      budgetId,
      receiptId,
      firebaseUid: 'fb_' + userId,
    });
    expect(result.posted).toBe(true);
    expect(result.itemsPosted).toBe(1); // only the tracking Item

    const txns = await txnsForReceipt();
    expect(txns).toHaveLength(1);
    expect(txns[0].item_id).toBe(trackItemId);
    expect(txns[0].amount).toBe(800); // milk 500 + bread 300, discount excluded
    expect(txns[0].source).toBe('manual');
    expect(txns[0].in_history).toBe(false); // 800 < 20000 budgeted -> stays open
    // Non-tracking Item never posts (M6).
    expect(txns.some((t) => t.item_id === nonTrackItemId)).toBe(false);
  });

  test('re-parsing the same receipt is a no-op (deterministic hash)', async () => {
    const result = await postReceiptToTrackedItems({
      pgUserId: userId,
      budgetId,
      receiptId,
      firebaseUid: 'fb_' + userId,
    });
    // The engine skips the already-on-file hash; no second transaction.
    expect(result.posted).toBe(false);
    const txns = await txnsForReceipt();
    expect(txns).toHaveLength(1);
    expect(txns[0].amount).toBe(800);
  });

  test('reversal removes the receipt’s open-event transactions', async () => {
    const { removed } = await reverseReceiptPostings({
      pgUserId: userId,
      budgetId,
      receiptId,
    });
    expect(removed).toBe(1);
    expect(await txnsForReceipt()).toHaveLength(0);
  });

  test('after reversal the receipt can post again (hash guard cleared)', async () => {
    const result = await postReceiptToTrackedItems({
      pgUserId: userId,
      budgetId,
      receiptId,
      firebaseUid: 'fb_' + userId,
    });
    expect(result.posted).toBe(true);
    const txns = await txnsForReceipt();
    expect(txns).toHaveLength(1);
    expect(txns[0].amount).toBe(800);
  });
});

describe('receipt settlement re-pointed to itemized (deep double-count guard)', () => {
  // The receipt total (1900) matches an incoming bank charge; the itemized posts
  // already account for the spend, so confirming must NOT add spend again - it
  // marks the bank charge processed so the match pool never offers it.
  const bank = () => ({
    hash: 'bankhash00001900',
    date: '2026-06-12', // inside [receiptDate - 1, receiptDate + 5]
    description: 'WALMART',
    amount: 1900,
    accountId,
  });

  test('detection surfaces a bank charge matching the itemized-posted receipt', async () => {
    // Ensure the receipt has posted (idempotent).
    await postReceiptToTrackedItems({
      pgUserId: userId,
      budgetId,
      receiptId,
      firebaseUid: 'fb_' + userId,
    });
    const candidates = await detectSettlementCandidates(userId, budgetId, [
      bank(),
    ]);
    expect(candidates.some((c) => c.receiptId === receiptId)).toBe(true);
  });

  test('confirm marks the bank charge processed without adding spend', async () => {
    const before = await txnsForReceipt();
    const repo = createReceiptRepository({ firebaseUid: 'fb_' + userId });
    const b = bank();
    const applied = await repo.applySettlement(userId, budgetId, receiptId, {
      hash: b.hash,
      date: b.date,
      description: b.description,
      amount: b.amount,
    });
    expect(applied).not.toBeNull();
    // No new spend transaction: the itemized posts stand.
    expect(await txnsForReceipt()).toHaveLength(before.length);
    // The bank hash is now a processed hash -> it leaves the match pool.
    const seen = await sql`
      SELECT 1 AS ok FROM transaction_hashes WHERE hash = ${b.hash} LIMIT 1
    `;
    expect(seen).toHaveLength(1);
  });

  test('detection no longer surfaces the now-covered bank charge', async () => {
    const candidates = await detectSettlementCandidates(userId, budgetId, [
      bank(),
    ]);
    expect(candidates.some((c) => c.receiptId === receiptId)).toBe(false);
  });
});
