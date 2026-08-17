/**
 * The product-record WRITE against a real Postgres and a real filesystem
 * store (photo-first capture B.2; requirements P3, P4, P6; decisions D3, D5).
 *
 * The unit suite drives `recordProductCapture` over doubles and proves the
 * order and the seams. What only a database and a disk can prove is here:
 *
 *   - P3, the refusals: a held read that is ANOTHER PERSON's, already
 *     CONSUMED, EXPIRED, or bound to a DIFFERENT PHOTOGRAPH is refused, and
 *     each refusal leaves zero record rows, zero pairing rows and NO object;
 *   - P3, the provenance: a confirmed value equal to the read is `camera_read`,
 *     an edited one is `typed`, and a capture with no read is `typed`
 *     throughout - read back off the ROWS, never off what was sent;
 *   - the read is single-use: consumed by the write that used it, gone after;
 *   - P4, replace: two captures of one GTIN by one owner write the object
 *     twice (different bytes on disk), the record carries the second name and
 *     size and a later `photoVer`; a barcode-only write afterwards changes
 *     neither the bytes nor the facts;
 *   - P6, "Use the package name": the flag deletes the line's typed name for
 *     BOTH owners in the same transaction, and the detail read then shows the
 *     record's name as scanned; without the flag both rows survive. The
 *     withdrawal reaches as far as the name did (migration 135, B4/B5): the
 *     person's OTHER budget stops showing the typed name and shows the
 *     package's, and so does the shared budget's other member; a name given
 *     inside a shared budget the person is NOT scanning in stays there, for
 *     the person and its members alike. The user page `scanning-barcodes.md`
 *     states exactly this reach, and these are its evidence.
 *
 * DB-direct (real Postgres, no HTTP/emulator), matching the other receipt-*
 * integration tests. The photo store is the real filesystem driver pointed at
 * a temp directory (`RECEIPT_STORAGE_DIR`), as the photo route suite does.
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
import { createHash, randomUUID } from 'crypto';
import { mkdtemp, rm, readFile, readdir } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import sharp from 'sharp';
import { sql } from '../src/db/config';
import { createReceiptRepository } from '../src/repositories/receipt.repository';
import { createReceiptPackageReadRepository } from '../src/repositories/receipt-package-read.repository';
import { productPhotoPrefixForUser } from '../src/services/receipt-image.service';
import { recordProductCapture } from '../src/services/receipt-product-capture.service';
import { redisService } from '../src/services/redis';
import type {
  PackageReadFacts,
  RecordProductScanRequest,
} from '@my-eb-app/shared/schemas/budget-tracker';

const RUN_ID = randomUUID().slice(0, 8);
const FIREBASE_UID = (id: string) => `firebase_${id}`;

/** Coca-Cola, whose check digit holds (gtin ground truth section 2). */
const COKE = '00049000028911';
const PUBLIX = 'PUBLIX';
const COKE_RAW = 'COKE CLASSIC 12PK 7.49 T F';
const COKE_LABEL = 'COKE CLASSIC 12PK';

let ownerId: string;
let memberId: string;
let viewerId: string;
/** Owner + an editor + a viewer: shared, so a name memory has two owners. */
let sharedBudgetId: string;
/** The owner's own budget, nobody else on it: the person's row alone. */
let privateBudgetId: string;
let publishSpy: ReturnType<typeof spyOn>;
let dir: string;

const receipts = (uid: string) =>
  createReceiptRepository({ firebaseUid: FIREBASE_UID(uid) });
const packageReads = (uid: string) =>
  createReceiptPackageReadRepository({ firebaseUid: FIREBASE_UID(uid) });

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

const sha256 = (bytes: Buffer) =>
  createHash('sha256').update(bytes).digest('hex');
const photoData = (bytes: Buffer) => ({
  mimeType: 'image/jpeg' as const,
  base64: bytes.toString('base64'),
});

/** What the model read: a name and a measure, no pack count. */
const HELD: PackageReadFacts = {
  nm: 'Coca-Cola Classic',
  sizeQuantity: 12,
  sizeUnit: 'floz',
  packCount: null,
};

