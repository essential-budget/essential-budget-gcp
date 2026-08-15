/**
 * Re-deriving a product name on every DISPLAY path (receipt identity layer I.5,
 * decisions I6/I9), end to end against a real Postgres.
 *
 * Correcting a product name used to reach only the NEXT scan. A user who fixed
 * `GW ORG WHL MILK` once still met the misread name on every receipt already
 * filed - in the line-items card, in the reports, in the tax report and in a
 * price-low push - which reads as the app ignoring them. Decision I9 settles it:
 * the memory holds the budget's latest word on a product by construction, so it
 * wins wherever a person READS a name.
 *
 * The other half of the decision is what must NOT move, and it is the half that
 * can do damage, so it is tested at least as hard:
 *
 *   - NOTHING STORED CHANGES (I6). Re-derivation is read-side. The `receipts`
 *     row, every `receipt_line_items` row and any posted transaction are
 *     asserted byte-identical across a correction, whole row by whole row, so a
 *     future "while we are here" UPDATE fails here rather than in a user's
 *     history.
 *   - A SAVE COMPARES RECORD AGAINST RECORD, IN BOTH DIRECTIONS. Its before-image
 *     decides which names changed and whether the save touched anything the
 *     community pool reads, so re-deriving it would compare a DERIVED before
 *     against a STORED after. The other direction is the one the editor creates:
 *     the card renders RESOLVED names and sends every line back on save, so the
 *     payload arrives derived, and `withoutDisplayNameEcho` undoes it at the
 *     write boundary. Both are tested by driving the save from what the READ
 *     returned, which is the only payload the app actually produces - and the
 *     stakes are a line the user never touched having its stored name rewritten
 *     and its printed label claimed, which DELETES another product's correction.
 *   - A BACKUP EXPORT IS A RECORD of what was stored, not of how it displays.
 *
 * Every negative here is paired with the control that makes the same row move,
 * so "it did not change" can never pass because the lookup never matched.
 *
 * DB-direct (real Postgres, no HTTP/emulator), matching the other receipt-*
 * integration tests.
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
import { isVersionConflictError } from '../src/errors/version-conflict.error';
import { createBackupRepository } from '../src/repositories/backup.repository';
import { buildPricesReport } from '../src/services/receipt-reports.service';
import { buildTaxReport } from '../src/services/receipt-tax-report.service';
import { detectAndNotifyReceiptLow } from '../src/services/receipt-price-watch.service';
import { getAddItemSuggestions } from '../src/services/shopping/autocomplete.service';
import { getListStoreComparison } from '../src/services/shopping/store-comparison.service';
import { closeoutShoppingListForReceipt } from '../src/services/shopping/closeout.service';
import { createShoppingListRepository } from '../src/repositories/shopping-list.repository';
import { redisService } from '../src/services/redis';

const RUN_ID = randomUUID().slice(0, 8);
const FIREBASE_UID = (id: string) => `firebase_${id}`;

/** Publix prints no product code: the case at five of the six sampled chains. */
const MILK_RAW = 'GW ORG WHL MILK 2.79 F';
const MILK_LABEL = 'GW ORG WHL MILK';
const MILK_PARSED = 'GW Org Whl Milk';
const MILK_CORRECTED = 'Greenwise Organic Whole Milk';
/** The control line on the same receipts: nothing ever names it. */
const EGGS_RAW = 'FARM FRESH EGGS LG 3.49 F';
const EGGS_LABEL = 'FARM FRESH EGGS LG';
const EGGS_PARSED = 'Farm Fresh Eggs Lg';
const PUBLIX = 'PUBLIX';
const WALMART = 'WALMART';

/**
 * Two sizes rung up under ONE printed label at one store, the case D-073
 * opened. The 16oz is remembered by that label (Publix prints no code for it);
 * the 8oz prints a code and is remembered by that. A label belongs to one
 * product at a time, so a correction claiming `SBR 8OZ PN` for the CODE deletes
 * the uncoded row holding it - which is what an echoed name must never trigger.
 */
const SABRA_CODE = '040822346130';
const HUMMUS_RAW = 'SBR 8OZ PN 3.49 F';
const HUMMUS_LABEL = 'SBR 8OZ PN';
const HUMMUS_PARSED = 'Sbr 8oz Pn';
const HUMMUS_16OZ = 'Sabra Hummus 16oz';
const SABRA_RAW = 'SABRA HUMMUS 8OZ 3.49 F';
const SABRA_LABEL = 'SABRA HUMMUS 8OZ';
const HUMMUS_8OZ = 'Sabra Hummus 8oz';

let ownerId: string;
let outsiderId: string;
/**
 * A second member on every budget here, so each one is SHARED.
 *
 * Since migration 135 (B5) a correction records the budget's row only where
 * somebody else can read it, and every re-derivation assertion below reads
 * through the budget's row. Which of the two rows a correction writes, and
 * when, is R2's subject and is proved in `receipt-product-scan.test.ts`.
 */
let housemateId: string;
let budgetId: string;
/**
 * A SECOND budget of the SAME owner. Pairing "another budget" with another USER
 * lets the `budget_access` predicate isolate them on its own, leaving the
 * budget_id predicate deletable with every test still green.
 */
let ownersSecondBudgetId: string;
let otherBudgetId: string;
let publishSpy: ReturnType<typeof spyOn>;

const repo = (uid: string) =>
  createReceiptRepository({ firebaseUid: FIREBASE_UID(uid) });

async function makeUser(label: string): Promise<string> {
  const id = randomUUID();
  await sql`
    INSERT INTO users (id, firebase_uid, email)
    VALUES (${id}, ${FIREBASE_UID(id)}, ${`receipt-rederive-${label}-${RUN_ID}@example.com`})
  `;
  return id;
}

async function makeBudget(name: string, userId: string): Promise<string> {
  const id = randomUUID();
  await sql`INSERT INTO budgets (id, name, currency) VALUES (${id}, ${name}, 'USD')`;
  await sql`
    INSERT INTO budget_access (budget_id, shared_with_user_id, shared_with_email, permission, accepted_at)
    VALUES
      (${id}, ${userId}, ${`receipt-rederive-${userId}@example.com`}, 'owner', NOW()),
      (${id}, ${housemateId}, ${`receipt-rederive-${housemateId}@example.com`}, 'view', NOW())
  `;
  return id;
}

/** A completed, reviewed receipt: eligible for every report. */
async function seedReceipt(
  budget: string,
  userId: string,
  opts: {
    merchant?: string;
    merchantNormalized?: string | null;
    date: string;
    lines: Parameters<ReturnType<typeof repo>['insertLineItems']>[3];
    tax?: number;
  },
): Promise<string> {
  const total = opts.lines.reduce((sum, l) => sum + l.tot, 0);
  const receipt = await repo(userId).create(userId, budget, {
    pst: 'C',
    mer: opts.merchant ?? 'Publix',
    ...(opts.merchantNormalized !== null && {
      merN: opts.merchantNormalized ?? PUBLIX,
    }),
    dt: opts.date,
    sub: total,
    ...(opts.tax !== undefined && { tax: opts.tax }),
    tot: total + (opts.tax ?? 0),
    fp: `fp-${randomUUID().slice(0, 12)}`,
    createdBy: userId,
  });
  await repo(userId).insertLineItems(userId, budget, receipt!.id, opts.lines);
  return receipt!.id;
}

