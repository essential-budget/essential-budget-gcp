/**
 * One photo per barcode per owner, proved against a real Postgres and real
 * files (barcode identity milestone, slice C.2; requirement R13, decisions B6
 * and B8).
 *
 * R13 is a claim about what EXISTS after a shopper buys the same thing twice,
 * so nothing here stubs the half that decides it. The lookup is the repository's
 * real statement against a real database - which is the only thing that can say
 * whether the row-level check matches, whether the person's row really outranks
 * the budget's, and whether a foreign id really affects nothing - and the
 * storage is the real filesystem driver writing into a temp directory, so "one
 * photo" is settled by looking at the objects rather than by trusting a counter.
 *
 * The four claims:
 *
 *   - R13: the same product bought twice writes ONE photo. Counted two ways,
 *     because they fail separately: one object pair on disk (the path carries
 *     the identity), and the first capture's bytes still in it (the second
 *     purchase uploaded nothing).
 *   - B6: a photo a household member took is INHERITED by the next member to
 *     scan that package, not re-taken, and the origin they record says so.
 *   - Precedence, A.5's: where both the person's row and the budget's hold a
 *     photo, the person's answers.
 *   - R5: every access carries its own check. A foreign `pgUserId` affects 0
 *     rows, and so does a member holding `view`.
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
import { mkdtemp, rm, readFile, readdir } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import sharp from 'sharp';
import { sql } from '../src/db/config';
import { createReceiptRepository } from '../src/repositories/receipt.repository';
import { createReceiptProductRecordRepository } from '../src/repositories/receipt-product-record.repository';
import {
  productPhotoPrefixForUser,
  storeFrontOfPackagePhoto,
  frontOfPackagePhotoDeps,
  type FrontOfPackagePhotoDeps,
  type StoredFrontOfPackagePhoto,
} from '../src/services/receipt-image.service';
import { uploadObjectPair } from '../src/services/object-storage.service';
import { redisService } from '../src/services/redis';
import type { ReceiptProductRecordFacts } from '@my-eb-app/shared/schemas/budget-tracker';

const RUN_ID = randomUUID().slice(0, 8);
const FIREBASE_UID = (id: string) => `firebase_${id}`;

/** Coca-Cola, whose check digit holds (gtin ground truth section 2). */
const COKE = '00049000028911';
const PUBLIX = 'PUBLIX';
const COKE_RAW = 'COKE CLASSIC 12PK 7.49 T F';

let ownerId: string;
let memberId: string;
let viewerId: string;
let outsiderId: string;
/** Owner + an editor + a viewer: shared, so a photo reaches the others (B6). */
let sharedBudgetId: string;
/** The member alone, so their OWN row can hold a different photo than the
 *  household's and precedence has something to choose between. */
let memberSoloBudgetId: string;
let foreignBudgetId: string;
let publishSpy: ReturnType<typeof spyOn>;
let dir: string;

const receipts = (uid: string) =>
  createReceiptRepository({ firebaseUid: FIREBASE_UID(uid) });
const products = (uid: string) =>
  createReceiptProductRecordRepository({ firebaseUid: FIREBASE_UID(uid) });

/** One distinguishable JPEG per capture, so "which photo won" is answerable. */
async function packageFront(seed: number): Promise<Buffer> {
  const width = 48;
  const height = 64;
  const data = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 3;
      data[i] = (x * 7 + seed * 53) % 256;
      data[i + 1] = (y * 5 + seed * 91) % 256;
      data[i + 2] = (x + y + seed * 131) % 256;
    }
  }
  return sharp(data, { raw: { width, height, channels: 3 } })
    .jpeg()
    .toBuffer();
}

/**
 * The real composition: the repository's real lookup, and the filesystem
 * storage driver pointed at this test's temp directory. Only the BUCKET is
 * absent, and it is the one collaborator this slice adds no logic to.
 */