/** Hold a read for `bytes` on behalf of `uid`, in the shared budget. */
async function hold(
  uid: string,
  bytes: Buffer,
  facts: PackageReadFacts = HELD,
): Promise<string> {
  const held = await packageReads(uid).create(uid, sharedBudgetId, {
    photoSha256: sha256(bytes),
    facts,
    model: 'stub',
  });
  if (held === null) throw new Error('the fixture could not hold a read');
  return held.id;
}

/** A completed receipt whose one line prints `raw`: one shopping trip. */
async function seedReceipt(
  uid: string,
  raw = COKE_RAW,
  budgetId = sharedBudgetId,
): Promise<string> {
  const receipt = await receipts(uid).create(uid, budgetId, {
    pst: 'C',
    mer: PUBLIX,
    merN: PUBLIX,
    dt: '2026-08-12',
    sub: 749,
    tot: 749,
    fp: `fp-${randomUUID().slice(0, 12)}`,
    createdBy: uid,
  });
  await receipts(uid).insertLineItems(uid, budgetId, receipt!.id, [
    { line: 1, raw, tot: 749 },
  ]);
  return receipt!.id;
}

/** The write, as the route calls it. */
function write(
  uid: string,
  receiptId: string,
  request: RecordProductScanRequest,
  budgetId = sharedBudgetId,
) {
  return recordProductCapture({
    pgUserId: uid,
    budgetId,
    target: { receiptId, lineNo: 1 },
    request,
    options: { firebaseUid: FIREBASE_UID(uid) },
  });
}

const capture = (
  bytes: Buffer,
  extra: Partial<NonNullable<RecordProductScanRequest['capture']>> = {},
): RecordProductScanRequest => ({
  gtin: COKE,
  gtinSrc: 'decoder_verified',
  capture: { photoData: photoData(bytes), ...extra },
});
const BARCODE_ONLY: RecordProductScanRequest = {
  gtin: COKE,
  gtinSrc: 'decoder_verified',
};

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

interface RecordRowFacts {
  own: 'user' | 'budget';
  name: string | null;
  name_provenance: string | null;
  size_quantity: string | null;
  size_unit: string | null;
  pack_count: number | null;
  size_provenance: string | null;
  photo_object_path: string | null;
  photo_provenance: string | null;
  updated_at: Date;
}

/** Every record row either owner holds for Coke, the person's first. */
async function recordRowsFor(userId: string): Promise<RecordRowFacts[]> {
  const rows = await sql<
    Array<RecordRowFacts & { owner_user_id: string | null }>
  >`
    SELECT owner_user_id, name, name_provenance, size_quantity, size_unit,
           pack_count, size_provenance, photo_object_path, photo_provenance,
           updated_at
    FROM receipt_product_records
    WHERE gtin = ${COKE}
      AND (owner_user_id = ${userId}::uuid OR owner_budget_id = ${sharedBudgetId}::uuid)
    ORDER BY owner_user_id NULLS LAST
  `;
  return rows.map(({ owner_user_id, ...row }) => ({
    ...row,
    own: owner_user_id !== null ? ('user' as const) : ('budget' as const),
  }));
}

async function pairingCountFor(userId: string): Promise<number> {
  const [row] = await sql<[{ n: string }]>`
    SELECT COUNT(*)::text AS n FROM receipt_product_pairings
    WHERE owner_user_id = ${userId}::uuid OR owner_budget_id = ${sharedBudgetId}::uuid
  `;
  return Number(row.n);
}

async function heldReadIds(userId: string): Promise<string[]> {
  const rows = await sql<Array<{ id: string }>>`
    SELECT id FROM receipt_package_reads WHERE user_id = ${userId}::uuid
  `;
  return rows.map((r) => r.id);
}

/** Every name-memory row either owner holds, as owner plus name. */
async function nameRowsFor(
  userId: string,
): Promise<Array<{ own: 'user' | 'budget'; name: string }>> {
  const rows = await sql<Array<{ owner_user_id: string | null; name: string }>>`
    SELECT owner_user_id, name FROM receipt_product_names
    WHERE owner_user_id = ${userId}::uuid OR owner_budget_id = ${sharedBudgetId}::uuid
    ORDER BY owner_user_id NULLS LAST, name
  `;
  return rows.map((row) => ({
    own: row.owner_user_id !== null ? ('user' as const) : ('budget' as const),
    name: row.name,
  }));
}