/** The Publix pair: the milk line this run corrects, and a control beside it. */
const publixLines = (): Parameters<
  ReturnType<typeof repo>['insertLineItems']
>[3] => [
  {
    line: 1,
    raw: MILK_RAW,
    nm: MILK_PARSED,
    prod: 'milk',
    unitPrice: 279,
    tot: 279,
    ded: true,
    catHint: 'Groceries',
  },
  {
    line: 2,
    raw: EGGS_RAW,
    nm: EGGS_PARSED,
    prod: 'eggs',
    unitPrice: 349,
    tot: 349,
    ded: true,
    catHint: 'Groceries',
  },
];

/**
 * The payload the line-items editor actually sends back.
 *
 * It is the READ, mapped field for field the way the client's `toLinePayload`
 * does - and the read RESOLVES the name (I.5), so a line nobody touched comes
 * back carrying the memory's answer rather than what its row stores. Driving a
 * save from the stored rows instead would assert against a shape the app never
 * produces, and telling a name the user CHANGED from one the screen just handed
 * back is the entire job of the save this file is about.
 */
async function editorPayload(
  budget: string,
  userId: string,
  receiptId: string,
): Promise<Parameters<ReturnType<typeof repo>['insertLineItems']>[3]> {
  return (await editorRead(budget, userId, receiptId)).payload;
}

/**
 * The whole read the editor holds: the payload above AND the token for the
 * memory answers those names were resolved through (I.5, D-I5-c).
 *
 * The client is handed both by the detail read and returns both on save, so a
 * case that drives the save without the token is not driving what the app
 * sends.
 */
async function editorRead(
  budget: string,
  userId: string,
  receiptId: string,
): Promise<{
  payload: Parameters<ReturnType<typeof repo>['insertLineItems']>[3];
  nameToken: string;
}> {
  const { lines, nameToken } = await repo(userId).getLineItemsView(
    userId,
    budget,
    receiptId,
  );
  const payload = lines.map((l) => ({
    line: l.line,
    raw: l.raw,
    ...(l.upc !== undefined && { upc: l.upc }),
    ...(l.nm !== undefined && { nm: l.nm }),
    ...(l.brand !== undefined && { brand: l.brand }),
    ...(l.prod !== undefined && { prod: l.prod }),
    ...(l.qty !== undefined && { qty: l.qty }),
    ...(l.unit !== undefined && { unit: l.unit }),
    ...(l.unitPrice !== undefined && { unitPrice: l.unitPrice }),
    tot: l.tot,
    disc: l.disc,
    ...(l.catHint !== undefined && { catHint: l.catHint }),
    taxable: l.taxable,
    ded: l.ded,
    taxonomyVer: l.taxonomyVer,
  }));
  return { payload, nameToken };
}

/** The stored name on every line of a receipt, in line order. */
async function storedNames(receiptId: string): Promise<Array<string | null>> {
  const rows = await sql<Array<{ name_normalized: string | null }>>`
    SELECT name_normalized FROM receipt_line_items
    WHERE receipt_id = ${receiptId}::uuid ORDER BY line_no
  `;
  return rows.map((r) => r.name_normalized);
}

/**
 * Record a correction the way a USER does: read the receipt, retype ONE line's
 * name, send every line back. Nothing here calls the memory writer directly and
 * nothing rebuilds the payload from the stored rows, so both the key the read
 * resolves on and the echo the editor returns are the real ones.
 */
async function correctThroughTheEditor(
  budget: string,
  userId: string,
  receiptId: string,
  name: string,
  lineIndex = 0,
): Promise<void> {
  const { payload, nameToken } = await editorRead(budget, userId, receiptId);
  await repo(userId).replaceLineItems(
    userId,
    budget,
    receiptId,
    payload.map((line, index) =>
      index === lineIndex ? { ...line, nm: name } : line,
    ),
    undefined,
    nameToken,
  );
}

/**
 * Clear ONE line's name the way a USER does: read the receipt, empty that
 * input, send every line back.
 *
 * `nm: undefined` is exactly what the client's `toLinePayload` produces for an
 * emptied input (`nm: l.nm || undefined`), so the payload here is the one the
 * app sends rather than a shape invented for the test.
 */
async function clearThroughTheEditor(
  budget: string,
  userId: string,
  receiptId: string,
  lineIndex = 0,
): Promise<void> {
  const { payload, nameToken } = await editorRead(budget, userId, receiptId);
  await repo(userId).replaceLineItems(
    userId,
    budget,
    receiptId,
    payload.map((line, index) =>
      index === lineIndex ? { ...line, nm: undefined } : line,
    ),
    undefined,
    nameToken,
  );
}

/** Every stored row this receipt owns, as the database holds it. */
async function storedState(receiptId: string) {
  const [receipt] = await sql<Array<{ row: unknown }>>`
    SELECT to_jsonb(r.*) AS row FROM receipts r WHERE r.id = ${receiptId}::uuid
  `;
  const lines = await sql<Array<{ row: unknown }>>`
    SELECT to_jsonb(rli.*) AS row FROM receipt_line_items rli
    WHERE rli.receipt_id = ${receiptId}::uuid ORDER BY rli.line_no
  `;
  const postings = await sql<Array<{ row: unknown }>>`
    SELECT to_jsonb(rtl.*) AS row FROM receipt_transaction_lines rtl
    WHERE rtl.receipt_id = ${receiptId}::uuid ORDER BY rtl.flow_id
  `;
  const transactions = await sql<Array<{ row: unknown }>>`
    SELECT to_jsonb(t.*) AS row FROM transactions t
    WHERE t.budget_id = ${budgetId}::uuid ORDER BY t.id
  `;
  return {
    receipt: receipt?.row,
    lines: lines.map((r) => r.row),
    postings: postings.map((r) => r.row),
    transactions: transactions.map((r) => r.row),
  };
}

async function rememberedRows(budget: string) {
  return sql<
    Array<{
      upc: string | null;
      merchant_normalized: string | null;
      abbreviation: string | null;
      name: string;
    }>
  >`
    SELECT upc, merchant_normalized, abbreviation, name
    FROM receipt_product_names WHERE owner_budget_id = ${budget}::uuid
    ORDER BY name
  `;
}

beforeAll(async () => {
  ownerId = await makeUser('owner');
  outsiderId = await makeUser('outsider');
  housemateId = await makeUser('housemate');
  budgetId = await makeBudget('Re-derive Test', ownerId);
  ownersSecondBudgetId = await makeBudget('Re-derive Second', ownerId);
  otherBudgetId = await makeBudget('Re-derive Other', outsiderId);
});

afterAll(async () => {
  await sql`DELETE FROM budgets WHERE id IN (${budgetId}::uuid, ${ownersSecondBudgetId}::uuid, ${otherBudgetId}::uuid)`;
  await sql`DELETE FROM users WHERE id IN (${ownerId}::uuid, ${outsiderId}::uuid, ${housemateId}::uuid)`;
});

