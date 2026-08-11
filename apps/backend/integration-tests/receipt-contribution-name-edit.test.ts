/**
 * A name correction must not cost the receipt its community contribution
 * (receipt identity layer I.0, decision I8 / owner decision OD-1), and an edit
 * that DOES reach shared data must still withdraw it.
 *
 * `receipts.user_corrected` is the community price pool's manipulation guard:
 * `receipt-contribution.job.ts` excludes a corrected receipt entirely, so
 * nothing a user typed can be aggregated into another household's price data.
 * Until this slice the line-items editor set that flag on ANY save, which meant
 * fixing a misread product NAME withdrew the whole receipt - penalising exactly
 * the behaviour the identity layer depends on, for an edit that cannot reach
 * shared data because the display name is not part of it.
 *
 * The proof is a PAIR, not an assertion in prose, and it runs against a real
 * database and the real contribution job:
 *
 *   - a name-only save leaves the receipt eligible and its facts in place;
 *   - a save that changes a line's price (or its canonical product, quantity or
 *     unit) still sets the flag and the job removes the facts.
 *
 * Without the second half the first would pass just as well if the flag had
 * been deleted outright, which is why they are one test file and, where the
 * behaviour is the same receipt, one test.
 *
 *   DATABASE_URL=postgresql://localhost:5432/my_eb_app_test \
 *     bun test integration-tests/receipt-contribution-name-edit.test.ts
 */

import { describe, test, expect, beforeEach, afterEach } from 'bun:test';
import { sql } from '../src/db/config';
import { randomUUID } from 'crypto';
import { createReceiptRepository } from '../src/repositories/receipt.repository';
import { runReceiptContributionJob } from '../src/jobs/receipt-contribution.job';
import { contributorKey } from '../src/services/community-contributor-key';
import { redisService } from '../src/services/redis';
import { spyOn } from 'bun:test';

// A fixed salt for this suite's one-way contributor/receipt keys; the real one
// comes from RECEIPT_CONTRIBUTOR_KEY_SECRET in the environment.
const TEST_SECRET = 'contribution-name-edit-secret'; // pragma: allowlist secret
const FIREBASE_UID = (id: string) => `firebase_${id}`;

let scannerId: string;
let budgetId: string;
let publishSpy: ReturnType<typeof spyOn>;
const allUserIds: string[] = [];
const allBudgetIds: string[] = [];

const repo = () =>
  createReceiptRepository({ firebaseUid: FIREBASE_UID(scannerId) });

/**
 * Two measure-basis lines: since migration 108 only those pool, so these are
 * the lines that actually become `shared_price_facts`.
 */
const MILK = {
  line: 1,
  raw: 'GV MILK GAL',
  nm: 'Milk',
  prod: 'milk',
  qty: 1,
  unit: 'gal',
  tot: 300,
};
const EGGS = {
  line: 2,
  raw: 'GV EGGS LG 12',
  nm: 'Eggs',
  prod: 'eggs',
  qty: 12,
  unit: 'ct',
  tot: 250,
};
// The receipt's printed money, chosen so the two lines RECONCILE: the editor
// save re-runs the reconciliation guard, and a receipt left needing review is
// ineligible for a reason that has nothing to do with this slice.
const TOTALS = { sub: 550, tax: 0, tot: 550 };

async function makeUser(): Promise<string> {
  const id = randomUUID();
  await sql`
    INSERT INTO users (id, firebase_uid, email)
    VALUES (${id}, ${FIREBASE_UID(id)}, ${`contrib-name-edit-${id}@example.com`})
  `;
  allUserIds.push(id);
  return id;
}

async function makeBudget(uId: string): Promise<string> {
  const id = randomUUID();
  await sql`INSERT INTO budgets (id, name, currency) VALUES (${id}, 'Name edit', 'USD')`;
  await sql`
    INSERT INTO budget_access (budget_id, shared_with_user_id, shared_with_email, permission, accepted_at)
    VALUES (${id}, ${uId}, ${`contrib-name-edit-${uId}@example.com`}, 'owner', NOW())
  `;
  allBudgetIds.push(id);
  return id;
}

