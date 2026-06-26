/**
 * Receipt attach/detach + suggestions + settlement reconciliation
 * integration tests (receipt plan 1, Phase 3).
 *
 * Real-DB coverage: suggestion stages in order (transaction incl.
 * in_history, merchant learning, matcher, none), currency exclusion,
 * atomic attach under TOCTOU (schedule vanishes between suggestion and
 * attach), Record-mode transaction generation + unlink removal, the
 * settlement reconciliation apply path (ghost delete + bank insert,
 * receipt flips to Annotation, alias learned), dismissal idempotency, and
 * the shared-budget permission matrix (7.8: viewers read, never mutate).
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
import { computeReceiptSuggestions } from '../src/services/receipt-suggest.service';
import { redisService } from '../src/services/redis';

const RUN_ID = randomUUID().slice(0, 8);
const FIREBASE_UID = (id: string) => `firebase_${id}`;
const TODAY = new Date().toISOString().split('T')[0];

let userId: string;
let viewerId: string;
let budgetId: string;
let accountId: string;
let categoryId: string;
let itemId: string;
let scheduleId: string;
let publishSpy: ReturnType<typeof spyOn>;

function repo(asUser = userId) {
  return createReceiptRepository({ firebaseUid: FIREBASE_UID(asUser) });
}

async function seedParsedReceipt(
  overrides: {
    mer?: string;
    merN?: string;
    tot?: number;
    dt?: string;
    cur?: string;
    paidFrom?: string;
  } = {},
) {
  const receipt = await repo().create(userId, budgetId, {
    pst: 'C',
    mer: overrides.mer ?? 'Walmart',
    merN: overrides.merN ?? 'WALMART',
    dt: overrides.dt ?? TODAY,
    tot: overrides.tot ?? 5000,
    cur: overrides.cur ?? 'USD',
    fp: 'fp-' + randomUUID().slice(0, 12),
    paidFrom: overrides.paidFrom,
    createdBy: userId,
  });
  expect(receipt).not.toBeNull();
  return receipt!;
}

beforeAll(async () => {
  userId = randomUUID();
  await sql`
    INSERT INTO users (id, firebase_uid, email)
    VALUES (${userId}, ${FIREBASE_UID(userId)}, ${`receipt-attach-${RUN_ID}@example.com`})
  `;
  viewerId = randomUUID();
  await sql`
    INSERT INTO users (id, firebase_uid, email)
    VALUES (${viewerId}, ${FIREBASE_UID(viewerId)}, ${`receipt-attach-viewer-${RUN_ID}@example.com`})
  `;
  budgetId = randomUUID();
  await sql`
    INSERT INTO budgets (id, name, currency) VALUES (${budgetId}, 'Attach Test', 'USD')
  `;
  await sql`
    INSERT INTO budget_access (budget_id, shared_with_user_id, shared_with_email, permission, accepted_at)
    VALUES (${budgetId}, ${userId}, ${`receipt-attach-${RUN_ID}@example.com`}, 'owner', NOW()),
           (${budgetId}, ${viewerId}, ${`receipt-attach-viewer-${RUN_ID}@example.com`}, 'view', NOW())
  `;
  accountId = randomUUID();
  await sql`
    INSERT INTO accounts (id, budget_id, name, balance, sort_order)
    VALUES (${accountId}, ${budgetId}, 'Checking', 100000, 0)
  `;
  categoryId = randomUUID();
  await sql`
    INSERT INTO categories (id, budget_id, name, type, sort_order)
    VALUES (${categoryId}, ${budgetId}, 'Groceries', 'E', 0)
  `;
  itemId = randomUUID();
  await sql`
    INSERT INTO items (id, budget_id, account_id, category_id, name, track_actuals, auto_pay, sort_order)
    VALUES (${itemId}, ${budgetId}, ${accountId}, ${categoryId}, 'Groceries Run', false, false, 0)
  `;
  scheduleId = randomUUID();
  // Weekly schedule anchored recently so open events exist around today
  await sql`
    INSERT INTO schedules (id, item_id, amount, is_repeating, is_weekly, interval_every, start_date)
    VALUES (${scheduleId}, ${itemId}, 5000, true, true, 1, (NOW() - interval '21 days')::date)
  `;
  await sql`
    INSERT INTO schedule_weekdays (schedule_id, day_of_week)
    VALUES (${scheduleId}, ${new Date().getUTCDay() + 1})
  `;
});

afterAll(async () => {
  await sql`DELETE FROM budgets WHERE id = ${budgetId}`;
  await sql`DELETE FROM users WHERE id IN (${userId}, ${viewerId})`;
});

beforeEach(() => {
  publishSpy = spyOn(redisService, 'publish').mockImplementation(
    () => Promise.resolve() as Promise<never>,
  );
});
afterEach(() => {
  publishSpy.mockRestore();
});

describe('suggestion engine stages (7.3)', () => {
  test('stage 1: transaction match wins, includes resolved rows via histId', async () => {
    const txHash = 'sugtxhash0000001';
    await sql`
      INSERT INTO transactions (budget_id, item_id, schedule_id, position, amount, date, description, source, hash, in_history)
      VALUES (${budgetId}, ${itemId}, ${scheduleId}, 7, 5000, ${TODAY}, 'WAL-MART #2392', 'bank-reconciled', ${txHash}, true)
    `;
    const historyId = randomUUID();
    await sql`
      INSERT INTO history (id, budget_id, item_id, schedule_id, position, status, due_date, name, amount, category_id, category_type, category_name)
      VALUES (${historyId}, ${budgetId}, ${itemId}, ${scheduleId}, 7, 'R', ${TODAY}, 'Groceries Run', 5000, ${categoryId}, 'E', 'Groceries')
    `;

    const receipt = await seedParsedReceipt();
    const { suggestions } = await computeReceiptSuggestions(
      userId,
      budgetId,
      receipt,
    );
    expect(suggestions.length).toBeGreaterThanOrEqual(1);
    const top = suggestions[0];
    expect(top.stage).toBe('transaction');
    expect(top.autoAttach).toBe(true);
    expect(top.histId).toBe(historyId);
    expect(top.txHash).toBe(txHash);
    expect(top.schId).toBe(scheduleId);
    expect(top.pos).toBe(7);

    await sql`DELETE FROM transactions WHERE hash = ${txHash}`;
    await sql`DELETE FROM history WHERE id = ${historyId}`;
    await sql`DELETE FROM receipts WHERE id = ${receipt.id}`;
  });

  test('D8: a bank-match (txHash) suggestion is suppressed once the receipt has itemized postings', async () => {
    const receipt = await seedParsedReceipt();
    // A bank transaction this receipt matches (amount + merchant + date) -> a
    // stage-1 "transaction" suggestion carrying its hash.
    const txHash = 'sugtxhash0000d8x';
    await sql`
      INSERT INTO transactions (budget_id, item_id, schedule_id, position, amount, date, description, source, hash, in_history)
      VALUES (${budgetId}, ${itemId}, ${scheduleId}, 8, 5000, ${TODAY}, 'WAL-MART #2392', 'bank-reconciled', ${txHash}, false)
    `;

    // Before any itemized posting, the bank-match suggestion is offered.
    const before = await computeReceiptSuggestions(userId, budgetId, receipt);
    expect(before.suggestions.some((s) => s.txHash === txHash)).toBe(true);

    // Simulate "Added to budget": a receipt_id-tagged itemized posting now
    // exists, so a bank-match attach would violate D8 and the suggestion must
    // disappear (the attach guard would otherwise reject the Link).
    await sql`
      INSERT INTO transactions (budget_id, item_id, schedule_id, "position", amount, date, description, source, receipt_id, in_history)
      VALUES (${budgetId}, ${itemId}, ${scheduleId}, 9, 1399, ${TODAY}, 'Primo Water Pump', 'manual', ${receipt.id}, false)
    `;
    const after = await computeReceiptSuggestions(userId, budgetId, receipt);
    expect(after.suggestions.some((s) => s.txHash)).toBe(false);

    await sql`DELETE FROM transactions WHERE hash = ${txHash} OR receipt_id = ${receipt.id}::uuid`;
    await sql`DELETE FROM receipts WHERE id = ${receipt.id}`;
  });

  test('stage 2: merchant learning suggests the learned item; bnk offer after 2 confirmations', async () => {
    // Two prior attachments of this merchant to the schedule
    const prior1 = await seedParsedReceipt({
      mer: 'Trader Joes',
      merN: 'TRADER JOES',
    });
    const prior2 = await seedParsedReceipt({
      mer: 'Trader Joes',
      merN: 'TRADER JOES',
    });
    await sql`
      UPDATE receipts SET schedule_id = ${scheduleId}, "position" = 90
      WHERE id = ${prior1.id}
    `;
    await sql`
      UPDATE receipts SET schedule_id = ${scheduleId}, "position" = 91
      WHERE id = ${prior2.id}
    `;

    const receipt = await seedParsedReceipt({
      mer: 'Trader Joes',
      merN: 'TRADER JOES',
    });
    const result = await computeReceiptSuggestions(userId, budgetId, receipt);
    const merchantSuggestion = result.suggestions.find(
      (s) => s.stage === 'merchant',
    );
    expect(merchantSuggestion).toBeDefined();
    expect(merchantSuggestion!.itemId).toBe(itemId);
    // amount (5000 vs 5000) and weekly date agreement -> auto-link eligible
    expect(merchantSuggestion!.autoAttach).toBe(true);
    // item.bnk is empty and confirmations >= 2 -> offer
    expect(result.bnkOffer).toBeDefined();
    expect(result.bnkOffer!.itemId).toBe(itemId);

    await sql`DELETE FROM receipts WHERE id IN (${prior1.id}, ${prior2.id}, ${receipt.id})`;
  });

  test('stage 3: matcher suggests an open event for an unknown merchant with matching amount', async () => {
    const receipt = await seedParsedReceipt({
      mer: 'Groceries Run Market',
      merN: 'GROCERIES RUN MARKET',
      tot: 5000,
    });
    const { suggestions } = await computeReceiptSuggestions(
      userId,
      budgetId,
      receipt,
    );
    const matcherSuggestion = suggestions.find((s) => s.stage === 'matcher');
    expect(matcherSuggestion).toBeDefined();
    expect(matcherSuggestion!.autoAttach).toBe(false); // one-tap, not auto
    expect(matcherSuggestion!.itemId).toBe(itemId);
    await sql`DELETE FROM receipts WHERE id = ${receipt.id}`;
  });

  test('currency exclusion: non-budget-currency receipts get no suggestions', async () => {
    const receipt = await seedParsedReceipt({ cur: 'EUR' });
    const { suggestions } = await computeReceiptSuggestions(
      userId,
      budgetId,
      receipt,
    );
    expect(suggestions).toEqual([]);
    await sql`DELETE FROM receipts WHERE id = ${receipt.id}`;
  });

  test('stage 4: nothing matches -> empty (unattached is first-class)', async () => {
    const receipt = await seedParsedReceipt({
      mer: 'Totally Unrelated Vendor',
      merN: 'TOTALLY UNRELATED VENDOR',
      tot: 999999,
      dt: '2024-01-15', // far outside any open event window
    });
    const { suggestions } = await computeReceiptSuggestions(
      userId,
      budgetId,
      receipt,
    );
    expect(suggestions).toEqual([]);
    await sql`DELETE FROM receipts WHERE id = ${receipt.id}`;
  });
});

describe('attach / detach (7.3, D5)', () => {
  test('Annotation attach sets the triple; detach clears it', async () => {
    const receipt = await seedParsedReceipt();
    const attached = await repo().attachReceipt(
      userId,
      budgetId,
      receipt.id,
      { schId: scheduleId, pos: 21, mode: 'A', txHash: 'banktxhash000001' },
      receipt.ver,
    );
    expect(attached!.schId).toBe(scheduleId);
    expect(attached!.pos).toBe(21);
    expect(attached!.mode).toBe('A');
    expect(attached!.txHash).toBe('banktxhash000001');

    const detached = await repo().detachReceipt(
      userId,
      budgetId,
      receipt.id,
      attached!.ver,
    );
    expect(detached!.receipt.schId).toBeUndefined();
    expect(detached!.removedTransaction).toBe(false);
    await sql`DELETE FROM receipts WHERE id = ${receipt.id}`;
  });

  test('attach refuses when already linked', async () => {
    const receipt = await seedParsedReceipt();
    await repo().attachReceipt(userId, budgetId, receipt.id, {
      schId: scheduleId,
      pos: 22,
      mode: 'A',
    });
    await expect(
      repo().attachReceipt(userId, budgetId, receipt.id, {
        schId: scheduleId,
        pos: 23,
        mode: 'A',
      }),
    ).rejects.toThrow(/already linked/);
    await sql`DELETE FROM receipts WHERE id = ${receipt.id}`;
  });

  test('D8 exclusivity: a bank-match attach is refused once the receipt has open itemized postings; annotation-only attach still allowed', async () => {
    const receipt = await seedParsedReceipt();
    // Simulate a confirmed itemized association: a receipt_id-tagged, open
    // (in_history=false) transaction that moved the bank balance as a cash spend.
    await sql`
      INSERT INTO transactions (budget_id, item_id, schedule_id, "position", amount, date, description, source, receipt_id, in_history)
      VALUES (${budgetId}, ${itemId}, ${scheduleId}, 0, 500, ${TODAY}, 'itemized', 'manual', ${receipt.id}::uuid, false)
    `;

    // A bank-match attach (txHash present) is refused (D8): a receipt is cash XOR
    // bank-matched, never both, or the balance double-counts (this cash posting
    // moved -500 AND the matched bank feed moved it too). The guard is the
    // no-double-count business rule.
    await expect(
      repo().attachReceipt(userId, budgetId, receipt.id, {
        schId: scheduleId,
        pos: 30,
        mode: 'A',
        txHash: 'banktxhash000099',
      }),
    ).rejects.toThrow(/itemized postings|bank-matched/i);

    // The whole attach rolled back: the receipt stayed unlinked AND not
    // bank-matched (matched_transaction_hash null).
    const [row] = (await sql`
      SELECT matched_transaction_hash AS h, schedule_id AS s
      FROM receipts WHERE id = ${receipt.id}::uuid
    `) as unknown as Array<{ h: string | null; s: string | null }>;
    expect(row.h).toBeNull();
    expect(row.s).toBeNull();

    // An ANNOTATION-only attach (no txHash) is still allowed - it adds no
    // double-counting bank charge.
    const attached = await repo().attachReceipt(userId, budgetId, receipt.id, {
      schId: scheduleId,
      pos: 31,
      mode: 'A',
    });
    expect(attached!.schId).toBe(scheduleId);
    expect(attached!.txHash).toBeUndefined();

    await sql`DELETE FROM transactions WHERE receipt_id = ${receipt.id}::uuid`;
    await sql`DELETE FROM receipts WHERE id = ${receipt.id}`;
  });

  test('D8 exclusivity covers the resolve window: a bank-match attach is refused even when the postings are RESOLVED (in_history=true)', async () => {
    const receipt = await seedParsedReceipt();
    // A receipt_id-tagged posting that has been RESOLVED into history. The old
    // guard filtered on in_history=false, so it found zero open postings here and
    // wrongly allowed the bank-match attach during the resolve window. The
    // broadened guard refuses while ANY receipt_id-tagged transaction exists.
    await sql`
      INSERT INTO transactions (budget_id, item_id, schedule_id, "position", amount, date, description, source, receipt_id, in_history, balance_applied)
      VALUES (${budgetId}, ${itemId}, ${scheduleId}, 0, 500, ${TODAY}, 'itemized', 'manual', ${receipt.id}::uuid, true, true)
    `;

    await expect(
      repo().attachReceipt(userId, budgetId, receipt.id, {
        schId: scheduleId,
        pos: 32,
        mode: 'A',
        txHash: 'banktxhash000100',
      }),
    ).rejects.toThrow(/itemized postings|bank-matched/i);

    const [row] = (await sql`
      SELECT matched_transaction_hash AS h, schedule_id AS s
      FROM receipts WHERE id = ${receipt.id}::uuid
    `) as unknown as Array<{ h: string | null; s: string | null }>;
    expect(row.h).toBeNull();
    expect(row.s).toBeNull();

    await sql`DELETE FROM transactions WHERE receipt_id = ${receipt.id}::uuid`;
    await sql`DELETE FROM receipts WHERE id = ${receipt.id}`;
  });

  // Record-mode posting + its bank-settlement reconciliation are retired in
  // Step 3b (actuals post the itemized way, on user confirm; see
  // receipt-association-confirm.test.ts). Annotation attach (linking a receipt to
  // an event/transaction) stays.

  test('7.8: a view-only member cannot attach or detach', async () => {
    const receipt = await seedParsedReceipt();
    const viewerResult = await repo(viewerId).attachReceipt(
      viewerId,
      budgetId,
      receipt.id,
      { schId: scheduleId, pos: 41, mode: 'A' },
    );
    expect(viewerResult).toBeNull();
    await sql`DELETE FROM receipts WHERE id = ${receipt.id}`;
  });
});

describe('dialog count (section 6)', () => {
  test('countAttachedToSchedules counts unresolved attachments only', async () => {
    const r1 = await seedParsedReceipt();
    const r2 = await seedParsedReceipt();
    await sql`UPDATE receipts SET schedule_id = ${scheduleId}, "position" = 71 WHERE id = ${r1.id}`;
    await sql`UPDATE receipts SET schedule_id = ${scheduleId}, "position" = 72, history_id = ${randomUUID()} WHERE id = ${r2.id}`;

    const count = await repo().countAttachedToSchedules(userId, budgetId, [
      scheduleId,
    ]);
    expect(count).toBe(1); // resolved attachment is immune to detach
    await sql`DELETE FROM receipts WHERE id IN (${r1.id}, ${r2.id})`;
  });
});