beforeEach(async () => {
  publishSpy = spyOn(redisService, 'publish').mockImplementation(
    () => Promise.resolve() as Promise<never>,
  );
  for (const budget of [budgetId, ownersSecondBudgetId, otherBudgetId]) {
    await sql`DELETE FROM receipt_product_names WHERE owner_budget_id = ${budget}::uuid`;
    await sql`DELETE FROM receipts WHERE budget_id = ${budget}::uuid`;
  }
  // Both owners: since R2 a correction also writes the person's row, and one
  // left behind would re-derive the next test's receipt (B4).
  await sql`
    DELETE FROM receipt_product_names
    WHERE owner_user_id IN (${ownerId}::uuid, ${outsiderId}::uuid, ${housemateId}::uuid)
  `;
  await sql`DELETE FROM transactions WHERE budget_id = ${budgetId}::uuid`;
});

afterEach(() => {
  publishSpy.mockRestore();
});

describe('re-derivation: the line read (I.5)', () => {
  test('a later correction renames an old receipt on screen, and moves nothing stored', async () => {
    const filed = await seedReceipt(budgetId, ownerId, {
      date: '2026-05-10',
      lines: publixLines(),
    });

    // The receipt has already been split into the budget: a posted transaction
    // and its composition snapshot, which RECORD the name as it stood.
    const accountId = randomUUID();
    await sql`
      INSERT INTO accounts (id, budget_id, name, balance, sort_order)
      VALUES (${accountId}, ${budgetId}::uuid, 'Checking', 100000, 0)
    `;
    const categoryId = randomUUID();
    await sql`
      INSERT INTO categories (id, budget_id, name, type, sort_order)
      VALUES (${categoryId}, ${budgetId}::uuid, 'Groceries', 'E', 0)
    `;
    const flowId = randomUUID();
    await sql`
      INSERT INTO flows (id, budget_id, account_id, category_id, name, spans_period, auto_pay, sort_order)
      VALUES (${flowId}, ${budgetId}::uuid, ${accountId}, ${categoryId}, 'Groceries Run', false, false, 0)
    `;
    await sql`
      INSERT INTO transactions (budget_id, flow_id, position, amount, date, description, source, hash, in_history)
      VALUES (${budgetId}::uuid, ${flowId}, 1, 628, '2026-05-10', 'Publix', 'manual', ${`rd-${RUN_ID}`}, false)
    `;
    await sql`
      INSERT INTO receipt_transaction_lines (budget_id, receipt_id, flow_id, amount, composition)
      VALUES (${budgetId}::uuid, ${filed}::uuid, ${flowId}, 628,
              ${sql.json({ lines: [{ nm: MILK_PARSED, prod: 'milk', amt: 279 }], prodSub: 628 })})
    `;

    const before = await storedState(filed);
    const beforeLines = await repo(ownerId).getLineItems(
      ownerId,
      budgetId,
      filed,
    );
    expect(beforeLines[0]!.nm).toBe(MILK_PARSED);
    expect(beforeLines[0]).not.toHaveProperty('rem');

    // Today's Publix receipt prints the same label; the user fixes it there.
    const today = await seedReceipt(budgetId, ownerId, {
      date: '2026-06-10',
      lines: publixLines(),
    });
    await correctThroughTheEditor(budgetId, ownerId, today, MILK_CORRECTED);

    // The receipt filed in MAY now reads with the user's name and says so.
    const afterLines = await repo(ownerId).getLineItems(
      ownerId,
      budgetId,
      filed,
    );
    expect(afterLines[0]!.nm).toBe(MILK_CORRECTED);
    expect(afterLines[0]!.rem).toBe(true);
    // Control: the line beside it, which no correction names, is untouched.
    expect(afterLines[1]!.nm).toBe(EGGS_PARSED);
    expect(afterLines[1]).not.toHaveProperty('rem');
    // And the money on the re-derived line is the money that was stored.
    expect(afterLines[0]!.tot).toBe(279);
    expect(afterLines[0]!.unitPrice).toBe(279);

    // Byte-identical: the receipt row, both line rows, the posting snapshot and
    // the posted transaction. A correction is a display, never an edit (I6).
    expect(await storedState(filed)).toEqual(before);
  });

  test("a correction in the owner's OTHER budget re-derives here too (B4)", async () => {
    const filed = await seedReceipt(budgetId, ownerId, {
      date: '2026-05-10',
      lines: publixLines(),
    });
    const elsewhere = await seedReceipt(ownersSecondBudgetId, ownerId, {
      date: '2026-05-11',
      lines: publixLines(),
    });
    await correctThroughTheEditor(
      ownersSecondBudgetId,
      ownerId,
      elsewhere,
      MILK_CORRECTED,
    );

    // The reversal, seen from the screen: one person keeping a personal and a
    // household budget used to have to fix the same product twice. Their own
    // row now re-derives every receipt they open, in either budget, badged as
    // theirs.
    const [milk] = await repo(ownerId).getLineItems(ownerId, budgetId, filed);
    expect(milk!.nm).toBe(MILK_CORRECTED);
    expect(milk!.rem).toBe(true);

    // And the boundary that did NOT move: another PERSON's correction, in
    // their own budget, re-derives nothing here.
    const theirs = await seedReceipt(otherBudgetId, outsiderId, {
      date: '2026-05-12',
      lines: publixLines(),
    });
    await correctThroughTheEditor(
      otherBudgetId,
      outsiderId,
      theirs,
      "Somebody else's milk",
    );
    const [unchanged] = await repo(ownerId).getLineItems(
      ownerId,
      budgetId,
      filed,
    );
    expect(unchanged!.nm).toBe(MILK_CORRECTED);
  });

  test('a correction made at ANOTHER store never re-derives this line (I7)', async () => {
    const walmart = await seedReceipt(budgetId, ownerId, {
      merchant: 'Walmart',
      merchantNormalized: WALMART,
      date: '2026-05-10',
      lines: publixLines(),
    });
    const publix = await seedReceipt(budgetId, ownerId, {
      date: '2026-05-11',
      lines: publixLines(),
    });
    await correctThroughTheEditor(budgetId, ownerId, publix, MILK_CORRECTED);

    // The Walmart receipt prints the very same label - a label means something
    // only at the register that printed it.
    const [atWalmart] = await repo(ownerId).getLineItems(
      ownerId,
      budgetId,
      walmart,
    );
    expect(atWalmart!.nm).toBe(MILK_PARSED);
    expect(atWalmart).not.toHaveProperty('rem');
    // Control: the Publix receipt printing that label DOES re-derive.
    const [atPublix] = await repo(ownerId).getLineItems(
      ownerId,
      budgetId,
      publix,
    );
    expect(atPublix!.nm).toBe(MILK_CORRECTED);
    expect(atPublix!.rem).toBe(true);
  });
});

