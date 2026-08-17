/**
 * WHO a correction and a scan belong to, and what a later receipt gets for
 * free, proved against a real Postgres (barcode identity milestone, slice A.5;
 * requirements R2, R4, R5, decisions B1 to B5).
 *
 * Migrations 135, 136 and 137 established that the DATABASE PERMITS exactly the
 * shapes R2 needs - the person's row alone, the budget's row alone, both rows
 * for one trade item, and never one row wearing two owners. Their own tests say
 * so, and say plainly that they cannot say which of those shapes a correction
 * actually WRITES: a test that inserts its own row and reads it back over a
 * hand-written SELECT proves only that Postgres stored what the test handed it,
 * and stays green against a write path that never changed.
 *
 * So everything here drives the REAL write path and the REAL read path:
 * `rememberProductNames` and `findRememberedProductNames` on the receipt
 * repository, and `recordScan` and `findPairedProductsForReceipt` on the
 * product-record repository. Nothing below issues a query of its own except to
 * COUNT what those wrote.
 *
 * The four claims:
 *
 *   - R2, the write: a correction in a PRIVATE budget writes ONE row and it is
 *     the person's; the same correction inside a SHARED budget writes TWO, one
 *     per owner.
 *   - R2, the read: where both rows exist the person's wins, and where only the
 *     budget's exists it still answers - precedence is a preference, never a
 *     filter.
 *   - R4: scan once, then parse a second receipt from the same merchant and it
 *     resolves to the trade item with NO second scan.
 *   - R5: a foreign `pgUserId` affects 0 rows on every write. The route half of
 *     R5 - a `view` member refused with 403 - runs over real HTTP and the real
 *     middleware in `receipt-product-scan-route.test.ts`.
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
import { randomUUID } from 'crypto';
import { sql } from '../src/db/config';
import { createReceiptRepository } from '../src/repositories/receipt.repository';
import { createReceiptProductRecordRepository } from '../src/repositories/receipt-product-record.repository';
import { redisService } from '../src/services/redis';
import type { ReceiptProductRecordFacts } from '@my-eb-app/shared/schemas/budget-tracker';

const RUN_ID = randomUUID().slice(0, 8);
const FIREBASE_UID = (id: string) => `firebase_${id}`;

/**
 * Coca-Cola, and a CASE of the same drink. Both check-digit valid, which the
 * hummus fixture used across the rest of this feature is not (gtin ground
 * truth section 4), and a case is a different trade item rather than the same
 * one under another spelling (section 3).
 */
const COKE = '00049000028911';
const COKE_CASE = '10049000028918';

/** Publix prints no barcode, so the printed label is a line's whole identity. */
const PUBLIX = 'PUBLIX';
const TARGET = 'TARGET';
const BEANS_RAW = 'GW ORG LS BLK BNS 1 @ 10 FOR 10.00 1.00 F';
const BEANS_LABEL = 'GW ORG LS BLK BNS';
const VEGGIE_RAW = 'VEGGIE COMBO BRW R 7.99 T F';

let ownerId: string;
let editorId: string;
let viewerId: string;
let outsiderId: string;
/** Owner + an editor + a viewer: shared, so a correction reaches the others. */
let sharedBudgetId: string;
/** The same person alone: private, so a correction is theirs and theirs only. */
let soloBudgetId: string;
/**
 * The owner alone, plus one invitation that was DECLINED.
 *
 * `declineInvite` sets `rejected_at` and leaves the row, so the row outlives
 * the decline - and a budget nobody else can reach must still be PRIVATE here,
 * or every correction made in it writes a budget-owned row no second person
 * will ever read.
 */
let declinedBudgetId: string;
/** The outsider's own budget, so no fixture here can reach it. */
let foreignBudgetId: string;
let publishSpy: ReturnType<typeof spyOn>;

const receipts = (uid: string) =>
  createReceiptRepository({ firebaseUid: FIREBASE_UID(uid) });
const products = (uid: string) =>
  createReceiptProductRecordRepository({ firebaseUid: FIREBASE_UID(uid) });

