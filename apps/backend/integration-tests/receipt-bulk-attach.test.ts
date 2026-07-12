/**
 * Bulk-attach acceptance flow (Plan 3 B-3) against a real DB.
 *
 * computeBatchMatchedEvents surfaces exactly the unlinked parsed receipts that
 * have a match (held / failed / duplicate / already-linked / no-match rows are
 * never offered), and bulkAttachReceipts links the accepted set in one
 * RLS-atomic transaction: Annotation mode (no transaction generated), already-
 * linked / vanished targets skipped rather than failing the rest, idempotent,
 * RLS-scoped, and - the one place batch-tagged rows do this - publishing the
 * linked rows over the chunked bulk SSE tier so the main list refreshes live.
 *
 * The item + weekly schedule anchored to today mirrors receipt-attach.test.ts
 * so the deterministic stage-3 matcher produces the candidate.
 */

import {
  describe,
  test,
  expect,
  beforeAll,
  afterAll,
  beforeEach,
  afterEach,
  spyOn,
} from 'bun:test';
import { sql } from '../src/db/config';
import { randomUUID } from 'crypto';
import { createReceiptRepository } from '../src/repositories/receipt.repository';
import { computeBatchMatchedEvents } from '../src/services/receipt-suggest.service';
import { redisService } from '../src/services/redis';

const FIREBASE_UID = (id: string) => `firebase_${id}`;
const RUN_ID = randomUUID().slice(0, 8);
const TODAY = new Date().toISOString().split('T')[0];

let userId: string;
let strangerId: string;
let budgetId: string;
let accountId: string;
let categoryId: string;
let itemId: string;
let scheduleId: string;

let publishSpy: ReturnType<typeof spyOn>;
let publishedEvents: Array<{
  eventType: string;
  operation?: string;
  data?: unknown;
}>;

function repo(asUser = userId) {
  return createReceiptRepository({ firebaseUid: FIREBASE_UID(asUser) });
}

/** A batch receipt at a given status; defaults match the seeded schedule. */
async function seedBatchReceipt(
  batchId: string,
  overrides: {
    pst?: 'P' | 'C' | 'F' | 'H';
    tot?: number;
    mer?: string;
    schId?: string;
    pos?: number;
    dupeOf?: string;
  } = {},
) {
  const pst = overrides.pst ?? 'C';
  const mer = overrides.mer ?? 'Groceries Run Market';
  const parsed =
    pst === 'C'
      ? {
          dt: TODAY,
          tot: overrides.tot ?? 5000,
          mer,
          merN: mer.toUpperCase(),
          fp: 'fp-' + randomUUID().slice(0, 12),
        }
      : {};
  const receipt = await repo().create(userId, budgetId, {
    pst,
    createdBy: userId,
    uploadBatchId: batchId,
    ...parsed,
    ...(overrides.schId && {
      schId: overrides.schId,
      pos: overrides.pos ?? 0,
      mode: 'A' as const,
    }),
    ...(overrides.dupeOf && { dupeOf: overrides.dupeOf }),
  });
  expect(receipt).not.toBeNull();
  return receipt!;
}

beforeAll(async () => {
  userId = randomUUID();
  strangerId = randomUUID();
  await sql`
    INSERT INTO users (id, firebase_uid, email) VALUES
      (${userId}, ${FIREBASE_UID(userId)}, ${`bulk-attach-${RUN_ID}@example.com`}),
      (${strangerId}, ${FIREBASE_UID(strangerId)}, ${`bulk-attach-stranger-${RUN_ID}@example.com`})
  `;
  budgetId = randomUUID();
  await sql`INSERT INTO budgets (id, name, currency) VALUES (${budgetId}, 'Bulk Attach Test', 'USD')`;
  await sql`
    INSERT INTO budget_access (budget_id, shared_with_user_id, shared_with_email, permission, accepted_at)
    VALUES (${budgetId}, ${userId}, ${`bulk-attach-${RUN_ID}@example.com`}, 'owner', NOW())
  `;
  accountId = randomUUID();
  await sql`INSERT INTO accounts (id, budget_id, name, balance, sort_order) VALUES (${accountId}, ${budgetId}, 'Checking', 100000, 0)`;
  categoryId = randomUUID();
  await sql`INSERT INTO categories (id, budget_id, name, type, sort_order) VALUES (${categoryId}, ${budgetId}, 'Groceries', 'E', 0)`;
  itemId = randomUUID();
  await sql`
    INSERT INTO flows (id, budget_id, account_id, category_id, name, track_actuals, auto_pay, sort_order)
    VALUES (${itemId}, ${budgetId}, ${accountId}, ${categoryId}, 'Groceries Run', false, false, 0)
  `;
  scheduleId = randomUUID();
  await sql`
    INSERT INTO schedules (id, flow_id, amount, is_repeating, is_weekly, interval_every, start_date)
    VALUES (${scheduleId}, ${itemId}, 5000, true, true, 1, (NOW() - interval '21 days')::date)
  `;
  await sql`
    INSERT INTO schedule_weekdays (schedule_id, day_of_week)
    VALUES (${scheduleId}, ${new Date().getUTCDay() + 1})
  `;
});