describe('re-derivation: the reports (I.5)', () => {
  test('a correction moves the LABEL and not one figure', async () => {
    const filed = await seedReceipt(budgetId, ownerId, {
      date: '2026-05-10',
      lines: publixLines(),
    });
    const today = await seedReceipt(budgetId, ownerId, {
      date: '2026-06-10',
      lines: publixLines(),
    });

    const before = await buildPricesReport(ownerId, budgetId, sql);
    const milkBefore = before.products.find((p) => p.prod === 'milk')!;
    expect(milkBefore.name).toBe(MILK_PARSED);
    expect(milkBefore.names).toEqual([{ name: MILK_PARSED, n: 2 }]);

    await correctThroughTheEditor(budgetId, ownerId, today, MILK_CORRECTED);

    const after = await buildPricesReport(ownerId, budgetId, sql);
    const milkAfter = after.products.find((p) => p.prod === 'milk')!;
    // BOTH purchases now carry the corrected label - a single variant, counted
    // twice. The save wrote the new name onto JUNE's row only; MAY's row still
    // stores the parser's read, so the second count exists only because the
    // report re-derived it. Reading the stored column would leave two variants.
    expect(milkAfter.names).toEqual([{ name: MILK_CORRECTED, n: 2 }]);
    expect(milkAfter.name).toBe(MILK_CORRECTED);
    const [stored] = await sql<Array<{ name_normalized: string | null }>>`
      SELECT name_normalized FROM receipt_line_items
      WHERE receipt_id = ${filed}::uuid ORDER BY line_no
    `;
    expect(stored!.name_normalized).toBe(MILK_PARSED);

    // And every number the report computes is untouched: it groups on the
    // canonical product and prices from quantity, unit and price, so a name
    // cannot reach a total, a rate or a basis.
    const figuresOf = (p: typeof milkAfter) => ({
      ...p,
      name: null,
      names: null,
    });
    expect(figuresOf(milkAfter)).toEqual(figuresOf(milkBefore));
    // The control product, which no correction names, is identical outright.
    expect(after.products.find((p) => p.prod === 'eggs')).toEqual(
      before.products.find((p) => p.prod === 'eggs'),
    );
  });

  test("the person's own correction relabels here; another STORE's never does", async () => {
    // The reports read the memory across MANY merchants at once, so their
    // scoping is its own read and gets its own proof - and since R2 that read
    // asks BOTH owners, so the two boundaries it has to keep apart are no
    // longer the same boundary:
    //   - the owner's OTHER budget is no longer a boundary at all (B4): their
    //     own correction follows them, and a report that showed the household's
    //     name where the line-items card showed theirs would be one product
    //     reading two ways;
    //   - another STORE is still a boundary (I7), because a printed label means
    //     something only at the register that printed it.
    await seedReceipt(budgetId, ownerId, {
      date: '2026-05-10',
      lines: publixLines(),
    });
    const elsewhere = await seedReceipt(ownersSecondBudgetId, ownerId, {
      date: '2026-05-11',
      lines: publixLines(),
    });
    await correctThroughTheEditor(
      ownersSecondBudgetId,
      ownerId,
      elsewhere,
      'Another Budget Milk',
    );
    const atWalmart = await seedReceipt(budgetId, ownerId, {
      merchant: 'Walmart',
      merchantNormalized: WALMART,
      date: '2026-05-12',
      lines: publixLines(),
    });
    await correctThroughTheEditor(
      budgetId,
      ownerId,
      atWalmart,
      'Another Store Milk',
    );

    const report = await buildPricesReport(ownerId, budgetId, sql);
    const milk = report.products.find((p) => p.prod === 'milk')!;
    // Two purchases, two labels: the Walmart line carries the name corrected AT
    // Walmart, and the Publix line carries the one this person made in their
    // other budget at Publix. A Walmart correction that leaked would collapse
    // both variants into one.
    expect(milk.names.map((n) => n.name).sort()).toEqual([
      'Another Budget Milk',
      'Another Store Milk',
    ]);

    // Control: a correction recorded in THIS budget at THIS store takes over
    // the Publix purchases, so the Walmart silence above is the merchant scope
    // and not a report that never reads the memory.
    const here = await seedReceipt(budgetId, ownerId, {
      date: '2026-06-10',
      lines: publixLines(),
    });
    await correctThroughTheEditor(budgetId, ownerId, here, MILK_CORRECTED);
    const after = await buildPricesReport(ownerId, budgetId, sql);
    expect(after.products.find((p) => p.prod === 'milk')!.name).toBe(
      MILK_CORRECTED,
    );
  });

  test("another PERSON's correction never relabels this budget's report", async () => {
    // The boundary the reversal did NOT widen, on the report read: no other
    // person's row is ever visible here, however exactly the label matches.
    // Two purchases, because the prices report is about a product bought more
    // than once.
    await seedReceipt(budgetId, ownerId, {
      date: '2026-05-10',
      lines: publixLines(),
    });
    await seedReceipt(budgetId, ownerId, {
      date: '2026-05-24',
      lines: publixLines(),
    });
    const theirs = await seedReceipt(otherBudgetId, outsiderId, {
      date: '2026-05-11',
      lines: publixLines(),
    });
    await correctThroughTheEditor(
      otherBudgetId,
      outsiderId,
      theirs,
      "Somebody else's milk",
    );

    const report = await buildPricesReport(ownerId, budgetId, sql);
    expect(report.products.find((p) => p.prod === 'milk')!.name).toBe(
      MILK_PARSED,
    );
  });
});

describe('re-derivation: the tax report (I.5)', () => {
  test("a deductible line's name follows the correction while every amount stands", async () => {
    await seedReceipt(budgetId, ownerId, {
      date: '2026-05-10',
      lines: publixLines(),
      tax: 50,
    });
    const today = await seedReceipt(budgetId, ownerId, {
      date: '2026-06-10',
      lines: publixLines(),
      tax: 50,
    });

    const before = await buildTaxReport(ownerId, budgetId, 2026, sql);
    expect(before.lines.map((l) => l.lineName)).toContain(MILK_PARSED);

    await correctThroughTheEditor(budgetId, ownerId, today, MILK_CORRECTED);

    const after = await buildTaxReport(ownerId, budgetId, 2026, sql);
    expect(after.lines.every((l) => l.lineName !== MILK_PARSED)).toBe(true);
    expect(
      after.lines.filter((l) => l.lineName === MILK_CORRECTED),
    ).toHaveLength(2);
    // The control line keeps the parser's name, so the change above is the
    // memory and not a report that relabels everything.
    expect(after.lines.filter((l) => l.lineName === EGGS_PARSED)).toHaveLength(
      2,
    );
    // Every figure the report carries is identical: only the label moved.
    expect(after.lines.map((l) => l.amountCents)).toEqual(
      before.lines.map((l) => l.amountCents),
    );
    expect(after.lines.map((l) => l.allocatedTaxCents)).toEqual(
      before.lines.map((l) => l.allocatedTaxCents),
    );
    expect(after.groups).toEqual(before.groups);
    expect({
      deductibleSubtotalCents: after.deductibleSubtotalCents,
      allocatedTaxCents: after.allocatedTaxCents,
      totalCents: after.totalCents,
      netDeductibleCents: after.netDeductibleCents,
      deductibleItemCount: after.deductibleItemCount,
    }).toEqual({
      deductibleSubtotalCents: before.deductibleSubtotalCents,
      allocatedTaxCents: before.allocatedTaxCents,
      totalCents: before.totalCents,
      netDeductibleCents: before.netDeductibleCents,
      deductibleItemCount: before.deductibleItemCount,
    });
  });
});

