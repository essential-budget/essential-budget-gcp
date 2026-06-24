/**
 * Receipt close-out (shopping-list + recipes plan, section 7.2, Phase 3).
 * DB-direct against my_eb_app_dev: seeds a real active list + a parsed receipt
 * and runs closeoutShoppingListForReceipt end to end.
 *
 * Proves the close-out contract:
 *   - auto-checks matched OPEN items, records actual + planned price
 *   - matches by product_canonical (within version) then exact name
 *   - idempotent: re-running for the same receipt never double-applies
 *   - reversible + re-parse-safe: a user-unchecked item is NOT re-checked by the
 *     same receipt, but a DIFFERENT receipt can re-check it (a new trip)
 *   - a non-grocery receipt / no match is a no-op
 *   - more than one active list is a no-op (never guesses)
 *   - the estimate-vs-actual summary reflects the latest close-out
 *
 *   DATABASE_URL=postgresql://j@localhost:5432/my_eb_app_dev \
 *     bun test --preload ./test-preload.ts integration-tests/shopping-closeout.test.ts
 */

import { describe, test, expect, beforeEach, afterEach, spyOn } from 'bun:test';
import { sql } from '../src/db/config';
import { randomUUID } from 'crypto';
import { createReceiptRepository } from '../src/repositories/receipt.repository';
import { createShoppingListRepository } from '../src/repositories/shopping-list.repository';
import { closeoutShoppingListForReceipt } from '../src/services/shopping/closeout.service';
import { redisService } from '../src/services/redis';

const FIREBASE_UID = (id: string) => `firebase_${id}`;
const RUN_ID = randomUUID().slice(0, 8);

let userId: string;
let budgetId: string;
const userIds: string[] = [];
const budgetIds: string[] = [];
let publishSpy: ReturnType<typeof spyOn>;

const listRepo = () =>
  createShoppingListRepository({ firebaseUid: FIREBASE_UID(userId) });

async function makeUser(): Promise<string> {
  const id = randomUUID();
  await sql`
    INSERT INTO users (id, firebase_uid, email)
    VALUES (${id}, ${FIREBASE_UID(id)}, ${`closeout-${RUN_ID}-${id.slice(0, 8)}@example.com`})
  `;
  userIds.push(id);
  return id;
}

async function makeBudget(): Promise<string> {
  const id = randomUUID();
  await sql`INSERT INTO budgets (id, name, currency) VALUES (${id}, 'Closeout Test', 'USD')`;
  budgetIds.push(id);
  return id;
}

async function grant(bId: string, uId: string): Promise<void> {
  await sql`
    INSERT INTO budget_access (budget_id, shared_with_user_id, shared_with_email, permission, accepted_at)
    VALUES (${bId}, ${uId}, ${`closeout-${uId}@example.com`}, 'owner', NOW())
  `;
}

/** A completed receipt with priced product lines. */
async function seedReceipt(
  lines: Array<{ prod: string; nm?: string; price: number }>,
): Promise<string> {
  const repo = createReceiptRepository({ firebaseUid: FIREBASE_UID(userId) });
  const r = await repo.create(userId, budgetId, {
    createdBy: userId,
    pst: 'C',
    mer: 'Kroger',
    merN: 'KROGER',
    country: 'US',
    dt: '2026-03-10',
    tot: lines.reduce((s, l) => s + l.price, 0) || 100,
    fp: `fp-${randomUUID().slice(0, 8)}`,
  });
  await repo.insertLineItems(
    userId,
    budgetId,
    r!.id,
    lines.map((l, i) => ({
      line: i + 1,
      raw: (l.nm ?? l.prod).toUpperCase(),
      nm: l.nm ?? l.prod,
      prod: l.prod,
      unitPrice: l.price,
      tot: l.price,
    })),
  );
  return r!.id;
}

async function makeListWith(
  name: string,
  items: Array<{ nm: string; prod?: string }>,
): Promise<string> {
  const repo = listRepo();
  const list = await repo.createList(userId, budgetId, { nm: name });
  for (const it of items)
    await repo.addItem(userId, budgetId, list!.id, {
      nm: it.nm,
      prod: it.prod,
    });
  return list!.id;
}

async function itemState(listId: string) {
  return sql<
    {
      name: string;
      is_checked: boolean;
      closed_out_receipt_id: string | null;
      actual_unit_price: number | null;
    }[]
  >`
    SELECT name, is_checked, closed_out_receipt_id, actual_unit_price
    FROM shopping_list_items WHERE list_id = ${listId}::uuid ORDER BY name
  `;
}

beforeEach(async () => {
  publishSpy = spyOn(redisService, 'publish').mockImplementation(
    () => Promise.resolve() as Promise<never>,
  );
  userId = await makeUser();
  budgetId = await makeBudget();
  await grant(budgetId, userId);
});

afterEach(async () => {
  publishSpy.mockRestore();
  if (budgetIds.length)
    await sql`DELETE FROM budgets WHERE id = ANY(${budgetIds}::uuid[])`;
  if (userIds.length)
    await sql`DELETE FROM users WHERE id = ANY(${userIds}::uuid[])`;
  userIds.length = 0;
  budgetIds.length = 0;
});