afterAll(async () => {
  await sql`DELETE FROM budgets WHERE id = ${budgetId}`;
  await sql`DELETE FROM users WHERE id IN (${userId}, ${strangerId})`;
});

beforeEach(() => {
  publishedEvents = [];
  publishSpy = spyOn(redisService, 'publish').mockImplementation(
    (_topic: string, event: unknown) => {
      publishedEvents.push(
        event as { eventType: string; operation?: string; data?: unknown },
      );
      return Promise.resolve() as Promise<never>;
    },
  );
});
afterEach(async () => {
  publishSpy.mockRestore();
  await sql`DELETE FROM receipts WHERE budget_id = ${budgetId}`;
});

describe('computeBatchMatchedEvents', () => {
  test('offers only unlinked parsed non-duplicate receipts that match', async () => {
    const batchId = randomUUID();
    const match = await seedBatchReceipt(batchId); // C, matches -> candidate
    await seedBatchReceipt(batchId, { schId: scheduleId, pos: 5 }); // linked
    await seedBatchReceipt(batchId, { pst: 'H' }); // held
    await seedBatchReceipt(batchId, { pst: 'F' }); // failed
    await seedBatchReceipt(batchId, { dupeOf: match.id }); // flagged duplicate
    // Distinct merchant + far-off amount: no transaction, merchant, or
    // matcher signal, so genuinely no suggestion.
    await seedBatchReceipt(batchId, { mer: 'Unrelated Cafe', tot: 999999 });

    const receipts = await repo().listBatchReceipts(userId, budgetId, batchId);
    const candidates = await computeBatchMatchedEvents(
      userId,
      budgetId,
      receipts,
    );

    expect(candidates).toHaveLength(1);
    expect(candidates[0].receiptId).toBe(match.id);
    expect(candidates[0].suggestion.schId).toBe(scheduleId);
    expect(candidates[0].merchant).toBe('Groceries Run Market');
  });
});