async function setSharing(uId: string): Promise<void> {
  await sql`
    INSERT INTO receipt_share_settings (user_id, enabled, decided_at, enabled_at, consent_version)
    VALUES (${uId}, true, now(), now(), 1)
    ON CONFLICT (user_id) DO UPDATE SET enabled = true, updated_at = now()
  `;
}

/** A completed, eligible receipt carrying the two poolable lines. */
async function seedEligibleReceipt(): Promise<string> {
  const r = await repo().create(scannerId, budgetId, {
    createdBy: scannerId,
    pst: 'C',
    country: 'US',
    state: 'ID',
    city: 'Boise',
    postal: '83702',
    dt: '2026-03-10',
    fp: `fp-${randomUUID().slice(0, 8)}`,
    ...TOTALS,
  });
  await repo().insertLineItems(scannerId, budgetId, r!.id, [MILK, EGGS]);
  return r!.id;
}

function run() {
  return runReceiptContributionJob({
    sql,
    secret: TEST_SECRET,
    now: () => new Date(),
  });
}

async function factCount(): Promise<number> {
  const rows = await sql<Array<{ id: string }>>`
    SELECT id FROM shared_price_facts
    WHERE contributor_key = ${contributorKey(scannerId, TEST_SECRET)}
  `;
  return rows.length;
}

/** The rates the pool currently holds for this scanner, product by product. */
async function pooledRates(): Promise<Array<[string, string]>> {
  const rows = await sql<
    Array<{ product_canonical: string; unit_price: string }>
  >`
    SELECT product_canonical, unit_price::text AS unit_price
    FROM shared_price_facts
    WHERE contributor_key = ${contributorKey(scannerId, TEST_SECRET)}
    ORDER BY product_canonical
  `;
  return rows.map((r) => [r.product_canonical, r.unit_price]);
}

async function receiptFlags(
  receiptId: string,
): Promise<{ corrected: boolean; review: boolean }> {
  const [row] = await sql<
    Array<{ user_corrected: boolean; needs_review: boolean }>
  >`
    SELECT user_corrected, needs_review FROM receipts WHERE id = ${receiptId}::uuid
  `;
  return { corrected: row!.user_corrected, review: row!.needs_review };
}

async function storedNames(receiptId: string): Promise<string[]> {
  const rows = await sql<Array<{ name_normalized: string | null }>>`
    SELECT name_normalized FROM receipt_line_items
    WHERE receipt_id = ${receiptId}::uuid ORDER BY line_no
  `;
  return rows.map((r) => r.name_normalized ?? '');
}

beforeEach(async () => {
  publishSpy = spyOn(redisService, 'publish').mockImplementation(
    () => Promise.resolve() as Promise<never>,
  );
  await sql`DELETE FROM shared_price_contribution_queue WHERE enqueued_at < now()`;
  scannerId = await makeUser();
  budgetId = await makeBudget(scannerId);
  await setSharing(scannerId);
});

afterEach(async () => {
  publishSpy.mockRestore();
  const keys = allUserIds.map((id) => contributorKey(id, TEST_SECRET));
  await sql`DELETE FROM shared_price_facts WHERE contributor_key = ANY(${keys}::text[])`;
  await sql`DELETE FROM receipt_share_settings WHERE user_id = ANY(${allUserIds}::uuid[])`;
  await sql`DELETE FROM budgets WHERE id = ANY(${allBudgetIds}::uuid[])`;
  await sql`DELETE FROM users WHERE id = ANY(${allUserIds}::uuid[])`;
  await sql`DELETE FROM shared_price_contribution_queue WHERE enqueued_at < now()`;
  allUserIds.length = 0;
  allBudgetIds.length = 0;
});