async function makeUser(label: string): Promise<string> {
  const id = randomUUID();
  await sql`
    INSERT INTO users (id, firebase_uid, email)
    VALUES (${id}, ${FIREBASE_UID(id)},
            ${`receipt-product-capture-${label}-${RUN_ID}@example.com`})
  `;
  return id;
}

beforeAll(async () => {
  ownerId = await makeUser('owner');
  memberId = await makeUser('member');
  viewerId = await makeUser('viewer');
  sharedBudgetId = randomUUID();
  await sql`
    INSERT INTO budgets (id, name, currency)
    VALUES (${sharedBudgetId}, 'Household', 'USD')
  `;
  const email = (id: string) =>
    `receipt-product-capture-${id.slice(0, 8)}-${RUN_ID}@example.com`;
  await sql`
    INSERT INTO budget_access
      (budget_id, shared_with_user_id, shared_with_email, permission, accepted_at)
    VALUES
      (${sharedBudgetId}, ${ownerId}, ${email(ownerId)}, 'owner', NOW()),
      (${sharedBudgetId}, ${memberId}, ${email(memberId)}, 'edit', NOW()),
      (${sharedBudgetId}, ${viewerId}, ${email(viewerId)}, 'view', NOW())
  `;
  privateBudgetId = randomUUID();
  await sql`
    INSERT INTO budgets (id, name, currency)
    VALUES (${privateBudgetId}, 'Just mine', 'USD')
  `;
  await sql`
    INSERT INTO budget_access
      (budget_id, shared_with_user_id, shared_with_email, permission, accepted_at)
    VALUES
      (${privateBudgetId}, ${ownerId}, ${email(ownerId)}, 'owner', NOW())
  `;
});

afterAll(async () => {
  const users = [ownerId, memberId, viewerId];
  await sql`
    DELETE FROM receipt_product_pairings
    WHERE owner_budget_id = ${sharedBudgetId}::uuid
       OR owner_user_id = ANY(${users}::uuid[])
  `;
  await sql`
    DELETE FROM receipt_product_records
    WHERE owner_budget_id = ${sharedBudgetId}::uuid
       OR owner_user_id = ANY(${users}::uuid[])
  `;
  await sql`
    DELETE FROM budgets
    WHERE id IN (${sharedBudgetId}::uuid, ${privateBudgetId}::uuid)
  `;
  await sql`DELETE FROM users WHERE id = ANY(${users}::uuid[])`;
});

beforeEach(async () => {
  publishSpy = spyOn(redisService, 'publish').mockImplementation(
    () => Promise.resolve() as Promise<never>,
  );
  dir = await mkdtemp(join(tmpdir(), 'product-capture-int-'));
  process.env.RECEIPT_STORAGE_DIR = dir;
  const users = [ownerId, memberId, viewerId];
  // Pairings first: they point at the records (migration 137's foreign key).
  await sql`
    DELETE FROM receipt_product_pairings
    WHERE owner_budget_id = ${sharedBudgetId}::uuid
       OR owner_user_id = ANY(${users}::uuid[])
  `;
  await sql`
    DELETE FROM receipt_product_records
    WHERE owner_budget_id = ${sharedBudgetId}::uuid
       OR owner_user_id = ANY(${users}::uuid[])
  `;
  await sql`
    DELETE FROM receipt_product_names
    WHERE owner_budget_id = ${sharedBudgetId}::uuid
       OR owner_user_id = ANY(${users}::uuid[])
  `;
  await sql`DELETE FROM receipt_package_reads WHERE user_id = ANY(${users}::uuid[])`;
  await sql`
    DELETE FROM receipts
    WHERE budget_id IN (${sharedBudgetId}::uuid, ${privateBudgetId}::uuid)
  `;
});

afterEach(async () => {
  publishSpy.mockRestore();
  await rm(dir, { recursive: true, force: true });
  delete process.env.RECEIPT_STORAGE_DIR;
});

/** Nothing written for `uid`: no record row, no pairing, no object. */
async function expectNothingWritten(uid: string): Promise<void> {
  expect(await recordRowsFor(uid)).toEqual([]);
  expect(await pairingCountFor(uid)).toBe(0);
  expect(await storedObjects(uid)).toEqual([]);
}