describe('re-derivation: the price-low push (I.5)', () => {
  test('the push names the product the way THIS budget does', async () => {
    // A prior, dearer purchase establishes the minimum this scan beats.
    const older = await seedReceipt(budgetId, ownerId, {
      date: '2026-05-10',
      lines: publixLines(),
    });
    await correctThroughTheEditor(budgetId, ownerId, older, MILK_CORRECTED);

    const cheap = await seedReceipt(budgetId, ownerId, {
      date: '2026-06-10',
      lines: [
        {
          line: 1,
          raw: MILK_RAW,
          nm: MILK_PARSED,
          prod: 'milk',
          unitPrice: 199,
          tot: 199,
        },
      ],
    });
    await sql`DELETE FROM notifications WHERE user_id = ${ownerId}::uuid`;
    const result = await detectAndNotifyReceiptLow(
      ownerId,
      budgetId,
      cheap,
      FIREBASE_UID(ownerId),
    );
    expect(result.notified).toBe(true);

    const [pushed] = await sql<Array<{ data: Record<string, unknown> }>>`
      SELECT data FROM notifications
      WHERE user_id = ${ownerId}::uuid AND type = 'receipt_price_low'
    `;
    // The scan STORED the parser's read on this brand-new line; the push says
    // what the budget calls the product.
    expect(pushed!.data.productName).toBe(MILK_CORRECTED);
    expect(pushed!.data.priceCents).toBe(199);
  });
});

/**
 * The three SHOPPING read paths (D-078, R25).
 *
 * I.5 covered the four paths its plan enumerated and stopped there. These three
 * were not on that list and kept reading `name_normalized` out of the table, so
 * one product read two ways in one app: the receipt card and the reports called
 * it what the user called it while the add-item bar, the trip plan and the
 * close-out matcher still called it what the scanner read.
 *
 * Each case is driven BEFORE and AFTER the same correction, through the same
 * editor the app uses, so a passing assertion cannot be the fixture already
 * saying the corrected name. The trip plan additionally pins its figures across
 * the correction, and the add-item bar pins the control product nothing ever
 * named. The date arithmetic is relative to today because the store comparison
 * only reads the last year: a fixed date would pass until it quietly aged out.
 */
describe('re-derivation: the shopping surfaces (I.5, D-078, R25)', () => {
  /** `YYYY-MM-DD`, `n` days back, so these never age out of the window. */
  const daysAgo = (n: number): string => {
    const d = new Date();
    d.setUTCDate(d.getUTCDate() - n);
    return d.toISOString().slice(0, 10);
  };

  test('the add-item bar suggests the name this budget gave the product', async () => {
    const filed = await seedReceipt(budgetId, ownerId, {
      date: daysAgo(30),
      lines: publixLines(),
    });

    const before = await getAddItemSuggestions(ownerId, budgetId, '', 8, sql);
    expect(before.find((s) => s.prod === 'milk')?.nm).toBe(MILK_PARSED);

    await correctThroughTheEditor(budgetId, ownerId, filed, MILK_CORRECTED);

    // A LATER scan of the same product, which nobody has touched: the bar
    // aggregates the newest line per product, so this row is the one it reads.
    // Correcting the receipt the bar already reads proves nothing - that save
    // rewrites its own stored name - and the defect was always about the
    // receipts filed AROUND the one the user fixed.
    const fresh = await seedReceipt(budgetId, ownerId, {
      date: daysAgo(2),
      lines: publixLines(),
    });
    expect(await storedNames(fresh)).toEqual([MILK_PARSED, EGGS_PARSED]);

    const after = await getAddItemSuggestions(ownerId, budgetId, '', 8, sql);
    const milk = after.find((s) => s.prod === 'milk');
    expect(milk?.nm).toBe(MILK_CORRECTED);
    // Only the LABEL moves: the canonical every price and match keys on stands,
    // and the control product nobody named reads exactly as it did.
    expect(milk?.prod).toBe('milk');
    expect(after.find((s) => s.prod === 'eggs')?.nm).toBe(EGGS_PARSED);
  });

  test("the trip plan labels the product this budget's way, and moves no figure", async () => {
    // A store prices a product only once it has bought it enough times.
    const first = await seedReceipt(budgetId, ownerId, {
      date: daysAgo(40),
      lines: publixLines(),
    });
    await seedReceipt(budgetId, ownerId, {
      date: daysAgo(20),
      lines: publixLines(),
    });
    const basket = [{ prod: 'milk', qty: 1 }];

    const before = await getListStoreComparison(ownerId, budgetId, basket, sql);
    expect(before.perItem).toHaveLength(1);
    expect(before.perItem[0].name).toBe(MILK_PARSED);

    // Correcting ONE of the two receipts is enough: the memory is keyed on the
    // printed label at this merchant, which both receipts print.
    await correctThroughTheEditor(budgetId, ownerId, first, MILK_CORRECTED);

    const after = await getListStoreComparison(ownerId, budgetId, basket, sql);
    expect(after.perItem[0].name).toBe(MILK_CORRECTED);
    // The plan keys on the canonical and prices, never on the name.
    expect(after.perItem[0].prod).toBe(before.perItem[0].prod);
    expect(after.perItem[0].price).toBe(before.perItem[0].price);
    expect(after.splitTotal).toBe(before.splitTotal);
    expect(after.cheapestStoreTotal).toBe(before.cheapestStoreTotal);
  });

  test('the close-out matches the open item the user typed, once the product is named their way', async () => {
    const lists = createShoppingListRepository({
      firebaseUid: FIREBASE_UID(ownerId),
    });
    const list = await lists.createList(ownerId, budgetId, {
      nm: `Close-out ${RUN_ID}`,
    });
    // What the user calls the product, typed onto their list.
    await lists.addItem(ownerId, budgetId, list!.id, { nm: MILK_CORRECTED });

    // The receipt just scanned, holding the printed read. No canonical on the
    // line, so ONLY the name pass can match it.
    const shopped = await seedReceipt(budgetId, ownerId, {
      date: daysAgo(1),
      lines: [
        { line: 1, raw: MILK_RAW, nm: MILK_PARSED, unitPrice: 279, tot: 279 },
      ],
    });

    try {
      const before = await closeoutShoppingListForReceipt({
        pgUserId: ownerId,
        budgetId,
        receiptId: shopped,
      });
      expect(before.matchedCount).toBe(0);

      // The user names the product on a DIFFERENT receipt - the one they
      // happened to open. Correcting the receipt being closed out would prove
      // nothing: that save rewrites its own stored name, so the match would
      // land whether or not anything re-derives.
      const opened = await seedReceipt(budgetId, ownerId, {
        date: daysAgo(60),
        lines: [
          { line: 1, raw: MILK_RAW, nm: MILK_PARSED, unitPrice: 279, tot: 279 },
        ],
      });
      await correctThroughTheEditor(budgetId, ownerId, opened, MILK_CORRECTED);
      expect(await storedNames(shopped)).toEqual([MILK_PARSED]);

      const after = await closeoutShoppingListForReceipt({
        pgUserId: ownerId,
        budgetId,
        receiptId: shopped,
      });
      expect(after.matchedCount).toBe(1);
      expect(after.listId).toBe(list!.id);

      // The item is checked, and it records what was actually paid.
      const [item] = await sql<
        Array<{ is_checked: boolean; actual_unit_price: number | null }>
      >`
        SELECT is_checked, actual_unit_price FROM shopping_list_items
        WHERE list_id = ${list!.id}::uuid
      `;
      expect(item!.is_checked).toBe(true);
      expect(Number(item!.actual_unit_price)).toBe(279);
    } finally {
      // Nothing else here creates a list, and the close-out only acts on a
      // budget with exactly one.
      await sql`DELETE FROM shopping_lists WHERE budget_id = ${budgetId}::uuid`;
    }
  });
});