async function makeUser(label: string): Promise<string> {
  const id = randomUUID();
  await sql`
    INSERT INTO users (id, firebase_uid, email)
    VALUES (${id}, ${FIREBASE_UID(id)},
            ${`receipt-product-scan-${label}-${RUN_ID}@example.com`})
  `;
  return id;
}

/** A completed receipt whose one uncoded line prints `raw`. */
async function seedReceipt(
  budget: string,
  userId: string,
  merchant: string,
  raw: string,
): Promise<string> {
  const receipt = await receipts(userId).create(userId, budget, {
    pst: 'C',
    mer: merchant,
    merN: merchant,
    dt: '2026-08-12',
    sub: 100,
    tot: 100,
    fp: `fp-${randomUUID().slice(0, 12)}`,
    createdBy: userId,
  });
  await receipts(userId).insertLineItems(userId, budget, receipt!.id, [
    { line: 1, raw, tot: 100 },
  ]);
  return receipt!.id;
}

/** Every name-memory row either owner holds, as owner plus name. */
async function nameRowsFor(
  budget: string,
  userId: string,
): Promise<Array<{ own: 'user' | 'budget'; name: string }>> {
  const rows = await sql<Array<{ owner_user_id: string | null; name: string }>>`
    SELECT owner_user_id, name FROM receipt_product_names
    WHERE owner_user_id = ${userId}::uuid OR owner_budget_id = ${budget}::uuid
    ORDER BY owner_user_id NULLS LAST, name
  `;
  return rows.map((row) => ({
    own: row.owner_user_id !== null ? ('user' as const) : ('budget' as const),
    name: row.name,
  }));
}

/** Every product record either owner holds for this GTIN, as owner plus name. */
async function recordRowsFor(
  budget: string,
  userId: string,
): Promise<Array<{ own: 'user' | 'budget'; gtin: string }>> {
  const rows = await sql<Array<{ owner_user_id: string | null; gtin: string }>>`
    SELECT owner_user_id, gtin FROM receipt_product_records
    WHERE owner_user_id = ${userId}::uuid OR owner_budget_id = ${budget}::uuid
    ORDER BY owner_user_id NULLS LAST, gtin
  `;
  return rows.map((row) => ({
    own: row.owner_user_id !== null ? ('user' as const) : ('budget' as const),
    gtin: row.gtin,
  }));
}

/** Every pairing either owner holds, as owner plus the label it resolves. */
async function pairingRowsFor(
  budget: string,
  userId: string,
): Promise<Array<{ own: 'user' | 'budget'; abbreviation: string }>> {
  const rows = await sql<
    Array<{ owner_user_id: string | null; abbreviation: string }>
  >`
    SELECT owner_user_id, abbreviation FROM receipt_product_pairings
    WHERE owner_user_id = ${userId}::uuid OR owner_budget_id = ${budget}::uuid
    ORDER BY owner_user_id NULLS LAST, abbreviation
  `;
  return rows.map((row) => ({
    own: row.owner_user_id !== null ? ('user' as const) : ('budget' as const),
    abbreviation: row.abbreviation,
  }));
}

/** A decode with a name on it: what the first scan of a new product sends. */
const COKE_SCAN: ReceiptProductRecordFacts = {
  gtin: COKE,
  gtinSrc: 'decoder_verified',
  nm: 'Coca-Cola Classic',
  nmSrc: 'camera_read',
  sizeQuantity: 12,
  sizeUnit: 'floz',
  packCount: 12,
  sizeSrc: 'camera_read',
};

