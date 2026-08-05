/**
 * Receipt -> event association CONFIRM (itemized-association plan, slice 3b). Proves
 * the user-confirmed posting path end to end against a real DB + the shared
 * FlowEventCalculator + the real accumulate-then-resolve engine:
 *
 *   - confirming a fully-mapped receipt posts ONE transaction per mapped Item
 *     toward its open event, with the D2 allocation (each Item's product lines plus
 *     its proportional share of the non-product pool), for
 *     every involved Item (D4);
 *   - a receipt with an unmapped real product line is REJECTED (D4b: nothing posts);
 *   - re-confirming reverses then reposts (no duplicate);
 *   - a user without access cannot confirm (RLS);
 *   - (D8) a cash/unsynced receipt MOVES the bank balance like a manual
 *     transaction; re-confirm reverses then reapplies it with no double-count;
 *     and a bank-matched receipt posts the items but moves NO balance (the Plaid
 *     feed owns it);
 *   - (D8, slice 3c) the reversal decides balance from each transaction's OWN
 *     balance_applied flag, so a posting reverses (or stays inert) correctly even
 *     across a resolve -> attach/detach -> undo round trip, immune to any later
 *     mutation of the receipt's matched_transaction_hash (no silent strand, no
 *     phantom reversal).
 *
 * The settlement double-count guard (a matching bank charge is suppressed, not
 * re-posted, once a receipt has itemized-posted) lives in
 * receipt-rls-mutations.test.ts. DB-direct. Time is frozen so the calculator's
 * "today" is deterministic and the receipt date lands inside an open monthly
 * period.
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
import { confirmAssociation } from '../src/services/receipt/receipt-association.service';
import { createReceiptRepository } from '../src/repositories/receipt.repository';
import { createReceiptTransactionLinesRepository } from '../src/repositories/receipt-transaction-lines.repository';
import { reverseReceiptPostings } from '../src/services/receipt-posting-reversal';
import { redisService } from '../src/services/redis';

const RUN = randomUUID().slice(0, 8);
const FROZEN_NOW = new Date('2026-06-15T12:00:00.000Z');
const RECEIPT_DATE = '2026-06-10'; // inside the open June period

let userId: string;
let budgetId: string;
let accountId: string;
let categoryId: string;
let itemA: string; // milk + bread map here; monthly $200 budget
let itemB: string; // towels map here; monthly $50 budget
let schA: string; // itemA's monthly schedule (used by the D8 exclusivity test)
let receiptId: string;
let publishSpy: ReturnType<typeof spyOn>;

async function txnsForReceipt(): Promise<
  Array<{
    flow_id: string;
    amount: number;
    source: string;
    in_history: boolean;
  }>
> {
  return sql`
    SELECT flow_id, amount::int AS amount, source, in_history
    FROM transactions WHERE receipt_id = ${receiptId}::uuid
    ORDER BY amount
  ` as unknown as Promise<
    Array<{
      flow_id: string;
      amount: number;
      source: string;
      in_history: boolean;
    }>
  >;
}

/** The per-transaction balance_applied flags for this receipt's postings (slice
 * 3c / migration 097), ordered by amount. The reversal reads these, not the
 * receipt's mutable matched_transaction_hash. */
async function balanceFlags(): Promise<Array<boolean | null>> {
  const rows = (await sql`
    SELECT balance_applied FROM transactions
    WHERE receipt_id = ${receiptId}::uuid ORDER BY amount
  `) as unknown as Array<{ balance_applied: boolean | null }>;
  return rows.map((r) => r.balance_applied);
}

async function spansPeriodFor(itemId: string): Promise<boolean> {
  const [row] = (await sql`
    SELECT spans_period FROM flows WHERE id = ${itemId}::uuid
  `) as unknown as Array<{ spans_period: boolean }>;
  return row?.spans_period ?? false;
}

/** Checking-account balance in cents (D8 assertions). */
async function accountBalance(): Promise<number> {
  const [row] = (await sql`
    SELECT balance FROM accounts WHERE id = ${accountId}::uuid
  `) as unknown as Array<{ balance: number }>;
  return row?.balance ?? 0;
}

/** The persisted per-line compositions for this receipt (slice 3d / Q-b'), read
 * back through the repository under RLS, with each bucket's product lines reduced
 * to {prod, amt} (the auto-generated lineIds are not asserted). */