describe('what must NOT re-derive (I.5)', () => {
  test('a save of what the screen showed writes no memory entry and moves no stored name', async () => {
    // THE TRAP, in the shape the app actually produces. The read RESOLVES the
    // name and the editor sends every line back, so the payload for a line
    // nobody touched is the memory's own answer echoed off the screen, while the
    // before-image it is diffed against is stored. Taken at face value that is a
    // rename of a line the user never edited.
    const filed = await seedReceipt(budgetId, ownerId, {
      date: '2026-05-10',
      lines: publixLines(),
    });
    const today = await seedReceipt(budgetId, ownerId, {
      date: '2026-06-10',
      lines: publixLines(),
    });
    await correctThroughTheEditor(budgetId, ownerId, today, MILK_CORRECTED);
    const remembered = [...(await rememberedRows(budgetId))];
    expect(remembered).toEqual([
      {
        upc: null,
        merchant_normalized: PUBLIX,
        abbreviation: MILK_LABEL,
        name: MILK_CORRECTED,
      },
    ]);

    // The old receipt now DISPLAYS the corrected name while STORING the
    // parser's, which is exactly the gap the save has to read across.
    const displayed = await repo(ownerId).getLineItems(
      ownerId,
      budgetId,
      filed,
    );
    expect(displayed[0]!.nm).toBe(MILK_CORRECTED);

    // The user opens it and saves without changing anything. The payload is what
    // the READ returned, because that is what the editor is holding - not the
    // stored rows.
    const payload = await editorPayload(budgetId, ownerId, filed);
    expect(payload[0]!.nm).toBe(MILK_CORRECTED);
    await repo(ownerId).replaceLineItems(ownerId, budgetId, filed, payload);

    // No new memory entry...
    expect([...(await rememberedRows(budgetId))]).toEqual(remembered);
    // ...the stored name is still the parser's, so this receipt still records
    // what was read rather than how it displays (the backup export below reads
    // these very rows)...
    expect(await storedNames(filed)).toEqual([MILK_PARSED, EGGS_PARSED]);
    // ...the rest of the row is untouched with it...
    const kept = await sql<
      Array<{ product_canonical: string | null; total_price: number }>
    >`
      SELECT product_canonical, total_price FROM receipt_line_items
      WHERE receipt_id = ${filed}::uuid ORDER BY line_no
    `;
    expect(kept.map((r) => [r.product_canonical, r.total_price])).toEqual([
      ['milk', 279],
      ['eggs', 349],
    ]);
    // ...and the receipt is not withdrawn from the community pool.
    const [receipt] = await sql<Array<{ user_corrected: boolean }>>`
      SELECT user_corrected FROM receipts WHERE id = ${filed}::uuid
    `;
    expect(receipt!.user_corrected).toBe(false);

    // Control: a save that really does change the name records it AND stores it,
    // so the silences above are the diff and not a write path that never fires.
    await correctThroughTheEditor(
      budgetId,
      ownerId,
      filed,
      'Greenwise Whole Milk, half gallon',
    );
    expect((await rememberedRows(budgetId))[0]!.name).toBe(
      'Greenwise Whole Milk, half gallon',
    );
    expect(await storedNames(filed)).toEqual([
      'Greenwise Whole Milk, half gallon',
      EGGS_PARSED,
    ]);
  });

  test('editing one line cannot delete the correction another product holds', async () => {
    // THE ESCALATION. Two sizes share one printed label at one store (D-073).
    // The 16oz is remembered by that LABEL; the 8oz prints a code and is
    // remembered by that.
    const uncoded = await seedReceipt(budgetId, ownerId, {
      date: '2026-04-02',
      lines: [
        {
          line: 1,
          raw: HUMMUS_RAW,
          nm: HUMMUS_PARSED,
          prod: 'hummus',
          unitPrice: 349,
          tot: 349,
        },
      ],
    });
    await correctThroughTheEditor(budgetId, ownerId, uncoded, HUMMUS_16OZ);
    const coded = await seedReceipt(budgetId, ownerId, {
      date: '2026-04-20',
      lines: [
        {
          line: 1,
          raw: SABRA_RAW,
          upc: SABRA_CODE,
          nm: 'Sabra 8oz',
          prod: 'hummus',
          unitPrice: 349,
          tot: 349,
        },
      ],
    });
    await correctThroughTheEditor(budgetId, ownerId, coded, HUMMUS_8OZ);
    expect([...(await rememberedRows(budgetId))]).toEqual([
      {
        upc: null,
        merchant_normalized: PUBLIX,
        abbreviation: HUMMUS_LABEL,
        name: HUMMUS_16OZ,
      },
      {
        upc: SABRA_CODE,
        merchant_normalized: PUBLIX,
        abbreviation: SABRA_LABEL,
        name: HUMMUS_8OZ,
      },
    ]);

    // An OLDER receipt prints the CODE on a line whose text normalizes to the
    // OTHER product's label. Its display resolves through the code arm (I1), so
    // the screen shows the 8oz name on a row storing the parser's read.
    const filed = await seedReceipt(budgetId, ownerId, {
      date: '2026-03-01',
      lines: [
        {
          line: 1,
          raw: HUMMUS_RAW,
          upc: SABRA_CODE,
          nm: HUMMUS_PARSED,
          prod: 'hummus',
          unitPrice: 349,
          tot: 349,
        },
        {
          line: 2,
          raw: EGGS_RAW,
          nm: EGGS_PARSED,
          prod: 'eggs',
          unitPrice: 349,
          tot: 349,
        },
      ],
    });
    expect(
      (await repo(ownerId).getLineItems(ownerId, budgetId, filed))[0]!.nm,
    ).toBe(HUMMUS_8OZ);

    // The user renames the EGGS line - a different line, a different product -
    // and saves. The hummus line rides along carrying the resolved 8oz name.
    await correctThroughTheEditor(budgetId, ownerId, filed, 'Large Eggs', 1);

    // The 16oz correction is still there: nothing claimed its label, because the
    // hummus line carried no correction to claim it with.
    expect([...(await rememberedRows(budgetId))]).toEqual([
      {
        upc: null,
        merchant_normalized: PUBLIX,
        abbreviation: EGGS_LABEL,
        name: 'Large Eggs',
      },
      {
        upc: null,
        merchant_normalized: PUBLIX,
        abbreviation: HUMMUS_LABEL,
        name: HUMMUS_16OZ,
      },
      {
        upc: SABRA_CODE,
        merchant_normalized: PUBLIX,
        abbreviation: SABRA_LABEL,
        name: HUMMUS_8OZ,
      },
    ]);
    // The untouched line still stores what the parser read.
    expect(await storedNames(filed)).toEqual([HUMMUS_PARSED, 'Large Eggs']);

    // Control: when the user REALLY renames that line, the claim happens - the
    // coded row takes the label and the uncoded row holding it is deleted. That
    // is the designed behaviour (a label belongs to one product at a time), and
    // it proves the guard above is a diff rather than a write path that never
    // fires.
    await correctThroughTheEditor(
      budgetId,
      ownerId,
      filed,
      'Sabra Roasted Pine Nut Hummus',
    );
    const after = await rememberedRows(budgetId);
    expect(after.map((r) => r.name)).toEqual([
      'Large Eggs',
      'Sabra Roasted Pine Nut Hummus',
    ]);
    expect(after[1]).toEqual({
      upc: SABRA_CODE,
      merchant_normalized: PUBLIX,
      abbreviation: HUMMUS_LABEL,
      name: 'Sabra Roasted Pine Nut Hummus',
    });
  });

  test('a backup export carries the STORED name, not the derived one', async () => {
    const filed = await seedReceipt(budgetId, ownerId, {
      date: '2026-05-10',
      lines: publixLines(),
    });
    const today = await seedReceipt(budgetId, ownerId, {
      date: '2026-06-10',
      lines: publixLines(),
    });
    await correctThroughTheEditor(budgetId, ownerId, today, MILK_CORRECTED);

    // The screen shows the correction...
    const [onScreen] = await repo(ownerId).getLineItems(
      ownerId,
      budgetId,
      filed,
    );
    expect(onScreen!.nm).toBe(MILK_CORRECTED);

    // ...and the backup records what was stored. A backup is a record, and a
    // restore that silently rewrote names would not round-trip.
    const backup = await createBackupRepository({
      firebaseUid: FIREBASE_UID(ownerId),
    }).exportBudget(ownerId, budgetId);
    const exported = backup!.receipts!.find((r) => r.dt === '2026-05-10')!;
    expect(exported.lines!.map((l) => l.nm)).toEqual([
      MILK_PARSED,
      EGGS_PARSED,
    ]);
    // Control: the receipt the correction was MADE on stores the new name, so
    // the export is reading real rows rather than a fixed fixture.
    const corrected = backup!.receipts!.find((r) => r.dt === '2026-06-10')!;
    expect(corrected.lines![0]!.nm).toBe(MILK_CORRECTED);
  });
});

