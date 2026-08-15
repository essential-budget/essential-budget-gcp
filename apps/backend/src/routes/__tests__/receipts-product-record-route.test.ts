/**
 * In-process HTTP tests for the two product-record routes (barcode identity
 * milestone, slice A.5; requirements R1, R4, R5).
 *
 * These cover the wiring and the boundary: that the POST hands the repository
 * the PostgreSQL user id, the line the scan was made on and the validated
 * facts; that the shared product-record contract refuses a bad payload with a
 * message at the boundary rather than at a database constraint; and that the
 * GET returns each line's resolved trade item.
 *
 * C.5 adds the front-of-package photograph (R11, R13): the visibility ask that
 * has to come BEFORE a capture, and the write that carries the bytes. Those
 * cases run the REAL `storeFrontOfPackagePhoto` over a real temp directory with
 * only the repository stubbed, because what is worth proving is the
 * composition - that the handler asks C.2's lookup, files the bytes where C.2
 * says, and hands `recordScan` a path the client never saw.
 *
 * WHAT THEY DO NOT COVER, deliberately: `requireBudgetAccess` is stubbed here,
 * as it is in every in-process route test in this directory, so R5's "a `view`
 * member gets 403" is proven over real middleware and a real database in
 * `integration-tests/receipt-product-scan-route.test.ts`. A pass here is not a
 * claim about access at all. The PRECEDENCE these routes lean on - the person's
 * record row answering before their budget's - is SQL, and it is proven against
 * a real Postgres in `integration-tests/receipt-product-photo.test.ts` (C.2).
 * What is proven here is that the route delegates to that lookup and obeys it.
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
import type { ReceiptLineItem } from '@my-eb-app/shared/schemas/budget-tracker';
import { mkdtemp, mkdir, rm, readdir, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import sharp from 'sharp';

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

const repoStub = {
  recordScan: mock(async (): Promise<unknown> => record),
  findPairedProductsForReceipt: mock(
    async (): Promise<Map<number, unknown>> => new Map([[1, record]]),
  ),
  findStoredPhoto: mock(async (): Promise<StoredPhotoAnswer> => null),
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
const { frontOfPackagePhotoDeps } = await import(
  '../../services/receipt-image.service'
);
const { frontOfPackageDeps } = await import(
  '../../services/receipt-front-of-package.service'
);
const { ReceiptRepository } = await import(
  '../../repositories/receipt.repository'
);
const { redisService } = await import('../../services/redis');
const { RATE_LIMITS } = await import('../../utils/rate-limiter');

// ---------------------------------------------------------------------------
// The front-of-package model call (C.7), doubled for the WHOLE file
//
// Installed at module scope rather than inside one describe, because the
// handler now issues it on any write that files bytes: a case that forgot to
// stub it would reach `createTrackedAIProvider` and try to bill a real model
// from a unit test. C.1's own injection point is used, so the REAL
// `readFrontOfPackage` and the REAL `assessFrontOfPackage` run - B11's
// asymmetry is the thing under test here and a doubled assessment would prove
// nothing about it.
// ---------------------------------------------------------------------------

/** One package front the model claims to have read, in wire form. */
interface FrontOfPackageAnswer {
  name: string | null;
  measureQuantity: number | null;
  measureUnit: string | null;
  packCount: number | null;
  matchesReceiptLine: boolean;
}

/** Read nothing, agree: the answer that changes no fact and binds the line. */
const READS_NOTHING: FrontOfPackageAnswer = {
  name: null,
  measureQuantity: null,
  measureUnit: null,
  packCount: null,
  matchesReceiptLine: true,
};

interface FrontOfPackageCall {
  userId: string;
  endpoint: string;
  prompt: string;
  imageBase64: string | undefined;
}

const frontOfPackageCalls: FrontOfPackageCall[] = [];
let frontOfPackageAnswer: FrontOfPackageAnswer = READS_NOTHING;
let frontOfPackageThrows: Error | null = null;

