/**
 * Serving one person's private photograph to another person, proved against a
 * real Postgres, real `budget_access` rows and real files (barcode identity
 * milestone, slice C.6; requirements R17 and R13, decision B6).
 *
 * THIS ROUTE IS THE TRIPWIRE OF THE MILESTONE. The object path embeds the
 * PHOTOGRAPHER's user id, and B6 has a household member INHERIT their budget's
 * photograph, so the route serves an object under another person's prefix on
 * the strength of budget membership. The claim is therefore not "the handler
 * works" but "membership is what decides, and nothing else is said to anyone
 * else", and neither half can be proved with the lookup stubbed:
 *
 *   - a member of the budget GETS the photograph the other member took;
 *   - a stranger to that photograph gets 404 and no path, in the body or the
 *     headers - the object exists, and they learn nothing about it;
 *   - a read-only member gets the same 404, because the lookup requires edit;
 *   - a non-member never reaches the lookup at all;
 *   - no path and no identity offered by the caller changes any of it.
 *
 * ONE SEAM ONLY: `authMiddleware`, which needs a Firebase token this test has
 * no emulator for, is replaced by a header carrying the PostgreSQL user id.
 * Everything under it is the real thing - the real `requireBudgetAccess`
 * against real rows, the real repository statement, the real storage driver and
 * the real route - because every one of them is part of the answer being
 * checked. The in-process route tests
 * (`src/routes/__tests__/receipts-product-record-route.test.ts`) cover the same
 * route's wiring with the lookup stubbed; a pass there is not a claim about
 * access, and this file is where that claim lives.
 *
 * DB-direct (real Postgres, no emulator), matching the other receipt-*
 * integration tests, and each integration file runs in its own `bun test`
 * process, so the module mock below cannot reach another file.
 */