async function comps(reader: string = userId): Promise<
  Array<{
    flowId: string;
    amt: number;
    prodSub: number;
    fee: number;
    lines: Array<{ prod?: string; amt: number }>;
  }>
> {
  const rows = await createReceiptTransactionLinesRepository().getForReceipt(
    reader,
    budgetId,
    receiptId,
  );
  return rows.map((r) => ({
    flowId: r.flowId,
    amt: r.amt,
    prodSub: r.prodSub,
    fee: r.fee.amt,
    lines: r.lines.map((l) => ({ prod: l.prod, amt: l.amt })),
  }));
}

async function addMonthlySchedule(
  itemId: string,
  amountCents: number,
): Promise<string> {
  const schId = randomUUID();
  await sql`
    INSERT INTO schedules (id, flow_id, amount, is_repeating, is_weekly, interval_every, start_date, has_end, starting_position)
    VALUES (${schId}, ${itemId}, ${amountCents}, true, false, 1, '2026-01-01', false, 1)
  `;
  await sql`INSERT INTO schedule_monthly_dates (schedule_id, day_of_month) VALUES (${schId}, 1)`;
  return schId;
}

beforeAll(async () => {
  userId = randomUUID();
  budgetId = randomUUID();
  accountId = randomUUID();
  categoryId = randomUUID();
  itemA = randomUUID();
  itemB = randomUUID();
  receiptId = randomUUID();

  await sql`INSERT INTO users (id, firebase_uid, email) VALUES (${userId}, ${'fb_' + userId}, ${`rac-${RUN}@example.com`})`;
  await sql`INSERT INTO budgets (id, name, currency) VALUES (${budgetId}, 'RAC', 'USD')`;
  await sql`
    INSERT INTO budget_access (budget_id, shared_with_user_id, shared_with_email, permission, accepted_at)
    VALUES (${budgetId}, ${userId}, ${`rac-${RUN}@example.com`}, 'owner', NOW())
  `;
  await sql`INSERT INTO accounts (id, budget_id, name, balance, sort_order) VALUES (${accountId}, ${budgetId}, 'Checking', 0, 0)`;
  await sql`INSERT INTO categories (id, budget_id, name, type, sort_order) VALUES (${categoryId}, ${budgetId}, 'Groceries', 'E', 0)`;

  // Both shared flows span their periods (accumulate below budget), so no
  // shared event ever resolves and every test finds its open June events.
  // The dated-flow resolve rule has its own isolated test below.
  await sql`
    INSERT INTO flows (id, budget_id, account_id, category_id, name, spans_period, sort_order)
    VALUES (${itemA}, ${budgetId}, ${accountId}, ${categoryId}, 'Groceries', true, 0)
  `;
  schA = await addMonthlySchedule(itemA, 20000);
  await sql`
    INSERT INTO flows (id, budget_id, account_id, category_id, name, spans_period, sort_order)
    VALUES (${itemB}, ${budgetId}, ${accountId}, ${categoryId}, 'Paper Goods', true, 1)
  `;
  await addMonthlySchedule(itemB, 5000);

  // Receipt total 1900 = product lines (500+300+1200=2000) minus a 100 discount.
  // Pool = 1900 - 2000 = -100, split 800:1200 -> A -40, B -60. A posts 760, B 1140.
  await sql`INSERT INTO receipts (id, budget_id, receipt_date, merchant_raw, merchant_normalized, subtotal_amount, total_amount) VALUES (${receiptId}, ${budgetId}, ${RECEIPT_DATE}, 'Walmart', 'WALMART', 2000, 1900)`;
  await sql`
    INSERT INTO receipt_line_items (receipt_id, budget_id, line_no, raw_text, product_canonical, taxonomy_version, total_price, is_discount)
    VALUES
      (${receiptId}, ${budgetId}, 1, 'MILK', 'milk', 1, 500, false),
      (${receiptId}, ${budgetId}, 2, 'BREAD', 'bread', 1, 300, false),
      (${receiptId}, ${budgetId}, 3, 'TOWELS', 'paper towels', 1, 1200, false),
      (${receiptId}, ${budgetId}, 4, 'COUPON', 'milk', 1, -100, true)
  `;
  await sql`
    INSERT INTO product_budget_mappings (budget_id, product_canonical, taxonomy_version, flow_id, source)
    VALUES
      (${budgetId}, 'milk', 1, ${itemA}, 'M'),
      (${budgetId}, 'bread', 1, ${itemA}, 'M'),
      (${budgetId}, 'paper towels', 1, ${itemB}, 'M')
  `;
});