/**
 * Clearing a name is a name edit, and the memory has to hear it (I.5, I9).
 *
 * The card shows the budget's OWN name, so a user who empties that input is
 * deleting the name in front of them. Read as "this line has no name" it
 * reached the memory not at all: the record dropped the name (and
 * `product_canonical` with it, which withdraws the receipt from the community
 * pool) while the very next read re-derived the untouched memory straight back
 * onto the screen - the same name, the same badge, nothing to show for it. It
 * also falsified I9 itself, which holds only while EVERY name edit updates the
 * memory.
 *
 * Both directions are proved here, because a clear that deletes too much is the
 * worse failure: a correction the user was not even looking at.
 */
describe('clearing a name (I.5, I9)', () => {
  test('the correction is withdrawn from every receipt, and the card shows the printed line again', async () => {
    const filed = await seedReceipt(budgetId, ownerId, {
      date: '2026-05-10',
      lines: publixLines(),
    });
    const today = await seedReceipt(budgetId, ownerId, {
      date: '2026-06-10',
      lines: publixLines(),
    });
    await correctThroughTheEditor(budgetId, ownerId, today, MILK_CORRECTED);
    const onScreen = await repo(ownerId).getLineItems(ownerId, budgetId, filed);
    expect(onScreen[0]!.nm).toBe(MILK_CORRECTED);
    expect(onScreen[0]!.rem).toBe(true);

    // The user opens the OLD receipt and empties that name.
    await clearThroughTheEditor(budgetId, ownerId, filed);

    // The memory has nothing to say about this product any more...
    expect([...(await rememberedRows(budgetId))]).toEqual([]);
    // ...so the read stops supplying a name and the card falls back to the
    // printed line, with no "Your name" badge on it. Before the clear was read
    // as an edit this card was byte for byte the one above.
    const cleared = await repo(ownerId).getLineItems(ownerId, budgetId, filed);
    expect(cleared[0]!.nm).toBeUndefined();
    expect(cleared[0]!.rem).toBeUndefined();
    expect(cleared[0]!.raw).toBe(MILK_RAW);
    // The control line is untouched by any of it.
    expect(cleared[1]!.nm).toBe(EGGS_PARSED);

    // The record took the clear, and with the name goes the canonical product
    // (S5/D6: a line carrying no name carries no category), which is a field
    // the community pool DOES read - so the receipt is withdrawn from it. That
    // is I8's rule working, and it is no longer silent: the name on screen
    // changed with it.
    const [line] = await sql<
      Array<{
        name_normalized: string | null;
        product_canonical: string | null;
      }>
    >`
      SELECT name_normalized, product_canonical FROM receipt_line_items
      WHERE receipt_id = ${filed}::uuid AND line_no = 1
    `;
    expect(line!.name_normalized).toBeNull();
    expect(line!.product_canonical).toBeNull();
    const [receipt] = await sql<Array<{ user_corrected: boolean }>>`
      SELECT user_corrected FROM receipts WHERE id = ${filed}::uuid
    `;
    expect(receipt!.user_corrected).toBe(true);

    // Only the memory was withdrawn: the receipt the correction was MADE on
    // stores that name in its own row, and a read-side clear never rewrites
    // another receipt (I6).
    const other = await repo(ownerId).getLineItems(ownerId, budgetId, today);
    expect(other[0]!.nm).toBe(MILK_CORRECTED);
    expect(other[0]!.rem).toBeUndefined();
  });

  test('a clear on one line cannot delete the correction another product holds', async () => {
    // The pair to the case above: this clear must NOT reach the memory at all.
    const filed = await seedReceipt(budgetId, ownerId, {
      date: '2026-05-10',
      lines: publixLines(),
    });
    await correctThroughTheEditor(budgetId, ownerId, filed, MILK_CORRECTED);
    const remembered = [...(await rememberedRows(budgetId))];
    expect(remembered).toEqual([
      {
        upc: null,
        merchant_normalized: PUBLIX,
        abbreviation: MILK_LABEL,
        name: MILK_CORRECTED,
      },
    ]);

    // The EGGS line was never corrected: the screen was showing the row's own
    // stored name, so clearing it is an edit to this record and nothing else.
    await clearThroughTheEditor(budgetId, ownerId, filed, 1);

    expect([...(await rememberedRows(budgetId))]).toEqual(remembered);
    expect(await storedNames(filed)).toEqual([MILK_CORRECTED, null]);
    // And the milk line still reads as the user's own name, on this receipt and
    // on the next one they scan.
    const after = await repo(ownerId).getLineItems(ownerId, budgetId, filed);
    expect(after[0]!.nm).toBe(MILK_CORRECTED);
    expect(after[1]!.nm).toBeUndefined();
  });

  test('clearing an uncoded line frees the printed label and keeps the coded name', async () => {
    // Two sizes rung up under one printed label (D-073). The 16oz is
    // remembered by the LABEL until a coded correction claims it, and from then
    // on the uncoded line resolves through the CODED row - so clearing that
    // line is the user disowning the label, not the product the code names.
    const uncoded = await seedReceipt(budgetId, ownerId, {
      date: '2026-04-02',
      lines: [
        {
          line: 1,
          raw: HUMMUS_RAW,
          nm: HUMMUS_PARSED,
          prod: 'hummus',
          unitPrice: 349,
          tot: 349,
        },
      ],
    });
    await correctThroughTheEditor(budgetId, ownerId, uncoded, HUMMUS_16OZ);
    const coded = await seedReceipt(budgetId, ownerId, {
      date: '2026-04-20',
      lines: [
        {
          line: 1,
          raw: HUMMUS_RAW,
          upc: SABRA_CODE,
          nm: HUMMUS_PARSED,
          prod: 'hummus',
          unitPrice: 349,
          tot: 349,
        },
      ],
    });
    await correctThroughTheEditor(budgetId, ownerId, coded, HUMMUS_8OZ);
    // The coded correction claimed the label, so the uncoded line now displays
    // the 8oz name through it.
    expect([...(await rememberedRows(budgetId))]).toEqual([
      {
        upc: SABRA_CODE,
        merchant_normalized: PUBLIX,
        abbreviation: HUMMUS_LABEL,
        name: HUMMUS_8OZ,
      },
    ]);
    expect(
      (await repo(ownerId).getLineItems(ownerId, budgetId, uncoded))[0]!.nm,
    ).toBe(HUMMUS_8OZ);

    // The user clears it on the UNCODED receipt.
    await clearThroughTheEditor(budgetId, ownerId, uncoded);

    // The label stops answering - and the coded product keeps the name it is
    // remembered by, because the code is a stronger identity than the label
    // this clear disowned.
    expect([...(await rememberedRows(budgetId))]).toEqual([
      {
        upc: SABRA_CODE,
        merchant_normalized: null,
        abbreviation: null,
        name: HUMMUS_8OZ,
      },
    ]);
    const clearedLine = (
      await repo(ownerId).getLineItems(ownerId, budgetId, uncoded)
    )[0]!;
    expect(clearedLine.nm).toBeUndefined();
    expect(clearedLine.rem).toBeUndefined();
    // Control: the receipt that prints the CODE still reads as the user's own
    // name, so the withdrawal above is the label arm and not the whole memory.
    const codedLine = (
      await repo(ownerId).getLineItems(ownerId, budgetId, coded)
    )[0]!;
    expect(codedLine.nm).toBe(HUMMUS_8OZ);
    expect(codedLine.rem).toBe(true);
  });
});