describe('P3: a held read that cannot be consumed is refused, and NOTHING is written', () => {
  test('another person’s read', async () => {
    // The owner photographed and the read is theirs; the member presents its
    // id with the same bytes. Not theirs to consume, and the member's own
    // record, pairing and object are all absent afterwards.
    const bytes = await packageFront(1);
    const readId = await hold(ownerId, bytes);
    const receiptId = await seedReceipt(memberId);

    const result = await write(
      memberId,
      receiptId,
      capture(bytes, { readId, nm: 'Coca-Cola Classic' }),
    );

    expect(result).toEqual({ ok: false, refusal: 'read_unusable' });
    await expectNothingWritten(memberId);
    // And the owner's read is still there, unconsumed, for the owner.
    expect(await heldReadIds(ownerId)).toEqual([readId]);
  });

  test('a read already consumed', async () => {
    const bytes = await packageFront(1);
    const readId = await hold(ownerId, bytes);
    const receiptId = await seedReceipt(ownerId);
    const first = await write(ownerId, receiptId, capture(bytes, { readId }));
    expect(first.ok).toBe(true);
    expect(await heldReadIds(ownerId)).toEqual([]);
    // Take the first write's effects away, so "nothing written" is a fact
    // about the SECOND write alone.
    await sql`DELETE FROM receipt_product_pairings WHERE owner_user_id = ${ownerId}::uuid OR owner_budget_id = ${sharedBudgetId}::uuid`;
    await sql`DELETE FROM receipt_product_records WHERE owner_user_id = ${ownerId}::uuid OR owner_budget_id = ${sharedBudgetId}::uuid`;
    await rm(join(dir, productPhotoPrefixForUser(ownerId)), {
      recursive: true,
      force: true,
    });

    const second = await write(ownerId, receiptId, capture(bytes, { readId }));

    expect(second).toEqual({ ok: false, refusal: 'read_unusable' });
    await expectNothingWritten(ownerId);
  });

  test('a read older than an hour', async () => {
    const bytes = await packageFront(1);
    const readId = await hold(ownerId, bytes);
    await sql`
      UPDATE receipt_package_reads
      SET created_at = now() - interval '61 minutes'
      WHERE id = ${readId}::uuid
    `;
    const receiptId = await seedReceipt(ownerId);

    const result = await write(ownerId, receiptId, capture(bytes, { readId }));

    expect(result).toEqual({ ok: false, refusal: 'read_unusable' });
    await expectNothingWritten(ownerId);
  });

  test('a read bound to a DIFFERENT photograph', async () => {
    // The read was held for photograph 1; the write sends photograph 2 with
    // its id. A name the model read off one package must not be bound to a
    // picture of another.
    const readId = await hold(ownerId, await packageFront(1));
    const receiptId = await seedReceipt(ownerId);

    const result = await write(
      ownerId,
      receiptId,
      capture(await packageFront(2), { readId, nm: 'Coca-Cola Classic' }),
    );

    expect(result).toEqual({ ok: false, refusal: 'read_unusable' });
    await expectNothingWritten(ownerId);
    expect(await heldReadIds(ownerId)).toEqual([readId]);
  });

  test('a viewer’s capture is refused before any byte moves (R5)', async () => {
    const bytes = await packageFront(1);
    const receiptId = await seedReceipt(ownerId);

    const result = await write(viewerId, receiptId, capture(bytes));

    expect(result).toEqual({ ok: false, refusal: 'line_not_found' });
    await expectNothingWritten(viewerId);
  });
});