afterAll(async () => {
  await sql`DELETE FROM transactions WHERE budget_id = ${budgetId}`;
  await sql`DELETE FROM transaction_hashes th USING flows i WHERE th.flow_id = i.id AND i.budget_id = ${budgetId}`;
  await sql`DELETE FROM budgets WHERE id = ${budgetId}`;
  await sql`DELETE FROM users WHERE id = ${userId}`;
});

beforeEach(() => {
  setSystemTime(FROZEN_NOW);
  publishSpy = spyOn(redisService, 'publish').mockImplementation(
    () => Promise.resolve() as Promise<never>,
  );
});
afterEach(async () => {
  setSystemTime();
  publishSpy.mockRestore();
  // Reset between tests so each starts from an unconfirmed receipt with a clean
  // balance (raw DELETE does not reverse balance, so reset it explicitly) and a
  // not-bank-matched receipt (the D8 guard test sets matched_transaction_hash).
  await sql`DELETE FROM transactions WHERE budget_id = ${budgetId}`;
  await sql`DELETE FROM transaction_hashes th USING flows i WHERE th.flow_id = i.id AND i.budget_id = ${budgetId}`;
  await sql`UPDATE flows SET spans_period = true WHERE budget_id = ${budgetId}`;
  await sql`UPDATE accounts SET balance = 0 WHERE budget_id = ${budgetId}`;
  await sql`UPDATE receipts SET matched_transaction_hash = NULL WHERE budget_id = ${budgetId}`;
  // Slice 3d: the per-line composition snapshot (a raw transaction DELETE does not
  // touch it, so clear it explicitly between tests).
  await sql`DELETE FROM receipt_transaction_lines WHERE budget_id = ${budgetId}`;
});

const opts = () => ({ pgUserId: userId, budgetId, receiptId });
const repo = () => ({ firebaseUid: 'fb_' + userId });

/** Slice 7b / D9: the composite balance-change signal published on `data-changes`
 * (the one carrying `data.balanceChanges`). Typed off the mock calls so the test
 * stays type-safe under the explicit `ReturnType<typeof spyOn>` publishSpy type. */
type CompositeBalanceEvent = {
  eventType?: string;
  data?: {
    balanceChanges?: Array<{
      accountId: string;
      before: number;
      after: number;
    }>;
    source?: string;
  };
};
function findCompositeBalanceEvent(): CompositeBalanceEvent | undefined {
  const calls = publishSpy.mock.calls as unknown as Array<
    [string, CompositeBalanceEvent]
  >;
  return calls
    .filter((c) => c[0] === 'data-changes')
    .map((c) => c[1])
    .find(
      (e) =>
        e.eventType === 'composite' && e.data?.balanceChanges !== undefined,
    );
}

/** Slice 7b-3 / D9: the single-account balance event published on the reversal
 * path (delete / detach / cross-account re-confirm). It carries `balanceChange`
 * + `balanceSource` at the event top level (beside the Account `data`). */
type AccountBalanceEvent = {
  eventType?: string;
  entityId?: string;
  balanceChange?: { before: number; after: number };
  balanceSource?: string;
};
function findAccountBalanceEvent(): AccountBalanceEvent | undefined {
  const calls = publishSpy.mock.calls as unknown as Array<
    [string, AccountBalanceEvent]
  >;
  return calls
    .filter((c) => c[0] === 'data-changes')
    .map((c) => c[1])
    .find((e) => e.eventType === 'account' && e.balanceChange !== undefined);
}