import {
  describe,
  test,
  expect,
  beforeAll,
  afterAll,
  beforeEach,
  afterEach,
  mock,
  spyOn,
} from 'bun:test';
import { randomUUID } from 'crypto';
import { mkdtemp, mkdir, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { Hono } from 'hono';
import type { Context, Next } from 'hono';

process.env.DATABASE_URL ||= 'postgresql://localhost:5432/my_eb_app_dev';
process.env.FIREBASE_PROJECT_ID ||= 'test-project';
process.env.FRONTEND_URL ||= 'http://localhost:3000';
process.env.NODE_ENV ||= 'test';
process.env.GEMINI_API_KEY ||= 'test';

const { sql } = await import('../src/db/config');

/** The identity seam, and the only one: who is asking, from a header. */
mock.module('../src/middleware/auth', () => ({
  authMiddleware: async (c: Context, next: Next) => {
    const pgUserId = c.req.header('x-test-pg-user');
    if (!pgUserId) return c.json({ error: 'Unauthorized' }, 401);
    c.set('user', { uid: `firebase_${pgUserId}` });
    c.set('pgUserId', pgUserId);
    await next();
  },
  requirePremium: async (_c: Context, next: Next) => {
    await next();
  },
}));

const { default: receiptsApp } = await import('../src/routes/receipts');
const { createReceiptRepository } = await import(
  '../src/repositories/receipt.repository'
);
const { createReceiptProductRecordRepository } = await import(
  '../src/repositories/receipt-product-record.repository'
);
const { redisService } = await import('../src/services/redis');

const app = new Hono();
app.route('/api', receiptsApp);

/** Coca-Cola, whose check digit holds (gtin ground truth section 2). */
const COKE = '00049000028911';
/** A second trade item, for "another product's object" as a real address. */
const HUMMUS = '00040822346131';

const RUN_ID = randomUUID().slice(0, 8);

let photographerId: string;
let memberId: string;
let viewerId: string;
let outsiderId: string;
let householdBudgetId: string;
let outsiderBudgetId: string;
let dir: string;
let publishSpy: ReturnType<typeof spyOn>;

/** The bytes the photographer's camera produced, and nobody else's. */
const FRONT_OF_PACKAGE = Buffer.from(
  'the front of a Coca-Cola package, as one person photographed it',
);

/**
 * Its thumbnail, which is what this route serves (C.7).
 *
 * DIFFERENT BYTES ON PURPOSE. C.2 files both variants on every capture and the
 * only thing that renders either is R17's small leading row thumbnail, so
 * serving the full-size image downloaded a 2000px JPEG per product on every
 * receipt open. Which of the two comes back has to be a fact a test reads, not
 * one it infers, or the same regression returns unnoticed.
 */
const FRONT_OF_PACKAGE_THUMBNAIL = Buffer.from(
  'the 320px thumbnail of that same package front',
);

const photoUrl = (budgetId: string, gtin: string) =>
  `/api/budgets/${budgetId}/receipts/product-photos/${gtin}`;

function asUser(pgUserId: string): RequestInit {
  return { headers: { 'x-test-pg-user': pgUserId } };
}

async function makeUser(label: string): Promise<string> {
  const id = randomUUID();
  await sql`
    INSERT INTO users (id, firebase_uid, email)
    VALUES (${id}, ${`firebase_${id}`},
            ${`receipt-photo-route-${label}-${RUN_ID}@example.com`})
  `;
  return id;
}

/** File real bytes at a real object path, through the fs storage driver. */
async function fileObject(path: string, bytes: Buffer): Promise<void> {
  const full = join(dir, path);
  await mkdir(join(full, '..'), { recursive: true });
  await writeFile(full, bytes);
}

/** Nothing in the answer may name the photograph, its owner or its address. */
async function revealsNothing(res: Response): Promise<void> {
  const body = await res.text();
  const headers = JSON.stringify([...res.headers.entries()]);
  for (const secret of ['products/', photographerId, memberId, COKE, 'jpg']) {
    expect(body).not.toContain(secret);
    expect(headers).not.toContain(secret);
  }
}

/**
 * One shopping trip whose single line the photographer scanned: a receipt, a
 * printed line, and the scan that binds them to the trade item. Written through
 * the real repositories, so the read under test resolves the same way a real
 * receipt does.
 */
async function seedScannedReceipt(): Promise<string> {
  const options = { firebaseUid: `firebase_${photographerId}` };
  const receiptRepository = createReceiptRepository(options);
  const receipt = await receiptRepository.create(
    photographerId,
    householdBudgetId,
    {
      pst: 'C',
      mer: 'PUBLIX',
      merN: 'PUBLIX',
      dt: '2026-08-12',
      sub: 749,
      tot: 749,
      fp: `fp-${randomUUID().slice(0, 12)}`,
      createdBy: photographerId,
    },
  );
  await receiptRepository.insertLineItems(
    photographerId,
    householdBudgetId,
    receipt!.id,
    [{ line: 1, raw: 'COKE CLASSIC 12PK', tot: 749 }],
  );
  await createReceiptProductRecordRepository(options).recordScan(
    photographerId,
    householdBudgetId,
    { receiptId: receipt!.id, lineNo: 1 },
    {
      gtin: COKE,
      gtinSrc: 'decoder_verified',
      photo: `products/${photographerId}/${COKE}.jpg`,
      photoSrc: 'camera_read',
    },
  );
  return receipt!.id;
}

beforeAll(async () => {
  photographerId = await makeUser('photographer');
  memberId = await makeUser('member');
  viewerId = await makeUser('viewer');
  outsiderId = await makeUser('outsider');
  householdBudgetId = randomUUID();
  outsiderBudgetId = randomUUID();
  await sql`
    INSERT INTO budgets (id, name, currency) VALUES
      (${householdBudgetId}, 'Household', 'USD'),
      (${outsiderBudgetId}, 'Somebody else', 'USD')
  `;
  const email = (id: string) =>
    `receipt-photo-route-${id.slice(0, 8)}-${RUN_ID}@example.com`;
  await sql`
    INSERT INTO budget_access
      (budget_id, shared_with_user_id, shared_with_email, permission, accepted_at)
    VALUES
      (${householdBudgetId}, ${photographerId}, ${email(photographerId)}, 'owner', NOW()),
      (${householdBudgetId}, ${memberId}, ${email(memberId)}, 'edit', NOW()),
      (${householdBudgetId}, ${viewerId}, ${email(viewerId)}, 'view', NOW()),
      (${outsiderBudgetId}, ${outsiderId}, ${email(outsiderId)}, 'owner', NOW())
  `;
});

afterAll(async () => {
  // THE RECORDS GO FIRST, and before their owners, because deleting the people
  // does not take them: `owner_user_id` is cleared rather than cascaded (R15
  // keeps a product fact and drops the person), so a user deleted first leaves
  // a row owned by nobody, which nothing can then find by budget or by person.
  // Only a budget-owned row cascades. Proved by counting rows in the harness
  // database after a run rather than by reading the migration.
  const budgets = [householdBudgetId, outsiderBudgetId];
  const users = [photographerId, memberId, viewerId, outsiderId];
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
  await sql`DELETE FROM budgets WHERE id = ANY(${budgets}::uuid[])`;
  await sql`DELETE FROM users WHERE id = ANY(${users}::uuid[])`;
});

beforeEach(async () => {
  // Nothing here publishes to a client, and the harness's Redis is not this
  // test's subject: the same seam C.2's integration suite uses.
  publishSpy = spyOn(redisService, 'publish').mockImplementation(
    () => Promise.resolve() as Promise<never>,
  );
  dir = await mkdtemp(join(tmpdir(), 'product-photo-route-int-'));
  process.env.RECEIPT_STORAGE_DIR = dir;
  const budgets = [householdBudgetId, outsiderBudgetId];
  const users = [photographerId, memberId, viewerId, outsiderId];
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
  // What a scan in a SHARED budget leaves behind: the household's record row,
  // pointing at the object the photographer's camera produced (B5, B6). The
  // member below has no row of their own, which is precisely the inheritance
  // case - their scan would read this one.
  await fileObject(`products/${photographerId}/${COKE}.jpg`, FRONT_OF_PACKAGE);
  await fileObject(
    `products/${photographerId}/${COKE}_thumb.jpg`,
    FRONT_OF_PACKAGE_THUMBNAIL,
  );
  await sql`
    INSERT INTO receipt_product_records
      (owner_budget_id, gtin, gtin_provenance, photo_object_path, photo_provenance)
    VALUES (${householdBudgetId}, ${COKE}, 'decoder_verified',
            ${`products/${photographerId}/${COKE}.jpg`}, 'camera_read')
  `;
});

afterEach(async () => {
  publishSpy.mockRestore();
  await rm(dir, { recursive: true, force: true });
  delete process.env.RECEIPT_STORAGE_DIR;
});

describe('B6: a household member inherits the photograph', () => {
  test('a member GETS the photograph the other member took', async () => {
    // The positive case, and the one the slice exists for. This member has
    // never photographed this package and does not know whose prefix the object
    // sits under - the budget they share is the whole of their claim to it.
    const res = await app.request(
      photoUrl(householdBudgetId, COKE),
      asUser(memberId),
    );

    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('image/jpeg');
    // The THUMBNAIL, derived from the stored path after it passed every check
    // (C.7). The full-size object is on disk beside it and is not served.
    expect(Buffer.from(await res.arrayBuffer())).toEqual(
      FRONT_OF_PACKAGE_THUMBNAIL,
    );
  });

  test('the photographer gets it too, through the same route', async () => {
    // The positive control that makes every refusal below about permission
    // rather than about the route or the fixture.
    const res = await app.request(
      photoUrl(householdBudgetId, COKE),
      asUser(photographerId),
    );
    expect(res.status).toBe(200);
    expect(Buffer.from(await res.arrayBuffer())).toEqual(
      FRONT_OF_PACKAGE_THUMBNAIL,
    );
  });
});

describe('a stranger to the photograph learns nothing', () => {
  test('asking in their OWN budget answers 404 with no path', async () => {
    // The object exists, its bytes are on disk, and this caller passes every
    // gate on their own budget. What they do not have is a record row this
    // lookup will match, and the answer says nothing else: not the path, not
    // that an object is there, not that somebody else has one.
    const res = await app.request(
      photoUrl(outsiderBudgetId, COKE),
      asUser(outsiderId),
    );

    expect(res.status).toBe(404);
    await revealsNothing(res);
  });

  test('asking in the HOUSEHOLD budget never reaches the lookup', async () => {
    const res = await app.request(
      photoUrl(householdBudgetId, COKE),
      asUser(outsiderId),
    );

    expect(res.status).toBe(403);
    await revealsNothing(res);
  });

  test('a read-only member of the budget is told nothing either', async () => {
    // The lookup requires EDIT, and it is the whole authorization: a member who
    // may not record a scan is refused the way a stranger is - 404, revealing
    // nothing - rather than with an answer that reports the photograph exists.
    const res = await app.request(
      photoUrl(householdBudgetId, COKE),
      asUser(viewerId),
    );

    expect(res.status).toBe(404);
    await revealsNothing(res);
  });
});

describe('nothing the caller offers changes the answer', () => {
  test('a supplied object path reaches nothing', async () => {
    // A client that could name an object path could name somebody else's. The
    // request carries a trade item; the address is derived from it and from the
    // person the middleware authenticated.
    const res = await app.request(
      `${photoUrl(outsiderBudgetId, COKE)}` +
        `?path=products/${photographerId}/${COKE}.jpg`,
      asUser(outsiderId),
    );

    expect(res.status).toBe(404);
    await revealsNothing(res);
  });

  test('a foreign pgUserId is not an identity', async () => {
    const res = await app.request(
      `${photoUrl(outsiderBudgetId, COKE)}?pgUserId=${memberId}`,
      { headers: { 'x-test-pg-user': outsiderId, 'x-pg-user-id': memberId } },
    );

    expect(res.status).toBe(404);
    await revealsNothing(res);
  });

  test('a row pointing at another trade item’s object serves nothing', async () => {
    // A restored backup is the documented way a row comes to hold a path this
    // app never derived. The member below passes every check; the path does not.
    // Both variants are filed, so the refusal is the CHECK rather than a file
    // that happened not to be there.
    await fileObject(
      `products/${photographerId}/${HUMMUS}.jpg`,
      Buffer.from('a different package entirely'),
    );
    await fileObject(
      `products/${photographerId}/${HUMMUS}_thumb.jpg`,
      Buffer.from('the thumbnail of a different package entirely'),
    );
    await sql`
      UPDATE receipt_product_records
      SET photo_object_path = ${`products/${photographerId}/${HUMMUS}.jpg`}
      WHERE owner_budget_id = ${householdBudgetId}::uuid AND gtin = ${COKE}
    `;

    const res = await app.request(
      photoUrl(householdBudgetId, COKE),
      asUser(memberId),
    );

    expect(res.status).toBe(404);
    await revealsNothing(res);
  });
});

describe('the receipt’s product-record read stops handing out the path (C.6)', () => {
  test('a member reading a receipt’s products gets the record and NO path', async () => {
    // The sibling read has withheld the path from the start. This one was
    // handing the photographer's address to every member of the budget - so the
    // record has to arrive, photograph and all, with only its address missing:
    // an assertion over an empty list would prove nothing.
    const receiptId = await seedScannedReceipt();

    const res = await app.request(
      `/api/budgets/${householdBudgetId}/receipts/${receiptId}/product-records`,
      asUser(memberId),
    );

    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      products: Array<{ line: number; rec: Record<string, unknown> }>;
    };
    expect(body.products).toHaveLength(1);
    const rec = body.products[0]!.rec;
    expect(rec.gtin).toBe(COKE);
    // The photograph is still announced - the client needs to know there is one
    // to fetch - and only its address is gone. Its VERSION rides with it
    // (photo-first capture B.2, P4): the row's clock as an ISO string, which
    // the client appends to the photo URL so a replaced photograph shows.
    expect(rec.photoSrc).toBe('camera_read');
    expect(typeof rec.photoVer).toBe('string');
    expect(Number.isNaN(Date.parse(rec.photoVer as string))).toBe(false);
    expect('photo' in rec).toBe(false);
    const raw = JSON.stringify(body);
    expect(raw).not.toContain('products/');
    expect(raw).not.toContain(photographerId);
  });

  test('and neither does the SCAN WRITE that inherits it (C.7)', async () => {
    // The leak C.6 left behind, over real rows: the member records a
    // decode-only scan of a package their household already photographed, so
    // the record the write returns is the one that just inherited the
    // PHOTOGRAPHER's path - `products/{another person's pgUserId}/{gtin}.jpg`.
    // The write was returning it unfiltered while the read beside it stripped
    // the same value.
    const receiptId = await seedScannedReceipt();

    const res = await app.request(
      `/api/budgets/${householdBudgetId}/receipts/${receiptId}/lines/1/product-record`,
      {
        method: 'POST',
        headers: {
          'x-test-pg-user': memberId,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ gtin: COKE, gtinSrc: 'decoder_verified' }),
      },
    );

    expect(res.status).toBe(200);
    const body = (await res.json()) as { record: Record<string, unknown> };
    // The inheritance really happened - an assertion over a record with no
    // photograph would prove nothing.
    expect(body.record.photoSrc).toBe('remembered');
    expect('photo' in body.record).toBe(false);
    const raw = JSON.stringify(body);
    expect(raw).not.toContain('products/');
    expect(raw).not.toContain(photographerId);
  });
});
