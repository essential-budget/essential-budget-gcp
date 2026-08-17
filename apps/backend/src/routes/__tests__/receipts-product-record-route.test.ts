/**
 * In-process HTTP tests for the product-record routes (barcode identity A.5,
 * C.5, C.6; photo-first capture B.2, P3/P4/P6).
 *
 * These cover the wiring and the boundary of the WRITE
 * (`POST .../lines/:lineNo/product-record`) and the two reads beside it: that
 * the POST validates the STRICT shared request and hands `recordProductCapture`
 * the PostgreSQL user id, the line the scan was made on and the validated
 * request; that a body naming a provenance is refused 400 rather than stripped;
 * that each refusal the write can answer maps to its status (404 for a line
 * the caller may not write to, 409 with the "take the photo again" message for
 * a held read that cannot be consumed); that the daily bound is on the requests
 * that carry BYTES and only those; and that no answer carries the photograph's
 * object path.
 *
 * The write's collaborators are doubled through the service's OWN injection
 * table (`productCaptureDeps`), never `mock.module`: the transaction runs the
 * callback inline, the repositories are stubs that record what they were
 * asked, and the photo store is the REAL `storeFrontOfPackagePhoto` over a real
 * temp directory, so "the bytes really landed at the derived path" stays a
 * fact this file reads. The order inside the write, the provenance derivation
 * and the transaction seam are the service's own suite's
 * (`receipt-product-capture.service.test.ts`); the rows, the lock and the
 * object on disk against a real Postgres are the integration suites'.
 *
 * WHAT THEY DO NOT COVER, deliberately: `requireBudgetAccess` is stubbed here,
 * as it is in every in-process route test in this directory, so R5's "a `view`
 * member gets 403" is proven over real middleware and a real database in
 * `integration-tests/receipt-product-scan-route.test.ts`; what this file holds
 * about the gate is the registration, read off the handler's own source. The
 * PRECEDENCE these routes lean on - the person's record row answering before
 * their budget's - is SQL, and it is proven against a real Postgres in
 * `integration-tests/receipt-product-photo.test.ts` (C.2).
 */

