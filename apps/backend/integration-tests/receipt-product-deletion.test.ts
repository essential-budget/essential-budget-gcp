/**
 * What an account deletion takes and what it leaves behind, proved against a
 * real Postgres (barcode identity milestone, slice C.3; requirement R15,
 * decision B13).
 *
 * B13 gives the two halves of a person's product knowledge opposite answers,
 * and R15's acceptance evidence is a test of the DELETION CASCADE, not of a
 * function that could be called from somewhere the cascade never reaches. So
 * the act in every test below is the real `UserRepository.delete` - the same
 * call `runAccountDeletion` makes as its `deleteUserData` step - against rows
 * written by the real scan path, and the assertions are made by reading the
 * tables back.
 *
 * The four claims, which fail separately:
 *
 *   - R15, the photographs: every object under this person's product prefix is
 *     queued in `pending_storage_deletions`, the outbox every other Storage
 *     delete path uses. Both the full-size object and its thumbnail, and the
 *     expected paths are derived by calling `productPhotoPaths` - the same
 *     function that WROTE them (slice C.2) - so the `_thumb` convention the
 *     migration restates in SQL cannot drift from the TypeScript silently.
 *   - R15, the facts: the record row survives with `owner_user_id` cleared and
 *     its name, size and pairing intact. Retained, and attributable to nobody.
 *   - The household is not collateral damage: a shared budget's own record
 *     keeps its facts. It loses only the photograph, because that object is
 *     the deleted person's and the row pointed at it rather than at a copy
 *     (B6), and a retained row must not name an object that is being deleted.
 *   - Dissociated means UNREADABLE, not merely unattributed: no surviving user
 *     can read a retained row through the repository's own reads.
 *
 * DB-direct (real Postgres, no HTTP/emulator), matching the other receipt-*
 * integration tests:
 *
 *   DATABASE_URL=postgresql://j@localhost:5432/my_eb_app_dev \
 *     bun test --preload ./test-preload.ts \
 *     integration-tests/receipt-product-deletion.test.ts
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
import { createUserRepository } from '../src/repositories/user.repository';
import { productPhotoPaths } from '../src/services/receipt-image.service';
import { redisService } from '../src/services/redis';
import type { ReceiptProductRecordFacts } from '@my-eb-app/shared/schemas/budget-tracker';

const RUN_ID = randomUUID().slice(0, 8);
const FIREBASE_UID = (id: string) => `firebase_${id}`;

/** Coca-Cola, whose check digit holds. */
const COKE = '00049000028911';
/** A second trade item, whose check digit also holds. */
const DIET = '00049000028928';
const PUBLIX = 'PUBLIX';
const COKE_RAW = 'COKE CLASSIC 12PK 7.49 T F';
const DIET_RAW = 'DIET COKE 12PK 4.29 T F';

/** The person who deletes their account. */
let shopperId: string;
/** Another owner of the shared budget, so that budget SURVIVES the deletion. */
let housemateId: string;
/** Nobody's household: proves the deletion is scoped to one person. */
let outsiderId: string;
/** Two owners, so it outlives the shopper. */
let householdBudgetId: string;
/** The shopper alone, so it is deleted WITH them (the existing cascade). */
let shopperOnlyBudgetId: string;
let outsiderBudgetId: string;
let publishSpy: ReturnType<typeof spyOn>;

const receipts = (uid: string) =>
  createReceiptRepository({ firebaseUid: FIREBASE_UID(uid) });
const products = (uid: string) =>
  createReceiptProductRecordRepository({ firebaseUid: FIREBASE_UID(uid) });
const users = (uid: string) =>
  createUserRepository({ firebaseUid: FIREBASE_UID(uid) });

/**
 * Every user this run created, in creation order. Deleting one of them is the
 * ACT under test, and the act leaves rows behind on purpose, so teardown cannot
 * be written against whichever ids the last test happened to hold.
 */
const createdUserIds: string[] = [];

async function makeUser(label: string): Promise<string> {
  const id = randomUUID();
  await sql`
    INSERT INTO users (id, firebase_uid, email)
    VALUES (${id}, ${FIREBASE_UID(id)}, ${`rpd-${label}-${RUN_ID}@example.com`})
  `;
  createdUserIds.push(id);
  return id;
}