/**
 * The save is only READABLE against the memory its payload was drawn from
 * (I.5, decision D-I5-c).
 *
 * The two cases below send the SAME payload - the milk line carrying the
 * scanner's read - and it means opposite things. Sent from a read that showed
 * the correction it is a deliberate revert, and the memory has to take it or the
 * next read puts the correction straight back on screen. Sent from a read taken
 * BEFORE that correction it is a line nobody touched, and taking it would
 * destroy someone else's work with nothing typed. Nothing in the payload tells
 * them apart, and the receipt's own version cannot: the correction was made on a
 * DIFFERENT receipt, so this one never changed. The token the read hands out is
 * the whole difference.
 */
describe('the save against the memory the read resolved (I.5, D-I5-c)', () => {
  test('typing the scanner read back over a correction records it, and it sticks', async () => {
    const filed = await seedReceipt(budgetId, ownerId, {
      date: '2026-05-10',
      lines: publixLines(),
    });
    const today = await seedReceipt(budgetId, ownerId, {
      date: '2026-06-10',
      lines: publixLines(),
    });
    await correctThroughTheEditor(budgetId, ownerId, today, MILK_CORRECTED);
    // The older receipt now DISPLAYS the correction over a row that still
    // stores the scanner's read - the gap that makes this edit invisible to a
    // diff taken against `name_normalized`.
    expect(
      (await repo(ownerId).getLineItems(ownerId, budgetId, filed))[0]!.nm,
    ).toBe(MILK_CORRECTED);
    expect(await storedNames(filed)).toEqual([MILK_PARSED, EGGS_PARSED]);

    // The user decides the scanner had it right after all and types it back.
    await correctThroughTheEditor(budgetId, ownerId, filed, MILK_PARSED);

    expect([...(await rememberedRows(budgetId))]).toEqual([
      {
        upc: null,
        merchant_normalized: PUBLIX,
        abbreviation: MILK_LABEL,
        name: MILK_PARSED,
      },
    ]);
    // It STICKS: the budget's latest word is what every receipt reads, the one
    // the correction was made on included.
    expect(
      (await repo(ownerId).getLineItems(ownerId, budgetId, filed))[0]!.nm,
    ).toBe(MILK_PARSED);
    expect(
      (await repo(ownerId).getLineItems(ownerId, budgetId, today))[0]!.nm,
    ).toBe(MILK_PARSED);
    // The control line never moved with it.
    expect(
      (await repo(ownerId).getLineItems(ownerId, budgetId, filed))[1]!.nm,
    ).toBe(EGGS_PARSED);
  });

  test('a save made against a read older than the last correction is refused', async () => {
    const filed = await seedReceipt(budgetId, ownerId, {
      date: '2026-05-10',
      lines: publixLines(),
    });
    const today = await seedReceipt(budgetId, ownerId, {
      date: '2026-06-10',
      lines: publixLines(),
    });

    // Someone opens the old receipt's editor. Nothing is corrected yet, so the
    // milk line shows - and its payload carries - the scanner's read.
    const stale = await editorRead(budgetId, ownerId, filed);
    expect(stale.payload[0]!.nm).toBe(MILK_PARSED);

    // The product is corrected from the OTHER receipt in the meantime: a second
    // device, or another member of a shared budget.
    await correctThroughTheEditor(budgetId, ownerId, today, MILK_CORRECTED);
    const corrected = [...(await rememberedRows(budgetId))];
    expect(corrected).toEqual([
      {
        upc: null,
        merchant_normalized: PUBLIX,
        abbreviation: MILK_LABEL,
        name: MILK_CORRECTED,
      },
    ]);

    // Now the stale editor saves a change to a DIFFERENT line. Its milk line
    // was never touched, but it no longer matches what the memory resolves, so
    // taken at face value it is a rename back to the scanner's read.
    const refused = await repo(ownerId)
      .replaceLineItems(
        ownerId,
        budgetId,
        filed,
        stale.payload.map((line, index) =>
          index === 1 ? { ...line, ded: false } : line,
        ),
        undefined,
        stale.nameToken,
      )
      .catch((e: unknown) => e);
    expect(isVersionConflictError(refused)).toBe(true);

    // The correction survives, nothing stored moved, and the receipt keeps its
    // place in the community pool.
    expect([...(await rememberedRows(budgetId))]).toEqual(corrected);
    expect(await storedNames(filed)).toEqual([MILK_PARSED, EGGS_PARSED]);
    const [row] = await sql<
      Array<{ user_corrected: boolean; is_deductible: boolean }>
    >`
      SELECT r.user_corrected, rli.is_tax_deductible AS is_deductible
      FROM receipts r
      INNER JOIN receipt_line_items rli
        ON rli.receipt_id = r.id AND rli.line_no = 2
      WHERE r.id = ${filed}::uuid
    `;
    expect(row!.user_corrected).toBe(false);
    // The edit the user DID make was refused with it, rather than half-applied.
    expect(row!.is_deductible).toBe(true);

    // Control: the editor refreshes and the very same edit lands, so the
    // refusal above is the token check and not a save path that never works.
    const fresh = await editorRead(budgetId, ownerId, filed);
    expect(fresh.payload[0]!.nm).toBe(MILK_CORRECTED);
    expect(fresh.nameToken).not.toBe(stale.nameToken);
    await repo(ownerId).replaceLineItems(
      ownerId,
      budgetId,
      filed,
      fresh.payload.map((line, index) =>
        index === 1 ? { ...line, ded: false } : line,
      ),
      undefined,
      fresh.nameToken,
    );
    expect([...(await rememberedRows(budgetId))]).toEqual(corrected);
    expect(await storedNames(filed)).toEqual([MILK_PARSED, EGGS_PARSED]);
  });
});
