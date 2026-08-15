/**
 * Per-budget product name memory, end to end: the write path (S7a), applying it
 * to the next scan (S7b), and the `rem` flag the line read derives from it
 * (S8). Receipt scan accuracy, decisions D2/D3.
 *
 * When the parser names a grocery line wrongly and the user fixes it in the
 * line-items editor, that correction is recorded so the SAME budget's later
 * receipts can use it - against the printed product code where the register
 * prints one, and against the merchant plus the printed label where it does not
 * (I.2, decisions I1/I2/I5/I7). Two properties matter more than the feature
 * itself, and both are proven here against a real database:
 *
 *   - D2: a correction belongs to ONE budget. Another budget's user can neither
 *     write into this budget's memory nor read it, and a correction in budget A
 *     leaves budget B's memory for the same product untouched.
 *   - D3: the row carries a display name and nothing else. The table has no
 *     column for `product_canonical`, `quantity` or `unit`, which is checked
 *     here against the live schema, because that is what keeps one user's
 *     judgment out of the shared community price data.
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
import { sql, transaction } from '../src/db/config';
import { randomUUID } from 'crypto';
import { createReceiptRepository } from '../src/repositories/receipt.repository';
import { runReceiptParse } from '../src/services/receipt-parse.service';
import { STUB_PARSE_DEFAULT } from '../src/services/receipt-parse.stub';
import { normalizeMerchantString } from '../src/services/compare-budget.deterministic';
import { redisService } from '../src/services/redis';

const RUN_ID = randomUUID().slice(0, 8);
const FIREBASE_UID = (id: string) => `firebase_${id}`;
const SABRA = '040822346130';
const PAPER_TOWELS = '194346066780';

/** Printed lines, and the identity key each normalizes to (I2). */
const SABRA_RAW = 'SBR 8OZ PN 040822346130 F 2.97 N';
const SABRA_LABEL = 'SBR 8OZ PN 040822346130 F';
/** The same product on a register that printed no code: a different printed
 * line, so a different label key. */
const SABRA_RAW_UNCODED = 'SBR 8OZ PN F 2.97 N';
const SABRA_LABEL_UNCODED = 'SBR 8OZ PN F';
const TOWELS_RAW = 'GV PREM 6M 194346066780 8.97 X';
/** Publix: no printed code, a multi-buy offer, a dual tax mark. */
const BEANS_RAW = 'GW ORG LS BLK BNS 1 @ 10 FOR 10.00 1.00 F';
const BEANS_LABEL = 'GW ORG LS BLK BNS';
const VEGGIE_RAW = 'VEGGIE COMBO BRW R 7.99 T F';
const VEGGIE_LABEL = 'VEGGIE COMBO BRW R';
/** The merchant the stub fixture parses to, spelled as the receipt stores it. */
const STUB_MERCHANT = normalizeMerchantString(STUB_PARSE_DEFAULT.merchant);

let ownerId: string;
let viewerId: string;
let outsiderId: string;
/**
 * A second member on the two budgets that would otherwise have one, so EVERY
 * fixture budget here is SHARED.
 *
 * Since migration 135 (B5) a correction records the budget's row only where
 * there is somebody else to read it, and a private budget records the person's
 * row alone. Every assertion in this file is about the KEY - what a correction
 * is found by, and what it may not reach - and reads the BUDGET's row to make
 * it. Leaving two of the three budgets private would have those reads come back
 * empty for a reason none of these tests is about. Which of the two rows a
 * correction writes, and when, is R2's own subject and is proved against the
 * write path in `receipt-product-scan.test.ts`.
 */
let housemateId: string;
/**
 * A SECOND budget belonging to the same owner. Every other "another budget"
 * fixture here pairs its budget with a different USER, so the budget_access
 * predicate isolates them on its own and the budget_id predicate is never the
 * load-bearing one. One person keeping a personal budget and a shared
 * household budget is ordinary in this app, and it is the only shape that can
 * fail when the budget column is dropped from a read.
 */
let ownersSecondBudgetId: string;
/**
 * The owner's PRIVATE budget: they are its only member, so a correction made
 * in it writes their own row and NO budget row (R2). It is the only shape that
 * can prove B5's promise - "nothing from anyone's private budget ever leaks
 * in" - because everywhere else in this file a correction writes both rows and
 * the two are indistinguishable once merged.
 */
let ownersPrivateBudgetId: string;
let budgetId: string;
let otherBudgetId: string;
let publishSpy: ReturnType<typeof spyOn>;

const repo = (uid: string) =>
  createReceiptRepository({ firebaseUid: FIREBASE_UID(uid) });

async function makeUser(label: string): Promise<string> {
  const id = randomUUID();
  await sql`
    INSERT INTO users (id, firebase_uid, email)
    VALUES (${id}, ${FIREBASE_UID(id)}, ${`receipt-name-memory-${label}-${RUN_ID}@example.com`})
  `;
  return id;
}

/** A completed receipt whose two coded lines carry the parser's names. */
async function seedParsedReceipt(
  budget: string,
  userId: string,
  names: { sabra: string | null; towels: string | null },
): Promise<string> {
  const receipt = await repo(userId).create(userId, budget, {
    pst: 'C',
    mer: 'Walmart',
    merN: 'WALMART',
    dt: '2026-08-09',
    sub: 1194,
    tot: 1194,
    fp: `fp-${randomUUID().slice(0, 12)}`,
    createdBy: userId,
  });
  await repo(userId).insertLineItems(userId, budget, receipt!.id, [
    {
      line: 1,
      raw: SABRA_RAW,
      upc: SABRA,
      ...(names.sabra !== null && { nm: names.sabra }),
      tot: 297,
    },
    {
      line: 2,
      raw: TOWELS_RAW,
      upc: PAPER_TOWELS,
      ...(names.towels !== null && { nm: names.towels }),
      tot: 897,
    },
  ]);
  return receipt!.id;
}

/** This budget's remembered names, as plain objects: the driver's row list
 * carries query metadata that a deep equality check would compare too. */
const memoryOf = async (
  budget: string,
): Promise<Array<{ upc: string; name: string }>> => {
  const rows = await sql<Array<{ upc: string; name: string }>>`
    SELECT upc, name FROM receipt_product_names
    WHERE owner_budget_id = ${budget}::uuid
    ORDER BY upc
  `;
  return rows.map((row) => ({ upc: row.upc, name: row.name }));
};

/** One remembered row with BOTH keys, for the label-key assertions. */
interface MemoryKeyRow {
  upc: string | null;
  merchant: string | null;
  abbreviation: string | null;
  name: string;
}

/** Every key this budget holds, ordered by the name so the rows read plainly. */
const keysOf = async (budget: string): Promise<MemoryKeyRow[]> => {
  const rows = await sql<
    Array<{
      upc: string | null;
      merchant_normalized: string | null;
      abbreviation: string | null;
      name: string;
    }>
  >`
    SELECT upc, merchant_normalized, abbreviation, name
    FROM receipt_product_names
    WHERE owner_budget_id = ${budget}::uuid
    ORDER BY name
  `;
  return rows.map((row) => ({
    upc: row.upc,
    merchant: row.merchant_normalized,
    abbreviation: row.abbreviation,
    name: row.name,
  }));
};

/** The same, for the rows a PERSON owns (R2): their half of a correction. */
const keysOfUser = async (userId: string): Promise<MemoryKeyRow[]> => {
  const rows = await sql<
    Array<{
      upc: string | null;
      merchant_normalized: string | null;
      abbreviation: string | null;
      name: string;
    }>
  >`
    SELECT upc, merchant_normalized, abbreviation, name
    FROM receipt_product_names
    WHERE owner_user_id = ${userId}::uuid
    ORDER BY name
  `;
  return rows.map((row) => ({
    upc: row.upc,
    merchant: row.merchant_normalized,
    abbreviation: row.abbreviation,
    name: row.name,
  }));
};

beforeAll(async () => {
  // The parse worker runs against the deterministic stub fixture, so the read
  // side can be driven end to end without a model call.
  process.env.E2E_STUB_PARSE = '1';
  ownerId = await makeUser('owner');
  viewerId = await makeUser('viewer');
  outsiderId = await makeUser('outsider'); // no budget_access row at all
  housemateId = await makeUser('housemate');
  budgetId = randomUUID();
  otherBudgetId = randomUUID();
  ownersSecondBudgetId = randomUUID();
  ownersPrivateBudgetId = randomUUID();
  await sql`
    INSERT INTO budgets (id, name, currency) VALUES
      (${budgetId}, 'Name memory', 'USD'),
      (${otherBudgetId}, 'Another household', 'USD'),
      (${ownersSecondBudgetId}, 'Same owner, second budget', 'USD'),
      (${ownersPrivateBudgetId}, 'Same owner, private budget', 'USD')
  `;
  await sql`
    INSERT INTO budget_access (budget_id, shared_with_user_id, shared_with_email, permission, accepted_at)
    VALUES
      (${budgetId}, ${ownerId}, ${`receipt-name-memory-owner-${RUN_ID}@example.com`}, 'owner', NOW()),
      (${budgetId}, ${viewerId}, ${`receipt-name-memory-viewer-${RUN_ID}@example.com`}, 'view', NOW()),
      (${otherBudgetId}, ${outsiderId}, ${`receipt-name-memory-outsider-${RUN_ID}@example.com`}, 'owner', NOW()),
      (${otherBudgetId}, ${housemateId}, ${`receipt-name-memory-housemate-${RUN_ID}@example.com`}, 'view', NOW()),
      (${ownersSecondBudgetId}, ${ownerId}, ${`receipt-name-memory-owner-${RUN_ID}@example.com`}, 'owner', NOW()),
      (${ownersSecondBudgetId}, ${housemateId}, ${`receipt-name-memory-housemate-${RUN_ID}@example.com`}, 'view', NOW()),
      (${ownersPrivateBudgetId}, ${ownerId}, ${`receipt-name-memory-owner-${RUN_ID}@example.com`}, 'owner', NOW())
  `;
});

afterAll(async () => {
  delete process.env.E2E_STUB_PARSE;
  await sql`DELETE FROM budgets WHERE id IN (${budgetId}, ${otherBudgetId}, ${ownersSecondBudgetId}, ${ownersPrivateBudgetId})`;
  await sql`DELETE FROM users WHERE id IN (${ownerId}, ${viewerId}, ${outsiderId}, ${housemateId})`;
});

beforeEach(async () => {
  publishSpy = spyOn(redisService, 'publish').mockImplementation(
    () => Promise.resolve() as Promise<never>,
  );
  await sql`
    DELETE FROM receipt_product_names
    WHERE owner_budget_id IN (${budgetId}, ${otherBudgetId}, ${ownersSecondBudgetId}, ${ownersPrivateBudgetId})
       OR owner_user_id IN (${ownerId}, ${viewerId}, ${outsiderId}, ${housemateId})
  `;
});
afterEach(() => {
  publishSpy.mockRestore();
});