beforeAll(async () => {
  ownerId = await makeUser('owner');
  editorId = await makeUser('editor');
  viewerId = await makeUser('viewer');
  outsiderId = await makeUser('outsider');
  sharedBudgetId = randomUUID();
  soloBudgetId = randomUUID();
  declinedBudgetId = randomUUID();
  foreignBudgetId = randomUUID();
  await sql`
    INSERT INTO budgets (id, name, currency) VALUES
      (${sharedBudgetId}, 'Household', 'USD'),
      (${soloBudgetId}, 'Just me', 'USD'),
      (${declinedBudgetId}, 'Just me, after a decline', 'USD'),
      (${foreignBudgetId}, 'Somebody else', 'USD')
  `;
  const email = (id: string) =>
    `receipt-product-scan-${id.slice(0, 8)}-${RUN_ID}@example.com`;
  await sql`
    INSERT INTO budget_access
      (budget_id, shared_with_user_id, shared_with_email, permission, accepted_at)
    VALUES
      (${sharedBudgetId}, ${ownerId}, ${email(ownerId)}, 'owner', NOW()),
      (${sharedBudgetId}, ${editorId}, ${email(editorId)}, 'edit', NOW()),
      (${sharedBudgetId}, ${viewerId}, ${email(viewerId)}, 'view', NOW()),
      (${soloBudgetId}, ${ownerId}, ${email(ownerId)}, 'owner', NOW()),
      (${declinedBudgetId}, ${ownerId}, ${email(ownerId)}, 'owner', NOW()),
      (${foreignBudgetId}, ${outsiderId}, ${email(outsiderId)}, 'owner', NOW())
  `;
  // The declined invitation itself, exactly as `declineInvite` leaves it:
  // never accepted, rejected, and still on the table.
  await sql`
    INSERT INTO budget_access
      (budget_id, shared_with_user_id, shared_with_email, permission,
       accepted_at, rejected_at)
    VALUES
      (${declinedBudgetId}, ${editorId}, ${email(editorId)}, 'edit',
       NULL, NOW())
  `;
});

afterAll(async () => {
  await sql`
    DELETE FROM budgets
    WHERE id IN (${sharedBudgetId}, ${soloBudgetId}, ${declinedBudgetId},
                 ${foreignBudgetId})
  `;
  await sql`
    DELETE FROM users
    WHERE id IN (${ownerId}, ${editorId}, ${viewerId}, ${outsiderId})
  `;
});

beforeEach(async () => {
  publishSpy = spyOn(redisService, 'publish').mockImplementation(
    () => Promise.resolve() as Promise<never>,
  );
  const budgets = [
    sharedBudgetId,
    soloBudgetId,
    declinedBudgetId,
    foreignBudgetId,
  ];
  const users = [ownerId, editorId, viewerId, outsiderId];
  // Pairings first: they point at the records (migration 137's foreign key).
  await sql`
    DELETE FROM receipt_product_pairings
    WHERE owner_budget_id = ANY(${budgets}::uuid[])
       OR owner_user_id = ANY(${users}::uuid[])
  `;
  await sql`
    DELETE FROM receipt_product_records
    WHERE owner_budget_id = ANY(${budgets}::uuid[])
       OR owner_user_id = ANY(${users}::uuid[])
  `;
  await sql`
    DELETE FROM receipt_product_names
    WHERE owner_budget_id = ANY(${budgets}::uuid[])
       OR owner_user_id = ANY(${users}::uuid[])
  `;
  await sql`DELETE FROM receipts WHERE budget_id = ANY(${budgets}::uuid[])`;
});
afterEach(() => {
  publishSpy.mockRestore();
});

