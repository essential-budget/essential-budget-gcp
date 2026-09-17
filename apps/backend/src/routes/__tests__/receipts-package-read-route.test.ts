/**
 * In-process HTTP tests for the capture flow's read route,
 * `POST /api/budgets/:budgetId/receipts/package-reads` (photo-first product
 * capture, slice B.1; requirements P1 and P2, decisions D5, D6, D15).
 *
 * What is proved here is the WIRING and the ORDER of the route: that the gate
 * runs before the model is asked, that the daily bound is checked before the
 * model is asked, that the photograph is hashed over its DECODED bytes and
 * that hash reaches the held-read repository with the PostgreSQL user id, that
 * the model's own refusal (a spent monthly AI budget, `HTTPException(429)`)
 * passes through UNCHANGED, that a failed read is 502 with the message the
 * flow shows, and that the answer is the held row's id, its facts and its
 * expiry, and nothing else about the row.
 *
 * WHAT IS NOT PROVED HERE, deliberately: `requireBudgetAccess` is a stub, so
 * "a `view` member gets 403 before the model is called" is proved over real
 * middleware, real `budget_access` rows and a real `receipt_package_reads`
 * INSERT in `integration-tests/receipt-package-read-route.test.ts` (with a
 * provider double counting calls); what this file holds about the gate is the
 * registration itself, read off the handler's own source. The model call goes
 * through the service's OWN injection point (`frontOfPackageDeps`), so the
 * REAL `readPackageFront` runs over a provider double, and every case here
 * counts its calls: "no model call" is an assertion, not a claim.
 *
 * THE RATE LIMITER IS DOUBLED IN THIS FILE, capture-then-delegate. Bun's
 * `mock.module` is process-global and the pinned full-suite order runs other
 * route files first, one of which replaces `../../utils/rate-limiter` for the
 * rest of the process with an always-allow stub (D-035); a test here that
 * reached the real limiter through Redis would then pass or fail with the
 * order, not with the route. The double counts per key against
 * `config.maxRequests`, which is the limiter's own contract, so "the 61st read
 * of the day is refused" is literal here and the route's binding to
 * `RATE_LIMITS.RECEIPT_UPLOAD` (60 a day) is asserted by identity; the number
 * itself is pinned where the module is real (the integration test).
 */

import { describe, it, expect, beforeEach, afterAll, mock } from 'bun:test';
import type { Context, Next } from 'hono';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { createHash } from 'crypto';
import { readFileSync } from 'fs';
import { join } from 'path';

process.env.DATABASE_URL ||= 'postgresql://localhost:5432/unused';
process.env.FIREBASE_PROJECT_ID ||= 'test-project';
process.env.FRONTEND_URL ||= 'http://localhost:3000';
process.env.NODE_ENV ||= 'test';
process.env.GEMINI_API_KEY ||= 'test';

const realModule = await import(
  '../../repositories/receipt-package-read.repository'
);
const RealRepository = realModule.ReceiptPackageReadRepository;
const realCreate = realModule.createReceiptPackageReadRepository;
let routeMockActive = true;
afterAll(() => {
  routeMockActive = false;
});

// The same id every in-process test of this router uses: the middleware closure
// baked into the router belongs to whichever file imported `../receipts` first,
// so a different constant here would fail only in the full-suite order.
const PG_USER_ID = '11111111-1111-4111-8111-111111111111';
const BUDGET = '22222222-2222-4222-8222-222222222222';
const READ_ID = '33333333-3333-4333-8333-333333333333';

/**
 * The held read the repository double answers with. Its `expiresAt` is a Date,
 * as postgres.js returns one; the route is what turns it into the ISO string
 * the shared contract states.
 */
const CREATED_AT = new Date('2026-08-16T12:00:00.000Z');
const EXPIRES_AT = new Date('2026-08-16T13:00:00.000Z');

const heldRead = {
  id: READ_ID,
  photoSha256: 'to be replaced per case',
  facts: {
    nm: 'Sabra Classic Hummus',
    sizeQuantity: 10,
    sizeUnit: 'oz',
    packCount: null,
  },
  model: 'gemini-3.8-flash',
  createdAt: CREATED_AT,
  expiresAt: EXPIRES_AT,
};