describe('P3: the provenance is DERIVED, off the rows', () => {
  test('a confirmed value equal to the read is camera_read; the read is consumed', async () => {
    const bytes = await packageFront(1);
    const readId = await hold(ownerId, bytes);
    const receiptId = await seedReceipt(ownerId);

    const result = await write(
      ownerId,
      receiptId,
      capture(bytes, {
        readId,
        nm: 'Coca-Cola Classic',
        sizeQuantity: 12,
        sizeUnit: 'floz',
      }),
    );

    expect(result.ok).toBe(true);
    const rows = await recordRowsFor(ownerId);
    // Two rows (a shared budget), both carrying what the camera read.
    expect(rows.map((r) => r.own)).toEqual(['user', 'budget']);
    for (const row of rows) {
      expect(row.name).toBe('Coca-Cola Classic');
      expect(row.name_provenance).toBe('camera_read');
      expect(row.size_quantity).toBe('12.0000');
      expect(row.size_unit).toBe('floz');
      expect(row.size_provenance).toBe('camera_read');
      expect(row.photo_object_path).toBe(`products/${ownerId}/${COKE}.jpg`);
      expect(row.photo_provenance).toBe('camera_read');
    }
    expect(await storedObjects(ownerId)).toEqual([
      `${COKE}.jpg`,
      `${COKE}_thumb.jpg`,
    ]);
    // Single-use: the read is gone, and the same id cannot be presented again.
    expect(await heldReadIds(ownerId)).toEqual([]);
    // The record the write answers carries the version the client will ask
    // the photograph by.
    if (!result.ok) throw new Error('unreachable');
    expect(result.record.photoVer).toBe(rows[0]!.updated_at.toISOString());
  });

  test('a confirmed value that differs from the read is typed', async () => {
    const bytes = await packageFront(1);
    const readId = await hold(ownerId, bytes);
    const receiptId = await seedReceipt(ownerId);

    const result = await write(
      ownerId,
      receiptId,
      capture(bytes, {
        readId,
        nm: 'Coke Twelve Pack',
        sizeQuantity: 12,
        sizeUnit: 'floz',
        packCount: 12,
      }),
    );

    expect(result.ok).toBe(true);
    const [mine] = await recordRowsFor(ownerId);
    expect(mine!.name).toBe('Coke Twelve Pack');
    expect(mine!.name_provenance).toBe('typed');
    // The measure matched, the pack count was added: the size is one fact,
    // and one edited part makes it typed.
    expect(mine!.pack_count).toBe(12);
    expect(mine!.size_provenance).toBe('typed');
  });

  test('a capture with no read is typed throughout, and still stores the photograph', async () => {
    // "Continue without details" (D5): the read failed, the photograph is
    // kept, and nothing the person typed can be camera_read.
    const bytes = await packageFront(1);
    const receiptId = await seedReceipt(ownerId);

    const result = await write(
      ownerId,
      receiptId,
      capture(bytes, {
        nm: 'Coca-Cola Classic',
        sizeQuantity: 12,
        sizeUnit: 'floz',
      }),
    );

    expect(result.ok).toBe(true);
    const [mine] = await recordRowsFor(ownerId);
    expect(mine!.name_provenance).toBe('typed');
    expect(mine!.size_provenance).toBe('typed');
    expect(mine!.photo_provenance).toBe('camera_read');
    expect(await storedObjects(ownerId)).toEqual([
      `${COKE}.jpg`,
      `${COKE}_thumb.jpg`,
    ]);
  });
});

describe('P3: a partial size restates the size, as one fact', () => {
  test('a capture sending only a pack count stores the quantity and unit as null', async () => {
    // The size triple is ONE fact under one provenance: the parts sent are
    // stored, the parts not sent are stored as null (the person cleared them),
    // and the name, which the capture did not send, keeps what the record held.
    const receiptId = await seedReceipt(ownerId);
    const first = await packageFront(1);
    const firstRead = await hold(ownerId, first, {
      nm: 'Coca-Cola Classic Cans',
      sizeQuantity: 12,
      sizeUnit: 'floz',
      packCount: 12,
    });
    const r1 = await write(
      ownerId,
      receiptId,
      capture(first, {
        readId: firstRead,
        nm: 'Coca-Cola Classic Cans',
        sizeQuantity: 12,
        sizeUnit: 'floz',
        packCount: 12,
      }),
    );
    expect(r1.ok).toBe(true);

    const second = await packageFront(2);
    const secondRead = await hold(ownerId, second, {
      nm: null,
      sizeQuantity: null,
      sizeUnit: null,
      packCount: 24,
    });
    const r2 = await write(
      ownerId,
      receiptId,
      capture(second, { readId: secondRead, packCount: 24 }),
    );
    expect(r2.ok).toBe(true);
    const [row] = await recordRowsFor(ownerId);
    expect(row!.name).toBe('Coca-Cola Classic Cans');
    expect(row!.pack_count).toBe(24);
    expect(row!.size_quantity).toBeNull();
    expect(row!.size_unit).toBeNull();
    expect(row!.size_provenance).toBe('camera_read');
  });
});