describe('confirmAssociation - posting', () => {
  test('a dated flow (spans_period false) resolves on its first posting', async () => {
    // Isolated fixture: own flow, mapping rule, and receipt, so resolving its
    // event cannot starve the shared tests of their open events.
    const flowC = randomUUID();
    const receiptC = randomUUID();
    await sql`
      INSERT INTO flows (id, budget_id, account_id, category_id, name, spans_period, sort_order)
      VALUES (${flowC}, ${budgetId}, ${accountId}, ${categoryId}, 'Electric Bill', false, 9)
    `;
    await addMonthlySchedule(flowC, 9200);
    await sql`
      INSERT INTO product_budget_mappings (budget_id, product_canonical, taxonomy_version, flow_id, source)
      VALUES (${budgetId}, 'electricity', 1, ${flowC}, 'M')
    `;
    await sql`INSERT INTO receipts (id, budget_id, receipt_date, merchant_raw, merchant_normalized, subtotal_amount, total_amount) VALUES (${receiptC}, ${budgetId}, ${RECEIPT_DATE}, 'City Power', 'CITY POWER', 9200, 9200)`;
    await sql`
      INSERT INTO receipt_line_items (receipt_id, budget_id, line_no, raw_text, product_canonical, taxonomy_version, total_price, is_discount)
      VALUES (${receiptC}, ${budgetId}, 1, 'ELECTRIC SERVICE', 'electricity', 1, 9200, false)
    `;

    const result = await confirmAssociation(
      { ...opts(), receiptId: receiptC },
      repo(),
    );
    expect(result?.status).toBe('ok');
    if (result?.status !== 'ok') throw new Error('expected ok');
    expect(result.response.posted).toBe(1);
    // Tracking retired: a dated bill resolves on its first posting, the same
    // rule as a bank match on a dated bill. Its settings do not change.
    expect(result.response.resolved).toBe(1);
    expect(await spansPeriodFor(flowC)).toBe(false);
  });

  test('posts an allocated transaction per Item; range flows accumulate', async () => {
    const result = await confirmAssociation(opts(), repo());
    expect(result?.status).toBe('ok');
    if (result?.status !== 'ok') throw new Error('expected ok');
    expect(result.response.posted).toBe(2);
    // Both flows span their periods and are below budget -> accumulate.
    expect(result.response.resolved).toBe(0);
    // Tracking retired: the confirm response carries no flowsTracked.
    expect(result.response).not.toHaveProperty('flowsTracked');

    const txns = await txnsForReceipt();
    expect(txns).toHaveLength(2);
    // amount ASC: A 760 then B 1140; the parts sum to the receipt total.
    expect(txns[0]).toMatchObject({
      flow_id: itemA,
      amount: 760,
      source: 'manual',
      in_history: false,
    });
    expect(txns[1]).toMatchObject({
      flow_id: itemB,
      amount: 1140,
      in_history: false,
    });
    expect(txns[0].amount + txns[1].amount).toBe(1900);

    // Confirming changes neither flow's settings (tracking retired).
    expect(await spansPeriodFor(itemA)).toBe(true);
    expect(await spansPeriodFor(itemB)).toBe(true);

    // D8: a cash/unsynced receipt moves the bank balance like a manual
    // transaction. Both Items are expenses on Checking, so it drops by the total.
    expect(await accountBalance()).toBe(-1900);
  });

  test('re-confirming reverses then reposts with no duplicate AND no balance double-count (D8)', async () => {
    await confirmAssociation(opts(), repo());
    expect(await accountBalance()).toBe(-1900);
    const result = await confirmAssociation(opts(), repo());
    expect(result?.status).toBe('ok');
    const txns = await txnsForReceipt();
    expect(txns).toHaveLength(2); // not 4
    expect(txns.map((t) => t.amount)).toEqual([760, 1140]);
    // The reverse phase reversed the first posting's balance, the repost reapplied
    // it: the net is the single receipt total, never -3800.
    expect(await accountBalance()).toBe(-1900);
  });

  test('the confirm composite SSE carries source="receipt" + per-account before/after (D9)', async () => {
    publishSpy.mockClear();
    const result = await confirmAssociation(opts(), repo());
    expect(result?.status).toBe('ok');
    // Both Items post to Checking, so the balance moves 0 -> -1900 in one account.
    expect(await accountBalance()).toBe(-1900);

    // The composite balance-change signal carries the server-authoritative net for
    // the balance toast: one account, before 0, after -1900, tagged 'receipt'.
    const composite = findCompositeBalanceEvent();
    expect(composite).toBeDefined();
    expect(composite!.data!.source).toBe('receipt');
    expect(composite!.data!.balanceChanges).toEqual([
      { accountId, before: 0, after: -1900 },
    ]);
  });
});