describe('name memory: what a line-items save records', () => {
  test('a name correction is remembered against the printed code', async () => {
    const receiptId = await seedParsedReceipt(budgetId, ownerId, {
      sabra: "Sweet Baby Ray's Barbecue Sauce",
      towels: 'Great Value Paper Towels',
    });

    // The user fixes the hummus name and leaves the other line alone.
    await repo(ownerId).replaceLineItems(ownerId, budgetId, receiptId, [
      {
        line: 1,
        raw: 'SBR 8OZ PN 040822346130 F 2.97 N',
        upc: SABRA,
        nm: 'Sabra Roasted Pine Nut Hummus',
        tot: 297,
      },
      {
        line: 2,
        raw: 'GV PREM 6M 194346066780 8.97 X',
        upc: PAPER_TOWELS,
        nm: 'Great Value Paper Towels',
        tot: 897,
      },
    ]);

    // Only the corrected product is remembered: the untouched line's name is
    // the parser's, not the user's.
    expect(await memoryOf(budgetId)).toEqual([
      { upc: SABRA, name: 'Sabra Roasted Pine Nut Hummus' },
    ]);
  });

  test('a second correction UPDATES the mapping instead of duplicating it', async () => {
    const first = await seedParsedReceipt(budgetId, ownerId, {
      sabra: "Sweet Baby Ray's Barbecue Sauce",
      towels: null,
    });
    await repo(ownerId).replaceLineItems(ownerId, budgetId, first, [
      {
        line: 1,
        raw: 'SBR 8OZ PN 040822346130 F 2.97 N',
        upc: SABRA,
        nm: 'Sabra Hummus',
        tot: 297,
      },
    ]);

    const second = await seedParsedReceipt(budgetId, ownerId, {
      sabra: 'Sabra Hummus',
      towels: null,
    });
    await repo(ownerId).replaceLineItems(ownerId, budgetId, second, [
      {
        line: 1,
        raw: 'SBR 8OZ PN 040822346130 F 2.97 N',
        upc: SABRA,
        nm: 'Sabra Roasted Pine Nut Hummus, 10 oz',
        tot: 297,
      },
    ]);

    // One row, the newer name: "what this budget calls it" is a single answer.
    expect(await memoryOf(budgetId)).toEqual([
      { upc: SABRA, name: 'Sabra Roasted Pine Nut Hummus, 10 oz' },
    ]);
    const [{ count }] = await sql<Array<{ count: string }>>`
      SELECT COUNT(*)::text AS count FROM receipt_product_names
      WHERE owner_budget_id = ${budgetId}::uuid AND upc = ${SABRA}
    `;
    expect(count).toBe('1');
  });

  test('a save that changes no name records nothing', async () => {
    const receiptId = await seedParsedReceipt(budgetId, ownerId, {
      sabra: 'Sabra Hummus',
      towels: null,
    });
    // A money-only edit: same names, different total.
    await repo(ownerId).replaceLineItems(ownerId, budgetId, receiptId, [
      {
        line: 1,
        raw: 'SBR 8OZ PN 040822346130 F 2.97 N',
        upc: SABRA,
        nm: 'Sabra Hummus',
        tot: 299,
      },
    ]);
    expect(await memoryOf(budgetId)).toEqual([]);
  });

  test('a line with no printed code has nothing to remember', async () => {
    const receiptId = await seedParsedReceipt(budgetId, ownerId, {
      sabra: 'Sabra Hummus',
      towels: null,
    });
    await repo(ownerId).replaceLineItems(ownerId, budgetId, receiptId, [
      { line: 1, raw: 'DELI COUNTER 2.97', nm: 'Deli Sandwich', tot: 297 },
    ]);
    expect(await memoryOf(budgetId)).toEqual([]);
  });
});

/**
 * The second key (I.2, decisions I1/I2/I5/I7): the merchant plus the label the
 * register printed.
 *
 * At five of the six sampled chains a line prints no usable product code, so a
 * name correction was recorded against nothing at all and the next receipt from
 * the same store repeated the error. Everything here is proven against Postgres
 * because the rules that make the key safe - one label to one product, one
 * merchant's labels never reaching another, half a key never being written -
 * are enforced by constraints, and a write path that meets a constraint with an
 * exception instead of a skipped key would take the user's whole save down.
 */