describe('P4: a capture REPLACES the owner’s photograph and facts', () => {
  test('two captures write the object twice; a barcode-only write afterwards changes neither', async () => {
    const receiptId = await seedReceipt(ownerId);
    const first = await packageFront(1);
    const firstRead = await hold(ownerId, first);
    const r1 = await write(
      ownerId,
      receiptId,
      capture(first, { readId: firstRead, nm: 'Coca-Cola Classic' }),
    );
    expect(r1.ok).toBe(true);
    const objectPath = join(dir, `products/${ownerId}/${COKE}.jpg`);
    const bytesAfterFirst = await readFile(objectPath);
    const [afterFirst] = await recordRowsFor(ownerId);
    // Postgres' clock: make sure the second write lands strictly later.
    await new Promise((resolve) => setTimeout(resolve, 20));

    // The second capture: a different photograph, a different name and size.
    const second = await packageFront(2);
    const secondRead = await hold(ownerId, second, {
      nm: 'Coca-Cola Classic Cans',
      sizeQuantity: 12,
      sizeUnit: 'floz',
      packCount: 12,
    });
    const r2 = await write(
      ownerId,
      receiptId,
      capture(second, {
        readId: secondRead,
        nm: 'Coca-Cola Classic Cans',
        sizeQuantity: 12,
        sizeUnit: 'floz',
        packCount: 12,
      }),
    );
    expect(r2.ok).toBe(true);

    // The object at the SAME address holds the second bytes.
    const bytesAfterSecond = await readFile(objectPath);
    expect(bytesAfterSecond.equals(bytesAfterFirst)).toBe(false);
    expect(await storedObjects(ownerId)).toEqual([
      `${COKE}.jpg`,
      `${COKE}_thumb.jpg`,
    ]);
    // The record carries the second name and size, still camera_read, and a
    // LATER version.
    const [afterSecond] = await recordRowsFor(ownerId);
    expect(afterSecond!.name).toBe('Coca-Cola Classic Cans');
    expect(afterSecond!.name_provenance).toBe('camera_read');
    expect(afterSecond!.pack_count).toBe(12);
    expect(afterSecond!.size_provenance).toBe('camera_read');
    expect(afterSecond!.photo_provenance).toBe('camera_read');
    expect(afterSecond!.updated_at.getTime()).toBeGreaterThan(
      afterFirst!.updated_at.getTime(),
    );
    if (!r2.ok) throw new Error('unreachable');
    expect(r2.record.photoVer).toBe(afterSecond!.updated_at.toISOString());

    // A barcode-only write afterwards: bytes and facts untouched.
    const r3 = await write(ownerId, receiptId, BARCODE_ONLY);
    expect(r3.ok).toBe(true);
    expect((await readFile(objectPath)).equals(bytesAfterSecond)).toBe(true);
    const [afterBarcodeOnly] = await recordRowsFor(ownerId);
    expect(afterBarcodeOnly!.name).toBe('Coca-Cola Classic Cans');
    expect(afterBarcodeOnly!.pack_count).toBe(12);
    expect(afterBarcodeOnly!.photo_object_path).toBe(
      `products/${ownerId}/${COKE}.jpg`,
    );
    expect(afterBarcodeOnly!.photo_provenance).toBe('camera_read');
  });

  test('a household member’s barcode-only write inherits the (replaced) photograph (B6)', async () => {
    const receiptId = await seedReceipt(ownerId);
    const bytes = await packageFront(1);
    await write(
      ownerId,
      receiptId,
      capture(bytes, { readId: await hold(ownerId, bytes) }),
    );

    const memberReceipt = await seedReceipt(memberId);
    const result = await write(memberId, memberReceipt, BARCODE_ONLY);

    expect(result.ok).toBe(true);
    const [mine] = await recordRowsFor(memberId);
    expect(mine!.own).toBe('user');
    expect(mine!.photo_object_path).toBe(`products/${ownerId}/${COKE}.jpg`);
    expect(mine!.photo_provenance).toBe('remembered');
    expect(await storedObjects(memberId)).toEqual([]);
  });

  test('replacing the photograph moves the clock of every row that inherited it (D-090)', async () => {
    // The member's OWN row inherited the object; its clock is their photoVer.
    const receiptId = await seedReceipt(ownerId);
    const first = await packageFront(1);
    await write(
      ownerId,
      receiptId,
      capture(first, { readId: await hold(ownerId, first) }),
    );
    const memberReceipt = await seedReceipt(memberId);
    await write(memberId, memberReceipt, BARCODE_ONLY);
    const [memberBefore] = await recordRowsFor(memberId);
    expect(memberBefore!.own).toBe('user');
    await new Promise((resolve) => setTimeout(resolve, 20));

    // The owner replaces the object: the member's row names the same address,
    // so its clock moves and their `?v=` changes with it.
    const second = await packageFront(2);
    const r2 = await write(
      ownerId,
      receiptId,
      capture(second, { readId: await hold(ownerId, second) }),
    );
    expect(r2.ok).toBe(true);
    const [memberAfter] = await recordRowsFor(memberId);
    expect(memberAfter!.photo_object_path).toBe(
      `products/${ownerId}/${COKE}.jpg`,
    );
    expect(memberAfter!.updated_at.getTime()).toBeGreaterThan(
      memberBefore!.updated_at.getTime(),
    );

    // A barcode-only write by the owner afterwards uploads nothing, so the
    // member's clock stays where the replace put it: no needless refetch.
    await new Promise((resolve) => setTimeout(resolve, 20));
    await write(ownerId, receiptId, BARCODE_ONLY);
    const [memberStill] = await recordRowsFor(memberId);
    expect(memberStill!.updated_at.getTime()).toBe(
      memberAfter!.updated_at.getTime(),
    );
  });
});