async function makeBudget(name: string): Promise<string> {
  const id = randomUUID();
  await sql`INSERT INTO budgets (id, name, currency) VALUES (${id}, ${name}, 'USD')`;
  return id;
}

async function grant(
  budgetId: string,
  userId: string,
  permission: 'owner' | 'edit' = 'owner',
): Promise<void> {
  await sql`
    INSERT INTO budget_access (budget_id, shared_with_user_id, shared_with_email, permission, accepted_at)
    VALUES (${budgetId}, ${userId}, ${`rpd-${userId}@example.com`}, ${permission}, NOW())
  `;
}

/** A completed receipt whose one line prints `raw`: one shopping trip. */
async function seedReceipt(
  budget: string,
  userId: string,
  raw: string,
): Promise<string> {
  const receipt = await receipts(userId).create(userId, budget, {
    pst: 'C',
    mer: PUBLIX,
    merN: PUBLIX,
    dt: '2026-08-12',
    sub: 749,
    tot: 749,
    fp: `fp-${randomUUID().slice(0, 12)}`,
    createdBy: userId,
  });
  await receipts(userId).insertLineItems(userId, budget, receipt!.id, [
    { line: 1, raw, tot: 749 },
  ]);
  return receipt!.id;
}

/**
 * One scan, through the real write path, carrying the photo path the C.2
 * storage layer would have derived for this person and this trade item.
 *
 * The BYTES are deliberately absent: nothing in a deletion reads them, and
 * writing real objects would test the storage driver rather than the cascade.
 * The PATH is the real one, from the real derivation, because that is the value
 * the deletion has to find.
 */
async function scan(
  uid: string,
  budget: string,
  gtin: string,
  raw: string,
  name: string,
): Promise<void> {
  const receiptId = await seedReceipt(budget, uid, raw);
  const facts: ReceiptProductRecordFacts = {
    gtin,
    gtinSrc: 'decoder_verified',
    nm: name,
    nmSrc: 'camera_read',
    sizeQuantity: 12,
    sizeUnit: 'floz',
    sizeSrc: 'camera_read',
    photo: productPhotoPaths(uid, gtin).imagePath,
    photoSrc: 'camera_read',
  };
  await products(uid).recordScan(uid, budget, { receiptId, lineNo: 1 }, facts);
}

interface RecordRow {
  owner_user_id: string | null;
  owner_budget_id: string | null;
  gtin: string;
  name: string | null;
  size_quantity: string | null;
  size_unit: string | null;
  photo_object_path: string | null;
  photo_provenance: string | null;
  dissociated_at: Date | null;
}

/** Every product record naming this trade item, whoever owns it. */
async function recordsFor(gtin: string): Promise<RecordRow[]> {
  return sql<RecordRow[]>`
    SELECT owner_user_id, owner_budget_id, gtin, name, size_quantity,
           size_unit, photo_object_path, photo_provenance, dissociated_at
    FROM receipt_product_records
    WHERE gtin = ${gtin}
      AND (owner_user_id = ANY(${[shopperId, housemateId, outsiderId]}::uuid[])
        OR owner_budget_id = ANY(${[householdBudgetId, shopperOnlyBudgetId, outsiderBudgetId]}::uuid[])
        OR (owner_user_id IS NULL AND owner_budget_id IS NULL))
    ORDER BY owner_budget_id NULLS FIRST
  `;
}

/**
 * Every object path this run queued for deletion from Storage, sorted in
 * JavaScript. Postgres would sort `_thumb.jpg` and `.jpg` the other way round
 * under its collation, and a test that disagrees with its own expectation about
 * punctuation order is a test about collation rather than about deletion.
 */
async function queuedPaths(): Promise<string[]> {
  const rows = await sql<{ object_path: string }[]>`
    SELECT object_path FROM pending_storage_deletions
    WHERE object_path LIKE ANY(${[shopperId, housemateId, outsiderId].map(
      (id) => `products/${id}/%`,
    )})
  `;
  return rows.map((r) => r.object_path).sort();
}

beforeAll(async () => {
  outsiderId = await makeUser('outsider');
  outsiderBudgetId = await makeBudget('RPD Outsider');
  await grant(outsiderBudgetId, outsiderId);
});