import {
  describe,
  it,
  expect,
  beforeEach,
  afterEach,
  afterAll,
  mock,
  spyOn,
} from 'bun:test';
import type { Context, Next } from 'hono';
import { Hono } from 'hono';
import { mkdtemp, mkdir, rm, readdir, readFile, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import type postgres from 'postgres';
import sharp from 'sharp';
import type { PackageReadFacts } from '@my-eb-app/shared/schemas/budget-tracker';

process.env.DATABASE_URL ||= 'postgresql://localhost:5432/unused';
process.env.FIREBASE_PROJECT_ID ||= 'test-project';
process.env.FRONTEND_URL ||= 'http://localhost:3000';
process.env.NODE_ENV ||= 'test';
process.env.GEMINI_API_KEY ||= 'test';

const realModule = await import(
  '../../repositories/receipt-product-record.repository'
);
const RealRepository = realModule.ReceiptProductRecordRepository;
const realCreate = realModule.createReceiptProductRecordRepository;
let routeMockActive = true;
afterAll(() => {
  routeMockActive = false;
});

// The same id every in-process test of this router uses: the middleware closure
// baked into the router belongs to whichever file imported `../receipts` first,
// so a different constant here would fail only in the full-suite order.
const PG_USER_ID = '11111111-1111-4111-8111-111111111111';
const BUDGET = '22222222-2222-4222-8222-222222222222';
const RECEIPT = '77777777-7777-4777-8777-777777777777';
const READ_ID = '55555555-5555-4555-8555-555555555555';

/** Coca-Cola, whose check digit holds (gtin ground truth section 2). */
const COKE = '00049000028911';

const record = {
  id: 'rec-1',
  own: 'user' as const,
  gtin: COKE,
  gtinSrc: 'decoder_verified' as const,
  nm: 'Coca-Cola Classic',
  nmSrc: 'camera_read' as const,
};

/**
 * What C.2's lookup answers. `mine: false` is the household case: the
 * photograph is on the BUDGET's record row, taken by somebody else, and this
 * caller has no row of their own yet.
 */
type StoredPhotoAnswer = {
  path: string;
  provenance: 'camera_read' | 'remembered';
  mine: boolean;
} | null;

/** The line the scan is recorded on, as the write reads it first. */
const SCANNED_LINE = {
  rawText: 'COKE CLASSIC 12PK',
  upc: null,
  merchant: 'PUBLIX',
};

const repoStub = {
  recordScan: mock(async (): Promise<unknown> => record),
  findScannedLine: mock(async (): Promise<unknown> => SCANNED_LINE),
  findPairedProductsForReceipt: mock(
    async (): Promise<Map<number, unknown>> => new Map([[1, record]]),
  ),
  findStoredPhoto: mock(async (): Promise<StoredPhotoAnswer> => null),
  // The clock bump after a replace (D-090): counted, so a capture that
  // uploaded is seen to call it and a barcode-only write is seen not to.
  touchPhotoInheritors: mock(async (): Promise<number> => 0),
};

/** The held-read repository, doubled: what the lock answers, what was consumed. */
const packageReadStub = {
  lockUsable: mock(
    async (): Promise<{ id: string; facts: PackageReadFacts } | null> => null,
  ),
  consume: mock(async (): Promise<unknown> => ({ id: READ_ID })),
};

/** The receipt repository, doubled for the one call the write makes (P6). */
const receiptsStub = {
  rememberProductNames: mock(async (): Promise<void> => {}),
};

mock.module('../../middleware/auth', () => ({
  authMiddleware: async (c: Context, next: Next) => {
    c.set('user', { uid: 'fb-uid' });
    c.set('pgUserId', PG_USER_ID);
    await next();
  },
  // Not exercised here (neither product-record route is premium-gated), but
  // the receipts module registers `requirePremium` on its sync routes at IMPORT
  // time, and `mock.module` is process-global: in the pinned full-suite order
  // whichever file's closure is baked into the router answers for every later
  // file. So this one behaves like the real gate - it consults the subscription
  // service AT CALL TIME through a dynamic import, so a later file's mock of
  // that service is what actually answers - instead of waving every caller
  // through and turning another file's premium tests green for the wrong
  // reason. It did exactly that before this comment existed.
  requirePremium: async (c: Context, next: Next) => {
    const { createSubscriptionService } = await import(
      '../../lib/services/subscription.service'
    );
    const status =
      await createSubscriptionService().getSubscriptionStatus(PG_USER_ID);
    if (!status.isPremium) {
      return c.json(
        {
          error: 'Premium subscription required',
          code: 'SUBSCRIPTION_REQUIRED',
          message: 'This feature requires an active premium subscription.',
          isPremium: false,
        },
        403,
      );
    }
    c.set('user', { uid: 'fb-uid' });
    c.set('pgUserId', PG_USER_ID);
    await next();
  },
}));

/**
 * Still a stub, but one that can REFUSE by permission. `deniedPermissions` lets
 * a test say "this caller may not edit" and watch a route answer 403, which is
 * the only way an in-process test can show WHICH gate a new route was
 * registered with. It proves the registration, never the real middleware:
 * that is still the integration suite's.
 */
const deniedPermissions = new Set<string>();

mock.module('../../utils/access-control', () => ({
  requireBudgetAccess:
    (permission: string) => async (c: Context, next: Next) => {
      if (deniedPermissions.has(permission)) {
        return c.json({ error: 'Forbidden' }, 403);
      }
      c.set('budgetId', c.req.param('budgetId'));
      c.set('pgUserId', PG_USER_ID);
      await next();
    },
}));

mock.module('../../db/config', () => ({
  sql: () => Promise.resolve([]),
  transaction: async (cb: (tx: unknown) => unknown) =>
    cb(() => Promise.resolve([])),
  checkConnection: async () => true,
  closeConnection: async () => {},
}));

mock.module('../../repositories/receipt-product-record.repository', () => ({
  ReceiptProductRecordRepository: RealRepository,
  createReceiptProductRecordRepository: (
    ...args: Parameters<typeof realCreate>
  ) =>
    routeMockActive
      ? (repoStub as unknown as ReturnType<typeof realCreate>)
      : realCreate(...args),
}));

const { default: receiptsApp } = await import('../receipts');
// Imported dynamically, like the router above: a static import would pull in
// `db/config` before the environment at the top of this file is set.
const { frontOfPackagePhotoDeps, storeFrontOfPackagePhoto } = await import(
  '../../services/receipt-image.service'
);
const { productCaptureDeps, CAPTURE_READ_UNUSABLE_MESSAGE } = await import(
  '../../services/receipt-product-capture.service'
);
const { redisService } = await import('../../services/redis');
const { RATE_LIMITS } = await import('../../utils/rate-limiter');

// ---------------------------------------------------------------------------
// The write's collaborators, doubled through the service's OWN table for the
// WHOLE file (B.2). The transaction runs the callback inline with a marker
// client, the two child repositories are the stubs above, and the photo store
// is the REAL one over the temp directory each describe sets up: the route
// test keeps proving that the bytes a client sent land at the derived path,
// while the order and the seam are the service suite's.
// ---------------------------------------------------------------------------

const TX = { tag: 'tx' } as unknown as postgres.TransactionSql;
const realCaptureDeps = { ...productCaptureDeps };
productCaptureDeps.withTransaction = (async (
  callback: (tx: postgres.TransactionSql, options: unknown) => Promise<unknown>,
  options?: Record<string, unknown>,
) =>
  callback(TX, {
    ...options,
    transactionClient: TX,
    eventQueue: [],
  })) as unknown as typeof productCaptureDeps.withTransaction;
productCaptureDeps.productRecords = (() =>
  repoStub) as unknown as typeof productCaptureDeps.productRecords;
productCaptureDeps.packageReads = (() =>
  packageReadStub) as unknown as typeof productCaptureDeps.packageReads;
productCaptureDeps.receipts = (() =>
  receiptsStub) as unknown as typeof productCaptureDeps.receipts;
productCaptureDeps.storePhoto = storeFrontOfPackagePhoto;

afterAll(() => {
  Object.assign(productCaptureDeps, realCaptureDeps);
});

/**
 * Pin the rate limiter's answer by pinning what its counter reads.
 *
 * `checkRateLimit` counts in Redis and FAILS CLOSED when Redis is unavailable,
 * so a byte-carrying test that left it alone would pass or 429 depending on
 * whether a container happened to be running - green here, red in CI, for a
 * reason that has nothing to do with the route. Spying on the singleton is the
 * same seam C.2's integration suite uses on `publish`, and it makes both
 * answers deliberate.
 */
function pinRateCounter(count: number) {
  return spyOn(redisService, 'getPublisher').mockReturnValue({
    incr: async () => count,
    expire: async () => 1,
    ttl: async () => 3600,
  } as unknown as ReturnType<typeof redisService.getPublisher>);
}

const app = new Hono();
app.route('/api', receiptsApp);

const scanUrl = (lineNo: number | string) =>
  `/api/budgets/${BUDGET}/receipts/${RECEIPT}/lines/${lineNo}/product-record`;

const post = (body: unknown, lineNo: number | string = 1) =>
  app.request(scanUrl(lineNo), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

/** A real, small JPEG, so the sharp pipeline runs rather than being mocked. */
async function packageFront(seed = 1): Promise<Buffer> {
  const width = 32;
  const height = 40;
  const data = Buffer.alloc(width * height * 3);
  for (let i = 0; i < data.length; i++) data[i] = (i * 7 + seed * 31) % 256;
  return sharp(data, { raw: { width, height, channels: 3 } })
    .jpeg()
    .toBuffer();
}

/** A capture carrying a real JPEG, with whatever the case confirms. */
async function capture(
  extra: Record<string, unknown> = {},
): Promise<Record<string, unknown>> {
  return {
    photoData: {
      mimeType: 'image/jpeg',
      base64: (await packageFront()).toString('base64'),
    },
    ...extra,
  };
}

/**
 * The facts the write handed `recordScan`. Read through one helper because
 * what every case below is really asking is the same question: what did the
 * SERVER decide to store, given what the client sent.
 */
function recordedFacts(): Record<string, unknown> {
  const call = repoStub.recordScan.mock.calls[0] as unknown as unknown[];
  return call[3] as Record<string, unknown>;
}

const DECODE_ONLY = { gtin: COKE, gtinSrc: 'decoder_verified' };

beforeEach(() => {
  repoStub.recordScan.mockClear();
  repoStub.findScannedLine.mockClear();
  repoStub.findPairedProductsForReceipt.mockClear();
  repoStub.findStoredPhoto.mockClear();
  repoStub.touchPhotoInheritors.mockClear();
  packageReadStub.lockUsable.mockClear();
  packageReadStub.consume.mockClear();
  receiptsStub.rememberProductNames.mockClear();
  repoStub.recordScan.mockResolvedValue(record);
  repoStub.findScannedLine.mockResolvedValue(SCANNED_LINE);
  repoStub.findPairedProductsForReceipt.mockResolvedValue(
    new Map([[1, record]]),
  );
  repoStub.findStoredPhoto.mockResolvedValue(null);
  packageReadStub.lockUsable.mockResolvedValue(null);
  packageReadStub.consume.mockResolvedValue({ id: READ_ID });
  deniedPermissions.clear();
});

describe('POST /receipts/:receiptId/lines/:lineNo/product-record', () => {
  let dir: string;
  let rateSpy: ReturnType<typeof pinRateCounter>;
  const realStorageDir = process.env.RECEIPT_STORAGE_DIR;
  const realProductRecords = frontOfPackagePhotoDeps.productRecords;

  beforeEach(async () => {
    // Well under the cap: these cases are about the write, not the limit.
    rateSpy = pinRateCounter(1);
    dir = await mkdtemp(join(tmpdir(), 'product-record-route-'));
    process.env.RECEIPT_STORAGE_DIR = dir;
    // C.2's OWN injection point, used rather than a second `mock.module`.
    // `storeFrontOfPackagePhoto` captured the real repository factory when
    // `receipt-image.service` was first imported, and in the pinned full-suite
    // order that import can happen in an EARLIER file - before this file's
    // module mock exists. Assigning the dep is read at call time, so it holds
    // in either order.
    frontOfPackagePhotoDeps.productRecords = () =>
      repoStub as unknown as ReturnType<typeof realProductRecords>;
  });

  afterEach(async () => {
    rateSpy.mockRestore();
    await rm(dir, { recursive: true, force: true });
  });

  afterAll(() => {
    frontOfPackagePhotoDeps.productRecords = realProductRecords;
    if (realStorageDir === undefined) delete process.env.RECEIPT_STORAGE_DIR;
    else process.env.RECEIPT_STORAGE_DIR = realStorageDir;
  });

  it('records a barcode-only scan against the line, with the PostgreSQL user id', async () => {
    const res = await post(DECODE_ONLY);

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ record });
    // The line is read first, then the record written: `pgUserId` first,
    // never the Firebase uid, and the line the scan was made on rather than
    // anything the body claims about identity.
    expect(repoStub.findScannedLine).toHaveBeenCalledWith(PG_USER_ID, BUDGET, {
      receiptId: RECEIPT,
      lineNo: 1,
    });
    expect(repoStub.recordScan).toHaveBeenCalledWith(
      PG_USER_ID,
      BUDGET,
      { receiptId: RECEIPT, lineNo: 1 },
      { gtin: COKE, gtinSrc: 'decoder_verified' },
    );
    // No read to lock or consume, no name-memory row touched, no bytes, and
    // no clock moved (nothing was uploaded, so no inheritor refetches).
    expect(packageReadStub.lockUsable).not.toHaveBeenCalled();
    expect(packageReadStub.consume).not.toHaveBeenCalled();
    expect(receiptsStub.rememberProductNames).not.toHaveBeenCalled();
    expect(repoStub.touchPhotoInheritors).not.toHaveBeenCalled();
    await expect(readdir(join(dir, 'products'))).rejects.toBeDefined();
  });

  it('refuses a body that names a provenance, at the top level and inside the capture (P3)', async () => {
    // STRICT, not silent: a stripped `nmSrc: 'camera_read'` would look like a
    // client that never claimed anything, on the one value that decides what
    // may leave a budget (B10).
    for (const body of [
      { ...DECODE_ONLY, nm: 'Coca-Cola Classic', nmSrc: 'camera_read' },
      {
        ...DECODE_ONLY,
        capture: await capture({
          nm: 'Coca-Cola Classic',
          nmSrc: 'camera_read',
        }),
      },
      {
        ...DECODE_ONLY,
        capture: await capture({
          sizeQuantity: 12,
          sizeUnit: 'floz',
          sizeSrc: 'camera_read',
        }),
      },
    ]) {
      const res = await post(body);
      expect(res.status).toBe(400);
    }
    expect(repoStub.recordScan).not.toHaveBeenCalled();
    expect(repoStub.findScannedLine).not.toHaveBeenCalled();
  });

  it('refuses a GTIN whose check digit does not hold, with a message', async () => {
    // The shared contract answers at the boundary in words a client can show,
    // instead of the caller meeting a constraint name in a failed transaction.
    const res = await post({
      gtin: '00040822346130',
      gtinSrc: 'decoder_verified',
    });

    expect(res.status).toBe(400);
    expect(JSON.stringify(await res.json())).toContain('check digit');
    expect(repoStub.recordScan).not.toHaveBeenCalled();
  });

  it('refuses a confirmed name that still carries the size (B2)', async () => {
    const res = await post({
      ...DECODE_ONLY,
      capture: await capture({ nm: 'Coca-Cola 12 fl oz' }),
    });

    expect(res.status).toBe(400);
    expect(JSON.stringify(await res.json())).toContain('size');
    expect(repoStub.recordScan).not.toHaveBeenCalled();
  });

  it('refuses a GTIN origin other than the decoder’s', async () => {
    const res = await post({ gtin: COKE, gtinSrc: 'typed' });
    expect(res.status).toBe(400);
    expect(repoStub.recordScan).not.toHaveBeenCalled();
  });

  it('a capture: hashes the bytes, locks the read, files the photograph and derives the facts', async () => {
    packageReadStub.lockUsable.mockResolvedValue({
      id: READ_ID,
      facts: {
        nm: 'Coca-Cola Classic',
        sizeQuantity: 12,
        sizeUnit: 'floz',
        packCount: null,
      },
    });
    const body = {
      ...DECODE_ONLY,
      capture: await capture({
        readId: READ_ID,
        nm: 'Coca-Cola Classic',
        sizeQuantity: 12,
        sizeUnit: 'floz',
        packCount: 12,
      }),
    };

    const res = await post(body);

    expect(res.status).toBe(200);
    // The lock is asked with the SHA-256 of the decoded bytes the client sent.
    const photoBytes = Buffer.from(
      (body.capture as { photoData: { base64: string } }).photoData.base64,
      'base64',
    );
    const { createHash } = await import('crypto');
    expect(packageReadStub.lockUsable).toHaveBeenCalledWith(
      PG_USER_ID,
      BUDGET,
      READ_ID,
      createHash('sha256').update(photoBytes).digest('hex'),
    );
    // The provenance is the SERVER'S: equal to the read is camera_read, an
    // added pack count makes the size typed, and the photograph's address is
    // derived from the person and the trade item (never sent).
    const facts = recordedFacts();
    expect(facts.nm).toBe('Coca-Cola Classic');
    expect(facts.nmSrc).toBe('camera_read');
    expect(facts.sizeSrc).toBe('typed');
    expect(facts.photo).toBe(`products/${PG_USER_ID}/${COKE}.jpg`);
    expect(facts.photoSrc).toBe('camera_read');
    // The bytes really landed, through the real sharp pipeline, and the read
    // was consumed.
    const written = await readdir(join(dir, 'products', PG_USER_ID));
    expect(written.sort()).toEqual([`${COKE}.jpg`, `${COKE}_thumb.jpg`]);
    expect(packageReadStub.consume).toHaveBeenCalledWith(PG_USER_ID, READ_ID);
    // The bytes changed under an address other rows may point at: their
    // clocks move too (D-090), for this person's own record of the trade item.
    expect(repoStub.touchPhotoInheritors).toHaveBeenCalledWith(
      PG_USER_ID,
      COKE,
    );
  });

  it('a capture REPLACES the person’s existing photograph rather than reusing it (P4, D3)', async () => {
    // The lookup that made a second purchase re-upload nothing says a photo is
    // already there; a CAPTURE writes over it anyway, because the bytes in
    // hand are what the person just photographed and confirmed.
    repoStub.findStoredPhoto.mockResolvedValue({
      path: `products/${PG_USER_ID}/${COKE}.jpg`,
      provenance: 'camera_read',
      mine: true,
    });
    await mkdir(join(dir, 'products', PG_USER_ID), { recursive: true });
    await writeFile(
      join(dir, 'products', PG_USER_ID, `${COKE}.jpg`),
      Buffer.from('the old photograph'),
    );

    const res = await post({ ...DECODE_ONLY, capture: await capture() });

    expect(res.status).toBe(200);
    const bytes = await readFile(
      join(dir, 'products', PG_USER_ID, `${COKE}.jpg`),
    );
    expect(bytes.equals(Buffer.from('the old photograph'))).toBe(false);
    expect(recordedFacts().photoSrc).toBe('camera_read');
    // Nothing was locked: a capture with no read id carries typed values.
    expect(packageReadStub.lockUsable).not.toHaveBeenCalled();
  });

  it('answers 409 with the message when the held read cannot be consumed, and writes nothing (P3)', async () => {
    packageReadStub.lockUsable.mockResolvedValue(null);

    const res = await post({
      ...DECODE_ONLY,
      capture: await capture({ readId: READ_ID, nm: 'Coca-Cola Classic' }),
    });

    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: CAPTURE_READ_UNUSABLE_MESSAGE });
    expect(repoStub.recordScan).not.toHaveBeenCalled();
    expect(packageReadStub.consume).not.toHaveBeenCalled();
    // No object either: the refusal happens before any byte moves.
    await expect(readdir(join(dir, 'products'))).rejects.toBeDefined();
  });

  it('lets a household member INHERIT the photograph on a barcode-only write (B6)', async () => {
    repoStub.findStoredPhoto.mockResolvedValue({
      path: `products/somebody-else/${COKE}.jpg`,
      provenance: 'camera_read',
      mine: false,
    });

    const res = await post(DECODE_ONLY);

    expect(res.status).toBe(200);
    const facts = recordedFacts();
    expect(facts.photo).toBe(`products/somebody-else/${COKE}.jpg`);
    expect(facts.photoSrc).toBe('remembered');
    await expect(readdir(join(dir, 'products'))).rejects.toBeDefined();
  });

  it('withdraws the line’s typed name when asked to use the package name (P6)', async () => {
    const res = await post({ ...DECODE_ONLY, replaceLineName: true });
    expect(res.status).toBe(200);
    expect(receiptsStub.rememberProductNames).toHaveBeenCalledWith(
      PG_USER_ID,
      BUDGET,
      [
        {
          upc: null,
          merchant: 'PUBLIX',
          abbreviation: 'COKE CLASSIC 12PK',
          name: null,
        },
      ],
    );
  });

  it('404s when the line is not one this caller can write to', async () => {
    repoStub.findScannedLine.mockResolvedValue(null);
    const res = await post(DECODE_ONLY);
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'Receipt line not found' });
    expect(repoStub.recordScan).not.toHaveBeenCalled();
  });

  it('bounds the requests that write BYTES, and only those', async () => {
    // The limit is on the photograph, which is the resource worth bounding: a
    // shopper resolving a long receipt makes one barcode-only write per line
    // and the cost of that is a row.
    rateSpy.mockRestore();
    rateSpy = pinRateCounter(RATE_LIMITS.RECEIPT_UPLOAD.maxRequests + 1);

    const refused = await post({ ...DECODE_ONLY, capture: await capture() });
    expect(refused.status).toBe(429);
    expect(repoStub.recordScan).not.toHaveBeenCalled();

    const allowed = await post(DECODE_ONLY);
    expect(allowed.status).toBe(200);
    expect(repoStub.recordScan).toHaveBeenCalledTimes(1);
  });

  it('refuses a photograph that is not an image type we accept', async () => {
    const res = await post({
      ...DECODE_ONLY,
      capture: {
        photoData: { mimeType: 'application/pdf', base64: 'x'.repeat(200) },
      },
    });
    expect(res.status).toBe(400);
    expect(repoStub.recordScan).not.toHaveBeenCalled();
  });

  it('refuses a photograph over the upload cap', async () => {
    const res = await post({
      ...DECODE_ONLY,
      capture: {
        photoData: { mimeType: 'image/jpeg', base64: 'A'.repeat(1_900_001) },
      },
    });
    expect(res.status).toBe(400);
    expect(repoStub.recordScan).not.toHaveBeenCalled();
  });

  it('never hands the photograph’s object path back to the scanner (C.7)', async () => {
    // THE ASSERTION IS ON THE RESPONSE BODY: under B6 the value is
    // `products/{another member's pgUserId}/{gtin}.jpg`, so an unfiltered
    // answer hands one person's PostgreSQL id to another.
    const PHOTOGRAPHER = '33333333-3333-4333-8333-333333333333';
    repoStub.findStoredPhoto.mockResolvedValue({
      path: `products/${PHOTOGRAPHER}/${COKE}.jpg`,
      provenance: 'camera_read',
      mine: false,
    });
    repoStub.recordScan.mockResolvedValue({
      ...record,
      photo: `products/${PHOTOGRAPHER}/${COKE}.jpg`,
      photoSrc: 'remembered',
      photoVer: '2026-08-16T09:30:00.000Z',
    });

    const res = await post(DECODE_ONLY);

    expect(res.status).toBe(200);
    const body = (await res.json()) as { record: Record<string, unknown> };
    expect('photo' in body.record).toBe(false);
    // `photoSrc` and `photoVer` survive: how the client learns there IS a
    // photograph, and which version to ask for.
    expect(body.record.photoSrc).toBe('remembered');
    expect(body.record.photoVer).toBe('2026-08-16T09:30:00.000Z');
    const raw = JSON.stringify(body);
    expect(raw).not.toContain('products/');
    expect(raw).not.toContain(PHOTOGRAPHER);
    expect(raw).not.toContain(PG_USER_ID);
  });

  it('500s rather than leaking the repository error', async () => {
    repoStub.recordScan.mockRejectedValue(new Error('boom'));
    const res = await post(DECODE_ONLY);
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({
      error: 'Failed to record the scanned product',
    });
  });

  it('is registered behind the edit gate, before the validator, and reads no plan (P2)', async () => {
    // The gate is a stub in this file, so the registration is read off the
    // handler's own source (the real middleware answers in the integration
    // suite): edit, ahead of the schema, and no premium or plan check anywhere
    // near it.
    const source = await readFile(
      new URL('../receipts.ts', import.meta.url),
      'utf8',
    );
    const start = source.indexOf(
      "'/budgets/:budgetId/receipts/:receiptId{[0-9a-fA-F-]{36}}/lines/:lineNo{[0-9]+}/product-record'",
    );
    expect(start).toBeGreaterThan(-1);
    const end = source.indexOf('receiptsApp.', start);
    const handler = source.slice(start, end);
    const gateAt = handler.indexOf("requireBudgetAccess('edit')");
    expect(gateAt).toBeGreaterThan(-1);
    expect(gateAt).toBeLessThan(handler.indexOf('jsonValidator('));
    expect(handler).toContain('RecordProductScanRequestSchema');
    expect(handler).not.toContain('requirePremium');
    expect(handler).not.toContain('isPremium');
    // And the superseded ask is gone (P7): nothing answers "photographed?".
    expect(source).not.toContain("/receipts/product-records/:gtin{[0-9]+}'");
    expect(source).not.toContain('readScannedPackageFront');
    expect(source).not.toContain('WITHHELD_BINDING_MESSAGE');
  });
});