describe('P6: "Use the package name" withdraws the line’s typed name, both owners', () => {
  /** The line renamed in the shared budget by its owner: two memory rows. */
  async function renamedLine(): Promise<string> {
    const receiptId = await seedReceipt(ownerId);
    await receipts(ownerId).rememberProductNames(ownerId, sharedBudgetId, [
      {
        upc: null,
        merchant: PUBLIX,
        abbreviation: COKE_LABEL,
        name: 'Our Cola',
      },
    ]);
    expect(await nameRowsFor(ownerId)).toEqual([
      { own: 'user', name: 'Our Cola' },
      { own: 'budget', name: 'Our Cola' },
    ]);
    return receiptId;
  }

  test('with the flag, both rows go and the detail read shows the record’s name as scanned', async () => {
    const receiptId = await renamedLine();
    const bytes = await packageFront(1);
    const readId = await hold(ownerId, bytes);

    const result = await write(ownerId, receiptId, {
      ...capture(bytes, { readId, nm: 'Coca-Cola Classic' }),
      replaceLineName: true,
    });

    expect(result.ok).toBe(true);
    expect(await nameRowsFor(ownerId)).toEqual([]);
    const { lines } = await receipts(ownerId).getLineItemsView(
      ownerId,
      sharedBudgetId,
      receiptId,
    );
    expect(lines[0]!.nm).toBe('Coca-Cola Classic');
    expect(lines[0]!.scn).toBe(true);
    expect('rem' in lines[0]!).toBe(false);
  });

  test('without the flag, both rows survive and the typed name still shows', async () => {
    const receiptId = await renamedLine();
    const bytes = await packageFront(1);
    const readId = await hold(ownerId, bytes);

    const result = await write(
      ownerId,
      receiptId,
      capture(bytes, { readId, nm: 'Coca-Cola Classic' }),
    );

    expect(result.ok).toBe(true);
    expect(await nameRowsFor(ownerId)).toEqual([
      { own: 'user', name: 'Our Cola' },
      { own: 'budget', name: 'Our Cola' },
    ]);
    const { lines } = await receipts(ownerId).getLineItemsView(
      ownerId,
      sharedBudgetId,
      receiptId,
    );
    expect(lines[0]!.nm).toBe('Our Cola');
    expect(lines[0]!.rem).toBe(true);
    expect('scn' in lines[0]!).toBe(false);
  });

  /** The line as `uid` reads it in `budgetId`: name plus its two marks. */
  async function lineAsSeenBy(
    uid: string,
    budgetId: string,
    receiptId: string,
  ): Promise<{ nm: string | undefined; rem: boolean; scn: boolean }> {
    const { lines } = await receipts(uid).getLineItemsView(
      uid,
      budgetId,
      receiptId,
    );
    const line = lines[0]!;
    return { nm: line.nm, rem: line.rem === true, scn: line.scn === true };
  }

  test('the withdrawal reaches the person’s other budget and the shared budget’s other member', async () => {
    // The user page's claim, end to end: a name follows the person into every
    // budget they open and a name given inside a shared budget reaches its
    // members, so Use package name takes it off the person's OTHER receipt
    // from the same store (private budget, same printed shorthand) and off
    // the member's view, and the package name shows in both places instead.
    const receiptId = await renamedLine();
    const otherReceipt = await seedReceipt(ownerId, COKE_RAW, privateBudgetId);
    expect(await lineAsSeenBy(ownerId, privateBudgetId, otherReceipt)).toEqual({
      nm: 'Our Cola',
      rem: true,
      scn: false,
    });
    expect(await lineAsSeenBy(memberId, sharedBudgetId, receiptId)).toEqual({
      nm: 'Our Cola',
      rem: true,
      scn: false,
    });
    const bytes = await packageFront(1);
    const readId = await hold(ownerId, bytes);

    const result = await write(ownerId, receiptId, {
      ...capture(bytes, { readId, nm: 'Coca-Cola Classic' }),
      replaceLineName: true,
    });

    expect(result.ok).toBe(true);
    expect(await lineAsSeenBy(ownerId, privateBudgetId, otherReceipt)).toEqual({
      nm: 'Coca-Cola Classic',
      rem: false,
      scn: true,
    });
    expect(await lineAsSeenBy(memberId, sharedBudgetId, receiptId)).toEqual({
      nm: 'Coca-Cola Classic',
      rem: false,
      scn: true,
    });
  });

  test('a name given inside a shared budget the person is not scanning in stays there', async () => {
    // The one name Use package name leaves alone. Renamed in the SHARED
    // budget (two rows), then scanned in the person's PRIVATE budget with the
    // flag: the person's own row goes, but the shared budget's row is not
    // this budget's to withdraw, so the shared budget keeps the typed name
    // for the person and the member alike, while the private budget shows the
    // package name.
    const sharedReceipt = await renamedLine();
    const privateReceipt = await seedReceipt(
      ownerId,
      COKE_RAW,
      privateBudgetId,
    );

    const result = await write(
      ownerId,
      privateReceipt,
      {
        ...capture(await packageFront(1), { nm: 'Coca-Cola Classic' }),
        replaceLineName: true,
      },
      privateBudgetId,
    );

    expect(result.ok).toBe(true);
    expect(await nameRowsFor(ownerId)).toEqual([
      { own: 'budget', name: 'Our Cola' },
    ]);
    expect(
      await lineAsSeenBy(ownerId, privateBudgetId, privateReceipt),
    ).toEqual({ nm: 'Coca-Cola Classic', rem: false, scn: true });
    expect(await lineAsSeenBy(ownerId, sharedBudgetId, sharedReceipt)).toEqual({
      nm: 'Our Cola',
      rem: true,
      scn: false,
    });
    expect(await lineAsSeenBy(memberId, sharedBudgetId, sharedReceipt)).toEqual(
      {
        nm: 'Our Cola',
        rem: true,
        scn: false,
      },
    );
  });

  test('a refused write withdraws nothing', async () => {
    // The flag rides a write that is refused (a foreign read): the transaction
    // commits nothing, the typed name included.
    const receiptId = await renamedLine();
    const bytes = await packageFront(1);
    const readId = await hold(memberId, bytes);

    const result = await write(ownerId, receiptId, {
      ...capture(bytes, { readId }),
      replaceLineName: true,
    });

    expect(result).toEqual({ ok: false, refusal: 'read_unusable' });
    expect(await nameRowsFor(ownerId)).toHaveLength(2);
  });
});