describe('confirmAssociation - D8 bank-matched guard', () => {
  test('a bank-matched receipt posts the items but moves NO balance', async () => {
    // The receipt is reconciled to an existing bank transaction; the Plaid feed
    // already moved that balance, so the itemized post is annotation only.
    await sql`UPDATE receipts SET matched_transaction_hash = ${'bankhash00000001'} WHERE id = ${receiptId}::uuid`;

    publishSpy.mockClear();
    const result = await confirmAssociation(opts(), repo());
    expect(result?.status).toBe('ok');

    // Items still post (the event is filled)...
    expect(await txnsForReceipt()).toHaveLength(2);
    expect(await spansPeriodFor(itemA)).toBe(true);
    // ...but the balance does NOT move (the bank feed owns it - no double-count).
    expect(await accountBalance()).toBe(0);

    // Slice 7b / D9: no balance moved -> the composite carries an EMPTY
    // balanceChanges, so the mobile hook shows no toast for a zero-net confirm.
    const composite = findCompositeBalanceEvent();
    expect(composite).toBeDefined();
    expect(composite!.data!.balanceChanges).toEqual([]);
    expect(composite!.data!.source).toBe('receipt');
  });

  test('a cash-confirmed receipt cannot then be bank-matched, so reversal restores the balance (D8 exclusivity, no silent corruption)', async () => {
    // 1. Cash confirm: the balance moves -1900; the receipt stays not-bank-matched.
    expect((await confirmAssociation(opts(), repo()))?.status).toBe('ok');
    expect(await accountBalance()).toBe(-1900);

    // 2. Attaching a bank match now is REFUSED: the receipt already itemized-posted
    // (its open transactions moved the balance), so it cannot also become
    // bank-matched - that would let the reversal skip restoring the moved balance.
    const receiptRepo = createReceiptRepository({
      firebaseUid: 'fb_' + userId,
    });
    await expect(
      receiptRepo.attachReceipt(userId, budgetId, receiptId, {
        schId: schA,
        pos: 0,
        mode: 'A',
        txHash: 'bankhash00000002',
      }),
    ).rejects.toThrow(/itemized postings|bank-matched/i);

    // The receipt stayed not-bank-matched...
    const [r] = (await sql`
      SELECT matched_transaction_hash AS h FROM receipts WHERE id = ${receiptId}::uuid
    `) as unknown as Array<{ h: string | null }>;
    expect(r.h).toBeNull();

    // 3. ...so reversing the postings (here via detach) correctly RESTORES the
    // balance to 0 - the moved -1900 is not stranded. Before the exclusivity guard,
    // step 2 would have set matched_transaction_hash and this reversal would have
    // silently skipped the balance, leaving the account permanently at -1900.
    const detached = await receiptRepo.detachReceipt(
      userId,
      budgetId,
      receiptId,
    );
    expect(detached?.removedTransaction).toBe(true);
    expect(await accountBalance()).toBe(0);
  });
});