describe('a name correction and the community pool (I8 / OD-1)', () => {
  test('a name-only save keeps the receipt eligible; a price save withdraws it', async () => {
    const receiptId = await seedEligibleReceipt();
    await run();
    const contributed = await pooledRates();
    expect(contributed.length).toBe(2);

    // 1. The user fixes what the scanner called the milk, and nothing else.
    await repo().replaceLineItems(scannerId, budgetId, receiptId, [
      { ...MILK, nm: 'Whole Milk, 1 gal' },
      EGGS,
    ]);
    // The save really happened: the stored name changed.
    expect(await storedNames(receiptId)).toEqual(['Whole Milk, 1 gal', 'Eggs']);
    expect(await receiptFlags(receiptId)).toEqual({
      corrected: false,
      review: false,
    });

    await run();
    // Still contributing, and contributing the SAME rates: the name was never
    // part of what the pool holds, so nothing about the facts moved either.
    expect(await pooledRates()).toEqual(contributed);

    // 2. The same user now corrects the milk's PRICE, which is exactly what the
    // pool aggregates. The manipulation guard fires and the facts go.
    await repo().replaceLineItems(scannerId, budgetId, receiptId, [
      { ...MILK, nm: 'Whole Milk, 1 gal', tot: 450 },
      { ...EGGS, tot: 100 }, // keeps the receipt summing to 550, so review stays clear
    ]);
    expect(await receiptFlags(receiptId)).toEqual({
      corrected: true,
      review: false,
    });

    await run();
    expect(await factCount()).toBe(0);
  });

  test('changing the canonical product withdraws the receipt', async () => {
    // `product_canonical` is the key every pooled fact is filed under, so a
    // correction to it is a change to shared data even though the money did
    // not move.
    const receiptId = await seedEligibleReceipt();
    await run();
    expect(await factCount()).toBe(2);

    await repo().replaceLineItems(scannerId, budgetId, receiptId, [
      { ...MILK, prod: 'cream' },
      EGGS,
    ]);
    expect((await receiptFlags(receiptId)).corrected).toBe(true);

    await run();
    expect(await factCount()).toBe(0);
  });

  test('clearing a name withdraws the receipt, because it clears the product too', async () => {
    // The trap this slice had to avoid: judged on the PAYLOAD this is a
    // name-only edit, but `insertLineItems` withdraws the canonical product
    // from a line with no usable name (S5/D6), so the pool loses a fact.
    const receiptId = await seedEligibleReceipt();
    await run();
    expect(await factCount()).toBe(2);

    await repo().replaceLineItems(scannerId, budgetId, receiptId, [
      { ...MILK, nm: undefined },
      EGGS,
    ]);
    expect(await storedNames(receiptId)).toEqual(['', 'Eggs']);
    expect((await receiptFlags(receiptId)).corrected).toBe(true);

    await run();
    expect(await factCount()).toBe(0);
  });

  test('a save that changes nothing leaves the receipt eligible', async () => {
    // Opening the editor and pressing Save is not a correction.
    const receiptId = await seedEligibleReceipt();
    await run();
    const contributed = await pooledRates();
    expect(contributed.length).toBe(2);

    await repo().replaceLineItems(scannerId, budgetId, receiptId, [MILK, EGGS]);
    expect((await receiptFlags(receiptId)).corrected).toBe(false);

    await run();
    expect(await pooledRates()).toEqual(contributed);
  });

  test('a name-only save never clears a correction an earlier price edit recorded', async () => {
    // Monotonic by design: otherwise a hand-typed price could be laundered
    // back into the pool by a second, innocent-looking save.
    const receiptId = await seedEligibleReceipt();
    await repo().replaceLineItems(scannerId, budgetId, receiptId, [
      { ...MILK, tot: 450 },
      { ...EGGS, tot: 100 },
    ]);
    expect((await receiptFlags(receiptId)).corrected).toBe(true);

    await repo().replaceLineItems(scannerId, budgetId, receiptId, [
      { ...MILK, nm: 'Whole Milk, 1 gal', tot: 450 },
      { ...EGGS, tot: 100 },
    ]);
    expect((await receiptFlags(receiptId)).corrected).toBe(true);

    await run();
    expect(await factCount()).toBe(0);
  });
});