describe('R2: what a correction WRITES, against the real write path', () => {
  test('a correction in a PRIVATE budget writes ONE row, and it is the person’s', async () => {
    // B4: the person reads their own row in every budget they open, so a
    // budget-owned row here would say nothing the person's row does not
    // already say - and it would make this count two.
    await receipts(ownerId).rememberProductNames(ownerId, soloBudgetId, [
      { upc: null, merchant: PUBLIX, abbreviation: BEANS_LABEL, name: 'Beans' },
    ]);

    expect(await nameRowsFor(soloBudgetId, ownerId)).toEqual([
      { own: 'user', name: 'Beans' },
    ]);
  });

  test('the same correction inside a SHARED budget writes TWO, one per owner', async () => {
    // B5: the budget's row is what the other members' next scan gets. Two
    // rows, one per owner, never one row wearing both - which is also what
    // lets the person keep their own name after they leave the household.
    await receipts(ownerId).rememberProductNames(ownerId, sharedBudgetId, [
      { upc: null, merchant: PUBLIX, abbreviation: BEANS_LABEL, name: 'Beans' },
    ]);

    expect(await nameRowsFor(sharedBudgetId, ownerId)).toEqual([
      { own: 'user', name: 'Beans' },
      { own: 'budget', name: 'Beans' },
    ]);
  });

  test('a DECLINED invitation leaves the budget private (R2)', async () => {
    // The row a decline leaves behind is not a share: nobody else can reach
    // this budget, so a budget-owned row here would be a correction written for
    // a reader who does not exist - and it would make R2's count two.
    await receipts(ownerId).rememberProductNames(ownerId, declinedBudgetId, [
      { upc: null, merchant: PUBLIX, abbreviation: BEANS_LABEL, name: 'Beans' },
    ]);

    expect(await nameRowsFor(declinedBudgetId, ownerId)).toEqual([
      { own: 'user', name: 'Beans' },
    ]);
  });

  test('a correction in a private budget reaches no budget but the person', async () => {
    // The other half of B5's guarantee: nothing corrected privately can turn
    // up in a household. The private correction leaves the shared budget's own
    // row absent, so the editor - who reads the budget's row - never sees it.
    await receipts(ownerId).rememberProductNames(ownerId, soloBudgetId, [
      { upc: null, merchant: PUBLIX, abbreviation: BEANS_LABEL, name: 'Mine' },
    ]);

    const forEditor = await receipts(editorId).findRememberedProductNames(
      editorId,
      sharedBudgetId,
      [{ upc: null, name: null, rawText: BEANS_RAW }],
      PUBLIX,
    );
    expect(forEditor.byLabel.size).toBe(0);
  });
});

describe('R2: what a LOOKUP returns when both rows exist', () => {
  test('the person’s row wins over the budget’s', async () => {
    // The household named it one way; this person then named it another. They
    // corrected it, so they see their own name - and the household keeps its.
    await receipts(editorId).rememberProductNames(editorId, sharedBudgetId, [
      {
        upc: null,
        merchant: PUBLIX,
        abbreviation: BEANS_LABEL,
        name: "The household's name",
      },
    ]);
    await receipts(ownerId).rememberProductNames(ownerId, sharedBudgetId, [
      {
        upc: null,
        merchant: PUBLIX,
        abbreviation: BEANS_LABEL,
        name: 'My own name',
      },
    ]);

    const mine = await receipts(ownerId).findRememberedProductNames(
      ownerId,
      sharedBudgetId,
      [{ upc: null, name: null, rawText: BEANS_RAW }],
      PUBLIX,
    );
    expect(mine.byLabel.get(BEANS_LABEL)).toBe('My own name');
  });

  test('a member with no row of their own still reads the budget’s', async () => {
    // Falsifies the test above: precedence is a preference, never a filter. If
    // the read had been narrowed to the person's rows, this would come back
    // empty and the household memory would have silently stopped working.
    await receipts(ownerId).rememberProductNames(ownerId, sharedBudgetId, [
      {
        upc: null,
        merchant: PUBLIX,
        abbreviation: BEANS_LABEL,
        name: "The household's name",
      },
    ]);

    const forViewer = await receipts(viewerId).findRememberedProductNames(
      viewerId,
      sharedBudgetId,
      [{ upc: null, name: null, rawText: BEANS_RAW }],
      PUBLIX,
    );
    expect(forViewer.byLabel.get(BEANS_LABEL)).toBe("The household's name");
  });

  test('a correction follows the PERSON into another budget (B4)', async () => {
    // The reversal itself. Before migration 135 this person had to re-correct
    // the same product in every budget they opened.
    await receipts(ownerId).rememberProductNames(ownerId, soloBudgetId, [
      {
        upc: null,
        merchant: PUBLIX,
        abbreviation: BEANS_LABEL,
        name: 'Greenwise Organic Black Beans',
      },
    ]);

    const inTheOther = await receipts(ownerId).findRememberedProductNames(
      ownerId,
      sharedBudgetId,
      [{ upc: null, name: null, rawText: BEANS_RAW }],
      PUBLIX,
    );
    expect(inTheOther.byLabel.get(BEANS_LABEL)).toBe(
      'Greenwise Organic Black Beans',
    );
  });

  test('nobody reads another person’s row', async () => {
    // The guarantee the reversal rests on. The outsider's own correction, in
    // their own budget, is invisible here however the label matches.
    await receipts(outsiderId).rememberProductNames(
      outsiderId,
      foreignBudgetId,
      [
        {
          upc: null,
          merchant: PUBLIX,
          abbreviation: BEANS_LABEL,
          name: "Somebody else's name",
        },
      ],
    );

    const forOwner = await receipts(ownerId).findRememberedProductNames(
      ownerId,
      sharedBudgetId,
      [{ upc: null, name: null, rawText: BEANS_RAW }],
      PUBLIX,
    );
    expect(forOwner.byLabel.size).toBe(0);
  });
});