describe('confirmAssociation - resolve/undo excursion (per-transaction balance flag)', () => {
  // These prove the reversal decides "did this row move balance?" from each
  // transaction's OWN balance_applied flag (captured at apply time), NOT the
  // receipt's mutable matched_transaction_hash. That makes it immune to the
  // resolve -> attach/detach -> undo round trip the prior self-read could not
  // survive (silent balance corruption). createHistoryEntry / undoHistoryItem
  // resolve & undo by flipping in_history in place (history.repository.ts:1244
  // archive, :1936 restore - a plain UPDATE, stable row id), so a direct
  // in_history flip here faithfully reproduces that excursion and the flag rides
  // through it untouched.

  test('strand variant: a cash posting still reverses its balance after a resolve -> (refused) bank-match -> undo round trip, even if matched_transaction_hash is later set', async () => {
    // 1. Cash confirm: balance moves -1900; every posting records balance_applied=true.
    expect((await confirmAssociation(opts(), repo()))?.status).toBe('ok');
    expect(await accountBalance()).toBe(-1900);
    expect(await balanceFlags()).toEqual([true, true]);

    // 2. Resolve window: the postings archive to in_history=true.
    await sql`UPDATE transactions SET in_history = true WHERE receipt_id = ${receiptId}::uuid`;

    // 2a. The broadened D8 guard refuses a bank-match attach DURING the resolve
    //     window (the old in_history=false filter wrongly let it through here).
    await expect(
      createReceiptRepository({ firebaseUid: 'fb_' + userId }).attachReceipt(
        userId,
        budgetId,
        receiptId,
        { schId: schA, pos: 0, mode: 'A', txHash: 'bankhash00000050' },
      ),
    ).rejects.toThrow(/itemized postings|bank-matched/i);

    // 3. Belt-and-suspenders: force matched_transaction_hash non-null DIRECTLY
    //    (any path that could set it). The old reverse-time self-read would now
    //    read "bank-matched" and SKIP restoring the moved balance -> the -1900
    //    stranded silently. The per-row flag must win.
    await sql`UPDATE receipts SET matched_transaction_hash = ${'bankhash00000051'} WHERE id = ${receiptId}::uuid`;

    // 4. Undo: postings flip back to in_history=false; the flag is preserved.
    await sql`UPDATE transactions SET in_history = false WHERE receipt_id = ${receiptId}::uuid`;
    expect(await balanceFlags()).toEqual([true, true]);

    // 5. Reverse (delete/detach/re-confirm path): balance is RESTORED to 0 from
    //    each row's balance_applied=true, NOT stranded.
    const removed = await reverseReceiptPostings({
      pgUserId: userId,
      budgetId,
      receiptId,
    });
    expect(removed.removed).toBe(2);
    expect(await accountBalance()).toBe(0);
  });

  test('phantom variant: a bank-matched (inert) posting does NOT reverse balance after a resolve -> matched-cleared -> undo round trip', async () => {
    // 1. Bank-match first, then confirm: the postings are balance-inert
    //    (balance_applied=false); the balance stays 0 (the feed owns it).
    await sql`UPDATE receipts SET matched_transaction_hash = ${'bankhash00000060'} WHERE id = ${receiptId}::uuid`;
    expect((await confirmAssociation(opts(), repo()))?.status).toBe('ok');
    expect(await accountBalance()).toBe(0);
    expect(await balanceFlags()).toEqual([false, false]);

    // 2. Resolve window.
    await sql`UPDATE transactions SET in_history = true WHERE receipt_id = ${receiptId}::uuid`;
    // 3. Clear matched_transaction_hash DIRECTLY (a detach during the resolve
    //    window clears it while the inert resolved postings remain).
    await sql`UPDATE receipts SET matched_transaction_hash = NULL WHERE id = ${receiptId}::uuid`;
    // 4. Undo.
    await sql`UPDATE transactions SET in_history = false WHERE receipt_id = ${receiptId}::uuid`;
    expect(await balanceFlags()).toEqual([false, false]);

    // 5. Reverse: balance STAYS 0 (flag=false -> no reversal). The old self-read
    //    would now read matched=NULL and PHANTOM-reverse +1900 for a balance that
    //    never moved.
    const removed = await reverseReceiptPostings({
      pgUserId: userId,
      budgetId,
      receiptId,
    });
    expect(removed.removed).toBe(2);
    expect(await accountBalance()).toBe(0);
  });
});

describe('reversal balance broadcast (D9 / slice 7b-3)', () => {
  // Detaching a confirmed cash receipt reverses its postings AND now broadcasts the
  // restored balance as an account-update SSE so the before/after toast fires. The
  // delete path shares the same reverseReceiptPostings broadcast (unit-covered in
  // src/repositories/__tests__/receipt-delete-detach-broadcast.test.ts); detach is
  // used here so the shared receipt fixture survives for the other suites.
  test('detaching a cash receipt broadcasts before/after + source="receipt" and restores the balance', async () => {
    expect((await confirmAssociation(opts(), repo()))?.status).toBe('ok');
    expect(await accountBalance()).toBe(-1900);
    publishSpy.mockClear();

    const detached = await createReceiptRepository({
      firebaseUid: 'fb_' + userId,
      correlationId: 'cid-detach-7b3',
    }).detachReceipt(userId, budgetId, receiptId);
    expect(detached?.removedTransaction).toBe(true);
    // The money comes back: both items were on Checking, so it returns to 0.
    expect(await accountBalance()).toBe(0);

    const acct = findAccountBalanceEvent();
    expect(acct).toBeDefined();
    expect(acct!.entityId).toBe(accountId);
    expect(acct!.balanceChange).toEqual({ before: -1900, after: 0 });
    expect(acct!.balanceSource).toBe('receipt');
  });
});