const repoStub = {
  create: mock(async (): Promise<unknown> => heldRead),
};

mock.module('../../middleware/auth', () => ({
  authMiddleware: async (c: Context, next: Next) => {
    c.set('user', { uid: 'fb-uid' });
    c.set('pgUserId', PG_USER_ID);
    await next();
  },
  // Not exercised here (the read route is not premium-gated, and P2 says it
  // never will be), but the receipts module registers `requirePremium` on its
  // sync routes at IMPORT time and `mock.module` is process-global, so this
  // one behaves like the real gate rather than waving every caller through:
  // see receipts-product-record-route.test.ts for the incident.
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
 * The budget gate, waved through. Which permission the route registered is
 * read off its source below (a closure baked into a shared router cannot be
 * asked), and the real middleware's refusal over real rows is the integration
 * suite's.
 */
mock.module('../../utils/access-control', () => ({
  requireBudgetAccess: () => async (c: Context, next: Next) => {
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

mock.module('../../repositories/receipt-package-read.repository', () => ({
  ReceiptPackageReadRepository: RealRepository,
  PACKAGE_READ_USABLE_FOR: realModule.PACKAGE_READ_USABLE_FOR,
  PACKAGE_READ_KEPT_FOR: realModule.PACKAGE_READ_KEPT_FOR,
  createReceiptPackageReadRepository: (
    ...args: Parameters<typeof realCreate>
  ) =>
    routeMockActive
      ? (repoStub as unknown as ReturnType<typeof realCreate>)
      : realCreate(...args),
}));

/**
 * The rate limiter, capture-then-delegate (see the file header). Active for
 * this file only; afterwards every call falls through to whatever the module
 * held before, so nothing new leaks into a later file.
 */
const realRateLimiter = { ...(await import('../../utils/rate-limiter')) };
type RateLimitConfig = { maxRequests: number; windowSeconds: number };
interface RateCall {
  key: string;
  config: RateLimitConfig;
}
const rateCalls: RateCall[] = [];
const rateCounts = new Map<string, number>();
mock.module('../../utils/rate-limiter', () => ({
  ...realRateLimiter,
  checkRateLimit: ((key: string, config: RateLimitConfig) => {
    if (!routeMockActive) return realRateLimiter.checkRateLimit(key, config);
    const count = (rateCounts.get(key) ?? 0) + 1;
    rateCounts.set(key, count);
    rateCalls.push({ key, config });
    return Promise.resolve({
      allowed: count <= config.maxRequests,
      remaining: Math.max(0, config.maxRequests - count),
      resetInSeconds: config.windowSeconds,
    });
  }) as typeof realRateLimiter.checkRateLimit,
}));

const { default: receiptsApp, PACKAGE_READ_FAILED_MESSAGE } = await import(
  '../receipts'
);
// Imported dynamically, like the router above: a static import would pull in
// `db/config` before the environment at the top of this file is set.
const { frontOfPackageDeps, FRONT_OF_PACKAGE_AI_ENDPOINT } = await import(
  '../../services/receipt-front-of-package.service'
);
const { RATE_LIMITS } = await import('../../utils/rate-limiter');

// ---------------------------------------------------------------------------
// The model call, doubled through the service's OWN injection point, so the
// REAL `readPackageFront` runs and every case counts what it issued.
// ---------------------------------------------------------------------------

/** One package front the model claims to have read, in line-less wire form. */
interface PackageFrontAnswer {
  name: string | null;
  measureQuantity: number | null;
  measureUnit: string | null;
  packCount: number | null;
}

const READS_HUMMUS: PackageFrontAnswer = {
  name: 'Sabra Classic Hummus',
  measureQuantity: 10,
  measureUnit: 'oz',
  packCount: null,
};

interface ModelCall {
  userId: string;
  endpoint: string;
  prompt: string;
  imageBase64: string | undefined;
}

const modelCalls: ModelCall[] = [];
let modelAnswer: PackageFrontAnswer | string = READS_HUMMUS;
let modelThrows: Error | null = null;
const usageErrors: string[] = [];

const realProvider = frontOfPackageDeps.getTrackedProvider;
frontOfPackageDeps.getTrackedProvider = (() => ({
  getCompletion: async (
    userId: string,
    endpoint: string,
    messages: Array<{ content: string; imageBase64?: string }>,
  ) => {
    modelCalls.push({
      userId,
      endpoint,
      prompt: messages[0]?.content ?? '',
      imageBase64: messages[0]?.imageBase64,
    });
    if (modelThrows) throw modelThrows;
    return {
      content:
        typeof modelAnswer === 'string'
          ? modelAnswer
          : JSON.stringify(modelAnswer),
      model: 'gemini-3.8-flash',
      requestId: 'package-read-request',
      tokens: { prompt: 10, completion: 5, thinking: 0, total: 15 },
    };
  },
  updateUsageError: async (_requestId: string, message: string) => {
    usageErrors.push(message);
  },
})) as unknown as typeof realProvider;

afterAll(() => {
  frontOfPackageDeps.getTrackedProvider = realProvider;
});

const app = new Hono();
app.route('/api', receiptsApp);

const url = `/api/budgets/${BUDGET}/receipts/package-reads`;

const post = (body: unknown) =>
  app.request(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

/** The photograph, as bytes, and as the client encodes it. */
const PHOTO_BYTES = Buffer.from(
  'the front of a hummus tub, photographed before any barcode was scanned, ' +
    'long enough to clear the field guard on the base64 it becomes ' +
    'when the client encodes it for the wire',
);
const PHOTO_BASE64 = PHOTO_BYTES.toString('base64');
const PHOTO_SHA256 = createHash('sha256').update(PHOTO_BYTES).digest('hex');

const photoData = { mimeType: 'image/jpeg' as const, base64: PHOTO_BASE64 };

/** The facts the handler handed `create`, read through one helper. */
function created(): {
  pgUserId: string;
  budgetId: string;
  read: { photoSha256: string; facts: unknown; model: string };
} {
  const call = repoStub.create.mock.calls[0] as unknown as unknown[];
  return {
    pgUserId: call[0] as string,
    budgetId: call[1] as string,
    read: call[2] as { photoSha256: string; facts: unknown; model: string },
  };
}

beforeEach(() => {
  repoStub.create.mockClear();
  repoStub.create.mockResolvedValue({ ...heldRead, photoSha256: PHOTO_SHA256 });
  modelCalls.length = 0;
  modelAnswer = READS_HUMMUS;
  modelThrows = null;
  usageErrors.length = 0;
  rateCalls.length = 0;
  rateCounts.clear();
});

describe('POST /receipts/package-reads - the read (P1)', () => {
  it('reads the package with no line, holds the read, and answers the contract', async () => {
    const res = await post({ photoData });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      readId: READ_ID,
      facts: {
        nm: 'Sabra Classic Hummus',
        sizeQuantity: 10,
        sizeUnit: 'oz',
        packCount: null,
      },
      expiresAt: '2026-08-16T13:00:00.000Z',
    });

    // ONE model call, billed under the same endpoint as every front-of-package
    // read (P2), over the photograph as sent, with NO line and NO barcode.
    expect(modelCalls).toHaveLength(1);
    expect(modelCalls[0]!.userId).toBe(PG_USER_ID);
    expect(modelCalls[0]!.endpoint).toBe(FRONT_OF_PACKAGE_AI_ENDPOINT);
    expect(modelCalls[0]!.imageBase64).toBe(PHOTO_BASE64);
    expect(modelCalls[0]!.prompt).not.toContain('receipt line');
    expect(modelCalls[0]!.prompt).not.toContain('barcode');
    expect(modelCalls[0]!.prompt).not.toContain('matchesReceiptLine');

    // Held for the CALLER (the PostgreSQL id, never the Firebase uid), in the
    // budget from the path, with what the model read after normalisation and
    // the model that read it.
    expect(repoStub.create).toHaveBeenCalledTimes(1);
    expect(created().pgUserId).toBe(PG_USER_ID);
    expect(created().budgetId).toBe(BUDGET);
    expect(created().read.facts).toEqual({
      nm: 'Sabra Classic Hummus',
      sizeQuantity: 10,
      sizeUnit: 'oz',
      packCount: null,
    });
    expect(created().read.model).toBe('gemini-3.8-flash');
  });

  it('hashes the DECODED bytes, so re-spelling the base64 cannot rebind a read', async () => {
    await post({ photoData });
    expect(created().read.photoSha256).toBe(PHOTO_SHA256);
    // Not the transport spelling: a hash of the base64 text would let a client
    // bind a read to "a different photograph" by re-encoding the same one.
    expect(created().read.photoSha256).not.toBe(
      createHash('sha256').update(PHOTO_BASE64).digest('hex'),
    );

    // The same bytes, spelled with line breaks in the base64 (a legal
    // encoding of the same octets), hash to the same value.
    repoStub.create.mockClear();
    const wrapped = PHOTO_BASE64.replace(/(.{76})/g, '$1\n');
    expect(wrapped).not.toBe(PHOTO_BASE64);
    await post({ photoData: { ...photoData, base64: wrapped } });
    expect(created().read.photoSha256).toBe(PHOTO_SHA256);
  });

  it('answers the held row, not the model: the facts come back from the repository', async () => {
    // What the write will later compare against is what the ROW holds, so
    // that is what the client is shown to confirm; a model read that the
    // repository normalised differently would otherwise be shown one way and
    // compared another.
    repoStub.create.mockResolvedValue({
      ...heldRead,
      photoSha256: PHOTO_SHA256,
      facts: { nm: null, sizeQuantity: null, sizeUnit: null, packCount: null },
    });
    const res = await post({ photoData });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { facts: unknown };
    expect(body.facts).toEqual({
      nm: null,
      sizeQuantity: null,
      sizeUnit: null,
      packCount: null,
    });
  });

  it('says nothing about the row beyond the contract', async () => {
    const res = await post({ photoData });
    const raw = await res.text();
    // Not the hash (the write recomputes it from the bytes it receives, and a
    // client that knew it could not use it), not the caller's id, not the
    // model, not the row's clock.
    expect(raw).not.toContain(PHOTO_SHA256);
    expect(raw).not.toContain(PG_USER_ID);
    expect(raw).not.toContain('gemini');
    expect(raw).not.toContain('createdAt');
    expect(Object.keys(JSON.parse(raw) as object).sort()).toEqual([
      'expiresAt',
      'facts',
      'readId',
    ]);
  });

  it('refuses a body with no photograph, and one with a type the app does not take', async () => {
    let res = await post({});
    expect(res.status).toBe(400);
    res = await post({
      photoData: { mimeType: 'image/gif', base64: PHOTO_BASE64 },
    });
    expect(res.status).toBe(400);
    res = await post({
      photoData: { mimeType: 'image/jpeg', base64: 'short' },
    });
    expect(res.status).toBe(400);
    expect(modelCalls).toHaveLength(0);
    expect(repoStub.create).not.toHaveBeenCalled();
  });
});

describe('POST /receipts/package-reads - the gates, in order (P1, P2, D6)', () => {
  it('counts every read against ONE key of its own, with the upload’s daily config (P2)', async () => {
    const res = await post({ photoData });
    expect(res.status).toBe(200);
    // Its OWN key: a read draws from `receipt-package-read`, the write's photo
    // store from `receipt-product-photo`, so a capture session takes one of
    // each (model cost, then storage cost). The config is the receipt upload's
    // daily bound, compared with the module's own value rather than by
    // restating its numbers (which are pinned where the module is real, in
    // the integration test).
    expect(rateCalls).toEqual([
      {
        key: `receipt-package-read:${PG_USER_ID}`,
        config: RATE_LIMITS.RECEIPT_UPLOAD,
      },
    ]);
  });

  it('lets every read of the day through up to the bound, and refuses the next BEFORE the model is asked (P2)', async () => {
    const bound = RATE_LIMITS.RECEIPT_UPLOAD.maxRequests;
    expect(bound).toBeGreaterThan(1);
    for (let n = 1; n <= bound; n++) {
      const res = await post({ photoData });
      expect(res.status).toBe(200);
    }
    expect(modelCalls).toHaveLength(bound);
    expect(repoStub.create).toHaveBeenCalledTimes(bound);

    // The one past the bound: the 61st of the day under the shipped config.
    const refused = await post({ photoData });
    expect(refused.status).toBe(429);
    expect(await refused.json()).toEqual({
      error: 'Too many package photos today. Please try again tomorrow.',
    });
    // Nothing was spent and nothing was held for it.
    expect(modelCalls).toHaveLength(bound);
    expect(repoStub.create).toHaveBeenCalledTimes(bound);
    expect(rateCalls).toHaveLength(bound + 1);
  });

  it('passes the tracked provider’s 429 through UNCHANGED when the monthly budget is spent (P2)', async () => {
    // The provider's own answer, message and reset data included: the person
    // is told their credits are gone, not that the package could not be read.
    modelThrows = new HTTPException(429, {
      message:
        "You've used all 500 of your monthly AI credits. Resets in 3 days.",
      cause: {
        limitCents: 500,
        usedCents: 500,
        remainingCents: 0,
        resetDate: '2026-08-19T00:00:00.000Z',
      },
    });
    const res = await post({ photoData });
    expect(res.status).toBe(429);
    // Nothing is held for a read that never happened.
    expect(repoStub.create).not.toHaveBeenCalled();
    expect(modelCalls).toHaveLength(1);
  });

  it('answers 502 with the flow’s message when the model failed, and holds nothing', async () => {
    modelThrows = new Error('socket hang up');
    const res = await post({ photoData });
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: PACKAGE_READ_FAILED_MESSAGE });
    expect(PACKAGE_READ_FAILED_MESSAGE).toBe('The package could not be read.');
    expect(repoStub.create).not.toHaveBeenCalled();
  });

  it('answers 502 when the model’s answer was unusable, and marks the paid call', async () => {
    modelAnswer = 'not json at all';
    const res = await post({ photoData });
    expect(res.status).toBe(502);
    expect(usageErrors).toEqual(['Front-of-package output failed validation']);
    expect(repoStub.create).not.toHaveBeenCalled();
  });

  it('answers 403 when the INSERT’s own check refused the row', async () => {
    // The gate admitted the caller and the repository's embedded check did not:
    // the membership moved between the two. Nothing is held and nothing is
    // pretended.
    repoStub.create.mockResolvedValue(null);
    const res = await post({ photoData });
    expect(res.status).toBe(403);
  });

  it('500s rather than leaking the repository error', async () => {
    repoStub.create.mockRejectedValue(new Error('boom'));
    const res = await post({ photoData });
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: 'Failed to read the package' });
  });

  it('is registered behind the EDIT gate and carries no premium gate (P1, P2, D6): the source says so', () => {
    // A grep, as P2 asks for: the handler's own text, from its registration to
    // the next route's. The gate it names is the edit gate, registered before
    // the validator and the handler (registration order is execution order in
    // Hono; the real middleware's refusal, before any model call, is proved in
    // the integration suite), and it names neither the premium middleware nor
    // the plan nor either scan cost gate.
    const source = readFileSync(
      join(import.meta.dir, '..', 'receipts.ts'),
      'utf8',
    );
    const start = source.indexOf("'/budgets/:budgetId/receipts/package-reads'");
    expect(start).toBeGreaterThan(-1);
    const end = source.indexOf('receiptsApp.', start);
    const handler = source.slice(start, end);
    const gateAt = handler.indexOf("requireBudgetAccess('edit')");
    expect(gateAt).toBeGreaterThan(-1);
    expect(gateAt).toBeLessThan(handler.indexOf('jsonValidator('));
    expect(handler).not.toContain("requireBudgetAccess('view')");
    expect(handler).not.toContain('requirePremium');
    expect(handler).not.toContain('isPremium');
    expect(handler).not.toContain('createSubscriptionService');
    expect(handler).not.toContain('receiptScanCostGate');
    expect(handler).not.toContain('freeScanRefusal');
  });
});