const realFrontOfPackageProvider = frontOfPackageDeps.getTrackedProvider;
frontOfPackageDeps.getTrackedProvider = (() => ({
  getCompletion: async (
    userId: string,
    endpoint: string,
    messages: Array<{ content: string; imageBase64?: string }>,
  ) => {
    frontOfPackageCalls.push({
      userId,
      endpoint,
      prompt: messages[0]?.content ?? '',
      imageBase64: messages[0]?.imageBase64,
    });
    if (frontOfPackageThrows) throw frontOfPackageThrows;
    return {
      content: JSON.stringify(frontOfPackageAnswer),
      model: 'gemini-3.6-flash',
      requestId: 'front-of-package-request',
      tokens: { prompt: 10, completion: 5, thinking: 0, total: 15 },
    };
  },
  updateUsageError: async () => {},
})) as unknown as typeof realFrontOfPackageProvider;

afterAll(() => {
  frontOfPackageDeps.getTrackedProvider = realFrontOfPackageProvider;
});

/** The printed line the scan was made on, as the receipt stored it. */
const PRINTED_LINE = 'COKE CLASSIC 12PK';

function storedLine(): ReceiptLineItem {
  return {
    id: 'line-1',
    rcptId: RECEIPT,
    bgt: BUDGET,
    cre: new Date('2026-08-12T12:00:00.000Z'),
    line: 1,
    raw: PRINTED_LINE,
    tot: 749,
    disc: false,
    ded: false,
    taxonomyVer: 1,
  };
}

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

beforeEach(() => {
  repoStub.recordScan.mockClear();
  repoStub.findPairedProductsForReceipt.mockClear();
  repoStub.findStoredPhoto.mockClear();
  repoStub.recordScan.mockResolvedValue(record);
  repoStub.findPairedProductsForReceipt.mockResolvedValue(
    new Map([[1, record]]),
  );
  repoStub.findStoredPhoto.mockResolvedValue(null);
  deniedPermissions.clear();
  frontOfPackageCalls.length = 0;
  frontOfPackageAnswer = READS_NOTHING;
  frontOfPackageThrows = null;
});