describe('receipt close-out', () => {
  test('auto-checks matched items, records actuals, and summarizes planned vs actual', async () => {
    const listId = await makeListWith('Groceries', [
      { nm: 'Milk', prod: 'milk' },
      { nm: 'Eggs', prod: 'eggs' },
      { nm: 'Birthday candles' }, // unkeyed, not on the receipt -> stays open
    ]);
    const receiptId = await seedReceipt([
      { prod: 'milk', price: 320 },
      { prod: 'eggs', price: 270 },
    ]);

    const res = await closeoutShoppingListForReceipt({
      pgUserId: userId,
      budgetId,
      receiptId,
      firebaseUid: FIREBASE_UID(userId),
    });
    expect(res.applied).toBe(true);
    expect(res.matchedCount).toBe(2);

    const state = await itemState(listId);
    const milk = state.find((s) => s.name === 'Milk')!;
    const eggs = state.find((s) => s.name === 'Eggs')!;
    const candles = state.find((s) => s.name === 'Birthday candles')!;
    expect(milk.is_checked).toBe(true);
    expect(milk.closed_out_receipt_id).toBe(receiptId);
    expect(milk.actual_unit_price).toBe(320);
    expect(eggs.is_checked).toBe(true);
    expect(eggs.actual_unit_price).toBe(270);
    expect(candles.is_checked).toBe(false); // never matched

    const summary = await listRepo().getCloseoutSummary(
      userId,
      budgetId,
      listId,
    );
    expect(summary).not.toBeNull();
    expect(summary!.receiptId).toBe(receiptId);
    expect(summary!.matchedCount).toBe(2);
    expect(summary!.actualTotal).toBe(590); // 320 + 270 (qty 1 each)
  });

  test('is idempotent: re-running for the same receipt checks nothing more', async () => {
    await makeListWith('Groceries', [{ nm: 'Milk', prod: 'milk' }]);
    const receiptId = await seedReceipt([{ prod: 'milk', price: 300 }]);

    const first = await closeoutShoppingListForReceipt({
      pgUserId: userId,
      budgetId,
      receiptId,
      firebaseUid: FIREBASE_UID(userId),
    });
    expect(first.matchedCount).toBe(1);

    const second = await closeoutShoppingListForReceipt({
      pgUserId: userId,
      budgetId,
      receiptId,
      firebaseUid: FIREBASE_UID(userId),
    });
    expect(second.matchedCount).toBe(0); // already closed out by this receipt
  });

  test('reversible: a user-unchecked item is not re-checked by the same receipt, but a new receipt can', async () => {
    const listId = await makeListWith('Groceries', [
      { nm: 'Milk', prod: 'milk' },
    ]);
    const receiptId = await seedReceipt([{ prod: 'milk', price: 300 }]);
    await closeoutShoppingListForReceipt({
      pgUserId: userId,
      budgetId,
      receiptId,
      firebaseUid: FIREBASE_UID(userId),
    });

    // The user unchecks it.
    await sql`UPDATE shopping_list_items SET is_checked = false WHERE list_id = ${listId}::uuid`;

    // Re-parsing the SAME receipt must not fight the user.
    const again = await closeoutShoppingListForReceipt({
      pgUserId: userId,
      budgetId,
      receiptId,
      firebaseUid: FIREBASE_UID(userId),
    });
    expect(again.matchedCount).toBe(0);
    expect((await itemState(listId))[0].is_checked).toBe(false);

    // A DIFFERENT receipt (a new trip) CAN re-check it.
    const receipt2 = await seedReceipt([{ prod: 'milk', price: 310 }]);
    const trip2 = await closeoutShoppingListForReceipt({
      pgUserId: userId,
      budgetId,
      receiptId: receipt2,
      firebaseUid: FIREBASE_UID(userId),
    });
    expect(trip2.matchedCount).toBe(1);
    const after = (await itemState(listId))[0];
    expect(after.is_checked).toBe(true);
    expect(after.closed_out_receipt_id).toBe(receipt2);
    expect(after.actual_unit_price).toBe(310);
  });

  test('a non-grocery receipt (no matches) is a no-op', async () => {
    const listId = await makeListWith('Groceries', [
      { nm: 'Milk', prod: 'milk' },
    ]);
    const receiptId = await seedReceipt([
      { prod: 'motor_oil', nm: 'Motor Oil', price: 1999 },
    ]);
    const res = await closeoutShoppingListForReceipt({
      pgUserId: userId,
      budgetId,
      receiptId,
      firebaseUid: FIREBASE_UID(userId),
    });
    expect(res.applied).toBe(false);
    expect(res.matchedCount).toBe(0);
    expect((await itemState(listId))[0].is_checked).toBe(false);
  });

  test('more than one active list is a no-op (never guesses which)', async () => {
    await makeListWith('Groceries A', [{ nm: 'Milk', prod: 'milk' }]);
    await makeListWith('Groceries B', [{ nm: 'Milk', prod: 'milk' }]);
    const receiptId = await seedReceipt([{ prod: 'milk', price: 300 }]);
    const res = await closeoutShoppingListForReceipt({
      pgUserId: userId,
      budgetId,
      receiptId,
      firebaseUid: FIREBASE_UID(userId),
    });
    expect(res.applied).toBe(false);
    expect(res.matchedCount).toBe(0);
  });

  test('an archived list is not a close-out target', async () => {
    const listId = await makeListWith('Old list', [
      { nm: 'Milk', prod: 'milk' },
    ]);
    await listRepo().updateList(userId, budgetId, listId, { arch: true });
    const receiptId = await seedReceipt([{ prod: 'milk', price: 300 }]);
    const res = await closeoutShoppingListForReceipt({
      pgUserId: userId,
      budgetId,
      receiptId,
      firebaseUid: FIREBASE_UID(userId),
    });
    expect(res.applied).toBe(false);
  });
});