describe('GET /receipts/:receiptId/product-records', () => {
  const url = `/api/budgets/${BUDGET}/receipts/${RECEIPT}/product-records`;

  it('returns the trade item each line already resolves to (R4)', async () => {
    const res = await app.request(url);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ products: [{ line: 1, rec: record }] });
    expect(repoStub.findPairedProductsForReceipt).toHaveBeenCalledWith(
      PG_USER_ID,
      BUDGET,
      RECEIPT,
    );
  });

  it('returns an empty list when nothing on the receipt is paired', async () => {
    repoStub.findPairedProductsForReceipt.mockResolvedValue(new Map());
    const res = await app.request(url);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ products: [] });
  });

  it('500s rather than leaking the repository error', async () => {
    repoStub.findPairedProductsForReceipt.mockRejectedValue(new Error('boom'));
    const res = await app.request(url);
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: 'Failed to resolve products' });
  });

  it('never hands back the photograph’s object path, and carries the version (C.6, P4)', async () => {
    // The path names the PHOTOGRAPHER (`products/{pgUserId}/{gtin}.jpg`), and
    // under B6 that is frequently another member of the household. What
    // survives is `photoSrc` and `photoVer`: the client learns there IS a
    // photograph and which version to fetch by trade item.
    repoStub.findPairedProductsForReceipt.mockResolvedValue(
      new Map([
        [
          1,
          {
            ...record,
            photo: `products/${PG_USER_ID}/${COKE}.jpg`,
            photoSrc: 'camera_read',
            photoVer: '2026-08-16T09:30:00.000Z',
          },
        ],
      ]),
    );

    const res = await app.request(url);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      products: Array<{ line: number; rec: Record<string, unknown> }>;
    };
    const rec = body.products[0]!.rec;
    expect('photo' in rec).toBe(false);
    expect(rec.photoSrc).toBe('camera_read');
    expect(rec.photoVer).toBe('2026-08-16T09:30:00.000Z');
    const raw = JSON.stringify(body);
    expect(raw).not.toContain('products/');
    expect(raw).not.toContain(PG_USER_ID);
  });
});