let uploads: number;
function photoDeps(uid: string): FrontOfPackagePhotoDeps {
  return {
    productRecords: () => products(uid),
    uploadPair: async (
      paths: { imagePath: string; thumbnailPath: string },
      image: Buffer,
      thumbnail: Buffer,
    ) => {
      uploads++;
      await uploadObjectPair(paths, image, thumbnail, {
        storageDir: () => dir,
        getBucket: () => {
          throw new Error('the bucket must not be reached in this test');
        },
      });
    },
  };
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
 * One whole purchase: store the photo the shopper is holding, then record the
 * scan with whatever the storage decided. This is the composition a route will
 * perform, written once here so every test drives the same order.
 */
async function buy(
  uid: string,
  budget: string,
  receiptId: string,
  capture: Buffer | undefined,
): Promise<StoredFrontOfPackagePhoto | null> {
  const stored = await storeFrontOfPackagePhoto(
    {
      pgUserId: uid,
      budgetId: budget,
      gtin: COKE,
      ...(capture !== undefined && { rawUpload: capture }),
    },
    photoDeps(uid),
  );
  const facts: ReceiptProductRecordFacts = {
    gtin: COKE,
    gtinSrc: 'decoder_verified',
    ...(stored !== null && { photo: stored.photo, photoSrc: stored.photoSrc }),
  };
  await products(uid).recordScan(uid, budget, { receiptId, lineNo: 1 }, facts);
  return stored;
}

/** Every object filed under this person's product prefix, sorted. */
async function storedObjects(pgUserId: string): Promise<string[]> {
  try {
    return (
      await readdir(join(dir, productPhotoPrefixForUser(pgUserId)))
    ).sort();
  } catch {
    return [];
  }
}

/** The photo columns of every record row either owner holds for this GTIN. */
async function photoRowsFor(
  budget: string,
  userId: string,
): Promise<
  Array<{ own: 'user' | 'budget'; path: string | null; src: string | null }>
> {
  const rows = await sql<
    Array<{
      owner_user_id: string | null;
      photo_object_path: string | null;
      photo_provenance: string | null;
    }>
  >`
    SELECT owner_user_id, photo_object_path, photo_provenance
    FROM receipt_product_records
    WHERE gtin = ${COKE}
      AND (owner_user_id = ${userId}::uuid OR owner_budget_id = ${budget}::uuid)
    ORDER BY owner_user_id NULLS LAST
  `;
  return rows.map((row) => ({
    own: row.owner_user_id !== null ? ('user' as const) : ('budget' as const),
    path: row.photo_object_path,
    src: row.photo_provenance,
  }));
}

async function makeUser(label: string): Promise<string> {
  const id = randomUUID();
  await sql`
    INSERT INTO users (id, firebase_uid, email)
    VALUES (${id}, ${FIREBASE_UID(id)},
            ${`receipt-product-photo-${label}-${RUN_ID}@example.com`})
  `;
  return id;
}

beforeAll(async () => {
  ownerId = await makeUser('owner');
  memberId = await makeUser('member');
  viewerId = await makeUser('viewer');
  outsiderId = await makeUser('outsider');
  sharedBudgetId = randomUUID();
  memberSoloBudgetId = randomUUID();
  foreignBudgetId = randomUUID();
  await sql`
    INSERT INTO budgets (id, name, currency) VALUES
      (${sharedBudgetId}, 'Household', 'USD'),
      (${memberSoloBudgetId}, 'The member, alone', 'USD'),
      (${foreignBudgetId}, 'Somebody else', 'USD')
  `;
  const email = (id: string) =>
    `receipt-product-photo-${id.slice(0, 8)}-${RUN_ID}@example.com`;
  await sql`
    INSERT INTO budget_access
      (budget_id, shared_with_user_id, shared_with_email, permission, accepted_at)
    VALUES
      (${sharedBudgetId}, ${ownerId}, ${email(ownerId)}, 'owner', NOW()),
      (${sharedBudgetId}, ${memberId}, ${email(memberId)}, 'edit', NOW()),
      (${sharedBudgetId}, ${viewerId}, ${email(viewerId)}, 'view', NOW()),
      (${memberSoloBudgetId}, ${memberId}, ${email(memberId)}, 'owner', NOW()),
      (${foreignBudgetId}, ${outsiderId}, ${email(outsiderId)}, 'owner', NOW())
  `;
});

afterAll(async () => {
  await sql`
    DELETE FROM budgets
    WHERE id IN (${sharedBudgetId}, ${memberSoloBudgetId}, ${foreignBudgetId})
  `;
  await sql`
    DELETE FROM users
    WHERE id IN (${ownerId}, ${memberId}, ${viewerId}, ${outsiderId})
  `;
});

beforeEach(async () => {
  publishSpy = spyOn(redisService, 'publish').mockImplementation(
    () => Promise.resolve() as Promise<never>,
  );
  dir = await mkdtemp(join(tmpdir(), 'product-photo-int-'));
  uploads = 0;
  const budgets = [sharedBudgetId, memberSoloBudgetId, foreignBudgetId];
  const users = [ownerId, memberId, viewerId, outsiderId];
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
  await sql`DELETE FROM receipts WHERE budget_id = ANY(${budgets}::uuid[])`;
});

afterEach(async () => {
  publishSpy.mockRestore();
  await rm(dir, { recursive: true, force: true });
});

describe('R13: the same product bought twice writes ONE photo', () => {
  test('a second purchase of the same package uploads nothing', async () => {
    // Two shopping trips, two receipts, one trade item. The second trip
    // arrives WITH a photograph in hand, because a client that took one anyway
    // must not be able to spend an upload with it.
    const trip1 = await seedReceipt(sharedBudgetId, ownerId, COKE_RAW);
    const trip2 = await seedReceipt(sharedBudgetId, ownerId, COKE_RAW);

    const first = await buy(
      ownerId,
      sharedBudgetId,
      trip1,
      await packageFront(1),
    );
    const bytesAfterFirst = await readFile(join(dir, first!.photo));
    const second = await buy(
      ownerId,
      sharedBudgetId,
      trip2,
      await packageFront(2),
    );

    expect(first).toEqual({
      photo: `products/${ownerId}/${COKE}.jpg`,
      photoSrc: 'camera_read',
      uploaded: true,
    });
    expect(second).toEqual({
      photo: `products/${ownerId}/${COKE}.jpg`,
      photoSrc: 'camera_read',
      uploaded: false,
    });
    // Counted two ways, because they fail separately: one object pair means
    // the address carries the identity, and unchanged bytes mean the second
    // purchase wrote nothing over it.
    expect(uploads).toBe(1);
    expect(await storedObjects(ownerId)).toEqual([
      `${COKE}.jpg`,
      `${COKE}_thumb.jpg`,
    ]);
    expect(await readFile(join(dir, first!.photo))).toEqual(bytesAfterFirst);
  });

  test('both owners’ record rows point at that one object', async () => {
    // The scan was made in a SHARED budget, so it wrote two rows (R2). Two
    // rows, one photograph: the budget's row references the person's object
    // rather than getting a copy of its own (B6).
    const trip = await seedReceipt(sharedBudgetId, ownerId, COKE_RAW);

    await buy(ownerId, sharedBudgetId, trip, await packageFront(1));

    expect(await photoRowsFor(sharedBudgetId, ownerId)).toEqual([
      {
        own: 'user',
        path: `products/${ownerId}/${COKE}.jpg`,
        src: 'camera_read',
      },
      {
        own: 'budget',
        path: `products/${ownerId}/${COKE}.jpg`,
        src: 'camera_read',
      },
    ]);
  });

  test('the object sits under the prefix account deletion removes (R15)', async () => {
    const trip = await seedReceipt(sharedBudgetId, ownerId, COKE_RAW);

    const stored = await buy(
      ownerId,
      sharedBudgetId,
      trip,
      await packageFront(1),
    );

    expect(stored!.photo.startsWith(productPhotoPrefixForUser(ownerId))).toBe(
      true,
    );
  });

  test('a scan with no photograph records the trade item and no photo (B8)', async () => {
    const trip = await seedReceipt(sharedBudgetId, ownerId, COKE_RAW);

    expect(await buy(ownerId, sharedBudgetId, trip, undefined)).toBeNull();
    expect(uploads).toBe(0);
    expect(await photoRowsFor(sharedBudgetId, ownerId)).toEqual([
      { own: 'user', path: null, src: null },
      { own: 'budget', path: null, src: null },
    ]);
  });
});

describe('B6: a household photo is inherited, never re-taken', () => {
  test('the next member to scan that package gets the same object, remembered', async () => {
    const ownerTrip = await seedReceipt(sharedBudgetId, ownerId, COKE_RAW);
    await buy(ownerId, sharedBudgetId, ownerTrip, await packageFront(1));

    const memberTrip = await seedReceipt(sharedBudgetId, memberId, COKE_RAW);
    const inherited = await buy(
      memberId,
      sharedBudgetId,
      memberTrip,
      await packageFront(9),
    );

    expect(inherited).toEqual({
      photo: `products/${ownerId}/${COKE}.jpg`,
      photoSrc: 'remembered',
      uploaded: false,
    });
    // One package, one photograph, whoever is holding the phone.
    expect(uploads).toBe(1);
    expect(await storedObjects(memberId)).toEqual([]);
  });

  test('inheriting it never relabels the row that actually holds it', async () => {
    // The budget's row was written by the person who took the photograph, so
    // it says `camera_read`. The member re-records the SAME path as
    // `remembered`, and the origin of a photograph is settled the first time a
    // row holds it: without that rule the household's row would end up
    // claiming nobody ever pointed a camera at this package.
    const ownerTrip = await seedReceipt(sharedBudgetId, ownerId, COKE_RAW);
    await buy(ownerId, sharedBudgetId, ownerTrip, await packageFront(1));

    const memberTrip = await seedReceipt(sharedBudgetId, memberId, COKE_RAW);
    await buy(memberId, sharedBudgetId, memberTrip, await packageFront(9));

    const rows = await sql<Array<{ photo_provenance: string | null }>>`
      SELECT photo_provenance FROM receipt_product_records
      WHERE gtin = ${COKE} AND owner_budget_id = ${sharedBudgetId}::uuid
    `;
    expect(rows.map((r) => r.photo_provenance)).toEqual(['camera_read']);
    // The member's OWN row is a row that genuinely inherited it.
    const mine = await sql<Array<{ photo_provenance: string | null }>>`
      SELECT photo_provenance FROM receipt_product_records
      WHERE gtin = ${COKE} AND owner_user_id = ${memberId}::uuid
    `;
    expect(mine.map((r) => r.photo_provenance)).toEqual(['remembered']);
  });
});

describe('precedence: the person’s own photo wins (A.5’s rule)', () => {
  test('their own row answers even where the budget holds another', async () => {
    // The member photographed this package for themselves first, in a budget
    // of their own. Opening the household budget, whose row points at
    // somebody else's photograph of the same product, they still get theirs.
    const soloTrip = await seedReceipt(memberSoloBudgetId, memberId, COKE_RAW);
    await buy(memberId, memberSoloBudgetId, soloTrip, await packageFront(7));

    const ownerTrip = await seedReceipt(sharedBudgetId, ownerId, COKE_RAW);
    await buy(ownerId, sharedBudgetId, ownerTrip, await packageFront(1));

    expect(
      await products(memberId).findStoredPhoto(memberId, sharedBudgetId, COKE),
    ).toEqual({
      path: `products/${memberId}/${COKE}.jpg`,
      provenance: 'camera_read',
      mine: true,
    });
  });

  test('the budget’s row still answers where the person holds none', async () => {
    // Precedence is a preference, never a filter.
    const ownerTrip = await seedReceipt(sharedBudgetId, ownerId, COKE_RAW);
    await buy(ownerId, sharedBudgetId, ownerTrip, await packageFront(1));

    expect(
      await products(memberId).findStoredPhoto(memberId, sharedBudgetId, COKE),
    ).toEqual({
      path: `products/${ownerId}/${COKE}.jpg`,
      provenance: 'camera_read',
      mine: false,
    });
  });
});

describe('R5: every access carries its own check', () => {
  test('a foreign pgUserId affects 0 rows', async () => {
    const trip = await seedReceipt(sharedBudgetId, ownerId, COKE_RAW);
    await buy(ownerId, sharedBudgetId, trip, await packageFront(1));

    // The outsider knows the budget id and the barcode and holds no access.
    expect(
      await products(outsiderId).findStoredPhoto(
        outsiderId,
        sharedBudgetId,
        COKE,
      ),
    ).toBeNull();
    // Nor can they reach it by asking from a budget they DO own.
    expect(
      await products(outsiderId).findStoredPhoto(
        outsiderId,
        foreignBudgetId,
        COKE,
      ),
    ).toBeNull();
  });

  test('a member holding view is told nothing either', async () => {
    // The only caller is deciding whether to write bytes for a scan, and a
    // viewer may not record one, so handing them a path they could upload over
    // would be the check that matters happening nowhere.
    const trip = await seedReceipt(sharedBudgetId, ownerId, COKE_RAW);
    await buy(ownerId, sharedBudgetId, trip, await packageFront(1));

    expect(
      await products(viewerId).findStoredPhoto(viewerId, sharedBudgetId, COKE),
    ).toBeNull();
  });

  test('an editor of the budget IS told, which is what makes the refusals about access', async () => {
    const trip = await seedReceipt(sharedBudgetId, ownerId, COKE_RAW);
    await buy(ownerId, sharedBudgetId, trip, await packageFront(1));

    expect(
      await products(memberId).findStoredPhoto(memberId, sharedBudgetId, COKE),
    ).not.toBeNull();
  });
});

describe('a capture REPLACES the photograph at the same address (photo-first capture B.2; P4, D3)', () => {
  test('replace writes the second bytes over the first, at one address', async () => {
    // The barcode-only path looks the existing photograph up and re-uploads
    // nothing (R13, above). A CAPTURE says `replace`: the bytes in hand are
    // what the person just photographed and confirmed, so they are written
    // whatever the address holds. One address, one object pair, new bytes.
    const trip = await seedReceipt(sharedBudgetId, ownerId, COKE_RAW);
    const first = await buy(
      ownerId,
      sharedBudgetId,
      trip,
      await packageFront(1),
    );
    const bytesAfterFirst = await readFile(join(dir, first!.photo));

    const replaced = await storeFrontOfPackagePhoto(
      {
        pgUserId: ownerId,
        budgetId: sharedBudgetId,
        gtin: COKE,
        rawUpload: await packageFront(2),
        replace: true,
      },
      photoDeps(ownerId),
    );

    expect(replaced).toEqual({
      photo: `products/${ownerId}/${COKE}.jpg`,
      photoSrc: 'camera_read',
      uploaded: true,
    });
    expect(uploads).toBe(2);
    expect(await storedObjects(ownerId)).toEqual([
      `${COKE}.jpg`,
      `${COKE}_thumb.jpg`,
    ]);
    expect(
      (await readFile(join(dir, first!.photo))).equals(bytesAfterFirst),
    ).toBe(false);
  });

  test('replace with no bytes in hand is the barcode-only lookup', async () => {
    // Nothing to write, so nothing is replaced: the existing photograph
    // answers as it does for any barcode-only write.
    const trip = await seedReceipt(sharedBudgetId, ownerId, COKE_RAW);
    await buy(ownerId, sharedBudgetId, trip, await packageFront(1));

    const answer = await storeFrontOfPackagePhoto(
      {
        pgUserId: ownerId,
        budgetId: sharedBudgetId,
        gtin: COKE,
        replace: true,
      },
      photoDeps(ownerId),
    );
    expect(answer).toEqual({
      photo: `products/${ownerId}/${COKE}.jpg`,
      photoSrc: 'camera_read',
      uploaded: false,
    });
    expect(uploads).toBe(1);
  });
});

describe('the default wiring', () => {
  test('the storage service reaches the real repository read', async () => {
    // Every test above injects the lookup. This one drives the DEFAULT dep
    // against the real database, so the wiring production will run is the one
    // that was proved rather than assumed.
    const trip = await seedReceipt(sharedBudgetId, ownerId, COKE_RAW);
    await buy(ownerId, sharedBudgetId, trip, await packageFront(1));

    expect(
      await frontOfPackagePhotoDeps
        .productRecords({ firebaseUid: FIREBASE_UID(ownerId) })
        .findStoredPhoto(ownerId, sharedBudgetId, COKE),
    ).toEqual({
      path: `products/${ownerId}/${COKE}.jpg`,
      provenance: 'camera_read',
      mine: true,
    });
  });
});