describe("confirmAssociation - per-line composition provenance (slice 3d / Q-b')", () => {
  // The A bucket holds milk (500) + bread (300) = 800; B holds towels (1200). The
  // -100 discount + rounding pool (total 1900 - product 2000 = -100) splits 800:1200
  // -> A -40, B -60, so A posts 760 and B 1140. The composition snapshot mirrors that.
  const A_COMP = {
    flowId: '',
    amt: 760,
    prodSub: 800,
    fee: -40,
    lines: [
      { prod: 'milk', amt: 500 },
      { prod: 'bread', amt: 300 },
    ],
  };
  const B_COMP = {
    flowId: '',
    amt: 1140,
    prodSub: 1200,
    fee: -60,
    lines: [{ prod: 'paper towels', amt: 1200 }],
  };
  const expected = () => [
    { ...A_COMP, flowId: itemA },
    { ...B_COMP, flowId: itemB },
  ];

  test('confirm snapshots each posted transaction per-line composition', async () => {
    expect((await confirmAssociation(opts(), repo()))?.status).toBe('ok');
    expect(await comps()).toEqual(expected());
  });

  test('the composition survives the event resolving to history AND an undo', async () => {
    expect((await confirmAssociation(opts(), repo()))?.status).toBe('ok');
    expect(await comps()).toEqual(expected());

    // Resolve: the postings archive (in_history flips in place, as createHistoryEntry
    // does). The composition is keyed by (budget, receipt, item), not the transaction
    // lifecycle, so it is untouched.
    await sql`UPDATE transactions SET in_history = true WHERE receipt_id = ${receiptId}::uuid`;
    expect(await comps()).toEqual(expected());

    // Undo: the postings flip back. The composition is still intact and unchanged.
    await sql`UPDATE transactions SET in_history = false WHERE receipt_id = ${receiptId}::uuid`;
    expect(await comps()).toEqual(expected());
  });

  test('re-confirming replaces the composition in place (no duplicate rows)', async () => {
    expect((await confirmAssociation(opts(), repo()))?.status).toBe('ok');
    expect((await confirmAssociation(opts(), repo()))?.status).toBe('ok');
    // Exactly two rows (one per Item), same data - the reverse dropped the prior
    // rows and the repost upserted fresh ones.
    expect(await comps()).toEqual(expected());
  });

  test('reversing a receipt (detach) clears its open postings compositions', async () => {
    expect((await confirmAssociation(opts(), repo()))?.status).toBe('ok');
    expect(await comps()).toHaveLength(2);

    const detached = await createReceiptRepository({
      firebaseUid: 'fb_' + userId,
    }).detachReceipt(userId, budgetId, receiptId);
    expect(detached?.removedTransaction).toBe(true);
    expect(await comps()).toEqual([]);
  });

  test('a user without budget access reads no composition (RLS)', async () => {
    expect((await confirmAssociation(opts(), repo()))?.status).toBe('ok');
    const stranger = randomUUID();
    expect(await comps(stranger)).toEqual([]);
  });
});

describe('confirmAssociation - rejection + RLS', () => {
  test('rejects (nothing posts) when a real product line is unmapped (D4b)', async () => {
    await sql`DELETE FROM product_budget_mappings WHERE budget_id = ${budgetId} AND product_canonical = 'paper towels'`;
    try {
      const result = await confirmAssociation(opts(), repo());
      expect(result?.status).toBe('rejected');
      if (result?.status === 'rejected') expect(result.reason).toBe('unmapped');
      expect(await txnsForReceipt()).toHaveLength(0);
    } finally {
      await sql`
        INSERT INTO product_budget_mappings (budget_id, product_canonical, taxonomy_version, flow_id, source)
        VALUES (${budgetId}, 'paper towels', 1, ${itemB}, 'M')
      `;
    }
  });

  test('a user without budget access cannot confirm (RLS -> not found)', async () => {
    const stranger = randomUUID();
    const result = await confirmAssociation(
      { pgUserId: stranger, budgetId, receiptId },
      { firebaseUid: 'fb_' + stranger },
    );
    expect(result).toBeNull();
    expect(await txnsForReceipt()).toHaveLength(0);
  });
});