describe('R5: a foreign pgUserId affects 0 rows', () => {
  test('a non-member records no name in a budget they cannot reach', async () => {
    await receipts(outsiderId).rememberProductNames(
      outsiderId,
      sharedBudgetId,
      [
        {
          upc: null,
          merchant: PUBLIX,
          abbreviation: BEANS_LABEL,
          name: 'Not theirs to name',
        },
      ],
    );

    // Not the budget's row, and not their own either: the authority to record
    // a correction is edit access on the budget it was made in, so the atomic
    // EXISTS refuses BOTH statements rather than only the budget one.
    expect(await nameRowsFor(sharedBudgetId, outsiderId)).toEqual([]);
  });

  test('a read-only member records no name', async () => {
    await receipts(viewerId).rememberProductNames(viewerId, sharedBudgetId, [
      {
        upc: null,
        merchant: PUBLIX,
        abbreviation: BEANS_LABEL,
        name: 'A viewer cannot write',
      },
    ]);

    expect(await nameRowsFor(sharedBudgetId, viewerId)).toEqual([]);
  });

  test('a non-member records no product and no pairing', async () => {
    const receiptId = await seedReceipt(
      sharedBudgetId,
      ownerId,
      PUBLIX,
      BEANS_RAW,
    );

    expect(
      await products(outsiderId).recordScan(
        outsiderId,
        sharedBudgetId,
        { receiptId, lineNo: 1 },
        COKE_SCAN,
      ),
    ).toBeNull();
    expect(await recordRowsFor(sharedBudgetId, outsiderId)).toEqual([]);
    expect(await pairingRowsFor(sharedBudgetId, outsiderId)).toEqual([]);
  });

  test('a read-only member records no product and no pairing', async () => {
    const receiptId = await seedReceipt(
      sharedBudgetId,
      ownerId,
      PUBLIX,
      BEANS_RAW,
    );

    expect(
      await products(viewerId).recordScan(
        viewerId,
        sharedBudgetId,
        { receiptId, lineNo: 1 },
        COKE_SCAN,
      ),
    ).toBeNull();
    expect(await recordRowsFor(sharedBudgetId, viewerId)).toEqual([]);
    expect(await pairingRowsFor(sharedBudgetId, viewerId)).toEqual([]);
  });
});

describe('the line a scan is recorded on (photo-first capture B.2)', () => {
  test('an editor reads the printed text, the code and the merchant; a foreign pgUserId reads nothing', async () => {
    const receiptId = await seedReceipt(
      sharedBudgetId,
      ownerId,
      PUBLIX,
      BEANS_RAW,
    );
    // The capture write asks this FIRST, before any byte moves, so a viewer,
    // an outsider and a line that does not exist all stop it there.
    expect(
      await products(editorId).findScannedLine(editorId, sharedBudgetId, {
        receiptId,
        lineNo: 1,
      }),
    ).toEqual({ rawText: BEANS_RAW, upc: null, merchant: PUBLIX });
    expect(
      await products(viewerId).findScannedLine(viewerId, sharedBudgetId, {
        receiptId,
        lineNo: 1,
      }),
    ).toBeNull();
    expect(
      await products(outsiderId).findScannedLine(outsiderId, sharedBudgetId, {
        receiptId,
        lineNo: 1,
      }),
    ).toBeNull();
    expect(
      await products(ownerId).findScannedLine(ownerId, sharedBudgetId, {
        receiptId,
        lineNo: 2,
      }),
    ).toBeNull();
  });
});