describe('POST /receipts/:receiptId/lines/:lineNo/product-record', () => {
  it('records the scan against the line, with the PostgreSQL user id', async () => {
    const res = await post({
      gtin: COKE,
      gtinSrc: 'decoder_verified',
      nm: 'Coca-Cola Classic',
      nmSrc: 'camera_read',
    });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ record });
    // `pgUserId` first, never the Firebase uid, and the line the scan was made
    // on rather than anything the body claims about identity.
    expect(repoStub.recordScan).toHaveBeenCalledWith(
      PG_USER_ID,
      BUDGET,
      { receiptId: RECEIPT, lineNo: 1 },
      {
        gtin: COKE,
        gtinSrc: 'decoder_verified',
        nm: 'Coca-Cola Classic',
        nmSrc: 'camera_read',
      },
    );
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

  it('refuses a name that still carries the size (B2)', async () => {
    const res = await post({
      gtin: COKE,
      gtinSrc: 'decoder_verified',
      nm: 'Coca-Cola 12 fl oz',
      nmSrc: 'camera_read',
    });

    expect(res.status).toBe(400);
    expect(JSON.stringify(await res.json())).toContain('size');
    expect(repoStub.recordScan).not.toHaveBeenCalled();
  });

  it('refuses a fact with no provenance (R1)', async () => {
    const res = await post({
      gtin: COKE,
      gtinSrc: 'decoder_verified',
      nm: 'Coca-Cola Classic',
    });

    expect(res.status).toBe(400);
    expect(repoStub.recordScan).not.toHaveBeenCalled();
  });

  it('404s when the line is not one this caller can write to', async () => {
    repoStub.recordScan.mockResolvedValue(null);
    const res = await post({ gtin: COKE, gtinSrc: 'decoder_verified' });
    expect(res.status).toBe(404);
  });

  it('500s rather than leaking the repository error', async () => {
    repoStub.recordScan.mockRejectedValue(new Error('boom'));
    const res = await post({ gtin: COKE, gtinSrc: 'decoder_verified' });
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({
      error: 'Failed to record the scanned product',
    });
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

  it('never hands back the photograph’s object path (C.6)', async () => {
    // The path names the PHOTOGRAPHER (`products/{pgUserId}/{gtin}.jpg`), and
    // under B6 that is frequently another member of the household. This read
    // was handing it to every member of the budget while its sibling withheld
    // the same value. What survives is `photoSrc`: the client learns there IS a
    // photograph and fetches it by trade item.
    repoStub.findPairedProductsForReceipt.mockResolvedValue(
      new Map([
        [
          1,
          {
            ...record,
            photo: `products/${PG_USER_ID}/${COKE}.jpg`,
            photoSrc: 'camera_read',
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
    const raw = JSON.stringify(body);
    expect(raw).not.toContain('products/');
    expect(raw).not.toContain(PG_USER_ID);
  });
});

// ---------------------------------------------------------------------------
// The front-of-package photograph (barcode identity C.5; R11, R13)
// ---------------------------------------------------------------------------

/**
 * The facts the handler handed `recordScan`. Read through one helper because
 * what every case below is really asking is the same question: what did the
 * SERVER decide to store, given what the client sent.
 */
function recordedFacts(): Record<string, unknown> {
  const call = repoStub.recordScan.mock.calls[0] as unknown as unknown[];
  return call[3] as Record<string, unknown>;
}

/** A real, small JPEG, so the sharp pipeline runs rather than being mocked. */
async function packageFront(): Promise<Buffer> {
  const width = 32;
  const height = 40;
  const data = Buffer.alloc(width * height * 3);
  for (let i = 0; i < data.length; i++) data[i] = (i * 7) % 256;
  return sharp(data, { raw: { width, height, channels: 3 } })
    .jpeg()
    .toBuffer();
}

describe('GET /receipts/product-records/:gtin - the ask before the capture (R11)', () => {
  const url = (gtin: string) =>
    `/api/budgets/${BUDGET}/receipts/product-records/${gtin}`;

  it('reports a photograph THIS PERSON has never taken as already there, when their budget holds it', async () => {
    // R11's own case: a second household member scans a barcode somebody else
    // in the shared budget already photographed. Their own record row does not
    // exist yet, so the answer comes from the BUDGET's row - `mine: false` -
    // and it still means "do not ask this person for a photo".
    repoStub.findStoredPhoto.mockResolvedValue({
      path: `products/${PG_USER_ID}/${COKE}.jpg`,
      provenance: 'camera_read',
      mine: false,
    });

    const res = await app.request(url(COKE));

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ photographed: true });
    // The PostgreSQL user id from the middleware, the budget from the path,
    // and the GTIN as asked. Never a Firebase uid, and never a body value.
    expect(repoStub.findStoredPhoto).toHaveBeenCalledWith(
      PG_USER_ID,
      BUDGET,
      COKE,
    );
  });

  it('reports a trade item nobody has photographed as needing one', async () => {
    repoStub.findStoredPhoto.mockResolvedValue(null);
    const res = await app.request(url(COKE));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ photographed: false });
  });

  it('never hands the object path back', async () => {
    // The client's whole question is whether to ask for a photograph. An
    // object path it cannot fetch is a private address given away for nothing,
    // and it is the value C.2 derives from a PostgreSQL user id.
    repoStub.findStoredPhoto.mockResolvedValue({
      path: `products/${PG_USER_ID}/${COKE}.jpg`,
      provenance: 'camera_read',
      mine: true,
    });
    const body = JSON.stringify(await (await app.request(url(COKE))).json());
    expect(body).not.toContain('products/');
    expect(body).not.toContain(PG_USER_ID);
  });

  it('is gated on edit, not on membership', async () => {
    // The only use of this answer is deciding whether to write bytes for a
    // scan, so a member who may not record one is told nothing.
    deniedPermissions.add('edit');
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

describe('POST product-record: the photograph arrives as bytes (R11, R13)', () => {
  let dir: string;
  let rateSpy: ReturnType<typeof pinRateCounter>;
  const realStorageDir = process.env.RECEIPT_STORAGE_DIR;
  const realProductRecords = frontOfPackagePhotoDeps.productRecords;

  beforeEach(async () => {
    // Well under the cap: these cases are about the photograph, not the limit.
    rateSpy = pinRateCounter(1);
    dir = await mkdtemp(join(tmpdir(), 'product-record-route-'));
    process.env.RECEIPT_STORAGE_DIR = dir;
    // C.2's OWN injection point, used rather than a second `mock.module`.
    // `storeFrontOfPackagePhoto` captured the real repository factory when
    // `receipt-image.service` was first imported, and in the pinned full-suite
    // order that import can happen in an EARLIER file - before this file's
    // module mock exists. The lookup then reached the real repository and
    // answered null, and the inheritance case failed only in the full run.
    // Assigning the dep is read at call time, so it holds in either order.
    frontOfPackagePhotoDeps.productRecords = () =>
      repoStub as unknown as ReturnType<typeof realProductRecords>;
  });

  afterAll(async () => {
    rateSpy.mockRestore();
    frontOfPackagePhotoDeps.productRecords = realProductRecords;
    if (realStorageDir === undefined) delete process.env.RECEIPT_STORAGE_DIR;
    else process.env.RECEIPT_STORAGE_DIR = realStorageDir;
  });

  it('files the photograph and records the path the client never sent', async () => {
    repoStub.findStoredPhoto.mockResolvedValue(null);
    const res = await post({
      gtin: COKE,
      gtinSrc: 'decoder_verified',
      photoData: {
        mimeType: 'image/jpeg',
        base64: (await packageFront()).toString('base64'),
      },
    });

    expect(res.status).toBe(200);
    // The address is derived from the person and the trade item (C.2), so it
    // is the handler that knows it: the request carried bytes and nothing else.
    const facts = recordedFacts();
    expect(facts.photo).toBe(`products/${PG_USER_ID}/${COKE}.jpg`);
    expect(facts.photoSrc).toBe('camera_read');
    // And the bytes really landed, through the real sharp pipeline.
    const written = await readdir(join(dir, 'products', PG_USER_ID));
    expect(written.sort()).toEqual([`${COKE}.jpg`, `${COKE}_thumb.jpg`]);

    await rm(dir, { recursive: true, force: true });
  });

  it('lets a household member INHERIT the photograph instead of taking one (B6, R11)', async () => {
    // The second member's scan carries no photograph at all - the session did
    // not ask for one, because the ask above said it was already there. The
    // record still gets the path, from the budget's row, marked as inherited.
    repoStub.findStoredPhoto.mockResolvedValue({
      path: `products/somebody-else/${COKE}.jpg`,
      provenance: 'camera_read',
      mine: false,
    });

    const res = await post({ gtin: COKE, gtinSrc: 'decoder_verified' });

    expect(res.status).toBe(200);
    const facts = recordedFacts();
    expect(facts.photo).toBe(`products/somebody-else/${COKE}.jpg`);
    expect(facts.photoSrc).toBe('remembered');
    // Nothing was uploaded: the shopper on a phone paid no data for a
    // photograph that already existed.
    await expect(readdir(join(dir, 'products'))).rejects.toBeDefined();

    await rm(dir, { recursive: true, force: true });
  });

  it('records a scan with no photograph anywhere, touching no photo fields (B8)', async () => {
    repoStub.findStoredPhoto.mockResolvedValue(null);
    const res = await post({ gtin: COKE, gtinSrc: 'decoder_verified' });

    expect(res.status).toBe(200);
    const facts = recordedFacts();
    expect('photo' in facts).toBe(false);
    expect('photoSrc' in facts).toBe(false);

    await rm(dir, { recursive: true, force: true });
  });

  it('refuses an object path offered by the client', async () => {
    // `photo` and `photoSrc` are not fields of this request. A client that
    // sends one is naming a location it must not be able to name, and the
    // schema drops it rather than passing it to the write.
    const res = await post({
      gtin: COKE,
      gtinSrc: 'decoder_verified',
      photo: 'products/somebody-else/00049000028911.jpg',
      photoSrc: 'camera_read',
    });

    expect(res.status).toBe(200);
    const facts = recordedFacts();
    expect(facts.photo).toBeUndefined();

    await rm(dir, { recursive: true, force: true });
  });

  it('bounds the requests that write BYTES, and only those', async () => {
    // The limit is on the photograph, which is the resource worth bounding: a
    // shopper resolving a long receipt makes one decode-only write per line
    // and the cost of that is a row.
    rateSpy.mockRestore();
    rateSpy = pinRateCounter(RATE_LIMITS.RECEIPT_UPLOAD.maxRequests + 1);

    const refused = await post({
      gtin: COKE,
      gtinSrc: 'decoder_verified',
      photoData: {
        mimeType: 'image/jpeg',
        base64: (await packageFront()).toString('base64'),
      },
    });
    expect(refused.status).toBe(429);
    expect(repoStub.recordScan).not.toHaveBeenCalled();

    // The same caller, over the same limit, still records a scan that carries
    // no photograph: scanning is not what is being bounded.
    const allowed = await post({ gtin: COKE, gtinSrc: 'decoder_verified' });
    expect(allowed.status).toBe(200);
    expect(repoStub.recordScan).toHaveBeenCalledTimes(1);

    await rm(dir, { recursive: true, force: true });
  });

  it('refuses a photograph that is not an image type we accept', async () => {
    const res = await post({
      gtin: COKE,
      gtinSrc: 'decoder_verified',
      photoData: { mimeType: 'application/pdf', base64: 'x'.repeat(200) },
    });
    expect(res.status).toBe(400);
    expect(repoStub.recordScan).not.toHaveBeenCalled();

    await rm(dir, { recursive: true, force: true });
  });

  it('refuses a photograph over the upload cap', async () => {
    const res = await post({
      gtin: COKE,
      gtinSrc: 'decoder_verified',
      photoData: { mimeType: 'image/jpeg', base64: 'A'.repeat(1_900_001) },
    });
    expect(res.status).toBe(400);
    expect(repoStub.recordScan).not.toHaveBeenCalled();

    await rm(dir, { recursive: true, force: true });
  });
});

// ---------------------------------------------------------------------------
// Reading the front of the package (barcode identity C.7; R12, B11)
//
// C.1 built the read and C.5 built the write, and nothing joined them: the
// scan stored a photograph and returned, so no name or size was ever read off
// one, `camera_read` could not be produced in production at all, and the
// verdict that is supposed to withhold a pairing was never asked for. These
// run the REAL service over C.1's own provider injection point, because what
// is worth proving is the composition: which scans pay for a call, what the
// call is asked about, and what its two answers do to the write.
// ---------------------------------------------------------------------------

describe('POST product-record: the front-of-package read (C.7, R12/B11)', () => {
  let dir: string;
  let rateSpy: ReturnType<typeof pinRateCounter>;
  let lineSpy: ReturnType<typeof spyOn>;
  const realStorageDir = process.env.RECEIPT_STORAGE_DIR;
  const realProductRecords = frontOfPackagePhotoDeps.productRecords;
  /** The other member of the household: whoever pointed the camera (B6). */
  const PHOTOGRAPHER = '33333333-3333-4333-8333-333333333333';

  /** A scan carrying a real, small JPEG through the real sharp pipeline. */
  async function scanWithPhoto(
    extra: Record<string, unknown> = {},
  ): Promise<Response> {
    return post({
      gtin: COKE,
      gtinSrc: 'decoder_verified',
      ...extra,
      photoData: {
        mimeType: 'image/jpeg',
        base64: (await packageFront()).toString('base64'),
      },
    });
  }

  beforeEach(async () => {
    rateSpy = pinRateCounter(1);
    dir = await mkdtemp(join(tmpdir(), 'front-of-package-route-'));
    process.env.RECEIPT_STORAGE_DIR = dir;
    frontOfPackagePhotoDeps.productRecords = () =>
      repoStub as unknown as ReturnType<typeof realProductRecords>;
    // The printed line the model is asked to compare the package against. It
    // is read off the RECEIPT, never off the request body, so the test has to
    // put it where the handler looks for it.
    lineSpy = spyOn(
      ReceiptRepository.prototype,
      'getLineItems',
    ).mockResolvedValue([storedLine()]);
  });

  afterEach(async () => {
    rateSpy.mockRestore();
    lineSpy.mockRestore();
    await rm(dir, { recursive: true, force: true });
  });

  afterAll(() => {
    frontOfPackagePhotoDeps.productRecords = realProductRecords;
    if (realStorageDir === undefined) delete process.env.RECEIPT_STORAGE_DIR;
    else process.env.RECEIPT_STORAGE_DIR = realStorageDir;
  });

  it('reads the package it just filed, and records what the CAMERA read (R12)', async () => {
    frontOfPackageAnswer = {
      name: 'Coca-Cola Classic',
      measureQuantity: 12,
      measureUnit: 'fl oz',
      packCount: 12,
      matchesReceiptLine: true,
    };

    const res = await scanWithPhoto();

    expect(res.status).toBe(200);
    // ONE call, tracked against the PostgreSQL user, on C.1's endpoint.
    expect(frontOfPackageCalls).toHaveLength(1);
    expect(frontOfPackageCalls[0]!.userId).toBe(PG_USER_ID);
    expect(frontOfPackageCalls[0]!.endpoint).toBe('receipt-front-of-package');
    // Asked about the line the RECEIPT stored and the GTIN the decoder read.
    expect(frontOfPackageCalls[0]!.prompt).toContain(PRINTED_LINE);
    expect(frontOfPackageCalls[0]!.prompt).toContain(COKE);
    expect(frontOfPackageCalls[0]!.imageBase64).toBeDefined();
    expect(lineSpy).toHaveBeenCalledWith(PG_USER_ID, BUDGET, RECEIPT);
    // And the write carries the camera's facts, under the one provenance that
    // is allowed to leave a budget (B10) - which nothing in production could
    // produce before this wiring existed.
    const facts = recordedFacts();
    expect(facts.nm).toBe('Coca-Cola Classic');
    expect(facts.nmSrc).toBe('camera_read');
    expect(facts.sizeQuantity).toBe(12);
    expect(facts.sizeUnit).toBe('floz');
    expect(facts.packCount).toBe(12);
    expect(facts.sizeSrc).toBe('camera_read');
  });

  it('a DISAGREEMENT withholds the binding and writes nothing (B11)', async () => {
    // The failure this guards against is silent: a shopper photographs the
    // wrong box or taps the wrong line, and the pairing then resolves every
    // future receipt from that merchant to the wrong product with no scan.
    frontOfPackageAnswer = {
      name: 'Cafe Bustelo Espresso Ground Coffee',
      measureQuantity: 10,
      measureUnit: 'oz',
      packCount: null,
      matchesReceiptLine: false,
    };

    const res = await scanWithPhoto();

    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({
      error:
        'That package does not look like the product on this line. ' +
        'Check the line, then scan it again.',
      binding: 'withheld',
    });
    // Nothing was written: not the pairing, and not the record it hangs off.
    expect(repoStub.recordScan).not.toHaveBeenCalled();
  });

  it('an AGREEMENT raises nothing the camera did not read (B11)', async () => {
    // Agreement is the model saying its own two reads of one photograph do not
    // contradict each other, which is a statement about the model rather than
    // about the world. A typed name stays typed through it.
    frontOfPackageAnswer = READS_NOTHING;

    const res = await scanWithPhoto({
      nm: 'Coke Twelve Pack',
      nmSrc: 'typed',
    });

    expect(res.status).toBe(200);
    const facts = recordedFacts();
    expect(facts.nm).toBe('Coke Twelve Pack');
    expect(facts.nmSrc).toBe('typed');
  });

  it('records the scan anyway when the model call fails', async () => {
    // A model outage is not a disagreement. Withholding on one would mean an
    // AI provider being down stopped shoppers recording what they scanned.
    frontOfPackageThrows = new Error('socket hang up');

    const res = await scanWithPhoto();

    expect(res.status).toBe(200);
    expect(frontOfPackageCalls).toHaveLength(1);
    expect(repoStub.recordScan).toHaveBeenCalledTimes(1);
    const facts = recordedFacts();
    expect(facts.photo).toBe(`products/${PG_USER_ID}/${COKE}.jpg`);
    expect(facts.nm ?? null).toBeNull();
  });

  it('never reads a photograph this call did not file (R13, B6)', async () => {
    // The household member whose scan INHERITS the budget's photograph. Their
    // bytes were discarded rather than stored, so reading them would be paying
    // a model to look at a picture this app threw away - and re-reading a
    // package the first member already read, once per member.
    repoStub.findStoredPhoto.mockResolvedValue({
      path: `products/${PHOTOGRAPHER}/${COKE}.jpg`,
      provenance: 'camera_read',
      mine: false,
    });

    const res = await scanWithPhoto();

    expect(res.status).toBe(200);
    expect(frontOfPackageCalls).toHaveLength(0);
    expect(lineSpy).not.toHaveBeenCalled();
  });

  it('a decode-only scan pays for no model call at all', async () => {
    // The common case by a wide margin: a shopper resolving a forty-line
    // receipt makes forty of these and none of them reads a package.
    const res = await post({ gtin: COKE, gtinSrc: 'decoder_verified' });

    expect(res.status).toBe(200);
    expect(frontOfPackageCalls).toHaveLength(0);
    expect(lineSpy).not.toHaveBeenCalled();
  });

  it('never hands the photograph’s object path back to the scanner (C.7)', async () => {
    // THE ASSERTION IS ON THE RESPONSE BODY, which is the whole point of this
    // case: C.6 stripped the path from the sibling READ and left this write
    // returning `{ record }` unfiltered, and the tests that were meant to catch
    // it asserted on what the repository was ASKED. Under B6 the value is
    // `products/{another member's pgUserId}/{gtin}.jpg`, so an unfiltered
    // answer hands one person's PostgreSQL id to another.
    repoStub.findStoredPhoto.mockResolvedValue({
      path: `products/${PHOTOGRAPHER}/${COKE}.jpg`,
      provenance: 'camera_read',
      mine: false,
    });
    repoStub.recordScan.mockResolvedValue({
      ...record,
      photo: `products/${PHOTOGRAPHER}/${COKE}.jpg`,
      photoSrc: 'remembered',
    });

    const res = await post({ gtin: COKE, gtinSrc: 'decoder_verified' });

    expect(res.status).toBe(200);
    const body = (await res.json()) as { record: Record<string, unknown> };
    expect('photo' in body.record).toBe(false);
    // `photoSrc` survives: it is how the client learns there IS a photograph,
    // which it then fetches by trade item rather than by address.
    expect(body.record.photoSrc).toBe('remembered');
    const raw = JSON.stringify(body);
    expect(raw).not.toContain('products/');
    expect(raw).not.toContain(PHOTOGRAPHER);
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