// ---------------------------------------------------------------------------
// Serving the photograph (barcode identity C.6; R17, R13, B6)
//
// The route serves an object under ANOTHER PERSON'S prefix on the strength of
// budget membership, so what these cover is the authorization and nothing else:
// that the answer is C.2's lookup and only C.2's lookup, that a null answer
// gives away nothing, and that no path the caller can name reaches storage.
// The lookup itself is SQL and is proved against a real Postgres, with real
// budget_access rows, in `integration-tests/receipt-product-photo-route.test.ts`.
// ---------------------------------------------------------------------------

describe('GET /receipts/product-photos/:gtin - the bytes (C.6)', () => {
  /** The other member of the household: whoever pointed the camera (B6). */
  const PHOTOGRAPHER = '33333333-3333-4333-8333-333333333333';
  /** A second trade item, so "another product's object" is a real address. */
  const HUMMUS = '00040822346131';

  const url = (gtin: string) =>
    `/api/budgets/${BUDGET}/receipts/product-photos/${gtin}`;

  let dir: string;
  const realStorageDir = process.env.RECEIPT_STORAGE_DIR;

  /** File real bytes at a real object path, through the fs storage driver. */
  async function fileObject(path: string, bytes: Buffer): Promise<void> {
    const full = join(dir, path);
    await mkdir(join(full, '..'), { recursive: true });
    await writeFile(full, bytes);
  }

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'product-photo-route-'));
    process.env.RECEIPT_STORAGE_DIR = dir;
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
    if (realStorageDir === undefined) delete process.env.RECEIPT_STORAGE_DIR;
    else process.env.RECEIPT_STORAGE_DIR = realStorageDir;
  });

  /**
   * The pair C.2 files for one package: the full-size image and its thumbnail,
   * with DIFFERENT bytes, so which of the two a response carries is a fact a
   * test can read rather than infer.
   */
  const FULL_SIZE_BYTES = Buffer.from('the 2000px front of the package');
  const THUMBNAIL_BYTES = Buffer.from('the 320px thumbnail of it');

  async function filePhotoPair(owner: string, gtin: string): Promise<void> {
    await fileObject(`products/${owner}/${gtin}.jpg`, FULL_SIZE_BYTES);
    await fileObject(`products/${owner}/${gtin}_thumb.jpg`, THUMBNAIL_BYTES);
  }

  it('serves the photograph a household member INHERITED (B6, R17)', async () => {
    // The positive case, and the one the whole slice exists for: the object
    // lives under the PHOTOGRAPHER's prefix, this caller has never taken a
    // photograph of this package, and the lookup says they may see it - so
    // they get the bytes somebody else's camera produced.
    const stored = `products/${PHOTOGRAPHER}/${COKE}.jpg`;
    await filePhotoPair(PHOTOGRAPHER, COKE);
    repoStub.findStoredPhoto.mockResolvedValue({
      path: stored,
      provenance: 'camera_read',
      mine: false,
    });

    const res = await app.request(url(COKE));

    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('image/jpeg');
    expect(res.headers.get('Cache-Control')).toBe(
      'private, max-age=86400, immutable',
    );
    // THE THUMBNAIL, not the full-size image (C.7). The only thing that renders
    // this is a 40px leading square on a receipt row, and the row's receipt has
    // one of these per scanned product.
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(
      new Uint8Array(THUMBNAIL_BYTES),
    );
    // The PostgreSQL user id from the middleware, the budget from the path and
    // the trade item as asked. Never a Firebase uid, never a client value.
    expect(repoStub.findStoredPhoto).toHaveBeenCalledWith(
      PG_USER_ID,
      BUDGET,
      COKE,
    );
  });

  it('answers a stranger to the photograph 404, leaking nothing', async () => {
    // The objects EXIST and their bytes are on disk. The only thing standing
    // between this caller and them is the lookup, which is the point: a null
    // answer says nothing about the path, nothing about whether an object is
    // there, and nothing about whether somebody else has one.
    await filePhotoPair(PHOTOGRAPHER, COKE);
    repoStub.findStoredPhoto.mockResolvedValue(null);

    const res = await app.request(url(COKE));

    expect(res.status).toBe(404);
    const body = JSON.stringify(await res.json());
    expect(body).toEqual('{"error":"Photo not found"}');
    expect(body).not.toContain('products/');
    expect(body).not.toContain(PHOTOGRAPHER);
    expect(body).not.toContain(PG_USER_ID);
    // Not in the headers either: a path in a Location, an ETag or a
    // Content-Disposition would be the same disclosure by another route.
    const headers = JSON.stringify([...res.headers.entries()]);
    expect(headers).not.toContain('products/');
    expect(headers).not.toContain(PHOTOGRAPHER);
  });

  it('reads the object the LOOKUP named, never one the caller named', async () => {
    // A client that could name an object path could name somebody else's. The
    // request carries a trade item and nothing else, so a query string aimed
    // at another person's object changes neither what is fetched nor whether
    // anything is - and that holds for the thumbnail the route now derives,
    // which is built from the validated stored path rather than from anything
    // asked for.
    const stored = `products/${PG_USER_ID}/${COKE}.jpg`;
    await filePhotoPair(PG_USER_ID, COKE);
    await fileObject(
      `products/${PHOTOGRAPHER}/${HUMMUS}_thumb.jpg`,
      Buffer.from('somebody else’s package'),
    );
    repoStub.findStoredPhoto.mockResolvedValue({
      path: stored,
      provenance: 'camera_read',
      mine: true,
    });

    const res = await app.request(
      `${url(COKE)}?path=products/${PHOTOGRAPHER}/${HUMMUS}_thumb.jpg` +
        `&pgUserId=${PHOTOGRAPHER}&gtin=${HUMMUS}`,
    );

    expect(res.status).toBe(200);
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(
      new Uint8Array(THUMBNAIL_BYTES),
    );
    expect(repoStub.findStoredPhoto).toHaveBeenCalledWith(
      PG_USER_ID,
      BUDGET,
      COKE,
    );
  });

  it('refuses a stored path pointing at another trade item’s object', async () => {
    // A row can hold a path this app never derived - a restored backup is the
    // documented way - so the stored value is checked against C.2's own
    // deriver before anything is read. Only the owner segment may differ. Both
    // variants are on disk, so the 404 is the CHECK refusing rather than a file
    // that happened not to be there.
    await filePhotoPair(PHOTOGRAPHER, HUMMUS);
    repoStub.findStoredPhoto.mockResolvedValue({
      path: `products/${PHOTOGRAPHER}/${HUMMUS}.jpg`,
      provenance: 'camera_read',
      mine: false,
    });

    const res = await app.request(url(COKE));
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'Photo not found' });
  });

  it('refuses a stored path that climbs out of the products tree', async () => {
    // The fs storage driver joins the path onto a directory, so a traversal
    // in the owner segment is a real read of a real file.
    await fileObject(`${COKE}.jpg`, FULL_SIZE_BYTES);
    await fileObject(`${COKE}_thumb.jpg`, THUMBNAIL_BYTES);
    repoStub.findStoredPhoto.mockResolvedValue({
      path: `products/../${COKE}.jpg`,
      provenance: 'camera_read',
      mine: false,
    });

    const res = await app.request(url(COKE));
    expect(res.status).toBe(404);
  });

  it('refuses a stored path under another tree entirely', async () => {
    await fileObject(`receipts/${PHOTOGRAPHER}/${COKE}.jpg`, FULL_SIZE_BYTES);
    await fileObject(
      `receipts/${PHOTOGRAPHER}/${COKE}_thumb.jpg`,
      THUMBNAIL_BYTES,
    );
    repoStub.findStoredPhoto.mockResolvedValue({
      path: `receipts/${PHOTOGRAPHER}/${COKE}.jpg`,
      provenance: 'camera_read',
      mine: false,
    });

    const res = await app.request(url(COKE));
    expect(res.status).toBe(404);
  });

  it('does not fall back to the full-size image when the thumbnail is gone', async () => {
    // C.2 uploads the pair before the record write, so a row holding a path is
    // a row whose thumbnail was filed - and a fallback would quietly restore
    // the 2000px download this route exists to stop making. The full-size
    // object is right there and is not served.
    const stored = `products/${PHOTOGRAPHER}/${COKE}.jpg`;
    await fileObject(stored, FULL_SIZE_BYTES);
    repoStub.findStoredPhoto.mockResolvedValue({
      path: stored,
      provenance: 'camera_read',
      mine: false,
    });

    const res = await app.request(url(COKE));
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'Photo not found' });
  });

  it('answers a missing object exactly as it answers a refusal', async () => {
    // "Gone" and "never yours" are one answer: the difference is not the
    // caller's business, and the client renders the empty slot either way.
    repoStub.findStoredPhoto.mockResolvedValue({
      path: `products/${PHOTOGRAPHER}/${COKE}.jpg`,
      provenance: 'camera_read',
      mine: false,
    });

    const res = await app.request(url(COKE));
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'Photo not found' });
  });

  it('is registered behind the budget gate', async () => {
    deniedPermissions.add('view');
    const res = await app.request(url(COKE));
    expect(res.status).toBe(403);
    expect(repoStub.findStoredPhoto).not.toHaveBeenCalled();
  });

  it('500s rather than leaking the repository error', async () => {
    repoStub.findStoredPhoto.mockRejectedValue(new Error('boom'));
    const res = await app.request(url(COKE));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({
      error: 'Failed to look up the product',
    });
  });
});