describe('R2: what a SCAN writes', () => {
  test('a scan in a private budget writes ONE record and ONE pairing', async () => {
    const receiptId = await seedReceipt(
      soloBudgetId,
      ownerId,
      PUBLIX,
      BEANS_RAW,
    );

    const record = await products(ownerId).recordScan(
      ownerId,
      soloBudgetId,
      { receiptId, lineNo: 1 },
      COKE_SCAN,
    );

    expect(record?.own).toBe('user');
    expect(record?.gtin).toBe(COKE);
    expect(record?.nm).toBe('Coca-Cola Classic');
    // The size is three typed columns, and `numeric` comes back a number here
    // rather than the string postgres.js hands the repository.
    expect(record?.sizeQuantity).toBe(12);
    expect(record?.sizeUnit).toBe('floz');
    expect(record?.packCount).toBe(12);
    expect(await recordRowsFor(soloBudgetId, ownerId)).toEqual([
      { own: 'user', gtin: COKE },
    ]);
    expect(await pairingRowsFor(soloBudgetId, ownerId)).toEqual([
      { own: 'user', abbreviation: BEANS_LABEL },
    ]);
  });

  test('the same scan in a SHARED budget writes TWO of each', async () => {
    const receiptId = await seedReceipt(
      sharedBudgetId,
      ownerId,
      PUBLIX,
      BEANS_RAW,
    );

    await products(ownerId).recordScan(
      ownerId,
      sharedBudgetId,
      { receiptId, lineNo: 1 },
      COKE_SCAN,
    );

    expect(await recordRowsFor(sharedBudgetId, ownerId)).toEqual([
      { own: 'user', gtin: COKE },
      { own: 'budget', gtin: COKE },
    ]);
    expect(await pairingRowsFor(sharedBudgetId, ownerId)).toEqual([
      { own: 'user', abbreviation: BEANS_LABEL },
      { own: 'budget', abbreviation: BEANS_LABEL },
    ]);
  });

  test('a scan in a budget whose invitation was DECLINED writes ONE of each', async () => {
    // The same rule on the other writer. Both tables answer "is this budget
    // shared" through one predicate, so a declined invitation that counted as a
    // share would double every scan here as well.
    const receiptId = await seedReceipt(
      declinedBudgetId,
      ownerId,
      PUBLIX,
      BEANS_RAW,
    );

    await products(ownerId).recordScan(
      ownerId,
      declinedBudgetId,
      { receiptId, lineNo: 1 },
      COKE_SCAN,
    );

    expect(await recordRowsFor(declinedBudgetId, ownerId)).toEqual([
      { own: 'user', gtin: COKE },
    ]);
    expect(await pairingRowsFor(declinedBudgetId, ownerId)).toEqual([
      { own: 'user', abbreviation: BEANS_LABEL },
    ]);
  });

  test('a rescan of a known product keeps the facts it does not carry (R11)', async () => {
    const receiptId = await seedReceipt(
      soloBudgetId,
      ownerId,
      PUBLIX,
      BEANS_RAW,
    );
    await products(ownerId).recordScan(
      ownerId,
      soloBudgetId,
      { receiptId, lineNo: 1 },
      COKE_SCAN,
    );

    // A product already visible to the scanner is decode-only: no flip, no
    // second capture, and nothing the first scan established may be lost.
    const rescanned = await products(ownerId).recordScan(
      ownerId,
      soloBudgetId,
      { receiptId, lineNo: 1 },
      { gtin: COKE, gtinSrc: 'decoder_verified' },
    );

    expect(rescanned?.nm).toBe('Coca-Cola Classic');
    expect(rescanned?.sizeQuantity).toBe(12);
    // And it is the SAME record, not a second one for the same trade item.
    expect(await recordRowsFor(soloBudgetId, ownerId)).toHaveLength(1);
  });

  test('a receipt RESTORED with an un-normalized merchant still pairs', async () => {
    // `receipts.merchant_normalized` carries no CHECK and a backup restore
    // writes `merN` from the file verbatim, so a restored receipt can hold a
    // spelling the pairing table's CHECK refuses. The pairing INSERT runs
    // inside `recordScan`'s transaction, so before the key was normalized this
    // took the WHOLE scan down - product record included - on a receipt that
    // looks perfectly ordinary.
    const receiptId = await seedReceipt(
      soloBudgetId,
      ownerId,
      'publix  super markets ',
      BEANS_RAW,
    );

    const record = await products(ownerId).recordScan(
      ownerId,
      soloBudgetId,
      { receiptId, lineNo: 1 },
      COKE_SCAN,
    );
    expect(record?.gtin).toBe(COKE);

    const stored = await sql<Array<{ merchant_normalized: string }>>`
      SELECT merchant_normalized FROM receipt_product_pairings
      WHERE owner_user_id = ${ownerId}::uuid
    `;
    expect(stored.map((row) => row.merchant_normalized)).toEqual([
      'PUBLIX SUPER MARKETS',
    ]);

    // And the key being canonical is what lets a normally parsed receipt from
    // the same store resolve against a pairing the restored one recorded.
    const parsed = await seedReceipt(
      soloBudgetId,
      ownerId,
      'PUBLIX SUPER MARKETS',
      BEANS_RAW,
    );
    const resolved = await products(ownerId).findPairedProductsForReceipt(
      ownerId,
      soloBudgetId,
      parsed,
    );
    expect(resolved.get(1)?.gtin).toBe(COKE);
  });

  test('a later scan on the same label REPLACES the pairing', async () => {
    // A label resolves to one trade item per owner: the register prints one
    // product under one shorthand, and two answers would resolve the next
    // receipt arbitrarily.
    const receiptId = await seedReceipt(
      soloBudgetId,
      ownerId,
      PUBLIX,
      BEANS_RAW,
    );
    await products(ownerId).recordScan(
      ownerId,
      soloBudgetId,
      { receiptId, lineNo: 1 },
      COKE_SCAN,
    );
    await products(ownerId).recordScan(
      ownerId,
      soloBudgetId,
      { receiptId, lineNo: 1 },
      { gtin: COKE_CASE, gtinSrc: 'decoder_verified' },
    );

    const pairings = await sql<Array<{ gtin: string }>>`
      SELECT gtin FROM receipt_product_pairings
      WHERE owner_user_id = ${ownerId}::uuid
    `;
    expect(pairings.map((row) => row.gtin)).toEqual([COKE_CASE]);
  });
});