describe('bulkAttachReceipts', () => {
  test('links Annotation-mode, chunked bulk SSE, no transaction generated', async () => {
    const batchId = randomUUID();
    const r1 = await seedBatchReceipt(batchId);
    const r2 = await seedBatchReceipt(batchId);
    publishedEvents = []; // ignore the create publishes

    const { attached, skipped } = await repo().bulkAttachReceipts(
      userId,
      budgetId,
      [
        { receiptId: r1.id, schId: scheduleId, pos: 3 },
        { receiptId: r2.id, schId: scheduleId, pos: 4 },
      ],
    );
    expect(attached.length).toBe(2);
    expect(skipped).toHaveLength(0);
    expect(attached.every((r) => r.mode === 'A')).toBe(true);

    // Persisted as Annotation links with bumped versions.
    const rows = await sql<
      Array<{ schedule_id: string; attach_mode: string; version: number }>
    >`SELECT schedule_id, attach_mode, version FROM receipts WHERE id IN (${r1.id}, ${r2.id})`;
    expect(rows.every((row) => row.schedule_id === scheduleId)).toBe(true);
    expect(rows.every((row) => row.attach_mode.trim() === 'A')).toBe(true);

    // Annotation never generates a transaction.
    const [{ count }] = await sql<Array<{ count: string }>>`
      SELECT COUNT(*) AS count FROM transactions WHERE schedule_id = ${scheduleId}
    `;
    expect(Number(count)).toBe(0);

    // Linked rows ride the chunked bulk tier even though they are batch-tagged.
    const bulk = publishedEvents.filter((e) => e.eventType === 'receipt-bulk');
    expect(bulk).toHaveLength(1);
    expect(
      (bulk[0].data as Array<{ id: string }>).map((s) => s.id).sort(),
    ).toEqual([r1.id, r2.id].sort());
  });

  test('skips already-linked and vanished targets, never failing the rest', async () => {
    const batchId = randomUUID();
    const fresh = await seedBatchReceipt(batchId);
    const linked = await seedBatchReceipt(batchId);
    // Pre-link `linked` so the second attempt must skip it.
    await repo().bulkAttachReceipts(userId, budgetId, [
      { receiptId: linked.id, schId: scheduleId, pos: 1 },
    ]);

    const { attached, skipped } = await repo().bulkAttachReceipts(
      userId,
      budgetId,
      [
        { receiptId: fresh.id, schId: scheduleId, pos: 2 },
        { receiptId: linked.id, schId: scheduleId, pos: 9 }, // already linked
        { receiptId: fresh.id, schId: randomUUID(), pos: 2 }, // schedule vanished + now linked
      ],
    );
    expect(attached.map((r) => r.id)).toEqual([fresh.id]);
    expect(skipped).toContain(linked.id);
    expect(skipped.length).toBe(2);
  });

  test('D8 exclusivity: skips a bank-match target whose receipt already itemized-posted; annotation target still links', async () => {
    const batchId = randomUUID();
    const posted = await seedBatchReceipt(batchId);
    const plain = await seedBatchReceipt(batchId);
    // `posted` already itemized-posted (an open receipt_id-tagged transaction that
    // moved the balance). A bulk bank-match onto it must be skipped, not link it.
    await sql`
      INSERT INTO transactions (budget_id, flow_id, schedule_id, "position", amount, date, description, source, receipt_id, in_history)
      VALUES (${budgetId}, ${itemId}, ${scheduleId}, 0, 500, ${TODAY}, 'itemized', 'manual', ${posted.id}::uuid, false)
    `;

    const { attached, skipped } = await repo().bulkAttachReceipts(
      userId,
      budgetId,
      [
        // bank-match (txHash) onto a receipt that already posted -> skipped (D8)
        {
          receiptId: posted.id,
          schId: scheduleId,
          pos: 8,
          txHash: 'banktxhash000088',
        },
        { receiptId: plain.id, schId: scheduleId, pos: 9 }, // annotation -> links
      ],
    );
    expect(attached.map((r) => r.id)).toEqual([plain.id]);
    expect(skipped).toEqual([posted.id]);

    // The posted receipt stayed unlinked AND not bank-matched.
    const [row] = await sql<
      Array<{
        schedule_id: string | null;
        matched_transaction_hash: string | null;
      }>
    >`SELECT schedule_id, matched_transaction_hash FROM receipts WHERE id = ${posted.id}`;
    expect(row.schedule_id).toBeNull();
    expect(row.matched_transaction_hash).toBeNull();

    await sql`DELETE FROM transactions WHERE receipt_id = ${posted.id}::uuid`;
  });

  test('RLS: a non-member links nothing and emits no event', async () => {
    const batchId = randomUUID();
    const r = await seedBatchReceipt(batchId);
    publishedEvents = [];

    const { attached, skipped } = await repo(strangerId).bulkAttachReceipts(
      strangerId,
      budgetId,
      [{ receiptId: r.id, schId: scheduleId, pos: 7 }],
    );
    expect(attached).toHaveLength(0);
    expect(skipped).toEqual([r.id]);
    expect(
      publishedEvents.filter(
        (e) => e.eventType === 'receipt' || e.eventType === 'receipt-bulk',
      ),
    ).toHaveLength(0);

    const [{ schedule_id }] = await sql<Array<{ schedule_id: string | null }>>`
      SELECT schedule_id FROM receipts WHERE id = ${r.id}
    `;
    expect(schedule_id).toBeNull();
  });
});