describe('name memory: the merchant + label key (I.2)', () => {
  /** A completed receipt at `merchant` whose lines are exactly `lines`. */
  async function seedReceiptAt(
    budget: string,
    userId: string,
    merchant: string | null,
    lines: Array<{ raw: string; name: string | null; upc?: string }>,
  ): Promise<string> {
    const total = lines.length * 100;
    const receipt = await repo(userId).create(userId, budget, {
      pst: 'C',
      ...(merchant !== null && { mer: merchant, merN: merchant }),
      dt: '2026-08-09',
      sub: total,
      tot: total,
      fp: `fp-${randomUUID().slice(0, 12)}`,
      createdBy: userId,
    });
    await repo(userId).insertLineItems(
      userId,
      budget,
      receipt!.id,
      lines.map((line, index) => ({
        line: index + 1,
        raw: line.raw,
        ...(line.upc !== undefined && { upc: line.upc }),
        ...(line.name !== null && { nm: line.name }),
        tot: 100,
      })),
    );
    return receipt!.id;
  }

  /** Save `lines` over `receiptId` - the line-items editor's correction. */
  const correct = (
    budget: string,
    userId: string,
    receiptId: string,
    lines: Array<{ raw: string; name: string; upc?: string }>,
  ) =>
    repo(userId).replaceLineItems(
      userId,
      budget,
      receiptId,
      lines.map((line, index) => ({
        line: index + 1,
        raw: line.raw,
        ...(line.upc !== undefined && { upc: line.upc }),
        nm: line.name,
        tot: 100,
      })),
    );

  test('an uncoded correction is stored under the label the register printed', async () => {
    const receiptId = await seedReceiptAt(budgetId, ownerId, 'PUBLIX', [
      { raw: BEANS_RAW, name: 'Green Beans' },
    ]);

    await correct(budgetId, ownerId, receiptId, [
      { raw: BEANS_RAW, name: 'Greenwise Organic Low-Sodium Black Beans' },
    ]);

    // The key is the printed line with everything the till worked out cut
    // away, so the next receipt prints it identically (I2).
    expect(await keysOf(budgetId)).toEqual([
      {
        upc: null,
        merchant: 'PUBLIX',
        abbreviation: BEANS_LABEL,
        name: 'Greenwise Organic Low-Sodium Black Beans',
      },
    ]);
  });

  test('a coded correction stores ONE row carrying both keys (I1)', async () => {
    const receiptId = await seedParsedReceipt(budgetId, ownerId, {
      sabra: "Sweet Baby Ray's Barbecue Sauce",
      towels: null,
    });

    await repo(ownerId).replaceLineItems(ownerId, budgetId, receiptId, [
      {
        line: 1,
        raw: SABRA_RAW,
        upc: SABRA,
        nm: 'Sabra Roasted Pine Nut Hummus',
        tot: 297,
      },
    ]);

    // One row, two keys - never two memories that could drift apart.
    expect(await keysOf(budgetId)).toEqual([
      {
        upc: SABRA,
        merchant: 'WALMART',
        abbreviation: SABRA_LABEL,
        name: 'Sabra Roasted Pine Nut Hummus',
      },
    ]);
  });

  test('a second correction of the same label UPDATES its row', async () => {
    const first = await seedReceiptAt(budgetId, ownerId, 'PUBLIX', [
      { raw: BEANS_RAW, name: 'Green Beans' },
    ]);
    await correct(budgetId, ownerId, first, [
      { raw: BEANS_RAW, name: 'Organic Black Beans' },
    ]);

    // The next shop prints the same label with a different promotion and price.
    const second = await seedReceiptAt(budgetId, ownerId, 'PUBLIX', [
      { raw: 'GW ORG LS BLK BNS 1.29 F', name: 'Organic Black Beans' },
    ]);
    await correct(budgetId, ownerId, second, [
      {
        raw: 'GW ORG LS BLK BNS 1.29 F',
        name: 'Greenwise Organic Low-Sodium Black Beans',
      },
    ]);

    // One row: the label is the same product on both visits, which is the whole
    // property the key exists for.
    expect(await keysOf(budgetId)).toEqual([
      {
        upc: null,
        merchant: 'PUBLIX',
        abbreviation: BEANS_LABEL,
        name: 'Greenwise Organic Low-Sodium Black Beans',
      },
    ]);
  });

  test('a receipt that named no merchant records no label key (I5)', async () => {
    const unnamed = await seedReceiptAt(budgetId, ownerId, null, [
      { raw: BEANS_RAW, name: 'Green Beans' },
    ]);
    await correct(budgetId, ownerId, unnamed, [
      { raw: BEANS_RAW, name: 'Black Beans' },
    ]);
    // An unnamed merchant would put every store's labels in one namespace, so
    // the key does not exist on that receipt at all.
    expect(await keysOf(budgetId)).toEqual([]);

    // Control: the identical line on a receipt that DID name its merchant is
    // recorded, so the emptiness above is the merchant rule and not a broken
    // write.
    const named = await seedReceiptAt(budgetId, ownerId, 'PUBLIX', [
      { raw: BEANS_RAW, name: 'Green Beans' },
    ]);
    await correct(budgetId, ownerId, named, [
      { raw: BEANS_RAW, name: 'Black Beans' },
    ]);
    expect(await keysOf(budgetId)).toEqual([
      {
        upc: null,
        merchant: 'PUBLIX',
        abbreviation: BEANS_LABEL,
        name: 'Black Beans',
      },
    ]);
  });

  test('the same label at two merchants is two memories (I7)', async () => {
    const atPublix = await seedReceiptAt(budgetId, ownerId, 'PUBLIX', [
      { raw: VEGGIE_RAW, name: 'Veggie Burger' },
    ]);
    await correct(budgetId, ownerId, atPublix, [
      { raw: VEGGIE_RAW, name: 'Publix Veggie Combo Bowl' },
    ]);

    const atSprouts = await seedReceiptAt(budgetId, ownerId, 'SPROUTS', [
      { raw: VEGGIE_RAW, name: 'Veggie Burger' },
    ]);
    await correct(budgetId, ownerId, atSprouts, [
      { raw: VEGGIE_RAW, name: 'Sprouts Veggie Combo' },
    ]);

    // An abbreviation means something only at the register that printed it
    // (D-075), so the two stores keep separate answers rather than the second
    // overwriting the first.
    expect(await keysOf(budgetId)).toEqual([
      {
        upc: null,
        merchant: 'PUBLIX',
        abbreviation: VEGGIE_LABEL,
        name: 'Publix Veggie Combo Bowl',
      },
      {
        upc: null,
        merchant: 'SPROUTS',
        abbreviation: VEGGIE_LABEL,
        name: 'Sprouts Veggie Combo',
      },
    ]);
  });

  test("one owner's two budgets do not share a label key (D2)", async () => {
    // The budget_id predicate on its own: the same person, the same store, the
    // same printed label, so nothing but the budget column can keep them apart.
    const mine = await seedReceiptAt(budgetId, ownerId, 'PUBLIX', [
      { raw: BEANS_RAW, name: 'Green Beans' },
    ]);
    await correct(budgetId, ownerId, mine, [
      { raw: BEANS_RAW, name: 'Household black beans' },
    ]);
    expect(await keysOf(ownersSecondBudgetId)).toEqual([]);

    // The same correction in the other budget is that budget's own answer, and
    // neither one moves the other.
    const theirs = await seedReceiptAt(
      ownersSecondBudgetId,
      ownerId,
      'PUBLIX',
      [{ raw: BEANS_RAW, name: 'Green Beans' }],
    );
    await correct(ownersSecondBudgetId, ownerId, theirs, [
      { raw: BEANS_RAW, name: 'Personal black beans' },
    ]);
    expect(await keysOf(ownersSecondBudgetId)).toEqual([
      {
        upc: null,
        merchant: 'PUBLIX',
        abbreviation: BEANS_LABEL,
        name: 'Personal black beans',
      },
    ]);
    expect(await keysOf(budgetId)).toEqual([
      {
        upc: null,
        merchant: 'PUBLIX',
        abbreviation: BEANS_LABEL,
        name: 'Household black beans',
      },
    ]);
  });

  test('a label belongs to one product at a time, and the code keeps its name', async () => {
    // Two sizes rung up under one printed label, each with its own code. The
    // second correction claims the label; without the release the second unique
    // constraint would reject the upsert and take the user's whole save down.
    const small = await seedReceiptAt(budgetId, ownerId, 'WALMART', [
      { raw: 'SBR PN 2.97 N', name: 'Wrong', upc: SABRA },
    ]);
    await correct(budgetId, ownerId, small, [
      { raw: 'SBR PN 2.97 N', name: 'Sabra Hummus 8oz', upc: SABRA },
    ]);

    const large = await seedReceiptAt(budgetId, ownerId, 'WALMART', [
      { raw: 'SBR PN 5.97 N', name: 'Wrong', upc: PAPER_TOWELS },
    ]);
    await correct(budgetId, ownerId, large, [
      { raw: 'SBR PN 5.97 N', name: 'Sabra Hummus 16oz', upc: PAPER_TOWELS },
    ]);

    // The displaced row keeps its code and its name: the code is the stronger
    // identity (I1), so surrendering the label costs it nothing it can still
    // be found by.
    expect(await keysOf(budgetId)).toEqual([
      {
        upc: PAPER_TOWELS,
        merchant: 'WALMART',
        abbreviation: 'SBR PN',
        name: 'Sabra Hummus 16oz',
      },
      {
        upc: SABRA,
        merchant: null,
        abbreviation: null,
        name: 'Sabra Hummus 8oz',
      },
    ]);
  });

  test('an uncoded row holding a claimed label is removed, not orphaned', async () => {
    // The store printed no code for this product until a later receipt did.
    const uncoded = await seedReceiptAt(budgetId, ownerId, 'PUBLIX', [
      { raw: 'GW ORG LS BLK BNS 1.29 F', name: 'Green Beans' },
    ]);
    await correct(budgetId, ownerId, uncoded, [
      { raw: 'GW ORG LS BLK BNS 1.29 F', name: 'Organic Black Beans' },
    ]);

    const coded = await seedReceiptAt(budgetId, ownerId, 'PUBLIX', [
      {
        raw: 'GW ORG LS BLK BNS 1.29 F',
        name: 'Organic Black Beans',
        upc: SABRA,
      },
    ]);
    await correct(budgetId, ownerId, coded, [
      {
        raw: 'GW ORG LS BLK BNS 1.29 F',
        name: 'Greenwise Organic Black Beans',
        upc: SABRA,
      },
    ]);

    // A row with no code has nothing left to be found by once the label moves,
    // and the schema refuses a keyless row, so it goes rather than lingering.
    expect(await keysOf(budgetId)).toEqual([
      {
        upc: SABRA,
        merchant: 'PUBLIX',
        abbreviation: BEANS_LABEL,
        name: 'Greenwise Organic Black Beans',
      },
    ]);
  });

  test('an uncoded correction takes the label, and the code keeps its own name', async () => {
    // The mirror of the test above, and the direction that matters most: the
    // label is claimed by a line with NO code, so the row holding it - which
    // does have one - is the row the label upsert would otherwise land on.
    const coded = await seedReceiptAt(budgetId, ownerId, 'WALMART', [
      { raw: 'SBR PN 2.97 N', name: 'Wrong', upc: SABRA },
    ]);
    await correct(budgetId, ownerId, coded, [
      { raw: 'SBR PN 2.97 N', name: 'Sabra Hummus 8oz', upc: SABRA },
    ]);

    // A second size under the same printed label, rung up with no code (or one
    // the parse missed), corrected to a different product name.
    const uncoded = await seedReceiptAt(budgetId, ownerId, 'WALMART', [
      { raw: 'SBR PN 5.97 N', name: 'Wrong' },
    ]);
    await correct(budgetId, ownerId, uncoded, [
      { raw: 'SBR PN 5.97 N', name: 'Sabra Hummus 16oz' },
    ]);

    // Without the release the uncoded upsert conflicts onto the CODED row and
    // overwrites the name the code is remembered by, so every future scan of
    // that code would show the other product's name badged as the user's own.
    expect(await keysOf(budgetId)).toEqual([
      {
        upc: null,
        merchant: 'WALMART',
        abbreviation: 'SBR PN',
        name: 'Sabra Hummus 16oz',
      },
      {
        upc: SABRA,
        merchant: null,
        abbreviation: null,
        name: 'Sabra Hummus 8oz',
      },
    ]);
  });

  test('one save correcting a coded and an uncoded line under one label keeps both', async () => {
    // The same collision inside a SINGLE save. The label is already recorded
    // against the code, and this receipt prints it twice: once on the coded
    // line, once on a line with no code.
    const first = await seedReceiptAt(budgetId, ownerId, 'WALMART', [
      { raw: 'SBR PN 2.97 N', name: 'Wrong', upc: SABRA },
    ]);
    await correct(budgetId, ownerId, first, [
      { raw: 'SBR PN 2.97 N', name: 'Sabra Hummus 8oz', upc: SABRA },
    ]);

    const both = await seedReceiptAt(budgetId, ownerId, 'WALMART', [
      { raw: 'SBR PN 2.97 N', name: 'Wrong', upc: SABRA },
      { raw: 'SBR PN 5.97 N', name: 'Wrong' },
    ]);
    await correct(budgetId, ownerId, both, [
      { raw: 'SBR PN 2.97 N', name: 'Sabra Pine Nut Hummus 8oz', upc: SABRA },
      { raw: 'SBR PN 5.97 N', name: 'Sabra Hummus 16oz' },
    ]);

    // The later line takes the label, the coded line keeps its code AND the
    // name this very save gave it. Without the release the second correction
    // would land on the first one's row and discard it inside the save that
    // made it.
    expect(await keysOf(budgetId)).toEqual([
      {
        upc: null,
        merchant: 'WALMART',
        abbreviation: 'SBR PN',
        name: 'Sabra Hummus 16oz',
      },
      {
        upc: SABRA,
        merchant: null,
        abbreviation: null,
        name: 'Sabra Pine Nut Hummus 8oz',
      },
    ]);
  });

  test("a non-member cannot displace this budget's label key without a code", async () => {
    // The uncoded claim's release mutates rows this budget owns just as the
    // coded one does, so it carries the same atomic budget_access check.
    await repo(ownerId).rememberProductNames(ownerId, budgetId, [
      {
        upc: SABRA,
        merchant: 'PUBLIX',
        abbreviation: BEANS_LABEL,
        name: 'Ours',
      },
    ]);

    await repo(outsiderId).rememberProductNames(outsiderId, budgetId, [
      {
        upc: null,
        merchant: 'PUBLIX',
        abbreviation: BEANS_LABEL,
        name: 'Theirs',
      },
    ]);
    await repo(viewerId).rememberProductNames(viewerId, budgetId, [
      {
        upc: null,
        merchant: 'PUBLIX',
        abbreviation: BEANS_LABEL,
        name: 'A read-only member',
      },
    ]);
    expect(await keysOf(budgetId)).toEqual([
      {
        upc: SABRA,
        merchant: 'PUBLIX',
        abbreviation: BEANS_LABEL,
        name: 'Ours',
      },
    ]);

    // Control: the owner's identical call does take the label, so the row above
    // survived because of the permission check and not because the release
    // never matches anything.
    await repo(ownerId).rememberProductNames(ownerId, budgetId, [
      {
        upc: null,
        merchant: 'PUBLIX',
        abbreviation: BEANS_LABEL,
        name: 'Theirs',
      },
    ]);
    expect(await keysOf(budgetId)).toEqual([
      {
        upc: SABRA,
        merchant: null,
        abbreviation: null,
        name: 'Ours',
      },
      {
        upc: null,
        merchant: 'PUBLIX',
        abbreviation: BEANS_LABEL,
        name: 'Theirs',
      },
    ]);
  });

  /**
   * Wait until some backend is blocked behind another ON THIS TABLE - the
   * moment the racing upsert has passed its release and is sitting on the label
   * index. Polled rather than slept: a fixed sleep that fired too early would
   * drive a DIFFERENT interleave and the test would pass for the wrong reason,
   * so never reaching the block is a FAILURE here, not a quiet continue.
   */
  async function waitForALabelIndexWaiter(): Promise<void> {
    for (let attempt = 0; attempt < 200; attempt++) {
      // An INSERT specifically. Since R2 a correction issues its release and
      // its upsert once PER OWNER, and matching any statement on this table
      // would let a release satisfy this wait - a different interleave, and the
      // test would pass without ever reaching the index conflict it exists for.
      const [row] = await sql<Array<{ waiting: number }>>`
        SELECT count(*)::int AS waiting FROM pg_stat_activity
        WHERE cardinality(pg_blocking_pids(pid)) > 0
          AND query ILIKE '%INSERT INTO receipt_product_names%'
      `;
      if ((row?.waiting ?? 0) > 0) return;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    throw new Error(
      'the uncoded upsert never blocked on the label index - the interleave this test needs did not happen',
    );
  }

  test('an uncoded claim racing a coded one is dropped, never renamed onto it', async () => {
    // The release running FIRST is not what makes "an uncoded claim never
    // renames a coded row" true. `executeInTransaction` sets no isolation
    // level, so at READ COMMITTED the release neither sees nor blocks on a
    // coded claim another transaction has not committed yet. This drives that
    // exact interleave: the uncoded save's release runs while the coded row is
    // still uncommitted, and its upsert then meets that row at the label index
    // once the coded save commits. Postgres does NOT raise there - the conflict
    // is on the arbiter index, so it resolves down the `DO UPDATE` path - which
    // is why the rule has to live in the upsert's own `upc IS NULL` guard.
    let codedMayCommit!: () => void;
    const codedHeld = new Promise<void>((resolve) => {
      codedMayCommit = resolve;
    });
    let codedIsWritten!: () => void;
    const codedWritten = new Promise<void>((resolve) => {
      codedIsWritten = resolve;
    });

    const codedSave = transaction(async (tx) => {
      await createReceiptRepository({
        transactionClient: tx,
        firebaseUid: FIREBASE_UID(ownerId),
        eventQueue: [],
      }).rememberProductNames(ownerId, budgetId, [
        {
          upc: SABRA,
          merchant: 'WALMART',
          abbreviation: SABRA_LABEL,
          name: 'Sabra Hummus 8oz',
        },
      ]);
      codedIsWritten();
      await codedHeld;
    });
    await codedWritten;

    const uncodedSave = transaction(async (tx) =>
      createReceiptRepository({
        transactionClient: tx,
        firebaseUid: FIREBASE_UID(ownerId),
        eventQueue: [],
      }).rememberProductNames(ownerId, budgetId, [
        {
          upc: null,
          merchant: 'WALMART',
          abbreviation: SABRA_LABEL,
          name: 'Sabra Hummus 16oz',
        },
      ]),
    );

    await waitForALabelIndexWaiter();
    codedMayCommit();
    // Neither save fails: the uncoded one is a correction the user made on
    // their own receipt, and a memory that cannot be recorded must never take
    // the save it belongs to down with it.
    await Promise.all([codedSave, uncodedSave]);

    // THE PERSON'S ROWS ARE WHERE THIS INTERLEAVE LANDS (R2). A correction
    // writes the person's row first, so the uncoded save's own upsert reaches
    // the person's label index while the coded claim is still uncommitted -
    // which is precisely the race - and the coded row is committed by the time
    // it resolves. The coded product keeps BOTH keys AND its own name, and the
    // racing correction is simply not recorded. A dropped correction costs the
    // user one re-correction; the rename would cost them every future scan of
    // that code, showing another product's name badged as their own (D1).
    expect(await keysOfUser(ownerId)).toEqual([
      {
        upc: SABRA,
        merchant: 'WALMART',
        abbreviation: SABRA_LABEL,
        name: 'Sabra Hummus 8oz',
      },
    ]);
    // And on the budget's side, where the two statements no longer straddle the
    // commit, the ordinary release-then-claim path runs: the coded row gives
    // the label up and keeps its own name. Renaming it is the outcome this test
    // exists to refuse, and neither owner's coded row was renamed.
    const codedForTheBudget = (await keysOf(budgetId)).find(
      (row) => row.upc === SABRA,
    );
    expect(codedForTheBudget?.name).toBe('Sabra Hummus 8oz');
  }, 30000);

  test('a later code-only correction keeps the label key it already had', async () => {
    const named = await seedReceiptAt(budgetId, ownerId, 'WALMART', [
      { raw: SABRA_RAW, name: 'Wrong', upc: SABRA },
    ]);
    await correct(budgetId, ownerId, named, [
      { raw: SABRA_RAW, name: 'Sabra Hummus', upc: SABRA },
    ]);

    // The next receipt for the same product could not read its merchant, so it
    // has no label key to offer. That must not cost the budget the one it has.
    const unnamed = await seedReceiptAt(budgetId, ownerId, null, [
      { raw: SABRA_RAW, name: 'Wrong again', upc: SABRA },
    ]);
    await correct(budgetId, ownerId, unnamed, [
      { raw: SABRA_RAW, name: 'Sabra Roasted Pine Nut Hummus', upc: SABRA },
    ]);

    expect(await keysOf(budgetId)).toEqual([
      {
        upc: SABRA,
        merchant: 'WALMART',
        abbreviation: SABRA_LABEL,
        name: 'Sabra Roasted Pine Nut Hummus',
      },
    ]);
  });

  test("a non-member cannot displace this budget's label key", async () => {
    // The release statements mutate rows this budget owns, so they carry the
    // same atomic budget_access check as the write itself. Without it a caller
    // outside the budget could strip a key it can neither read nor write.
    await repo(ownerId).rememberProductNames(ownerId, budgetId, [
      {
        upc: SABRA,
        merchant: 'PUBLIX',
        abbreviation: BEANS_LABEL,
        name: 'Ours',
      },
    ]);

    await repo(outsiderId).rememberProductNames(outsiderId, budgetId, [
      {
        upc: PAPER_TOWELS,
        merchant: 'PUBLIX',
        abbreviation: BEANS_LABEL,
        name: 'Theirs',
      },
    ]);
    await repo(viewerId).rememberProductNames(viewerId, budgetId, [
      {
        upc: PAPER_TOWELS,
        merchant: 'PUBLIX',
        abbreviation: BEANS_LABEL,
        name: 'A read-only member',
      },
    ]);
    expect(await keysOf(budgetId)).toEqual([
      {
        upc: SABRA,
        merchant: 'PUBLIX',
        abbreviation: BEANS_LABEL,
        name: 'Ours',
      },
    ]);

    // Control: the owner making the SAME call does displace it, so the row
    // above survived because of the permission check and not because the
    // release statements never match anything.
    await repo(ownerId).rememberProductNames(ownerId, budgetId, [
      {
        upc: PAPER_TOWELS,
        merchant: 'PUBLIX',
        abbreviation: BEANS_LABEL,
        name: 'Theirs',
      },
    ]);
    expect(await keysOf(budgetId)).toEqual([
      {
        upc: SABRA,
        merchant: null,
        abbreviation: null,
        name: 'Ours',
      },
      {
        upc: PAPER_TOWELS,
        merchant: 'PUBLIX',
        abbreviation: BEANS_LABEL,
        name: 'Theirs',
      },
    ]);
  });
});

describe('name memory: the budget boundary (D2)', () => {
  test('a correction in one budget leaves another budget untouched', async () => {
    const mine = await seedParsedReceipt(budgetId, ownerId, {
      sabra: "Sweet Baby Ray's Barbecue Sauce",
      towels: null,
    });
    const theirs = await seedParsedReceipt(otherBudgetId, outsiderId, {
      sabra: "Sweet Baby Ray's Barbecue Sauce",
      towels: null,
    });

    await repo(ownerId).replaceLineItems(ownerId, budgetId, mine, [
      {
        line: 1,
        raw: 'SBR 8OZ PN 040822346130 F 2.97 N',
        upc: SABRA,
        nm: 'Sabra Roasted Pine Nut Hummus',
        tot: 297,
      },
    ]);

    expect(await memoryOf(budgetId)).toEqual([
      { upc: SABRA, name: 'Sabra Roasted Pine Nut Hummus' },
    ]);
    // The other household's memory for the SAME product code is empty: one
    // budget's judgment is not another's data.
    expect(await memoryOf(otherBudgetId)).toEqual([]);

    // And the reverse direction, on the same code, does not disturb ours.
    await repo(outsiderId).replaceLineItems(outsiderId, otherBudgetId, theirs, [
      {
        line: 1,
        raw: 'SBR 8OZ PN 040822346130 F 2.97 N',
        upc: SABRA,
        nm: 'Hummus (their name for it)',
        tot: 297,
      },
    ]);
    expect(await memoryOf(otherBudgetId)).toEqual([
      { upc: SABRA, name: 'Hummus (their name for it)' },
    ]);
    expect(await memoryOf(budgetId)).toEqual([
      { upc: SABRA, name: 'Sabra Roasted Pine Nut Hummus' },
    ]);
  });

  test('rememberProductNames writes nothing for a non-member or a viewer', async () => {
    // The route gates with requireBudgetAccess; this is the second layer, the
    // one that protects against a caller that forgets the middleware. A denial
    // is silent (0 rows, no error), so the owner is the positive control: a
    // missing row can only mean "RLS denied", never "the call was malformed".
    await repo(outsiderId).rememberProductNames(outsiderId, budgetId, [
      { upc: SABRA, name: 'Written by an outsider' },
    ]);
    await repo(viewerId).rememberProductNames(viewerId, budgetId, [
      { upc: SABRA, name: 'Written by a read-only member' },
    ]);
    expect(await memoryOf(budgetId)).toEqual([]);

    await repo(ownerId).rememberProductNames(ownerId, budgetId, [
      { upc: SABRA, name: 'Written by the owner' },
    ]);
    expect(await memoryOf(budgetId)).toEqual([
      { upc: SABRA, name: 'Written by the owner' },
    ]);
  });

  test('a code that is not a printed product code is never stored (D1)', async () => {
    await repo(ownerId).rememberProductNames(ownerId, budgetId, [
      { upc: 'not-a-code', name: 'Junk key' },
      { upc: '1234', name: 'Outside the PLU band' },
    ]);
    expect(await memoryOf(budgetId)).toEqual([]);
  });

  test('deleting the budget takes its memory with it', async () => {
    const throwaway = randomUUID();
    await sql`INSERT INTO budgets (id, name, currency) VALUES (${throwaway}, 'Throwaway', 'USD')`;
    await sql`
      INSERT INTO budget_access (budget_id, shared_with_user_id, shared_with_email, permission, accepted_at)
      VALUES
        (${throwaway}, ${ownerId}, ${`receipt-name-memory-owner-${RUN_ID}@example.com`}, 'owner', NOW()),
        (${throwaway}, ${housemateId}, ${`receipt-name-memory-housemate-${RUN_ID}@example.com`}, 'view', NOW())
    `;
    await repo(ownerId).rememberProductNames(ownerId, throwaway, [
      { upc: SABRA, name: 'Sabra Hummus' },
    ]);
    expect(await memoryOf(throwaway)).toEqual([
      { upc: SABRA, name: 'Sabra Hummus' },
    ]);

    await sql`DELETE FROM budgets WHERE id = ${throwaway}`;
    expect(await memoryOf(throwaway)).toEqual([]);
  });

  test('a correction inside a SHARED budget records BOTH owners (R2)', async () => {
    // Why every `memoryOf` and `keysOf` read in this file finds anything at
    // all. Since slice A.5 a correction always writes the person's row and, in
    // a shared budget, the budget's as well (B4/B5) - so each of the two
    // corrections below is two rows, on both write branches, the coded upsert
    // and the label-only one.
    //
    // The rest of R2 - that a PRIVATE budget records the person's row alone,
    // and that a lookup finding both returns the person's - is proved against
    // the same write path in `receipt-product-scan.test.ts`, where the fixture
    // budgets are not all shared.
    await repo(ownerId).rememberProductNames(ownerId, budgetId, [
      { upc: SABRA, name: 'Sabra Roasted Pine Nut Hummus' },
      {
        upc: null,
        merchant: 'PUBLIX',
        abbreviation: BEANS_LABEL,
        name: 'Great Value Organic Low Sodium Black Beans',
      },
    ]);

    const owners = await sql<
      Array<{ owner_budget_id: string | null; owner_user_id: string | null }>
    >`
      SELECT owner_budget_id, owner_user_id FROM receipt_product_names
      WHERE owner_budget_id = ${budgetId}::uuid
         OR owner_user_id = ${ownerId}::uuid
      ORDER BY name, owner_user_id NULLS LAST
    `;
    expect(owners).toHaveLength(4);
    // Exactly one owner per row, never both: the CHECK migration 135 added.
    for (const row of owners) {
      expect(row.owner_budget_id === null).not.toBe(row.owner_user_id === null);
    }
    expect(owners.filter((row) => row.owner_user_id === ownerId)).toHaveLength(
      2,
    );
    expect(
      owners.filter((row) => row.owner_budget_id === budgetId),
    ).toHaveLength(2);
  });
});

describe('name memory: the schema is the boundary (D3)', () => {
  test('the table can hold a name and nothing that reaches shared data', async () => {
    const columns = await sql<Array<{ column_name: string }>>`
      SELECT column_name FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'receipt_product_names'
      ORDER BY column_name
    `;
    // Sorted here rather than trusting the database collation, which orders
    // `upc` and `updated_at` differently from a JavaScript sort.
    const names = columns.map((c) => c.column_name).sort();
    expect(names).toEqual([
      // `merchant_normalized` + `abbreviation` are the second identity KEY
      // (migration 134, I1). They widen what a correction can be found by, not
      // what it can carry: the name is still the only interpreted field here.
      'abbreviation',
      'created_at',
      'id',
      'merchant_normalized',
      'name',
      // Exactly one of these two is set on every row (migration 135, B4/B5):
      // a person's own memory, or one budget's. Neither is an interpreted
      // field - they say WHO remembered, not WHAT was remembered.
      'owner_budget_id',
      'owner_user_id',
      'upc',
      'updated_at',
    ]);
    // The three fields the community rollups aggregate on have no column here,
    // so a private correction cannot carry them into the next scan (D3).
    for (const forbidden of [
      'product_canonical',
      'quantity',
      'unit',
      'unit_price',
    ]) {
      expect(names).not.toContain(forbidden);
    }
  });
});

describe('name memory: applying it to the NEXT scan (S7b)', () => {
  /** The stub fixture's first line: a real printed code and the parser's name.
   * Both are non-null in the fixture, asserted here so the tests below read as
   * the plain strings they compare. */
  const STUB_LINE = STUB_PARSE_DEFAULT.lineItems[0]!;
  const STUB_UPC = STUB_LINE.upc!;
  const STUB_NAME = STUB_LINE.name!;
  const STUB_RAW = STUB_LINE.rawText;

  /** Scan a fresh receipt in `budget` through the stubbed parse worker. */
  async function scan(budget: string, userId: string): Promise<string> {
    const receipt = await repo(userId).create(userId, budget, {
      pst: 'P',
      createdBy: userId,
    });
    await runReceiptParse({
      receiptId: receipt!.id,
      budgetId: budget,
      pgUserId: userId,
      firebaseUid: FIREBASE_UID(userId),
      imagePath: 'unused-by-stub',
      imageSha256: randomUUID().replace(/-/g, '').padEnd(64, '0'),
      imageBase64: 'unused-by-stub',
    });
    return receipt!.id;
  }

  test("a correction applies to this budget's next receipt, and to no other", async () => {
    await repo(ownerId).rememberProductNames(ownerId, budgetId, [
      { upc: STUB_UPC, name: 'Whole Milk (the good one)' },
    ]);

    const mine = await scan(budgetId, ownerId);
    const myLines = await repo(ownerId).getLineItems(ownerId, budgetId, mine);
    expect(myLines[0]!.nm).toBe('Whole Milk (the good one)');

    // The same scan in another household is untouched: the memory is one
    // budget's judgment (D2), not shared data.
    const theirs = await scan(otherBudgetId, outsiderId);
    const theirLines = await repo(outsiderId).getLineItems(
      outsiderId,
      otherBudgetId,
      theirs,
    );
    expect(theirLines[0]!.nm).toBe(STUB_NAME);
  });

  test('applying a memory moves the NAME and nothing else (D3 tripwire)', async () => {
    await repo(ownerId).rememberProductNames(ownerId, budgetId, [
      { upc: STUB_UPC, name: 'Whole Milk (the good one)' },
    ]);

    const withMemory = await scan(budgetId, ownerId);
    const [remembered] = await repo(ownerId).getLineItems(
      ownerId,
      budgetId,
      withMemory,
    );

    // A second budget scans the same fixture with no memory at all: that line
    // is the parser's answer, field for field.
    const control = await scan(otherBudgetId, outsiderId);
    const [asParsed] = await repo(outsiderId).getLineItems(
      outsiderId,
      otherBudgetId,
      control,
    );

    // Everything the community rollups key on must be identical.
    expect(remembered!.prod).toBe(asParsed!.prod!);
    expect(remembered!.qty).toBe(asParsed!.qty!);
    expect(remembered!.unit).toBe(asParsed!.unit!);
    expect(remembered!.upc).toBe(asParsed!.upc!);
    expect(remembered!.brand).toBe(asParsed!.brand!);
    expect(remembered!.tot).toBe(asParsed!.tot);
    expect(remembered!.unitPrice).toBe(asParsed!.unitPrice!);
    expect(remembered!.taxable).toBe(asParsed!.taxable!);
    expect(remembered!.raw).toBe(asParsed!.raw);
    // ...and only the name differs.
    expect(remembered!.nm).not.toBe(asParsed!.nm!);
  });

  test('a correction follows the PERSON into their other budget (B4, read side)', async () => {
    // THE REVERSAL, on the read side. Until migration 135 this was the case
    // the budget_id predicate isolated: one person keeping a personal and a
    // household budget, fixing "the good one" in each of them separately.
    // Their own row is now read wherever they are, and only ANOTHER person's
    // rows are out of reach.
    await repo(ownerId).rememberProductNames(ownerId, budgetId, [
      { upc: STUB_UPC, name: 'Whole Milk (the good one)' },
    ]);

    const codedLine = [{ upc: STUB_UPC, name: null, rawText: STUB_RAW }];
    const inTheOtherBudget = await repo(ownerId).findRememberedProductNames(
      ownerId,
      ownersSecondBudgetId,
      codedLine,
      STUB_MERCHANT,
    );
    expect(inTheOtherBudget.byCode.get(STUB_UPC)).toBe(
      'Whole Milk (the good one)',
    );

    // And the boundary that did NOT move: another person's correction, in
    // their own budget, reaches neither of this person's.
    await repo(outsiderId).rememberProductNames(outsiderId, otherBudgetId, [
      { upc: STUB_UPC, name: "Somebody else's milk" },
    ]);
    const theirs = await repo(ownerId).findRememberedProductNames(
      ownerId,
      budgetId,
      codedLine,
      STUB_MERCHANT,
    );
    expect(theirs.byCode.get(STUB_UPC)).toBe('Whole Milk (the good one)');
  });

  test('a correction follows the PERSON into their other budget (B4, applied to a scan)', async () => {
    await repo(ownerId).rememberProductNames(ownerId, budgetId, [
      { upc: STUB_UPC, name: 'Whole Milk (the good one)' },
    ]);

    // The same person scans the same product into their other budget: the
    // correction they already made is applied, and badged as their own.
    const second = await scan(ownersSecondBudgetId, ownerId);
    const secondLines = await repo(ownerId).getLineItems(
      ownerId,
      ownersSecondBudgetId,
      second,
    );
    expect(secondLines[0]!.nm).toBe('Whole Milk (the good one)');
    expect(secondLines[0]!.rem).toBe(true);

    // Control: the budget that recorded it still gets it too.
    const first = await scan(budgetId, ownerId);
    const firstLines = await repo(ownerId).getLineItems(
      ownerId,
      budgetId,
      first,
    );
    expect(firstLines[0]!.nm).toBe('Whole Milk (the good one)');
  });

  test("a PRIVATE correction never reaches a shared budget's stored line (B5)", async () => {
    // B5 in full: a product record follows the PERSON (B4), but "nothing from
    // anyone's private budget ever leaks in - only corrections actually made in
    // the shared budget are shared". The parse worker persists the name it
    // resolves into `name_normalized`, which every member of the budget reads
    // and which `displayNameFor` falls back to, so resolving it from the
    // scanner's OWN rows would hand their private name to the household inside
    // a row that looks exactly like the scanner's read.
    //
    // The fixture's premise first: a correction made in a budget nobody else
    // can reach writes the person's row and no budget row (R2).
    await repo(ownerId).rememberProductNames(ownerId, ownersPrivateBudgetId, [
      { upc: STUB_UPC, name: 'My own private name' },
    ]);
    expect(await memoryOf(ownersPrivateBudgetId)).toEqual([]);
    expect(await keysOfUser(ownerId)).toEqual([
      {
        upc: STUB_UPC,
        merchant: null,
        abbreviation: null,
        name: 'My own private name',
      },
    ]);

    // The same person then scans that product into the budget they SHARE.
    const receiptId = await scan(budgetId, ownerId);

    // The record is the scanner's read...
    const [stored] = await sql<Array<{ name_normalized: string | null }>>`
      SELECT name_normalized FROM receipt_line_items
      WHERE receipt_id = ${receiptId}::uuid AND line_no = 1
    `;
    expect(stored!.name_normalized).toBe(STUB_NAME);

    // ...so the OTHER member of that budget reads the parser's name, not one
    // word of what the scanner calls it in a budget they cannot see.
    const theirs = await repo(viewerId).getLineItems(
      viewerId,
      budgetId,
      receiptId,
    );
    expect(theirs[0]!.nm).toBe(STUB_NAME);

    // And B4 is untouched, which is the half a blunter fix would have broken:
    // the person still reads their OWN name on that line, resolved at read time
    // in every budget they open.
    const mine = await repo(ownerId).getLineItems(ownerId, budgetId, receiptId);
    expect(mine[0]!.nm).toBe('My own private name');
    expect(mine[0]!.rem).toBe(true);
  });

  test('a correction made IN the shared budget does reach its stored line (B5)', async () => {
    // The other direction, and the falsification of the test above: this budget
    // has a member, so the correction writes its row too - and that row IS the
    // budget's own word, so the parse may store it and every member reads it.
    await repo(ownerId).rememberProductNames(ownerId, budgetId, [
      { upc: STUB_UPC, name: 'What this household calls it' },
    ]);
    const receiptId = await scan(budgetId, ownerId);

    const [stored] = await sql<Array<{ name_normalized: string | null }>>`
      SELECT name_normalized FROM receipt_line_items
      WHERE receipt_id = ${receiptId}::uuid AND line_no = 1
    `;
    expect(stored!.name_normalized).toBe('What this household calls it');
  });

  test('a line whose code this budget never named keeps the parser name', async () => {
    const receiptId = await scan(budgetId, ownerId);
    const lines = await repo(ownerId).getLineItems(
      ownerId,
      budgetId,
      receiptId,
    );
    expect(lines[0]!.nm).toBe(STUB_NAME);
  });
});

/**
 * Resolving the next scan on the LABEL key (I.3, decisions I1/I2/I7).
 *
 * The read side of the second key. Until now a correction was looked up by the
 * printed product code alone, so at Publix, Sprouts, The Fresh Market, Target
 * and AutoZone - five of the six sampled chains - the next receipt repeated the
 * error however many times the user fixed it. These are the cases the code key
 * could never answer, and they are proven against Postgres because the lookup
 * is a predicate over real columns. The merchant scope in particular is only
 * PART predicate: the label arm is scoped in the SQL, so a label recorded at
 * another store is never fetched for its label, while the code arm is
 * deliberately unscoped and can fetch a row that carries one. Both halves are
 * exercised below, because only the first is visible in the query text.
 *
 * The stub fixture's third line prints no code at all (`HP PRINTER PAPER`), so
 * it is the uncoded case in a receipt the whole pipeline already produces.
 */
describe('name memory: resolving the next scan on the label key (I.3)', () => {
  /** The stub fixture's UNCODED line: the label is its only identity. */
  const UNCODED_LINE = STUB_PARSE_DEFAULT.lineItems[2]!;
  const UNCODED_RAW = UNCODED_LINE.rawText;
  const UNCODED_LABEL = 'HP PRINTER PAPER';
  const UNCODED_NAME = UNCODED_LINE.name!;
  /** The fixture's FIRST line, which prints both a code and a label. */
  const CODED_LINE = STUB_PARSE_DEFAULT.lineItems[0]!;
  const CODED_UPC = CODED_LINE.upc!;
  const CODED_RAW = CODED_LINE.rawText;
  const CODED_LABEL = CODED_RAW;
  const CODED_NAME = CODED_LINE.name!;

  /** A merchant that is NOT the one the stub fixture parses to. */
  const OTHER_MERCHANT = 'PUBLIX';
  /** A printed line carrying BOTH keys: it normalizes to the label the stub's
   * uncoded line prints, and its parse read the code the stub's coded line
   * prints. */
  const TWO_KEY_RAW = `${UNCODED_LABEL} 8.99 F`;

  /** Scan a fresh receipt in `budget` through the stubbed parse worker. */
  async function scan(budget: string, userId: string): Promise<string> {
    const receipt = await repo(userId).create(userId, budget, {
      pst: 'P',
      createdBy: userId,
    });
    await runReceiptParse({
      receiptId: receipt!.id,
      budgetId: budget,
      pgUserId: userId,
      firebaseUid: FIREBASE_UID(userId),
      imagePath: 'unused-by-stub',
      imageSha256: randomUUID().replace(/-/g, '').padEnd(64, '0'),
      imageBase64: 'unused-by-stub',
    });
    return receipt!.id;
  }

  /** The line the scan produced at `lineNo`, read back through the repository. */
  async function lineOf(
    budget: string,
    userId: string,
    receiptId: string,
    lineNo: number,
  ) {
    const lines = await repo(userId).getLineItems(userId, budget, receiptId);
    return lines.find((line) => line.line === lineNo)!;
  }

  /** Rename one line of a scanned receipt exactly as the editor would: every
   * line is sent back, with the printed text the parse stored. */
  async function renameLine(
    budget: string,
    userId: string,
    receiptId: string,
    lineNo: number,
    name: string,
  ): Promise<void> {
    const lines = await repo(userId).getLineItems(userId, budget, receiptId);
    await repo(userId).replaceLineItems(
      userId,
      budget,
      receiptId,
      lines.map((line) => ({
        line: line.line,
        raw: line.raw,
        ...(line.upc && { upc: line.upc }),
        nm: line.line === lineNo ? name : line.nm,
        ...(line.prod && { prod: line.prod }),
        ...(line.qty !== undefined && { qty: line.qty }),
        ...(line.unit && { unit: line.unit }),
        ...(line.unitPrice !== undefined && { unitPrice: line.unitPrice }),
        tot: line.tot,
      })),
    );
  }

  /**
   * Correct a line that prints BOTH keys, at `merchant`, through the real
   * editor path.
   *
   * The line carries the product code this fixture's CODED line prints and the
   * label its UNCODED line prints, so the one row it records is reachable by
   * either arm of the next scan's read. That combination is what migration
   * 134's key shape allows and what `rememberProductNames` writes whenever a
   * corrected line printed both - here it is built from the two halves the stub
   * receipt prints on different lines, so the read can be caught mixing them.
   */
  async function correctBothKeysAt(
    merchant: string,
    name: string,
  ): Promise<void> {
    const receipt = await repo(ownerId).create(ownerId, budgetId, {
      pst: 'C',
      mer: merchant,
      merN: merchant,
      dt: '2026-08-09',
      sub: 899,
      tot: 899,
      fp: `fp-${randomUUID().slice(0, 12)}`,
      createdBy: ownerId,
    });
    await repo(ownerId).insertLineItems(ownerId, budgetId, receipt!.id, [
      {
        line: 1,
        raw: TWO_KEY_RAW,
        upc: CODED_UPC,
        nm: 'Printer paper',
        tot: 899,
      },
    ]);
    await renameLine(budgetId, ownerId, receipt!.id, 1, name);
  }

  test('a correction on an UNCODED line reaches the NEXT scan (I.3)', async () => {
    // The definition-of-done case, end to end through the real worker: scan,
    // correct a line that prints no product code, scan the same receipt shape
    // again, and the correction is there. Before this slice the second scan
    // came back with the parser's name however many times it was fixed.
    const first = await scan(budgetId, ownerId);
    expect((await lineOf(budgetId, ownerId, first, 3)).nm).toBe(UNCODED_NAME);

    await renameLine(budgetId, ownerId, first, 3, 'HP Multipurpose Paper');

    const second = await scan(budgetId, ownerId);
    expect((await lineOf(budgetId, ownerId, second, 3)).nm).toBe(
      'HP Multipurpose Paper',
    );
  });

  test('a memory from merchant A never applies to merchant B (I7)', async () => {
    // The scan is a Walmart receipt. A Publix correction under the same printed
    // label must not touch it: an abbreviation means something only at the
    // register that printed it, and the scope is a predicate in the read. The
    // row here holds the label key ALONE, so it can only reach this receipt
    // through the label arm; the two-key case that reaches it through the CODE
    // arm is the test below.
    await repo(ownerId).rememberProductNames(ownerId, budgetId, [
      {
        upc: null,
        merchant: OTHER_MERCHANT,
        abbreviation: UNCODED_LABEL,
        name: 'Publix Printer Paper',
      },
    ]);
    const elsewhere = await scan(budgetId, ownerId);
    expect((await lineOf(budgetId, ownerId, elsewhere, 3)).nm).toBe(
      UNCODED_NAME,
    );

    // Control: the identical correction recorded at THIS receipt's merchant
    // does apply, so the silence above is the merchant scope and not a lookup
    // that never matches.
    await repo(ownerId).rememberProductNames(ownerId, budgetId, [
      {
        upc: null,
        merchant: STUB_MERCHANT,
        abbreviation: UNCODED_LABEL,
        name: 'HP Multipurpose Paper',
      },
    ]);
    const here = await scan(budgetId, ownerId);
    expect((await lineOf(budgetId, ownerId, here, 3)).nm).toBe(
      'HP Multipurpose Paper',
    );
  });

  test('a correction at ANOTHER merchant never renames a line here (I7, both keys on one row)', async () => {
    // The case the merchant scope in the SQL cannot answer on its own. A single
    // remembered row can hold BOTH keys - the code and the label the register
    // printed - and the read's CODE arm is deliberately not merchant-scoped,
    // because a printed code names the same product at every store. So a row
    // recorded at Publix comes back for THIS receipt's coded line, carrying a
    // Publix label with it. That label must not answer for the Walmart line
    // that happens to print the same abbreviation: an abbreviation means
    // something only at the register that printed it.
    await correctBothKeysAt(OTHER_MERCHANT, 'Publix Printer Paper');
    // The row really does carry both keys, so the assertions below are about
    // the read and not about a correction that recorded half of itself.
    expect(await keysOf(budgetId)).toEqual([
      {
        upc: CODED_UPC,
        merchant: OTHER_MERCHANT,
        abbreviation: UNCODED_LABEL,
        name: 'Publix Printer Paper',
      },
    ]);

    const receiptId = await scan(budgetId, ownerId);
    // The uncoded line prints exactly that label at THIS merchant: untouched.
    expect((await lineOf(budgetId, ownerId, receiptId, 3)).nm).toBe(
      UNCODED_NAME,
    );
    // ...while the coded line takes the same row's name through the CODE arm,
    // which is what proves the row was READ and the silence above is the
    // merchant comparison rather than a lookup that matched nothing.
    expect((await lineOf(budgetId, ownerId, receiptId, 1)).nm).toBe(
      'Publix Printer Paper',
    );
  });

  test('the same two-key correction made HERE does rename the line', async () => {
    // The control for the case above: the identical correction, from the
    // identical printed line, recorded at THIS receipt's merchant.
    await correctBothKeysAt(STUB_MERCHANT, 'HP Multipurpose Paper');

    const receiptId = await scan(budgetId, ownerId);
    expect((await lineOf(budgetId, ownerId, receiptId, 3)).nm).toBe(
      'HP Multipurpose Paper',
    );
  });

  test('the CODE wins when both keys match and disagree (I1)', async () => {
    // Two separate rows, one per key, deliberately disagreeing: the coded row
    // is the stronger identity, so it answers for a line that carries both.
    await repo(ownerId).rememberProductNames(ownerId, budgetId, [
      { upc: CODED_UPC, name: 'Whole Milk (by its code)' },
    ]);
    await repo(ownerId).rememberProductNames(ownerId, budgetId, [
      {
        upc: null,
        merchant: STUB_MERCHANT,
        abbreviation: CODED_LABEL,
        name: 'Whole Milk (by its label)',
      },
    ]);
    // Both keys really are recorded, so the assertion below is a precedence
    // result and not a missing row.
    expect(await keysOf(budgetId)).toEqual([
      {
        upc: CODED_UPC,
        merchant: null,
        abbreviation: null,
        name: 'Whole Milk (by its code)',
      },
      {
        upc: null,
        merchant: STUB_MERCHANT,
        abbreviation: CODED_LABEL,
        name: 'Whole Milk (by its label)',
      },
    ]);

    const receiptId = await scan(budgetId, ownerId);
    expect((await lineOf(budgetId, ownerId, receiptId, 1)).nm).toBe(
      'Whole Milk (by its code)',
    );
  });

  test('a coded line falls back to its label when the code names nothing', async () => {
    // A register that printed the code on one visit and not the next, or a
    // scan that read it differently, is the ordinary way a correction would be
    // lost. The label still finds it.
    await repo(ownerId).rememberProductNames(ownerId, budgetId, [
      {
        upc: null,
        merchant: STUB_MERCHANT,
        abbreviation: CODED_LABEL,
        name: 'Whole Milk (by its label)',
      },
    ]);
    const receiptId = await scan(budgetId, ownerId);
    expect((await lineOf(budgetId, ownerId, receiptId, 1)).nm).toBe(
      'Whole Milk (by its label)',
    );
  });

  test("a name resolved through the LABEL is badged as the budget's own (I.4)", async () => {
    // What bounds this slice's fallback, stated as a test rather than as prose.
    // Two products at one store can normalize to one label, so the fallback can
    // return another product's remembered name. Two things contain that: the
    // WRITE path keeps one label on one product at one merchant, and the "Your
    // name" badge makes the result VISIBLE, so a wrong one can be re-corrected
    // instead of reading like a fresh parse. Before I.4 the badge joined on the
    // printed code alone and neither path here could light it.
    await repo(ownerId).rememberProductNames(ownerId, budgetId, [
      {
        upc: null,
        merchant: STUB_MERCHANT,
        abbreviation: UNCODED_LABEL,
        name: 'HP Multipurpose Paper',
      },
      {
        upc: null,
        merchant: STUB_MERCHANT,
        abbreviation: CODED_LABEL,
        name: 'Whole Milk (by its label)',
      },
    ]);

    const receiptId = await scan(budgetId, ownerId);
    const uncoded = await lineOf(budgetId, ownerId, receiptId, 3);
    const codedFallback = await lineOf(budgetId, ownerId, receiptId, 1);

    // The line that prints no code at all: the case at five of the six sampled
    // chains, and structurally unreachable by the code join.
    expect(uncoded.nm).toBe('HP Multipurpose Paper');
    expect(uncoded.upc).toBeUndefined();
    expect(uncoded.rem).toBe(true);
    // And the coded line that FELL BACK to its label, which is the path whose
    // silence the review of I.3 flagged.
    expect(codedFallback.nm).toBe('Whole Milk (by its label)');
    expect(codedFallback.upc).toBe(CODED_UPC);
    expect(codedFallback.rem).toBe(true);

    // Control: a THIRD line of the same scan, which no memory names, carries
    // the parser's read and no badge - so the two flags above are the memory
    // and not a derivation that lights every row.
    const untouched = await lineOf(budgetId, ownerId, receiptId, 2);
    expect(untouched).not.toHaveProperty('rem');
  });

  test("a label recorded at ANOTHER store never badges this receipt's line (I7)", async () => {
    // The badge asks the same resolver the scan asks, so the merchant scope it
    // inherits is the one I7 requires: a label means something only at the
    // register that printed it.
    await repo(ownerId).rememberProductNames(ownerId, budgetId, [
      {
        upc: null,
        merchant: OTHER_MERCHANT,
        abbreviation: UNCODED_LABEL,
        name: UNCODED_NAME,
      },
    ]);

    const receiptId = await scan(budgetId, ownerId);
    const uncoded = await lineOf(budgetId, ownerId, receiptId, 3);
    // The stored name is EXACTLY the remembered one, by nothing more than the
    // parser and the other store's correction agreeing, so only the merchant
    // half of the key can withhold the badge.
    expect(uncoded.nm).toBe(UNCODED_NAME);
    expect(uncoded).not.toHaveProperty('rem');

    // Control: the same correction recorded at THIS receipt's merchant badges
    // the same stored row.
    await repo(ownerId).rememberProductNames(ownerId, budgetId, [
      {
        upc: null,
        merchant: STUB_MERCHANT,
        abbreviation: UNCODED_LABEL,
        name: UNCODED_NAME,
      },
    ]);
    expect((await lineOf(budgetId, ownerId, receiptId, 3)).rem).toBe(true);
  });

  test("another PERSON's LABEL memory never badges this line (B4)", async () => {
    // What the reversal did NOT widen. The same person's own correction now
    // follows them between their budgets (the test below); somebody else's
    // never reaches them, in any budget, however exactly the label matches.
    await repo(outsiderId).rememberProductNames(outsiderId, otherBudgetId, [
      {
        upc: null,
        merchant: STUB_MERCHANT,
        abbreviation: UNCODED_LABEL,
        name: UNCODED_NAME,
      },
    ]);

    const receiptId = await scan(budgetId, ownerId);
    const uncoded = await lineOf(budgetId, ownerId, receiptId, 3);
    expect(uncoded.nm).toBe(UNCODED_NAME);
    expect(uncoded).not.toHaveProperty('rem');

    // Control: the identical correction in THIS budget badges the same row.
    await repo(ownerId).rememberProductNames(ownerId, budgetId, [
      {
        upc: null,
        merchant: STUB_MERCHANT,
        abbreviation: UNCODED_LABEL,
        name: UNCODED_NAME,
      },
    ]);
    expect((await lineOf(budgetId, ownerId, receiptId, 3)).rem).toBe(true);
  });

  test('the CODE decides the badge when the two keys disagree (I1)', async () => {
    // The scan renames this line to the CODE's answer, so the badge follows the
    // same precedence: a label that happens to hold the stored name must not
    // claim a line the memory would rename on the next scan.
    await repo(ownerId).rememberProductNames(ownerId, budgetId, [
      { upc: CODED_UPC, name: 'Whole Milk (by its code)' },
    ]);
    await repo(ownerId).rememberProductNames(ownerId, budgetId, [
      {
        upc: null,
        merchant: STUB_MERCHANT,
        abbreviation: CODED_LABEL,
        name: 'Whole Milk (by its label)',
      },
    ]);

    const receiptId = await scan(budgetId, ownerId);
    const coded = await lineOf(budgetId, ownerId, receiptId, 1);
    // The code answered, so the line IS the budget's own name and is badged.
    expect(coded.nm).toBe('Whole Milk (by its code)');
    expect(coded.rem).toBe(true);

    // Now the LABEL is corrected to the name this row already shows, while the
    // CODE is corrected to something else. A derivation that badged a line
    // whenever ANY key agreed would light this row - but the code answers for
    // it, so the next scan would rename it, and the badge must not claim a name
    // the budget's own memory disagrees with.
    await repo(ownerId).rememberProductNames(ownerId, budgetId, [
      {
        upc: null,
        merchant: STUB_MERCHANT,
        abbreviation: CODED_LABEL,
        name: 'Whole Milk (by its code)',
      },
    ]);
    await repo(ownerId).rememberProductNames(ownerId, budgetId, [
      { upc: CODED_UPC, name: 'Whole Milk, half gallon' },
    ]);
    // Both keys really are recorded, so the assertion below is a precedence
    // result and not a row that went missing.
    const keys = await keysOf(budgetId);
    expect(keys).toHaveLength(2);
    expect(keys).toContainEqual({
      upc: null,
      merchant: STUB_MERCHANT,
      abbreviation: CODED_LABEL,
      name: 'Whole Milk (by its code)',
    });
    expect(keys).toContainEqual({
      upc: CODED_UPC,
      merchant: null,
      abbreviation: null,
      name: 'Whole Milk, half gallon',
    });
    // The CODE answers, so the CODE's name is what the line displays (I.5) and
    // what the badge describes. A derivation that preferred the label - or that
    // badged whenever ANY key agreed - would put the label's name on screen or
    // claim a name the next scan would replace.
    const resolved = await lineOf(budgetId, ownerId, receiptId, 1);
    expect(resolved.nm).toBe('Whole Milk, half gallon');
    expect(resolved.rem).toBe(true);
  });

  test('applying a LABEL memory moves the NAME and nothing else (D3 tripwire)', async () => {
    // The D3 tripwire restated on the new key rather than assumed to carry over
    // from the code key. `product_canonical`, `quantity` and `unit` are what the
    // community rollups aggregate on, and a scan carries `user_corrected =
    // false`, so a memory that could set them would put one budget's judgment
    // into shared data.
    await repo(ownerId).rememberProductNames(ownerId, budgetId, [
      {
        upc: null,
        merchant: STUB_MERCHANT,
        abbreviation: UNCODED_LABEL,
        name: 'HP Multipurpose Paper',
      },
    ]);
    const withMemory = await scan(budgetId, ownerId);
    const remembered = await lineOf(budgetId, ownerId, withMemory, 3);

    // Another household scans the same fixture with no memory at all: that
    // line is the parser's answer, field for field.
    const control = await scan(otherBudgetId, outsiderId);
    const asParsed = await lineOf(otherBudgetId, outsiderId, control, 3);

    expect(remembered.prod).toBe(asParsed.prod!);
    expect(remembered.qty).toBe(asParsed.qty!);
    expect(remembered.unit).toBe(asParsed.unit!);
    expect(remembered.upc).toBe(asParsed.upc!);
    expect(remembered.brand).toBe(asParsed.brand!);
    expect(remembered.tot).toBe(asParsed.tot);
    expect(remembered.unitPrice).toBe(asParsed.unitPrice!);
    expect(remembered.taxable).toBe(asParsed.taxable!);
    // The printed line in particular: it is the KEY the next correction and the
    // next scan agree on, so a substitution that rewrote it would break both.
    expect(remembered.raw).toBe(UNCODED_RAW);
    expect(remembered.raw).toBe(asParsed.raw);
    // ...and only the name differs.
    expect(remembered.nm).toBe('HP Multipurpose Paper');
    expect(asParsed.nm).toBe(UNCODED_NAME);
  });

  test('a LABEL correction follows the PERSON into their other budget (B4)', async () => {
    // The reversal on the label arm, which is the key that matters at five of
    // the six sampled chains: a person who fixed this line once should not
    // have to fix it again in the next budget they open.
    await repo(ownerId).rememberProductNames(ownerId, budgetId, [
      {
        upc: null,
        merchant: STUB_MERCHANT,
        abbreviation: UNCODED_LABEL,
        name: 'HP Multipurpose Paper',
      },
    ]);

    const second = await scan(ownersSecondBudgetId, ownerId);
    expect((await lineOf(ownersSecondBudgetId, ownerId, second, 3)).nm).toBe(
      'HP Multipurpose Paper',
    );

    // Control: the budget that recorded it still gets it too.
    const first = await scan(budgetId, ownerId);
    expect((await lineOf(budgetId, ownerId, first, 3)).nm).toBe(
      'HP Multipurpose Paper',
    );
  });

  test("a non-member cannot read this budget's label memory (D2)", async () => {
    await repo(ownerId).rememberProductNames(ownerId, budgetId, [
      {
        upc: null,
        merchant: STUB_MERCHANT,
        abbreviation: UNCODED_LABEL,
        name: 'HP Multipurpose Paper',
      },
    ]);

    const uncodedLine = [{ upc: null, name: null, rawText: UNCODED_RAW }];
    const asOutsider = await repo(outsiderId).findRememberedProductNames(
      outsiderId,
      budgetId,
      uncodedLine,
      STUB_MERCHANT,
    );
    expect([...asOutsider.byLabel]).toEqual([]);

    // Control: the owner's identical call does return it, so the emptiness is
    // the budget_access join and not a lookup that never matches.
    const asOwner = await repo(ownerId).findRememberedProductNames(
      ownerId,
      budgetId,
      uncodedLine,
      STUB_MERCHANT,
    );
    expect(asOwner.byLabel.get(UNCODED_LABEL)).toBe('HP Multipurpose Paper');
  });

  test('a receipt whose merchant did not parse resolves on codes alone (I5)', async () => {
    // No merchant means no label scope, so the label key does not exist on any
    // of the receipt's lines - never one shared namespace across every store.
    await repo(ownerId).rememberProductNames(ownerId, budgetId, [
      {
        upc: null,
        merchant: STUB_MERCHANT,
        abbreviation: UNCODED_LABEL,
        name: 'HP Multipurpose Paper',
      },
      { upc: CODED_UPC, name: 'Whole Milk (by its code)' },
    ]);

    const unnamedMerchant = await repo(ownerId).findRememberedProductNames(
      ownerId,
      budgetId,
      [
        { upc: null, name: null, rawText: UNCODED_RAW },
        { upc: CODED_UPC, name: null, rawText: CODED_RAW },
      ],
      null,
    );
    expect([...unnamedMerchant.byLabel]).toEqual([]);
    // The code key is unaffected: it needs no merchant.
    expect(unnamedMerchant.byCode.get(CODED_UPC)).toBe(
      'Whole Milk (by its code)',
    );
    expect(CODED_NAME).not.toBe('Whole Milk (by its code)');
  });
});

/**
 * The `rem` flag the line read derives (S8, widened by I.4): "this name is the
 * one THIS budget gave the product on this line, not the parser's read".
 *
 * It is DERIVED on every read rather than stored, and since I.4 it is derived by
 * resolving each stored line through the memory the way the next scan will -
 * printed code first, then this receipt's merchant plus the printed label -
 * rather than by a SQL join on the code alone. It therefore depends on real rows
 * and a real read, so the only place it can be wrong is against a real database.
 * Every leg is exercised here rather than handed back by a stub: the code key,
 * the label key, the budget column, the merchant scope, the name comparison, and
 * a line neither key names. Each negative assertion is paired with the control
 * that makes it flag, so "no badge" can never pass because the lookup simply
 * never matched.
 */
describe('name memory: the "your name" flag on the line read (S8)', () => {
  /** A completed receipt with one line that prints NO product code. */
  async function seedUncodedReceipt(
    budget: string,
    userId: string,
    name: string,
  ): Promise<string> {
    const receipt = await repo(userId).create(userId, budget, {
      pst: 'C',
      mer: 'Walmart',
      merN: 'WALMART',
      dt: '2026-08-09',
      sub: 297,
      tot: 297,
      fp: `fp-${randomUUID().slice(0, 12)}`,
      createdBy: userId,
    });
    await repo(userId).insertLineItems(userId, budget, receipt!.id, [
      { line: 1, raw: SABRA_RAW_UNCODED, nm: name, tot: 297 },
    ]);
    return receipt!.id;
  }

  test('correcting a name badges that line, and only that line', async () => {
    const receiptId = await seedParsedReceipt(budgetId, ownerId, {
      sabra: "Sweet Baby Ray's Barbecue Sauce",
      towels: 'Great Value Paper Towels',
    });

    // Nothing is remembered yet, so no line claims to carry the user's name.
    const before = await repo(ownerId).getLineItems(
      ownerId,
      budgetId,
      receiptId,
    );
    expect(before[0]).not.toHaveProperty('rem');
    expect(before[1]).not.toHaveProperty('rem');

    // The user fixes the hummus line in the editor and leaves the other alone.
    await repo(ownerId).replaceLineItems(ownerId, budgetId, receiptId, [
      {
        line: 1,
        raw: 'SBR 8OZ PN 040822346130 F 2.97 N',
        upc: SABRA,
        nm: 'Sabra Roasted Pine Nut Hummus',
        tot: 297,
      },
      {
        line: 2,
        raw: 'GV PREM 6M 194346066780 8.97 X',
        upc: PAPER_TOWELS,
        nm: 'Great Value Paper Towels',
        tot: 897,
      },
    ]);

    const after = await repo(ownerId).getLineItems(
      ownerId,
      budgetId,
      receiptId,
    );
    expect(after[0]!.nm).toBe('Sabra Roasted Pine Nut Hummus');
    expect(after[0]!.rem).toBe(true);
    // A different code on the same receipt is a different product: the line the
    // user did not touch keeps the parser's name and no badge.
    expect(after[1]!.nm).toBe('Great Value Paper Towels');
    expect(after[1]).not.toHaveProperty('rem');
  });

  test("the badge is the BUDGET's, so a read-only member sees it too", async () => {
    const receiptId = await seedParsedReceipt(budgetId, ownerId, {
      sabra: 'Sabra Roasted Pine Nut Hummus',
      towels: null,
    });
    await repo(ownerId).rememberProductNames(ownerId, budgetId, [
      { upc: SABRA, name: 'Sabra Roasted Pine Nut Hummus' },
    ]);

    // The memory belongs to the budget, not to the member who typed it (D2),
    // so the flag does not depend on who is reading.
    const [asViewer] = await repo(viewerId).getLineItems(
      viewerId,
      budgetId,
      receiptId,
    );
    expect(asViewer!.rem).toBe(true);
  });

  test('a memory recorded later re-derives a receipt already filed (I.5)', async () => {
    const receiptId = await seedParsedReceipt(budgetId, ownerId, {
      sabra: "Sweet Baby Ray's Barbecue Sauce",
      towels: null,
    });
    const stored = async () =>
      (
        await sql<Array<{ name_normalized: string | null }>>`
          SELECT name_normalized FROM receipt_line_items
          WHERE receipt_id = ${receiptId}::uuid ORDER BY line_no
        `
      )[0]!.name_normalized;
    expect(await stored()).toBe("Sweet Baby Ray's Barbecue Sauce");

    await repo(ownerId).rememberProductNames(ownerId, budgetId, [
      { upc: SABRA, name: 'Sabra Roasted Pine Nut Hummus' },
    ]);

    // The row was written before the correction, and it is not rewritten by it
    // (I6): what changes is what the user is SHOWN, on every receipt already
    // filed, which is the whole of I.5.
    const [rederived] = await repo(ownerId).getLineItems(
      ownerId,
      budgetId,
      receiptId,
    );
    expect(rederived!.nm).toBe('Sabra Roasted Pine Nut Hummus');
    expect(rederived!.rem).toBe(true);
    expect(await stored()).toBe("Sweet Baby Ray's Barbecue Sauce");

    // Control: a memory for a DIFFERENT code leaves the same row on its stored
    // name and unbadged, so the change above is this budget's memory for THIS
    // product and not a read that relabels every row it returns.
    await sql`
      DELETE FROM receipt_product_names
      WHERE owner_budget_id = ${budgetId}::uuid
         OR owner_user_id = ${ownerId}::uuid
    `;
    await repo(ownerId).rememberProductNames(ownerId, budgetId, [
      { upc: PAPER_TOWELS, name: 'Great Value Paper Towels' },
    ]);
    const [untouched] = await repo(ownerId).getLineItems(
      ownerId,
      budgetId,
      receiptId,
    );
    expect(untouched!.nm).toBe("Sweet Baby Ray's Barbecue Sauce");
    expect(untouched).not.toHaveProperty('rem');
  });

  test("another budget's memory for the same code never badges this line (D2)", async () => {
    await repo(outsiderId).rememberProductNames(outsiderId, otherBudgetId, [
      { upc: SABRA, name: 'Sabra Roasted Pine Nut Hummus' },
    ]);
    // This budget's line carries the very same name, by nothing more than two
    // households agreeing about a product.
    const receiptId = await seedParsedReceipt(budgetId, ownerId, {
      sabra: 'Sabra Roasted Pine Nut Hummus',
      towels: null,
    });

    const [theirMemory] = await repo(ownerId).getLineItems(
      ownerId,
      budgetId,
      receiptId,
    );
    expect(theirMemory).not.toHaveProperty('rem');

    // Control: this budget recording the same mapping DOES badge the same row,
    // so the absence above is the budget column in the join, not the name.
    await repo(ownerId).rememberProductNames(ownerId, budgetId, [
      { upc: SABRA, name: 'Sabra Roasted Pine Nut Hummus' },
    ]);
    const [ownMemory] = await repo(ownerId).getLineItems(
      ownerId,
      budgetId,
      receiptId,
    );
    expect(ownMemory!.rem).toBe(true);
  });

  test('a line that prints NO code is badged from the label key (I.4)', async () => {
    // The case at five of the six sampled chains. Before I.4 this row could not
    // be badged at all: the derivation joined on the printed code, and there is
    // none to join on.
    const receiptId = await seedUncodedReceipt(
      budgetId,
      ownerId,
      'Sabra Roasted Pine Nut Hummus',
    );

    // A memory under the CODE alone leaves it unbadged: this line prints no
    // code, so nothing connects the two.
    await repo(ownerId).rememberProductNames(ownerId, budgetId, [
      { upc: SABRA, name: 'Sabra Roasted Pine Nut Hummus' },
    ]);
    const byCode = await repo(ownerId).getLineItems(
      ownerId,
      budgetId,
      receiptId,
    );
    expect(byCode[0]!.upc).toBeUndefined();
    expect(byCode[0]).not.toHaveProperty('rem');

    // The SAME name recorded under this merchant plus the line's printed label
    // does badge it, so the absence above is the key and not the name.
    await repo(ownerId).rememberProductNames(ownerId, budgetId, [
      {
        upc: null,
        merchant: 'WALMART',
        abbreviation: SABRA_LABEL_UNCODED,
        name: 'Sabra Roasted Pine Nut Hummus',
      },
    ]);
    const byLabel = await repo(ownerId).getLineItems(
      ownerId,
      budgetId,
      receiptId,
    );
    expect(byLabel[0]!.nm).toBe('Sabra Roasted Pine Nut Hummus');
    expect(byLabel[0]!.rem).toBe(true);
  });
});