describe('R4: a later receipt resolves with NO second scan', () => {
  test('a second receipt from the same merchant resolves the line', async () => {
    const first = await seedReceipt(soloBudgetId, ownerId, PUBLIX, BEANS_RAW);
    await products(ownerId).recordScan(
      ownerId,
      soloBudgetId,
      { receiptId: first, lineNo: 1 },
      COKE_SCAN,
    );

    // A DIFFERENT receipt, filed later, never scanned. Publix prints no
    // barcode, so the only thing connecting it to the trade item is the
    // pairing the first scan recorded (B3).
    const second = await seedReceipt(soloBudgetId, ownerId, PUBLIX, BEANS_RAW);
    const before = await pairingRowsFor(soloBudgetId, ownerId);

    const resolved = await products(ownerId).findPairedProductsForReceipt(
      ownerId,
      soloBudgetId,
      second,
    );

    const line = resolved.get(1);
    expect(line?.gtin).toBe(COKE);
    expect(line?.nm).toBe('Coca-Cola Classic');
    expect(line?.sizeQuantity).toBe(12);
    expect(line?.sizeUnit).toBe('floz');
    // "With no second scan" as a fact rather than a claim: resolving wrote
    // nothing, so the only scan in this test is the one on the first receipt.
    expect(await pairingRowsFor(soloBudgetId, ownerId)).toEqual(before);
  });

  test('a pairing from ANOTHER merchant never resolves this line (I7)', async () => {
    const atPublix = await seedReceipt(
      soloBudgetId,
      ownerId,
      PUBLIX,
      BEANS_RAW,
    );
    await products(ownerId).recordScan(
      ownerId,
      soloBudgetId,
      { receiptId: atPublix, lineNo: 1 },
      COKE_SCAN,
    );

    // The same printed shorthand at a different register means whatever that
    // register decided it means. D-075 closed cross-merchant matching as
    // impossible, not deferred.
    const atTarget = await seedReceipt(
      soloBudgetId,
      ownerId,
      TARGET,
      BEANS_RAW,
    );
    const resolved = await products(ownerId).findPairedProductsForReceipt(
      ownerId,
      soloBudgetId,
      atTarget,
    );
    expect(resolved.size).toBe(0);
  });

  test('a line the receipt never paired stays unresolved', async () => {
    // What tells a caller which lines are still worth scanning.
    const first = await seedReceipt(soloBudgetId, ownerId, PUBLIX, BEANS_RAW);
    await products(ownerId).recordScan(
      ownerId,
      soloBudgetId,
      { receiptId: first, lineNo: 1 },
      COKE_SCAN,
    );

    const other = await seedReceipt(soloBudgetId, ownerId, PUBLIX, VEGGIE_RAW);
    const resolved = await products(ownerId).findPairedProductsForReceipt(
      ownerId,
      soloBudgetId,
      other,
    );
    expect(resolved.size).toBe(0);
  });

  test('another member of the shared budget resolves it too (B5)', async () => {
    const scanned = await seedReceipt(
      sharedBudgetId,
      ownerId,
      PUBLIX,
      BEANS_RAW,
    );
    await products(ownerId).recordScan(
      ownerId,
      sharedBudgetId,
      { receiptId: scanned, lineNo: 1 },
      COKE_SCAN,
    );

    // The editor never scanned anything. They read the BUDGET's record, which
    // is why the scan wrote one.
    const theirs = await seedReceipt(
      sharedBudgetId,
      editorId,
      PUBLIX,
      BEANS_RAW,
    );
    const resolved = await products(editorId).findPairedProductsForReceipt(
      editorId,
      sharedBudgetId,
      theirs,
    );
    expect(resolved.get(1)?.own).toBe('budget');
    expect(resolved.get(1)?.gtin).toBe(COKE);
  });

  test('the person’s own record wins over the budget’s (R2, read side)', async () => {
    const scanned = await seedReceipt(
      sharedBudgetId,
      ownerId,
      PUBLIX,
      BEANS_RAW,
    );
    // The household's pairing says the label is a case of Coke; this person
    // then scanned the single can on their own receipt, so their own pairing
    // and record are what they see.
    await products(editorId).recordScan(
      editorId,
      sharedBudgetId,
      { receiptId: scanned, lineNo: 1 },
      { gtin: COKE_CASE, gtinSrc: 'decoder_verified' },
    );
    await products(ownerId).recordScan(
      ownerId,
      sharedBudgetId,
      { receiptId: scanned, lineNo: 1 },
      COKE_SCAN,
    );

    const resolved = await products(ownerId).findPairedProductsForReceipt(
      ownerId,
      sharedBudgetId,
      scanned,
    );
    expect(resolved.get(1)?.own).toBe('user');
    expect(resolved.get(1)?.gtin).toBe(COKE);
  });

  test('a non-member resolves nothing at all', async () => {
    const scanned = await seedReceipt(
      sharedBudgetId,
      ownerId,
      PUBLIX,
      BEANS_RAW,
    );
    await products(ownerId).recordScan(
      ownerId,
      sharedBudgetId,
      { receiptId: scanned, lineNo: 1 },
      COKE_SCAN,
    );

    const resolved = await products(outsiderId).findPairedProductsForReceipt(
      outsiderId,
      sharedBudgetId,
      scanned,
    );
    expect(resolved.size).toBe(0);
  });
});