afterAll(async () => {
  // The users go FIRST. Deleting the outsider runs the very cascade this file
  // tests, which queues their photo paths and dissociates their rows, so a
  // teardown that swept before deleting them would leave exactly the residue it
  // was written to remove.
  await sql`DELETE FROM budgets WHERE id = ${outsiderBudgetId}`;
  await sql`DELETE FROM users WHERE id = ANY(${createdUserIds}::uuid[])`;
  await sql`
    DELETE FROM pending_storage_deletions
    WHERE object_path LIKE ANY(${createdUserIds.map(
      (id) => `products/${id}/%`,
    )})
  `;
  // Dissociated rows outlive their owner by design, so nothing else removes
  // them: this run's are identified by the trade items it wrote.
  await sql`
    DELETE FROM receipt_product_pairings
    WHERE owner_user_id IS NULL AND owner_budget_id IS NULL
      AND gtin = ANY(${[COKE, DIET]})
  `;
  await sql`
    DELETE FROM receipt_product_records
    WHERE owner_user_id IS NULL AND owner_budget_id IS NULL
      AND gtin = ANY(${[COKE, DIET]})
  `;
});

beforeEach(async () => {
  publishSpy = spyOn(redisService, 'publish').mockImplementation(
    () => Promise.resolve() as Promise<never>,
  );

  shopperId = await makeUser('shopper');
  housemateId = await makeUser('housemate');
  householdBudgetId = await makeBudget('RPD Household');
  shopperOnlyBudgetId = await makeBudget('RPD Shopper Only');
  await grant(householdBudgetId, shopperId);
  await grant(householdBudgetId, housemateId);
  await grant(shopperOnlyBudgetId, shopperId);

  // The scan the whole slice is about: made INSIDE the shared budget, so it
  // writes the person's row AND the household's, both naming the SAME object.
  await scan(shopperId, householdBudgetId, COKE, COKE_RAW, 'Coca-Cola Classic');
  // A second trade item, in a budget only the shopper owns, so the budget half
  // is gone by the time anything looks - the photo still has to be queued.
  await scan(shopperId, shopperOnlyBudgetId, DIET, DIET_RAW, 'Diet Coca-Cola');
  // Somebody else's identical trade item, to scope everything below.
  await scan(outsiderId, outsiderBudgetId, COKE, COKE_RAW, 'Coca-Cola Classic');
});

afterEach(async () => {
  publishSpy.mockRestore();
  await sql`
    DELETE FROM budgets
    WHERE id = ANY(${[householdBudgetId, shopperOnlyBudgetId]}::uuid[])
  `;
  await sql`
    DELETE FROM users WHERE id = ANY(${[shopperId, housemateId]}::uuid[])
  `;
  await sql`
    DELETE FROM receipt_product_pairings
    WHERE owner_user_id IS NULL AND owner_budget_id IS NULL
      AND gtin = ANY(${[COKE, DIET]})
  `;
  await sql`
    DELETE FROM receipt_product_records
    WHERE owner_user_id IS NULL AND owner_budget_id IS NULL
      AND gtin = ANY(${[COKE, DIET]})
  `;
  await sql`
    DELETE FROM pending_storage_deletions
    WHERE object_path LIKE ANY(${[shopperId, housemateId].map(
      (id) => `products/${id}/%`,
    )})
  `;
});

describe('R15: the photographs are queued for deletion', () => {
  test('every object under the deleted person prefix reaches the outbox', async () => {
    // The expectation is DERIVED, not written out: `productPhotoPaths` is the
    // function that put these objects where they are, and the migration
    // restates its `_thumb` convention in SQL. Spelling the paths by hand here
    // would let both statements drift together and this test agree with them.
    const coke = productPhotoPaths(shopperId, COKE);
    const diet = productPhotoPaths(shopperId, DIET);

    expect(await queuedPaths()).toEqual([]);

    await users(shopperId).delete(shopperId);

    // Both trade items, and BOTH objects of each pair. The thumbnail is never
    // stored in a column - it is derived - so a deletion path that queued only
    // what it could read would strand half the objects.
    expect(await queuedPaths()).toEqual(
      [
        coke.imagePath,
        coke.thumbnailPath,
        diet.imagePath,
        diet.thumbnailPath,
      ].sort(),
    );
  });

  test('the outsider photographs are untouched by somebody else deleting', async () => {
    const outsider = productPhotoPaths(outsiderId, COKE);

    await users(shopperId).delete(shopperId);

    expect(await queuedPaths()).not.toContain(outsider.imagePath);
    expect(await queuedPaths()).not.toContain(outsider.thumbnailPath);
    const theirs = (await recordsFor(COKE)).filter(
      (r) => r.owner_user_id === outsiderId,
    );
    expect(theirs).toHaveLength(1);
    expect(theirs[0]!.photo_object_path).toBe(outsider.imagePath);
  });
});

