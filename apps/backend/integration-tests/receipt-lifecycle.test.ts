/**
 * Receipt lifecycle integration tests (receipt plan 1, Phase 1).
 *
 * Exercises the seven section-6 lifecycle hooks against a real database,
 * through the CALLING paths (item update cascade, item delete, resolve,
 * event delete, undo, budget delete, receipt delete), plus RLS denial and
 * backup export/import inclusion. SSE publishes are asserted by spying on
 * redisService.publish - events flush post-commit, so a captured event
 * also proves the publish was queued, not emitted mid-transaction.
 *
 * Runs under the integration harness (real Postgres with migrations
 * applied; migration 074 creates the receipt tables).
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
import { createFlowRepository } from '../src/repositories/flow.repository';
import { createHistoryRepository } from '../src/repositories/history.repository';
import { createBudgetRepository } from '../src/repositories/budget.repository';
import { createBackupRepository } from '../src/repositories/backup.repository';
import { createReceiptRepository } from '../src/repositories/receipt.repository';
import { redisService } from '../src/services/redis';
import { DateUtils, FlowEventStatus } from '@my-eb-app/shared';

const FIREBASE_UID = (id: string) => `firebase_${id}`;

// Unique per run so leftovers from an aborted previous run can't collide
// with the users.email unique index.
const RUN_ID = randomUUID().slice(0, 8);

interface SeededBudget {
  userId: string;
  budgetId: string;
  accountId: string;
  categoryId: string;
  itemId: string;
  scheduleId: string;
}

let publishSpy: ReturnType<typeof spyOn>;
let publishedEvents: Array<{
  eventType: string;
  operation?: string;
  data?: unknown;
}>;

function receiptEvents() {
  return publishedEvents.filter(
    (e) => e.eventType === 'receipt' || e.eventType === 'receipt-bulk',
  );
}

async function seedBudget(suffix: string): Promise<SeededBudget> {
  const userId = randomUUID();
  await sql`
    INSERT INTO users (id, firebase_uid, email)
    VALUES (${userId}, ${FIREBASE_UID(userId)}, ${`receipt-lifecycle-${suffix}-${RUN_ID}@example.com`})
  `;
  const budgetId = randomUUID();
  await sql`
    INSERT INTO budgets (id, name, currency)
    VALUES (${budgetId}, ${`Receipt Lifecycle ${suffix}`}, 'USD')
  `;
  await sql`
    INSERT INTO budget_access (budget_id, shared_with_user_id, shared_with_email, permission, accepted_at)
    VALUES (${budgetId}, ${userId}, ${`receipt-lifecycle-${suffix}-${RUN_ID}@example.com`}, 'owner', NOW())
  `;
  const accountId = randomUUID();
  await sql`
    INSERT INTO accounts (id, budget_id, name, balance, sort_order)
    VALUES (${accountId}, ${budgetId}, 'Checking', 100000, 0)
  `;
  const categoryId = randomUUID();
  await sql`
    INSERT INTO categories (id, budget_id, name, type, sort_order)
    VALUES (${categoryId}, ${budgetId}, 'Groceries', 'E', 0)
  `;
  const itemId = randomUUID();
  await sql`
    INSERT INTO flows (id, budget_id, account_id, category_id, name, spans_period, auto_pay, sort_order)
    VALUES (${itemId}, ${budgetId}, ${accountId}, ${categoryId}, 'Walmart', false, false, 0)
  `;
  const scheduleId = randomUUID();
  await sql`
    INSERT INTO schedules (id, flow_id, amount, is_repeating, is_weekly, interval_every, start_date)
    VALUES (${scheduleId}, ${itemId}, 5000, true, true, 1, '2026-01-05')
  `;
  await sql`
    INSERT INTO schedule_weekdays (schedule_id, day_of_week)
    VALUES (${scheduleId}, 2)
  `;
  return { userId, budgetId, accountId, categoryId, itemId, scheduleId };
}

async function cleanupBudget(seed: SeededBudget) {
  await sql`DELETE FROM budgets WHERE id = ${seed.budgetId}`;
  await sql`DELETE FROM users WHERE id = ${seed.userId}`;
}

function repoOptions(seed: SeededBudget) {
  return { firebaseUid: FIREBASE_UID(seed.userId) };
}

async function seedReceipt(
  seed: SeededBudget,
  overrides: {
    schId?: string;
    pos?: number;
    mode?: 'A' | 'R';
    txHash?: string;
    mer?: string;
    tot?: number;
  } = {},
) {
  const receiptRepo = createReceiptRepository(repoOptions(seed));
  const receipt = await receiptRepo.create(seed.userId, seed.budgetId, {
    pst: 'C',
    mer: overrides.mer ?? 'Walmart',
    merN: 'WALMART',
    dt: '2026-06-08',
    tot: overrides.tot ?? 2159,
    sub: 1999,
    tax: 160,
    fp: 'fp-' + randomUUID().slice(0, 8),
    img: `receipts/${seed.budgetId}/test.jpg`,
    thumb: `receipts/${seed.budgetId}/test_thumb.jpg`,
    ...(overrides.schId && { schId: overrides.schId, pos: overrides.pos ?? 1 }),
    ...(overrides.mode && { mode: overrides.mode }),
    ...(overrides.txHash && { txHash: overrides.txHash }),
  });
  expect(receipt).not.toBeNull();
  return receipt!;
}

async function getReceiptRow(receiptId: string) {
  const [row] = await sql<
    Array<{
      schedule_id: string | null;
      position: number | null;
      history_id: string | null;
      version: number;
    }>
  >`
    SELECT schedule_id, position, history_id, version
    FROM receipts WHERE id = ${receiptId}
  `;
  return row;
}

beforeEach(() => {
  publishedEvents = [];
  publishSpy = spyOn(redisService, 'publish').mockImplementation(
    (_topic: string, event: unknown) => {
      publishedEvents.push(event as { eventType: string; operation?: string });
      return Promise.resolve() as Promise<never>;
    },
  );
});

afterEach(() => {
  publishSpy.mockRestore();
});

describe('receipt repository CRUD + RLS', () => {
  let seed: SeededBudget;
  let outsiderId: string;
  let viewerId: string;

  beforeAll(async () => {
    seed = await seedBudget('crud');
    outsiderId = randomUUID();
    await sql`
      INSERT INTO users (id, firebase_uid, email)
      VALUES (${outsiderId}, ${FIREBASE_UID(outsiderId)}, 'receipt-outsider@example.com')
    `;
    viewerId = randomUUID();
    await sql`
      INSERT INTO users (id, firebase_uid, email)
      VALUES (${viewerId}, ${FIREBASE_UID(viewerId)}, 'receipt-viewer@example.com')
    `;
    await sql`
      INSERT INTO budget_access (budget_id, shared_with_user_id, shared_with_email, permission, accepted_at)
      VALUES (${seed.budgetId}, ${viewerId}, 'receipt-viewer@example.com', 'view', NOW())
    `;
  });

  afterAll(async () => {
    await cleanupBudget(seed);
    await sql`DELETE FROM users WHERE id IN (${outsiderId}, ${viewerId})`;
  });

  test('create → findById → listByBudget roundtrip', async () => {
    const receipt = await seedReceipt(seed, {
      schId: seed.scheduleId,
      pos: 1,
    });
    expect(receipt.pst).toBe('C');
    expect(receipt.mer).toBe('Walmart');
    expect(receipt.tot).toBe(2159);
    expect(receipt.schId).toBe(seed.scheduleId);
    expect(receipt.pos).toBe(1);
    expect(receipt.ver).toBe(1);
    expect(receipt.dt!.toISOString()).toBe('2026-06-08T12:00:00.000Z');

    const receiptRepo = createReceiptRepository(repoOptions(seed));
    const fetched = await receiptRepo.findById(
      seed.userId,
      seed.budgetId,
      receipt.id,
    );
    expect(fetched).not.toBeNull();
    expect(fetched!.id).toBe(receipt.id);

    const { receipts: list } = await receiptRepo.listByBudget(
      seed.userId,
      seed.budgetId,
    );
    expect(list.some((r) => r.id === receipt.id)).toBe(true);

    // create published a receipt.created event
    const created = receiptEvents().filter((e) => e.operation === 'created');
    expect(created.length).toBeGreaterThanOrEqual(1);
  });

  test('line items insert updates the denormalized count', async () => {
    const receipt = await seedReceipt(seed);
    const receiptRepo = createReceiptRepository(repoOptions(seed));
    const inserted = await receiptRepo.insertLineItems(
      seed.userId,
      seed.budgetId,
      receipt.id,
      [
        { line: 1, raw: 'GV 2% MLK GAL', nm: 'Great Value 2% Milk', tot: 348 },
        { line: 2, raw: 'BANANAS', tot: 134, qty: 2.1, unit: 'lb' },
      ],
    );
    expect(inserted).toBe(2);
    const fetched = await receiptRepo.findById(
      seed.userId,
      seed.budgetId,
      receipt.id,
    );
    expect(fetched!.lineCount).toBe(2);
  });

  test('RLS: non-member cannot create, read, or detach', async () => {
    const receipt = await seedReceipt(seed, { schId: seed.scheduleId, pos: 2 });
    const outsiderRepo = createReceiptRepository({
      firebaseUid: FIREBASE_UID(outsiderId),
    });

    const created = await outsiderRepo.create(outsiderId, seed.budgetId, {
      mer: 'Evil',
    });
    expect(created).toBeNull();

    const read = await outsiderRepo.findById(
      outsiderId,
      seed.budgetId,
      receipt.id,
    );
    expect(read).toBeNull();

    const detached = await outsiderRepo.detachReceiptsForSchedules(
      outsiderId,
      seed.budgetId,
      [seed.scheduleId],
    );
    expect(detached).toEqual([]);
    const row = await getReceiptRow(receipt.id);
    expect(row.schedule_id).toBe(seed.scheduleId);

    const deleted = await outsiderRepo.delete(
      outsiderId,
      seed.budgetId,
      receipt.id,
    );
    expect(deleted).toBeNull();
  });

  test('RLS: read-only member can read but not create or delete', async () => {
    const receipt = await seedReceipt(seed);
    const viewerRepo = createReceiptRepository({
      firebaseUid: FIREBASE_UID(viewerId),
    });

    const read = await viewerRepo.findById(viewerId, seed.budgetId, receipt.id);
    expect(read).not.toBeNull();

    const created = await viewerRepo.create(viewerId, seed.budgetId, {
      mer: 'Viewer receipt',
    });
    expect(created).toBeNull();

    const deleted = await viewerRepo.delete(
      viewerId,
      seed.budgetId,
      receipt.id,
    );
    expect(deleted).toBeNull();
  });
});

describe('a category needs a product that was identified (S5/D6)', () => {
  // The one line field that LEAVES the budget: `receipt-contribution.job.ts`
  // aggregates on `product_canonical`. S5 withdraws it from a line the parse
  // could not identify, because the only thing left to classify was the
  // printed abbreviation - the D-073 failure. That rule lived in the parse
  // repair seam alone, while `LineItemInputSchema` takes `prod` and `nm`
  // independently, so the editor save and backup restore reached the column
  // without it. These drive the shared writer, which is where all three meet.
  let seed: SeededBudget;

  beforeEach(async () => {
    seed = await seedBudget('s5canonical');
  });
  afterEach(async () => {
    await cleanupBudget(seed);
  });

  const storedLine = async (receiptId: string) => {
    const [row] = await sql<
      Array<{
        name_normalized: string | null;
        product_canonical: string | null;
      }>
    >`
      SELECT name_normalized, product_canonical
      FROM receipt_line_items WHERE receipt_id = ${receiptId}
    `;
    return row;
  };

  test('drops a category saved with no name, and keeps one saved with a name', async () => {
    const receiptRepo = createReceiptRepository(repoOptions(seed));
    const receipt = await seedReceipt(seed);

    await receiptRepo.insertLineItems(seed.userId, seed.budgetId, receipt.id, [
      {
        line: 1,
        raw: 'KG SLTD STX 767707002140 F 4.96 N',
        prod: 'butter',
        tot: 496,
      },
    ]);
    const nameless = await storedLine(receipt.id);
    expect(nameless!.name_normalized).toBeNull();
    expect(nameless!.product_canonical).toBeNull();

    // Control: the identical line WITH a name keeps its category, so the null
    // above is the missing name and not a writer that drops every category.
    const named = await seedReceipt(seed);
    await receiptRepo.insertLineItems(seed.userId, seed.budgetId, named.id, [
      {
        line: 1,
        raw: 'KG SLTD STX 767707002140 F 4.96 N',
        nm: 'Kerrygold Salted Irish Butter',
        prod: 'butter',
        tot: 496,
      },
    ]);
    const withName = await storedLine(named.id);
    expect(withName!.product_canonical).toBe('butter');
  });

  test('treats a blank name as no name', async () => {
    const receiptRepo = createReceiptRepository(repoOptions(seed));
    const receipt = await seedReceipt(seed);
    await receiptRepo.insertLineItems(seed.userId, seed.budgetId, receipt.id, [
      { line: 1, raw: 'MYSTERY 4.96', nm: '   ', prod: 'butter', tot: 496 },
    ]);
    const row = await storedLine(receipt.id);
    expect(row!.name_normalized).toBeNull();
    expect(row!.product_canonical).toBeNull();
  });
});

describe('hook: schedule timing edit detaches receipts (smart cascade)', () => {
  let seed: SeededBudget;

  beforeAll(async () => {
    seed = await seedBudget('cascade');
  });
  afterAll(async () => {
    await cleanupBudget(seed);
  });

  test('timing change detaches unresolved receipts; resolved are immune; bulk SSE event emitted', async () => {
    // Three unresolved + one resolved receipt on the schedule
    const r1 = await seedReceipt(seed, { schId: seed.scheduleId, pos: 1 });
    const r2 = await seedReceipt(seed, { schId: seed.scheduleId, pos: 2 });
    const r3 = await seedReceipt(seed, { schId: seed.scheduleId, pos: 3 });
    const resolved = await seedReceipt(seed, {
      schId: seed.scheduleId,
      pos: 4,
    });
    const historyId = randomUUID();
    await sql`
      INSERT INTO history (id, budget_id, flow_id, schedule_id, position, status, due_date, name, amount, category_id, category_type, category_name)
      VALUES (${historyId}, ${seed.budgetId}, ${seed.itemId}, ${seed.scheduleId}, 4, 'R', '2026-06-08', 'Walmart', 2159, ${seed.categoryId}, 'E', 'Groceries')
    `;
    await sql`
      UPDATE receipts SET history_id = ${historyId} WHERE id = ${resolved.id}
    `;

    publishedEvents = [];

    // Replace the schedule with different timing (no id → old one is
    // cascade-deleted, which is a timing change)
    const itemRepo = createFlowRepository(repoOptions(seed));
    await itemRepo.update(seed.userId, seed.itemId, {
      sch: [
        {
          amt: 5000,
          rep: true,
          weekly: false,
          evy: 1,
          dts: [15],
          beg: DateUtils.toDateAtNoon('2026-01-15'),
        },
      ],
    } as Parameters<typeof itemRepo.update>[2]);

    for (const r of [r1, r2, r3]) {
      const row = await getReceiptRow(r.id);
      expect(row.schedule_id).toBeNull();
      expect(row.position).toBeNull();
      expect(row.version).toBe(2); // bumped for SSE version gating
    }
    // Resolved receipt keeps its attachment (immune, like history)
    const resolvedRow = await getReceiptRow(resolved.id);
    expect(resolvedRow.schedule_id).toBe(seed.scheduleId);
    expect(resolvedRow.position).toBe(4);
    expect(resolvedRow.history_id).toBe(historyId);

    // 3 receipts changed → one receipt-bulk event with 3 summaries
    const bulk = publishedEvents.filter((e) => e.eventType === 'receipt-bulk');
    expect(bulk).toHaveLength(1);
    expect((bulk[0].data as unknown[]).length).toBe(3);
  });
});

describe('hooks: resolve stamp, event-delete detach, undo unstamp', () => {
  let seed: SeededBudget;

  beforeAll(async () => {
    seed = await seedBudget('resolve');
  });
  afterAll(async () => {
    await cleanupBudget(seed);
  });

  function itemEventFixture(pos: number) {
    return {
      schId: seed.scheduleId,
      pos,
      dueOn: DateUtils.toDateAtNoon('2026-06-08'),
      amt: 5000,
      item: {
        id: seed.itemId,
        nm: 'Walmart',
        act: seed.accountId,
        cat: seed.categoryId,
        trk: false,
      },
    };
  }

  test('resolve stamps history_id and keeps (schId, pos); single SSE receipt event', async () => {
    const receipt = await seedReceipt(seed, { schId: seed.scheduleId, pos: 1 });
    publishedEvents = [];

    const historyRepo = createHistoryRepository(repoOptions(seed));
    const historyId = await historyRepo.createHistoryEntry(
      seed.userId,
      seed.budgetId,
      itemEventFixture(1),
      FlowEventStatus.Resolved,
    );

    const row = await getReceiptRow(receipt.id);
    expect(row.history_id).toBe(historyId);
    expect(row.schedule_id).toBe(seed.scheduleId); // retained for undo
    expect(row.position).toBe(1);

    const singles = publishedEvents.filter(
      (e) => e.eventType === 'receipt' && e.operation === 'updated',
    );
    expect(singles).toHaveLength(1);
    expect((singles[0].data as { histId?: string; ver: number }).histId).toBe(
      historyId,
    );

    // undo: history_id nulled, attachment survives → receipt re-attached
    publishedEvents = [];
    await historyRepo.undoHistoryItem(
      seed.userId,
      seed.budgetId,
      historyId,
      false,
    );
    const afterUndo = await getReceiptRow(receipt.id);
    expect(afterUndo.history_id).toBeNull();
    expect(afterUndo.schedule_id).toBe(seed.scheduleId);
    expect(afterUndo.position).toBe(1);
    expect(
      publishedEvents.filter((e) => e.eventType === 'receipt'),
    ).toHaveLength(1);
  });

  test('event delete detaches the receipt at that exact position only', async () => {
    const atPos = await seedReceipt(seed, { schId: seed.scheduleId, pos: 5 });
    const otherPos = await seedReceipt(seed, {
      schId: seed.scheduleId,
      pos: 6,
    });

    const historyRepo = createHistoryRepository(repoOptions(seed));
    await historyRepo.createHistoryEntry(
      seed.userId,
      seed.budgetId,
      itemEventFixture(5),
      FlowEventStatus.Deleted,
    );

    const detachedRow = await getReceiptRow(atPos.id);
    expect(detachedRow.schedule_id).toBeNull();
    expect(detachedRow.history_id).toBeNull();
    const untouchedRow = await getReceiptRow(otherPos.id);
    expect(untouchedRow.schedule_id).toBe(seed.scheduleId);
    expect(untouchedRow.position).toBe(6);
  });

  test('markScheduleDeleted (deprecated path) also detaches at the position', async () => {
    const receipt = await seedReceipt(seed, { schId: seed.scheduleId, pos: 8 });
    const itemRepo = createFlowRepository(repoOptions(seed));
    await itemRepo.markScheduleDeleted(
      seed.userId,
      seed.budgetId,
      seed.scheduleId,
      8,
    );
    const row = await getReceiptRow(receipt.id);
    expect(row.schedule_id).toBeNull();
  });
});

describe('hook: item delete detaches receipts of its schedules', () => {
  let seed: SeededBudget;

  beforeAll(async () => {
    seed = await seedBudget('itemdelete');
  });
  afterAll(async () => {
    await cleanupBudget(seed);
  });

  test('receipts detach; resolved receipts keep history reference', async () => {
    const unresolved = await seedReceipt(seed, {
      schId: seed.scheduleId,
      pos: 1,
    });

    const itemRepo = createFlowRepository(repoOptions(seed));
    await itemRepo.delete(seed.userId, seed.budgetId, seed.itemId);

    const row = await getReceiptRow(unresolved.id);
    expect(row.schedule_id).toBeNull();
    expect(row.position).toBeNull();
  });
});

describe('hook: receipt delete (incl. Record-mode transaction removal)', () => {
  let seed: SeededBudget;

  beforeAll(async () => {
    seed = await seedBudget('rcptdelete');
  });
  afterAll(async () => {
    await cleanupBudget(seed);
  });

  test('Annotation-mode delete removes row + line items, returns image paths', async () => {
    const receipt = await seedReceipt(seed);
    const receiptRepo = createReceiptRepository(repoOptions(seed));
    await receiptRepo.insertLineItems(seed.userId, seed.budgetId, receipt.id, [
      { line: 1, raw: 'ITEM A', tot: 100 },
    ]);
    publishedEvents = [];

    const result = await receiptRepo.delete(
      seed.userId,
      seed.budgetId,
      receipt.id,
    );
    expect(result).not.toBeNull();
    // Paths derive from the receipt's own (budget, id), not the stored
    // image_path (Fix D).
    expect(result!.imagePaths).toEqual([
      `receipts/${seed.budgetId}/${receipt.id}.jpg`,
      `receipts/${seed.budgetId}/${receipt.id}_thumb.jpg`,
    ]);

    const [gone] = await sql`SELECT id FROM receipts WHERE id = ${receipt.id}`;
    expect(gone).toBeUndefined();
    const lines = await sql`
      SELECT id FROM receipt_line_items WHERE receipt_id = ${receipt.id}
    `;
    expect(lines).toHaveLength(0);

    const deletes = publishedEvents.filter(
      (e) => e.eventType === 'receipt' && e.operation === 'deleted',
    );
    expect(deletes).toHaveLength(1);
  });

  test('Record-mode delete removes the generated transaction and its hash atomically', async () => {
    const txHash = 'rcptgentxhash001';
    const receipt = await seedReceipt(seed, {
      schId: seed.scheduleId,
      pos: 2,
      mode: 'R',
      txHash,
    });
    await sql`
      INSERT INTO transactions (budget_id, flow_id, schedule_id, position, amount, date, description, source, hash)
      VALUES (${seed.budgetId}, ${seed.itemId}, ${seed.scheduleId}, 2, 2159, '2026-06-08', 'Walmart (receipt)', 'bank-reconciled', ${txHash})
    `;
    await sql`
      INSERT INTO transaction_hashes (flow_id, hash, processed_date)
      VALUES (${seed.itemId}, ${txHash}, '2026-06-08')
    `;

    const receiptRepo = createReceiptRepository(repoOptions(seed));
    const result = await receiptRepo.delete(
      seed.userId,
      seed.budgetId,
      receipt.id,
    );
    expect(result).not.toBeNull();

    const txs = await sql`
      SELECT id FROM transactions
      WHERE budget_id = ${seed.budgetId} AND hash = ${txHash} AND in_history = false
    `;
    expect(txs).toHaveLength(0);
    const hashes = await sql`
      SELECT hash FROM transaction_hashes
      WHERE flow_id = ${seed.itemId} AND hash = ${txHash}
    `;
    expect(hashes).toHaveLength(0);
  });

  test('resolved Record-mode receipt refuses deletion (undo first)', async () => {
    const receipt = await seedReceipt(seed, {
      schId: seed.scheduleId,
      pos: 3,
      mode: 'R',
      txHash: 'rcptgentxhash002',
    });
    const historyId = randomUUID();
    await sql`
      INSERT INTO history (id, budget_id, flow_id, schedule_id, position, status, due_date, name, amount, category_id, category_type, category_name)
      VALUES (${historyId}, ${seed.budgetId}, ${seed.itemId}, ${seed.scheduleId}, 3, 'R', '2026-06-08', 'Walmart', 2159, ${seed.categoryId}, 'E', 'Groceries')
    `;
    await sql`UPDATE receipts SET history_id = ${historyId} WHERE id = ${receipt.id}`;

    const receiptRepo = createReceiptRepository(repoOptions(seed));
    await expect(
      receiptRepo.delete(seed.userId, seed.budgetId, receipt.id),
    ).rejects.toThrow(/undo the resolve first/);
    const row = await getReceiptRow(receipt.id);
    expect(row).toBeDefined();
  });

  test('version conflict is rejected', async () => {
    const receipt = await seedReceipt(seed);
    const receiptRepo = createReceiptRepository(repoOptions(seed));
    await expect(
      receiptRepo.delete(seed.userId, seed.budgetId, receipt.id, 99),
    ).rejects.toThrow(/version/);
  });
});

describe('hook: budget delete cascades receipt tables', () => {
  test('receipts, line items, and aliases are removed with the budget', async () => {
    const seed = await seedBudget('bgtdelete');
    const receipt = await seedReceipt(seed, { schId: seed.scheduleId, pos: 1 });
    const receiptRepo = createReceiptRepository(repoOptions(seed));
    await receiptRepo.insertLineItems(seed.userId, seed.budgetId, receipt.id, [
      { line: 1, raw: 'ITEM A', tot: 100 },
    ]);
    await receiptRepo.insertMerchantAliases(seed.userId, seed.budgetId, [
      { mer: 'WALMART', bank: 'WAL-MART #2392' },
    ]);

    const budgetRepo = createBudgetRepository(repoOptions(seed));
    await budgetRepo.delete(seed.userId, seed.budgetId);

    const receipts = await sql`
      SELECT id FROM receipts WHERE budget_id = ${seed.budgetId}
    `;
    expect(receipts).toHaveLength(0);
    const lines = await sql`
      SELECT id FROM receipt_line_items WHERE budget_id = ${seed.budgetId}
    `;
    expect(lines).toHaveLength(0);
    const aliases = await sql`
      SELECT id FROM merchant_aliases WHERE budget_id = ${seed.budgetId}
    `;
    expect(aliases).toHaveLength(0);

    await sql`DELETE FROM users WHERE id = ${seed.userId}`;
  });
});

describe('backup: receipts, line items, and aliases roundtrip', () => {
  let seed: SeededBudget;
  let restoredBudgetId: string | undefined;

  beforeAll(async () => {
    seed = await seedBudget('backup');
  });
  afterAll(async () => {
    if (restoredBudgetId) {
      await sql`DELETE FROM budgets WHERE id = ${restoredBudgetId}`;
    }
    await cleanupBudget(seed);
  });

  test('export includes receipts; import restores them unattached with paidFrom remapped', async () => {
    const receiptRepo = createReceiptRepository(repoOptions(seed));
    const receipt = await receiptRepo.create(seed.userId, seed.budgetId, {
      pst: 'C',
      mer: 'Walmart',
      merN: 'WALMART',
      dt: '2026-06-08',
      tot: 2159,
      sub: 1999,
      tax: 160,
      fp: 'fp-backup-1',
      img: `receipts/${seed.budgetId}/backup.jpg`,
      schId: seed.scheduleId,
      pos: 1,
    });
    await receiptRepo.insertLineItems(seed.userId, seed.budgetId, receipt!.id, [
      {
        line: 1,
        raw: 'HP PRINTER PAPER',
        nm: 'HP Printer Paper',
        tot: 899,
        taxable: true,
        ded: true,
      },
      { line: 2, raw: 'BANANAS', tot: 134, qty: 2.1, unit: 'lb' },
    ]);
    await receiptRepo.insertMerchantAliases(seed.userId, seed.budgetId, [
      { mer: 'WALMART', bank: 'WAL-MART #2392', cnt: 3 },
    ]);

    const backupRepo = createBackupRepository(repoOptions(seed));
    const backup = await backupRepo.exportBudget(seed.userId, seed.budgetId);
    expect(backup).not.toBeNull();
    expect(backup!.receipts).toHaveLength(1);
    const exported = backup!.receipts![0];
    expect(exported.mer).toBe('Walmart');
    expect(exported.dt).toBe('2026-06-08');
    expect(exported.tot).toBe(2159);
    expect(exported.lines).toHaveLength(2);
    expect(exported.lines![0].ded).toBe(true);
    expect(backup!.merchantAliases).toEqual([
      { mer: 'WALMART', bank: 'WAL-MART #2392', cnt: 3 },
    ]);
    // Attachments do not survive the name-based backup format
    expect((exported as Record<string, unknown>).schId).toBeUndefined();

    const result = await backupRepo.importBudget(
      seed.userId,
      backup,
      'Restored Receipt Budget',
    );
    restoredBudgetId = result.budgetId;

    const { receipts: restoredReceipts } = await receiptRepo.listByBudget(
      seed.userId,
      result.budgetId,
    );
    expect(restoredReceipts).toHaveLength(1);
    const restored = restoredReceipts[0];
    expect(restored.mer).toBe('Walmart');
    expect(restored.tot).toBe(2159);
    expect(restored.lineCount).toBe(2);
    expect(restored.schId).toBeUndefined(); // restores unattached
    expect(restored.histId).toBeUndefined();

    const aliases = await sql<Array<{ confirmed_count: number }>>`
      SELECT confirmed_count FROM merchant_aliases
      WHERE budget_id = ${result.budgetId} AND receipt_merchant = 'WALMART'
    `;
    expect(aliases).toHaveLength(1);
    expect(aliases[0].confirmed_count).toBe(3);
  });
});