describe('R15: the facts survive, dissociated from the person', () => {
  test('the record row is retained with the owner cleared', async () => {
    await users(shopperId).delete(shopperId);

    const retained = (await recordsFor(COKE)).filter(
      (r) => r.owner_user_id === null && r.owner_budget_id === null,
    );

    // Retained: the row is still there at all.
    expect(retained).toHaveLength(1);
    const row = retained[0]!;
    // Dissociated: nobody owns it, and the table says why.
    expect(row.owner_user_id).toBeNull();
    expect(row.owner_budget_id).toBeNull();
    expect(row.dissociated_at).not.toBeNull();
    // The facts themselves are what "retained" is about.
    expect(row.name).toBe('Coca-Cola Classic');
    expect(Number(row.size_quantity)).toBe(12);
    expect(row.size_unit).toBe('floz');
    // The photo is the one fact that does NOT survive: the object behind it is
    // queued for deletion, so a retained row naming it would be a dangling
    // reference to a picture this person is entitled to have destroyed.
    expect(row.photo_object_path).toBeNull();
    expect(row.photo_provenance).toBeNull();
  });

  test('the pairing - what the register printed - is retained too', async () => {
    // B3: the most valuable output of a scan is not the name, it is that this
    // store's shorthand IS this trade item. It carries no personal text, and
    // its composite foreign key follows the record it points at.
    await users(shopperId).delete(shopperId);

    const retained = await sql<
      { gtin: string; abbreviation: string; dissociated_at: Date | null }[]
    >`
      SELECT gtin, abbreviation, dissociated_at
      FROM receipt_product_pairings
      WHERE owner_user_id IS NULL AND owner_budget_id IS NULL
        AND gtin = ANY(${[COKE, DIET]})
    `;

    expect(retained.length).toBeGreaterThan(0);
    expect(retained.every((p) => p.dissociated_at !== null)).toBe(true);
    expect(retained.map((p) => p.gtin).sort()).toEqual([DIET, COKE].sort());
  });

  test('the household keeps the facts and loses only the photograph', async () => {
    await users(shopperId).delete(shopperId);

    const household = (await recordsFor(COKE)).filter(
      (r) => r.owner_budget_id === householdBudgetId,
    );

    // The budget survives (the housemate is also an owner), so its own record
    // survives with it, still owned and still not dissociated.
    expect(household).toHaveLength(1);
    expect(household[0]!.name).toBe('Coca-Cola Classic');
    expect(household[0]!.dissociated_at).toBeNull();
    // But it pointed at the SHOPPER's object rather than a copy of it (B6),
    // and that object is being deleted.
    expect(household[0]!.photo_object_path).toBeNull();
    expect(household[0]!.photo_provenance).toBeNull();
  });

  test('a retained row is readable by nobody', async () => {
    // "Dissociated" has to mean more than "the owner column is empty". Every
    // read in the repository is scoped `owner_user_id = $me OR owner_budget_id
    // = $budget`, and NULL satisfies neither, so a retained row is out of
    // everyone's reach - including the housemate who shared the budget it was
    // scanned in.
    const receiptId = await seedReceipt(
      householdBudgetId,
      housemateId,
      COKE_RAW,
    );

    await users(shopperId).delete(shopperId);
    // The household's OWN row is what the housemate may still read; delete it
    // so the only rows left for this trade item are the dissociated one and
    // the outsider's.
    await sql`
      DELETE FROM receipt_product_records
      WHERE owner_budget_id = ${householdBudgetId} AND gtin = ${COKE}
    `;

    const paired = await products(housemateId).findPairedProductsForReceipt(
      housemateId,
      householdBudgetId,
      receiptId,
    );

    expect(paired.size).toBe(0);
    // And it really is still there to have been missed.
    const retained = (await recordsFor(COKE)).filter(
      (r) => r.owner_user_id === null && r.owner_budget_id === null,
    );
    expect(retained).toHaveLength(1);
  });
});
