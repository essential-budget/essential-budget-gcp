/**
 * In-process route tests for two receipt route gates (no running server):
 *   - safe param decode: a malformed `:product` escape returns 400, not an
 *     unhandled 500 (the URIError fix).
 *   - taxReportGate: the report is free for everyone (a free viewer is never
 *     403); a daily rate-limit hit returns 429.
 *
 * Auth + budget-access middleware, the DB layer, and the gate's service deps
 * are stubbed with bun:test's mock.module so the handlers run in isolation.
 */

import {
  describe,
  it,
  expect,
  beforeEach,
  afterEach,
  mock,
  spyOn,
} from 'bun:test';
import type { Context, Next } from 'hono';

process.env.DATABASE_URL ||= 'postgresql://localhost:5432/unused';
process.env.FIREBASE_PROJECT_ID ||= 'test-project';
process.env.FRONTEND_URL ||= 'http://localhost:3000';
process.env.PORT ||= '3456';
process.env.NODE_ENV ||= 'test';
process.env.GEMINI_API_KEY ||= 'test';
process.env.CRON_AUTH_TOKEN ||= 'test';
process.env.PLAID_CLIENT_ID ||= 'test';
process.env.PLAID_SECRET ||= 'test';

const PG_USER_ID = '11111111-1111-4111-8111-111111111111';

mock.module('../../middleware/auth', () => ({
  authMiddleware: async (c: Context, next: Next) => {
    c.set('user', { uid: 'fb-uid' });
    c.set('pgUserId', PG_USER_ID);
    await next();
  },
  // The sync routes are premium (v2 pricing D5). The stub mirrors the real
  // middleware's contract - the same subscription toggle the other tests
  // drive, short-circuiting with the canonical SUBSCRIPTION_REQUIRED shape -
  // so the gating tests below exercise route wiring, not middleware
  // internals (the real 403 body is the middleware's own tested behavior,
  // and the full free-vs-premium matrix runs over real HTTP + real auth in
  // integration-tests/receipt-build-premium-gate.test.ts).
  requirePremium: async (c: Context, next: Next) => {
    if (!subscriptionPremium.value) {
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
mock.module('../../utils/access-control', () => ({
  requireBudgetAccess: () => async (c: Context, next: Next) => {
    c.set('pgUserId', PG_USER_ID);
    c.set('budgetId', c.req.param('budgetId'));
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

const rateLimitAllowed = { value: true };
mock.module('../../utils/rate-limiter', () => ({
  checkRateLimit: async () => ({ allowed: rateLimitAllowed.value }),
  RATE_LIMITS: new Proxy(
    {},
    { get: () => ({ windowMs: 1000, max: 1 }) },
  ) as Record<string, unknown>,
}));
// Controllable so a test can simulate a FREE (non-premium) viewer. It drives
// the telemetry `tier` on the (free-for-everyone) insight routes and lets the
// tax-report test confirm a free viewer is not gated; the outer beforeEach
// resets it between tests.
const subscriptionPremium = { value: true };
mock.module('../../lib/services/subscription.service', () => ({
  createSubscriptionService: () => ({
    getSubscriptionStatus: async () => ({
      isPremium: subscriptionPremium.value,
    }),
  }),
}));

// Plan 5 Phase 2: the refund-suggestion route delegates to this service
// (dynamic import in the handler). A controllable holder lets the route tests
// drive the proposal vs no-match branches.
const refundProposal = { value: null as unknown };
mock.module('../../services/receipt-refund-detect.service', () => ({
  detectRefundProposalForReceipt: async () => refundProposal.value,
  loadRefundDetectReceipts: async () => [],
  buildUnlinkedRefundSurface: () => [],
}));

const { default: receiptsApp } = await import('../receipts');
// The sync apply route runs the REAL service; its reads are stubbed per test
// through the deps holder (never mock.module, which is process-global and
// would leak into the service's own unit suite).
const { receiptSyncApplyDeps } = await import(
  '../../services/receipt-budget-sync-apply.service'
);

describe('receipts route gates (in-process)', () => {
  beforeEach(() => {
    rateLimitAllowed.value = true;
    subscriptionPremium.value = true;
  });

  it('returns 400 (not 500) for a malformed :product escape', async () => {
    const res = await receiptsApp.request(
      '/budgets/b1/receipts/reports/prices/%',
    );
    expect(res.status).toBe(400);
  });

  it('serves the tax report to a free viewer (free for everyone, no 403)', async () => {
    subscriptionPremium.value = false; // a free (non-premium) viewer
    const res = await receiptsApp.request('/budgets/b1/receipts/tax-report');
    expect(res.status).toBe(200);
  });

  it('taxReportGate returns 429 (not 403) when the daily rate limit is hit', async () => {
    rateLimitAllowed.value = false; // free for everyone; the rate limit denies
    const res = await receiptsApp.request('/budgets/b1/receipts/tax-report');
    expect(res.status).toBe(429);
  });

  // The read-only report surfaces (overview, recap, per-product drill-down)
  // are FREE for everyone (Plan 2 decision 10): each carries only
  // requireBudgetAccess('view') and NO requirePremium gate. A free viewer must
  // reach them - never a 403. (The recap still carries tier as telemetry.)
  describe('report read routes are free for everyone (no premium gate)', () => {
    beforeEach(() => {
      subscriptionPremium.value = false; // a free (non-premium) viewer
    });

    it('serves the Overview report to a free viewer (200)', async () => {
      const res = await receiptsApp.request(
        '/budgets/b1/receipts/reports/overview',
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as { months: unknown[] };
      expect(Array.isArray(body.months)).toBe(true);
    });

    it('serves a Year in Receipts recap to a free viewer (200, tier free)', async () => {
      const res = await receiptsApp.request(
        '/budgets/b1/receipts/reports/recap/year/2025',
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as { tier: string };
      expect(body.tier).toBe('free');
    });

    it('reaches per-product detail as a free viewer: 404 on no data, never a 403 premium gate', async () => {
      const res = await receiptsApp.request(
        '/budgets/b1/receipts/reports/prices/milk',
      );
      // A data-driven 404 (no eligible purchases), NOT a premium 403.
      expect(res.status).toBe(404);
    });
  });

  // The edit-access gate (requireBudgetAccess('edit')) is shared middleware,
  // mocked to pass here and tested on its own. These assert the refund-
  // suggestion handler's wiring + response shape over HTTP (the integration
  // tests reach the service directly, not the route).
  describe('refund-suggestion route', () => {
    it('returns the matcher proposal as { suggestion }', async () => {
      const suggestion = {
        originalId: 'o1',
        merchant: 'Desk Co',
        date: '2026-02-01',
        totalCents: 10000,
      };
      refundProposal.value = suggestion;
      const res = await receiptsApp.request(
        '/budgets/b1/receipts/r1/refund-suggestion',
      );
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ suggestion });
    });

    it('returns { suggestion: null } when there is no confident match', async () => {
      refundProposal.value = null;
      const res = await receiptsApp.request(
        '/budgets/b1/receipts/r1/refund-suggestion',
      );
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ suggestion: null });
    });
  });
});

// ---------------------------------------------------------------------------
// Free-tier lifetime caps (v2 pricing D1/D3): the upload route's 429 contract
// (pre-check AND the atomic-guard race re-check) and the quota GET's headroom
// payload. Ledger counts are spied at the repository prototype (never
// mock.module - process-global, leaks across the pinned-order suite); the
// real-DB behavior of the counts lives in the receipt-capture integration
// suite.
// ---------------------------------------------------------------------------
const { ReceiptRepository } = await import(
  '../../repositories/receipt.repository'
);
const { RECEIPT_QUOTA_FREE_LIFETIME, RECEIPT_SCAN_ATTEMPT_CAP_FREE } =
  await import('../../services/receipt-quota');
const { RECEIPT_SCAN_CAP_MESSAGE, RECEIPT_SCAN_ATTEMPT_CAP_MESSAGE } =
  await import('@my-eb-app/shared');
const { _setParseRunnerForTesting, _resetParseQueueForTesting } = await import(
  '../../services/receipt-parse-queue'
);

const restores: Array<() => void> = [];
const spyCounts = (scans: number[], attempts: number[]) => {
  let scanCall = 0;
  let attemptCall = 0;
  const scanSpy = spyOn(
    ReceiptRepository.prototype,
    'countQuotaUsage',
  ).mockImplementation(async () => {
    const v = scans[Math.min(scanCall, scans.length - 1)];
    scanCall += 1;
    return v;
  });
  const attemptSpy = spyOn(
    ReceiptRepository.prototype,
    'countAttemptUsage',
  ).mockImplementation(async () => {
    const v = attempts[Math.min(attemptCall, attempts.length - 1)];
    attemptCall += 1;
    return v;
  });
  restores.push(
    () => scanSpy.mockRestore(),
    () => attemptSpy.mockRestore(),
  );
};

describe('free-tier lifetime caps (upload + quota routes)', () => {
  beforeEach(() => {
    subscriptionPremium.value = false; // a free scanner
    rateLimitAllowed.value = true;
  });
  afterEach(() => {
    while (restores.length) restores.pop()!();
    _resetParseQueueForTesting();
    subscriptionPremium.value = true;
  });

  const postUpload = (imageBase64: string) =>
    receiptsApp.request('/budgets/b1/receipts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ imageBase64, mimeType: 'image/png' }),
    });

  it('429s an upload at the lifetime scan cap before any image work (D1)', async () => {
    spyCounts([RECEIPT_QUOTA_FREE_LIFETIME], [12]);
    // Garbage base64 proves the pre-check fires BEFORE image processing.
    const res = await postUpload('A'.repeat(150));
    expect(res.status).toBe(429);
    const body = (await res.json()) as {
      error: string;
      quota: Record<string, unknown>;
    };
    expect(body.error).toBe(RECEIPT_SCAN_CAP_MESSAGE);
    expect(body.quota).toEqual({
      used: RECEIPT_QUOTA_FREE_LIFETIME,
      limit: RECEIPT_QUOTA_FREE_LIFETIME,
      attemptsUsed: 12,
      attemptLimit: RECEIPT_SCAN_ATTEMPT_CAP_FREE,
      isPremium: false,
    });
  });

  it('429s at the attempt cap while scans remain (D3: failed parses burn attempts)', async () => {
    spyCounts([3], [RECEIPT_SCAN_ATTEMPT_CAP_FREE]);
    const res = await postUpload('A'.repeat(150));
    expect(res.status).toBe(429);
    const body = (await res.json()) as {
      error: string;
      quota: { used: number };
    };
    expect(body.error).toBe(RECEIPT_SCAN_ATTEMPT_CAP_MESSAGE);
    expect(body.quota.used).toBe(3);
  });

  it('429s when the cap races to full inside the atomic INSERT guard', async () => {
    // Pre-check passes (0 used), the guarded INSERT refuses (concurrent scans
    // filled the cap), and the re-check reads the now-full counts.
    spyCounts([0, RECEIPT_QUOTA_FREE_LIFETIME], [0, 10]);
    const createSpy = spyOn(
      ReceiptRepository.prototype,
      'create',
    ).mockImplementation(async () => null);
    restores.push(() => createSpy.mockRestore());

    const sharp = (await import('sharp')).default;
    const png = await sharp({
      create: {
        width: 64,
        height: 64,
        channels: 3,
        background: { r: 250, g: 250, b: 250 },
      },
    })
      .png()
      .toBuffer();
    const res = await postUpload(png.toString('base64'));
    expect(res.status).toBe(429);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe(RECEIPT_SCAN_CAP_MESSAGE);
    expect(createSpy).toHaveBeenCalledTimes(1);
  });

  it('a free upload under both caps succeeds (201) and reports the scan count', async () => {
    spyCounts([4], [6]);
    const fakeReceipt = { id: 'r-lifetime-1', pst: 'P' };
    const createSpy = spyOn(
      ReceiptRepository.prototype,
      'create',
    ).mockImplementation(async () => fakeReceipt as never);
    const pathsSpy = spyOn(
      ReceiptRepository.prototype,
      'setImagePaths',
    ).mockImplementation(async () => null);
    restores.push(
      () => createSpy.mockRestore(),
      () => pathsSpy.mockRestore(),
    );
    // Swallow the fire-and-forget parse; the fs storage driver writes the
    // processed image into a scratch dir instead of a bucket.
    const parsed: unknown[] = [];
    _setParseRunnerForTesting(async (job) => {
      parsed.push(job.receiptId);
    });
    const originalStorageDir = process.env.RECEIPT_STORAGE_DIR;
    process.env.RECEIPT_STORAGE_DIR = `${process.env.TMPDIR || '/tmp'}/receipt-gate-test-${Date.now()}`;
    try {
      const sharp = (await import('sharp')).default;
      const png = await sharp({
        create: {
          width: 64,
          height: 64,
          channels: 3,
          background: { r: 240, g: 240, b: 240 },
        },
      })
        .png()
        .toBuffer();
      const res = await postUpload(png.toString('base64'));
      expect(res.status).toBe(201);
      const body = (await res.json()) as {
        receipt: { id: string };
        quota: { used: number; limit: number | null; isPremium: boolean };
      };
      expect(body.receipt.id).toBe('r-lifetime-1');
      expect(body.quota).toEqual({
        used: 4,
        limit: RECEIPT_QUOTA_FREE_LIFETIME,
        isPremium: false,
      });
      expect(parsed).toEqual(['r-lifetime-1']);
    } finally {
      if (originalStorageDir === undefined) {
        delete process.env.RECEIPT_STORAGE_DIR;
      } else {
        process.env.RECEIPT_STORAGE_DIR = originalStorageDir;
      }
    }
  });

  it('quota GET: free reports lifetime scan + attempt headroom', async () => {
    spyCounts([4], [6]);
    const res = await receiptsApp.request('/budgets/b1/receipts/quota');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      isPremium: false,
      used: 4,
      limit: RECEIPT_QUOTA_FREE_LIFETIME,
      remaining: 6,
      attemptsRemaining: RECEIPT_SCAN_ATTEMPT_CAP_FREE - 6,
      canScan: true,
    });
  });

  it('quota GET: an attempt-capped free user cannot scan even with scans left', async () => {
    spyCounts([4], [RECEIPT_SCAN_ATTEMPT_CAP_FREE]);
    const res = await receiptsApp.request('/budgets/b1/receipts/quota');
    const body = (await res.json()) as {
      remaining: number;
      attemptsRemaining: number;
      canScan: boolean;
    };
    expect(body.remaining).toBe(6);
    expect(body.attemptsRemaining).toBe(0);
    expect(body.canScan).toBe(false);
  });

  it('quota GET: premium has no count caps', async () => {
    subscriptionPremium.value = true;
    const res = await receiptsApp.request('/budgets/b1/receipts/quota');
    expect(await res.json()).toEqual({
      isPremium: true,
      used: null,
      limit: null,
      remaining: null,
      attemptsRemaining: null,
      canScan: true,
    });
  });
});

// ---------------------------------------------------------------------------
// Parse re-entering transitions (keep H->P, retry F->P, batch retry): the
// checker-found bypass. Each route must thread the SCANNER's dual-cap guard
// into the repository flip and turn a guard refusal into the SAME shared 429
// body as the upload route (the mobile router converts it to the paywall).
// Real-DB guard semantics live in receipt-capture / receipt-batch integration
// suites; these prove the route wiring + the 429/409 contract.
// ---------------------------------------------------------------------------
describe('free-tier caps gate keep + retry transitions (D1/D3)', () => {
  const heldReceipt = {
    id: 'r1',
    pst: 'H',
    scannedBy: PG_USER_ID,
    img: 'receipts/b1/r1.jpg',
  };
  const failedReceipt = { ...heldReceipt, pst: 'F' };

  const spyFindById = (value: unknown) => {
    const spy = spyOn(
      ReceiptRepository.prototype,
      'findById',
    ).mockImplementation(async () => value as never);
    restores.push(() => spy.mockRestore());
    return spy;
  };
  const spyFlip = (
    method: 'resetForRetry' | 'keepHeldReceipt',
    value: unknown,
  ) => {
    const spy = spyOn(ReceiptRepository.prototype, method).mockImplementation(
      async () => value as never,
    );
    restores.push(() => spy.mockRestore());
    return spy;
  };

  beforeEach(() => {
    subscriptionPremium.value = false; // a free scanner
    rateLimitAllowed.value = true;
  });
  afterEach(() => {
    while (restores.length) restores.pop()!();
    _resetParseQueueForTesting();
    subscriptionPremium.value = true;
  });

  it('429s a free retry-parse at the scan cap with the shared paywall message', async () => {
    spyFindById(failedReceipt);
    const resetSpy = spyFlip('resetForRetry', null); // atomic guard refused
    spyCounts([RECEIPT_QUOTA_FREE_LIFETIME], [12]);

    const res = await receiptsApp.request(
      '/budgets/b1/receipts/r1/retry-parse',
      {
        method: 'POST',
      },
    );
    expect(res.status).toBe(429);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe(RECEIPT_SCAN_CAP_MESSAGE);
    // The flip ran WITH the scanner's dual-cap guard threaded through.
    const guard = resetSpy.mock.calls[0]?.[3] as
      | Record<string, unknown>
      | undefined;
    expect(guard).toMatchObject({
      scanLimit: RECEIPT_QUOTA_FREE_LIFETIME,
      attemptLimit: RECEIPT_SCAN_ATTEMPT_CAP_FREE,
      scannerPgUserId: PG_USER_ID,
    });
  });

  it('a premium scanner retries without a count guard (refusal stays a 409)', async () => {
    subscriptionPremium.value = true;
    spyFindById(failedReceipt);
    const resetSpy = spyFlip('resetForRetry', null); // row raced out of 'F'
    const res = await receiptsApp.request(
      '/budgets/b1/receipts/r1/retry-parse',
      {
        method: 'POST',
      },
    );
    expect(res.status).toBe(409);
    expect(resetSpy.mock.calls[0]?.[3]).toBeUndefined();
  });

  it('429s a free keep at the attempt cap (a held stockpile cannot bypass the caps)', async () => {
    spyFindById(heldReceipt);
    const keepSpy = spyFlip('keepHeldReceipt', null); // atomic guard refused
    spyCounts([3], [RECEIPT_SCAN_ATTEMPT_CAP_FREE]);

    const res = await receiptsApp.request('/budgets/b1/receipts/r1/keep', {
      method: 'POST',
    });
    expect(res.status).toBe(429);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe(RECEIPT_SCAN_ATTEMPT_CAP_MESSAGE);
    const guard = keepSpy.mock.calls[0]?.[3] as
      | Record<string, unknown>
      | undefined;
    expect(guard).toMatchObject({ scannerPgUserId: PG_USER_ID });
  });

  it('a free keep under both caps parses (200) with the guard threaded', async () => {
    spyFindById(heldReceipt);
    spyFlip('keepHeldReceipt', { ...heldReceipt, pst: 'P' });
    spyCounts([4], [6]);
    const parsed: string[] = [];
    _setParseRunnerForTesting(async (job) => {
      parsed.push(job.receiptId);
    });

    const res = await receiptsApp.request('/budgets/b1/receipts/r1/keep', {
      method: 'POST',
    });
    expect(res.status).toBe(200);
    expect(parsed).toEqual(['r1']);
  });

  it('keep of a missing receipt stays a 409 (contract unchanged)', async () => {
    spyFindById(null);
    const res = await receiptsApp.request('/budgets/b1/receipts/r1/keep', {
      method: 'POST',
    });
    expect(res.status).toBe(409);
  });

  it('retry-parse of a missing receipt stays a 409 (contract unchanged)', async () => {
    spyFindById(null);
    const res = await receiptsApp.request(
      '/budgets/b1/receipts/r1/retry-parse',
      { method: 'POST' },
    );
    expect(res.status).toBe(409);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe(
      'Receipt is not in a failed state or was not found',
    );
  });

  it('429s a free batch retry-all at the scan cap; guards are per scanner', async () => {
    const listSpy = spyOn(
      ReceiptRepository.prototype,
      'listBatchFailedScanners',
    ).mockImplementation(async () => [PG_USER_ID]);
    const batchSpy = spyOn(
      ReceiptRepository.prototype,
      'resetBatchFailedForRetry',
    ).mockImplementation(async () => []); // every guarded flip refused
    restores.push(
      () => listSpy.mockRestore(),
      () => batchSpy.mockRestore(),
    );
    spyCounts([RECEIPT_QUOTA_FREE_LIFETIME], [12]);

    const res = await receiptsApp.request(
      '/budgets/b1/receipts/batch/bb1/retry-failed',
      { method: 'POST' },
    );
    expect(res.status).toBe(429);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe(RECEIPT_SCAN_CAP_MESSAGE);
    const guards = batchSpy.mock.calls[0]?.[3] as
      | Array<{ scannerPgUserId: string; quota: unknown }>
      | undefined;
    expect(guards).toHaveLength(1);
    expect(guards?.[0].scannerPgUserId).toBe(PG_USER_ID);
    expect(guards?.[0].quota).toMatchObject({
      scanLimit: RECEIPT_QUOTA_FREE_LIFETIME,
    });
  });

  it('a batch retry-all with nothing to flip and headroom left stays a 200', async () => {
    const listSpy = spyOn(
      ReceiptRepository.prototype,
      'listBatchFailedScanners',
    ).mockImplementation(async () => [PG_USER_ID]);
    const batchSpy = spyOn(
      ReceiptRepository.prototype,
      'resetBatchFailedForRetry',
    ).mockImplementation(async () => []);
    const countsSpy = spyOn(
      ReceiptRepository.prototype,
      'countBatchStatuses',
    ).mockImplementation(
      async () => ({ total: 0, parsed: 0, failed: 0, held: 0 }) as never,
    );
    const publishSpy = spyOn(
      ReceiptRepository.prototype,
      'publishBatchEvent',
    ).mockImplementation(async () => undefined as never);
    restores.push(
      () => listSpy.mockRestore(),
      () => batchSpy.mockRestore(),
      () => countsSpy.mockRestore(),
      () => publishSpy.mockRestore(),
    );
    spyCounts([4], [6]); // under both caps -> not a cap refusal

    const res = await receiptsApp.request(
      '/budgets/b1/receipts/batch/bb1/retry-failed',
      { method: 'POST' },
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { retried: number };
    expect(body.retried).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// The shared AI-credit scan gate (v2 pricing D7): its blocked copy must speak
// credits - never dollar amounts - and it stays open while the window can
// cover one more scan. The real-DB spend semantics live in the
// receipt-capture integration suite; this pins the user-facing refusal.
// ---------------------------------------------------------------------------
const { receiptScanCostGate } = await import('../receipts');
const { AIUsageRepository } = await import(
  '../../repositories/ai-usage.repository'
);

describe('receiptScanCostGate credits copy (D7)', () => {
  afterEach(() => {
    while (restores.length) restores.pop()!();
  });

  const budgetCheck = (remainingCents: number) => ({
    allowed: remainingCents > 0,
    usedCents: 500 - remainingCents,
    limitCents: 500,
    remainingCents,
    textCostCents: 0,
    imageCostCents: 0,
    requestCount: 0,
    imageCount: 0,
    purchasedBalanceCents: 0,
    purchasedDrawnWindowCents: 0,
    windowStart: new Date('2026-07-15T00:00:00.000Z'),
    resetsAt: new Date('2026-08-15T00:00:00.000Z'),
  });

  const spyBudget = (remainingCents: number) => {
    const spy = spyOn(
      AIUsageRepository.prototype,
      'checkMonthlyBudget',
    ).mockImplementation(async () => budgetCheck(remainingCents));
    restores.push(() => spy.mockRestore());
    return spy;
  };

  it('refuses with credits copy and no dollar string when one more scan does not fit', async () => {
    spyBudget(1); // below the 2c per-scan estimate
    const refusal = await receiptScanCostGate(PG_USER_ID);
    expect(refusal).toContain('Out of AI credits');
    expect(refusal).not.toContain('$');
    expect(refusal).not.toMatch(/budget/i);
    // The refusal names the way forward (D8 purchase surface pairs with it).
    expect(refusal).toContain('Add more credits');
  });

  it('stays open while the remaining window covers one more scan', async () => {
    spyBudget(2); // exactly the per-scan estimate
    expect(await receiptScanCostGate(PG_USER_ID)).toBeNull();
  });

  it('a purchased balance keeps scanning open after the monthly allowance is spent (D8)', async () => {
    // Monthly allowance fully consumed, but 500c of purchased rollover
    // credits remain: remainingCents sums both, so the gate stays open.
    const spy = spyOn(
      AIUsageRepository.prototype,
      'checkMonthlyBudget',
    ).mockImplementation(async () => ({
      ...budgetCheck(0),
      usedCents: 500,
      allowed: true,
      remainingCents: 500,
      purchasedBalanceCents: 500,
      purchasedDrawnWindowCents: 0,
    }));
    restores.push(() => spy.mockRestore());
    expect(await receiptScanCostGate(PG_USER_ID)).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// The Sync job routes (slice S4): premium-gated (D5) like the proposal
// routes, with the trigger additionally behind the daily rate limit and the
// pre-spend credit gate (D8's purchase surface pairs with its refusal). The
// job's own orchestration is covered in the service's unit suite; the
// route tests swap the service deps to fakes so no real job runs here.
// ---------------------------------------------------------------------------
const { receiptBudgetSyncDeps } = await import(
  '../../services/receipt-budget-sync.service'
);

describe('sync job routes (S4)', () => {
  const syncDepsOriginals = { ...receiptBudgetSyncDeps };
  const budgetCheck = (remainingCents: number) => ({
    allowed: remainingCents > 0,
    usedCents: 500 - remainingCents,
    limitCents: 500,
    remainingCents,
    textCostCents: 0,
    imageCostCents: 0,
    requestCount: 0,
    imageCount: 0,
    purchasedBalanceCents: 0,
    purchasedDrawnWindowCents: 0,
    windowStart: new Date('2026-07-15T00:00:00.000Z'),
    resetsAt: new Date('2026-08-15T00:00:00.000Z'),
  });

  beforeEach(() => {
    rateLimitAllowed.value = true;
    subscriptionPremium.value = true;
    // Fresh in-memory job rows per test (the migration-128 durable state;
    // the real SQL is proven in integration-tests/receipt-sync-job.test.ts).
    const jobRows = new Map<
      string,
      { jobId: string; state: 'R' | 'F'; phase: string }
    >();
    receiptBudgetSyncDeps.createReceiptSyncJobRepository = ((
      ..._args: never[]
    ) => ({
      claim: async (_pgUserId: string, budgetId: string) => {
        if (jobRows.get(budgetId)?.state === 'R') return null;
        const jobId = `job-${jobRows.size + 1}`;
        jobRows.set(budgetId, { jobId, state: 'R', phase: 'evidence' });
        return jobId;
      },
      getJob: async (_pgUserId: string, budgetId: string) => {
        const row = jobRows.get(budgetId);
        return row
          ? {
              state: row.state === 'F' ? 'failed' : 'running',
              phase: row.phase,
              error: null,
              blocked: null,
            }
          : null;
      },
      reapStale: async () => 0,
      setPhase: async () => {},
      completeJob: async (jobId: string) => {
        for (const [key, row] of jobRows) {
          if (row.jobId === jobId) jobRows.delete(key);
        }
      },
      failJob: async () => {},
    })) as unknown as typeof receiptBudgetSyncDeps.createReceiptSyncJobRepository;
    // Empty state -> zero residue -> the status/trigger paths complete
    // without any model call or Redis publish.
    receiptBudgetSyncDeps.fetchReportFacts = (async () => ({
      receipts: [],
      lines: [],
    })) as typeof receiptBudgetSyncDeps.fetchReportFacts;
    receiptBudgetSyncDeps.fetchBudgetStructure = (async () => ({
      categories: [],
      flows: [],
    })) as typeof receiptBudgetSyncDeps.fetchBudgetStructure;
    receiptBudgetSyncDeps.createReceiptSyncRuleRepository = ((
      ..._args: never[]
    ) => ({
      getRules: async () => [],
      getCachedBuild: async () => null,
      storeCachedBuild: async () => {},
    })) as unknown as typeof receiptBudgetSyncDeps.createReceiptSyncRuleRepository;
    receiptBudgetSyncDeps.createProductMappingRepository = ((
      ..._args: never[]
    ) => ({
      getMappings: async () => [],
    })) as unknown as typeof receiptBudgetSyncDeps.createProductMappingRepository;
    receiptBudgetSyncDeps.createReceiptRepository = ((..._args: never[]) => ({
      publishSyncEvent: async () => {},
    })) as unknown as typeof receiptBudgetSyncDeps.createReceiptRepository;
    const budgetSpy = spyOn(
      AIUsageRepository.prototype,
      'checkMonthlyBudget',
    ).mockImplementation(async () => budgetCheck(500));
    restores.push(() => budgetSpy.mockRestore());
  });

  afterEach(() => {
    Object.assign(receiptBudgetSyncDeps, syncDepsOriginals);
    while (restores.length) restores.pop()!();
  });

  it('serves the status to a premium member (200, ready/empty on a bare budget)', async () => {
    const res = await receiptsApp.request('/budgets/b1/receipts/sync');
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      state: string;
      built: boolean | null;
      proposal: { flows: unknown[]; model: string | null } | null;
    };
    expect(body.state).toBe('ready');
    expect(body.proposal?.flows).toEqual([]);
    expect(body.proposal?.model).toBeNull();
    // Structure presence rides on the status (the already-collecting notice).
    expect(body.built).toBe(false);
  });

  it('refuses the status read to a free member (403 SUBSCRIPTION_REQUIRED)', async () => {
    subscriptionPremium.value = false;
    const res = await receiptsApp.request('/budgets/b1/receipts/sync');
    expect(res.status).toBe(403);
    expect(((await res.json()) as { code: string }).code).toBe(
      'SUBSCRIPTION_REQUIRED',
    );
  });

  it('refuses the trigger to a free member (403, upgrade shape)', async () => {
    subscriptionPremium.value = false;
    const res = await receiptsApp.request('/budgets/b1/receipts/sync', {
      method: 'POST',
    });
    expect(res.status).toBe(403);
    expect(((await res.json()) as { code: string }).code).toBe(
      'SUBSCRIPTION_REQUIRED',
    );
  });

  it('starts the job for a premium member (202 running)', async () => {
    const res = await receiptsApp.request('/budgets/b1/receipts/sync', {
      method: 'POST',
    });
    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({
      state: 'running',
      alreadyRunning: false,
    });
  });

  it('rate-limits the trigger (429 before any job starts)', async () => {
    rateLimitAllowed.value = false;
    const res = await receiptsApp.request('/budgets/b1/receipts/sync', {
      method: 'POST',
    });
    expect(res.status).toBe(429);
    expect(((await res.json()) as { error: string }).error).toContain(
      'Too many sync requests',
    );
  });

  it('blocks the trigger on insufficient credits with credits-speak copy (429)', async () => {
    restores.pop()!(); // drop the generous budget spy
    const spy = spyOn(
      AIUsageRepository.prototype,
      'checkMonthlyBudget',
    ).mockImplementation(async () => budgetCheck(5)); // below the 15c estimate
    restores.push(() => spy.mockRestore());
    const res = await receiptsApp.request('/budgets/b1/receipts/sync', {
      method: 'POST',
    });
    expect(res.status).toBe(429);
    const body = (await res.json()) as { error: string };
    expect(body.error).toContain('Out of AI credits');
    expect(body.error).toContain('Add more credits');
    expect(body.error).not.toContain('$');
  });
});

describe('sync apply route (S5)', () => {
  const applyDepsOriginals = { ...receiptSyncApplyDeps };

  beforeEach(() => {
    subscriptionPremium.value = true;
    // The route runs the REAL service; the cached-build read is stubbed via
    // the deps holder so the guard path proves the route wiring without a DB.
    receiptSyncApplyDeps.createReceiptSyncRuleRepository = ((
      ..._args: never[]
    ) => ({
      getCachedBuild: async () => null,
    })) as unknown as typeof receiptSyncApplyDeps.createReceiptSyncRuleRepository;
  });

  afterEach(() => {
    Object.assign(receiptSyncApplyDeps, applyDepsOriginals);
  });

  const validBody = JSON.stringify({
    residueHash: 'h1',
    rules: [{ kind: 'merchant', key: 'FRESHMART' }],
  });

  it('refuses a free member (403 SUBSCRIPTION_REQUIRED)', async () => {
    subscriptionPremium.value = false;
    const res = await receiptsApp.request('/budgets/b1/receipts/sync/apply', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: validBody,
    });
    expect(res.status).toBe(403);
    expect(((await res.json()) as { code: string }).code).toBe(
      'SUBSCRIPTION_REQUIRED',
    );
  });

  it('rejects a selection-free request (400, Zod)', async () => {
    const res = await receiptsApp.request('/budgets/b1/receipts/sync/apply', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ residueHash: 'h1', flows: [], rules: [] }),
    });
    expect(res.status).toBe(400);
  });

  it('maps an expired review to 409 with the apply error shape', async () => {
    const res = await receiptsApp.request('/budgets/b1/receipts/sync/apply', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: validBody,
    });
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: string }).error).toContain(
      'expired',
    );
  });

  it('maps a repository resource-limit error to 429 (the entity routes mapping)', async () => {
    receiptSyncApplyDeps.createReceiptSyncRuleRepository = ((
      ..._args: never[]
    ) => ({
      getCachedBuild: async () => {
        throw new Error('Flow limit reached (250 per budget).');
      },
    })) as unknown as typeof receiptSyncApplyDeps.createReceiptSyncRuleRepository;
    const res = await receiptsApp.request('/budgets/b1/receipts/sync/apply', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: validBody,
    });
    expect(res.status).toBe(429);
    expect(((await res.json()) as { error: string }).error).toContain(
      'limit reached',
    );
  });

  it('maps an unexpected error to a plain 500', async () => {
    receiptSyncApplyDeps.createReceiptSyncRuleRepository = ((
      ..._args: never[]
    ) => ({
      getCachedBuild: async () => {
        throw new Error('boom');
      },
    })) as unknown as typeof receiptSyncApplyDeps.createReceiptSyncRuleRepository;
    const res = await receiptsApp.request('/budgets/b1/receipts/sync/apply', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: validBody,
    });
    expect(res.status).toBe(500);
    expect(((await res.json()) as { error: string }).error).toBe(
      'Failed to apply the sync proposal',
    );
  });
});

// ---------------------------------------------------------------------------
// The line-items editor save is a WRITE PATH for the printed product code
// (scan accuracy D1, migration 132). The column is product identity - the
// per-budget name memory is keyed on it - so the route applies the same shape
// contract the parse layer does instead of accepting any string that fits the
// column. Without this, a client could store "not-a-code" verbatim, or an
// empty string that reads back as "no code" while still occupying the row.
// ---------------------------------------------------------------------------
describe('line-items save rejects a product code that is not one', () => {
  const putLines = (line: Record<string, unknown>) =>
    receiptsApp.request('/budgets/b1/receipts/r1/lines', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ver: 3, lines: [{ line: 1, ...line }] }),
    });

  it('400s a non-digit code, an empty string, and a price in the code field', async () => {
    for (const upc of ['not-a-code', '', '1499', '303-555-0134', '08092026']) {
      const res = await putLines({ raw: 'X', tot: 100, upc });
      expect(res.status).toBe(400);
      const body = (await res.json()) as {
        error: string;
        details: Array<{ path: Array<string | number> }>;
      };
      expect(body.error).toBe('Invalid input');
      expect(body.details.some((d) => d.path.includes('upc'))).toBe(true);
    }
  });

  it("400s a code that is this line's own price, inside the PLU band", async () => {
    // 3499 is a shape-valid 4-digit PLU; only the line's money separates it
    // from $34.99 printed beside it.
    expect((await putLines({ raw: 'X', tot: 3499, upc: '3499' })).status).toBe(
      400,
    );
    expect(
      (await putLines({ raw: 'X', tot: 700, unitPrice: 3499, upc: '3499' }))
        .status,
    ).toBe(400);
  });

  it('lets a real printed code through to the handler', async () => {
    const spy = spyOn(
      ReceiptRepository.prototype,
      'replaceLineItems',
    ).mockImplementation(async () => null);
    try {
      const res = await putLines({
        raw: 'SBR 8OZ PN',
        tot: 348,
        upc: '040822346130',
      });
      // Past validation and into the handler (the stubbed repo finds nothing).
      expect(res.status).toBe(404);
      expect(spy).toHaveBeenCalledTimes(1);
      // A line that prints no code is equally valid.
      const bare = await putLines({ raw: 'DELI COUNTER', tot: 134 });
      expect(bare.status).toBe(404);
    } finally {
      spy.mockRestore();
    }
  });
});

// ---------------------------------------------------------------------------
// The line-items editor reads names that were RESOLVED through the per-budget
// name memory (I.5) and sends every line back on save, so the payload is only
// interpretable against the answers it was drawn from. The read hands those out
// as an opaque token and the save presents it back beside the receipt version;
// a token that has moved is refused by the repository (decision D-I5-c). The
// route is the wire for both halves, and dropping either end silently restores
// the bug.
// ---------------------------------------------------------------------------
describe('the line-items round trip carries the name-memory token', () => {
  const RECEIPT_ID = '33333333-3333-4333-8333-333333333333';

  it('the detail read returns the token beside the lines', async () => {
    const found = spyOn(
      ReceiptRepository.prototype,
      'findById',
    ).mockImplementation(async () => ({ id: RECEIPT_ID }) as never);
    const view = spyOn(
      ReceiptRepository.prototype,
      'getLineItemsView',
    ).mockImplementation(
      async () =>
        ({
          lines: [{ id: 'l1', line: 1 }],
          nameToken: 'the-answers-this-read-resolved', // pragma: allowlist secret
          pairedByLine: new Map(),
        }) as never,
    );
    try {
      const res = await receiptsApp.request(
        `/budgets/b1/receipts/${RECEIPT_ID}`,
      );
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({
        receipt: { id: RECEIPT_ID },
        lines: [{ id: 'l1', line: 1 }],
        nameToken: 'the-answers-this-read-resolved', // pragma: allowlist secret
        // The scan hints ride the same read (D.5); this unnamed line is one
        // the ranking fires on. Their own contract is the block below.
        scanHints: [
          {
            lineNo: 1,
            score: 83,
            reasons: ['name-missing', 'abbreviation-only', 'never-verified'],
          },
        ],
      });
    } finally {
      found.mockRestore();
      view.mockRestore();
    }
  });

  it('the save hands the token it was given to the repository', async () => {
    const spy = spyOn(
      ReceiptRepository.prototype,
      'replaceLineItems',
    ).mockImplementation(async () => null);
    const put = (body: Record<string, unknown>) =>
      receiptsApp.request('/budgets/b1/receipts/r1/lines', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          lines: [{ line: 1, raw: 'X', tot: 100 }],
          ...body,
        }),
      });
    try {
      await put({ ver: 3, nameToken: 'the-answers-this-read-resolved' }); // pragma: allowlist secret
      expect(spy.mock.calls[0]![4]).toBe(3);
      expect(spy.mock.calls[0]![5]).toBe('the-answers-this-read-resolved');

      // Omitted, it is simply not enforced - the same contract `ver` has, so a
      // caller that presents neither is unchanged by I.5.
      await put({});
      expect(spy.mock.calls[1]![5]).toBeUndefined();
    } finally {
      spy.mockRestore();
    }
  });
});

// ---------------------------------------------------------------------------
// Which lines a scan would pay for, on the read that already loads them
// (barcode identity D.5; requirement R16, strategy 6.5/6.6).
//
// `rankScanHints` is unit-tested on its own (D.1). What these assert is the
// COMPOSITION this route performs and nothing else could: that the stored rows
// become the facts the ranking is allowed to see, that the pairing memory
// reaches it (so an already-scanned line is not sent back to the scanner), that
// a discount never lands on the list, and that the receipt's own self-reported
// parse confidence changes none of it.
// ---------------------------------------------------------------------------
const { ReceiptProductRecordRepository } = await import(
  '../../repositories/receipt-product-record.repository'
);

describe('the detail read carries the ranked scan hints (D.5, R16)', () => {
  const RECEIPT_ID = '44444444-4444-4444-8444-444444444444';

  // One receipt's saved lines, in printed order. The receipt itself carries a
  // HIGH self-reported confidence, which is the R16 control: the D-073 receipt
  // cleared that threshold while being wrong on three lines, so a hint that
  // reads it would go quiet exactly where a scan is worth most.
  const storedLines = [
    // The parse handed the print back instead of resolving it.
    { id: 'l1', line: 1, raw: 'SBR 8OZ PN', nm: 'SBR 8OZ PN', tot: 348 },
    // Named, coded, and expensive: on the list for payoff, not for doubt.
    {
      id: 'l2',
      line: 2,
      raw: 'ORG AVOCADO',
      nm: 'Organic Avocado',
      upc: '040822346139',
      qty: 1,
      unitPrice: 2599,
      tot: 2599,
    },
    // A coupon: no package, no identity, never ranked - even though its name
    // echoes its printed text, which would otherwise put the store's markdown
    // near the top of the list of things to go and photograph.
    { id: 'l3', line: 3, raw: 'COUPON', nm: 'Coupon', tot: 100, disc: true },
    // Already paired with a trade item: a person has held this package up to a
    // scanner, so nothing fires and it drops off the list entirely.
    { id: 'l4', line: 4, raw: 'GV MILK 1GAL', nm: 'Whole Milk', tot: 349 },
    // Its own money does not multiply out (2 x $9.00 against a $12.50 total).
    {
      id: 'l5',
      line: 5,
      raw: 'CHKN BRST 2@9.00',
      nm: 'Chicken Breast',
      qty: 2,
      unitPrice: 900,
      tot: 1250,
    },
  ];

  type Hint = { lineNo: number; score: number; reasons: string[] };

  /**
   * Read the detail with a chosen pairing memory behind it. Since photo-first
   * capture B.2 the pairing map comes back WITH the line view (the paired
   * record's name is a layer of the same resolver), so it is the view stub
   * that carries it, and the route issues no pairing read of its own.
   */
  const readDetail = async (pairedLineNos: number[]) => {
    const found = spyOn(
      ReceiptRepository.prototype,
      'findById',
    ).mockImplementation(async () => ({ id: RECEIPT_ID, conf: 0.97 }) as never);
    const view = spyOn(
      ReceiptRepository.prototype,
      'getLineItemsView',
    ).mockImplementation(
      async () =>
        ({
          lines: storedLines,
          nameToken: 'answers-at-read', // pragma: allowlist secret
          pairedByLine: new Map(
            pairedLineNos.map((lineNo) => [lineNo, { id: 'rec-1' }]),
          ),
        }) as never,
    );
    const paired = spyOn(
      ReceiptProductRecordRepository.prototype,
      'findPairedProductsForReceipt',
    ).mockImplementation(async () => {
      throw new Error('the detail route must not read the pairings twice');
    });
    try {
      const res = await receiptsApp.request(
        `/budgets/b1/receipts/${RECEIPT_ID}`,
      );
      expect(res.status).toBe(200);
      return (await res.json()) as {
        lines: Array<{ id: string; line: number }>;
        scanHints: Hint[];
      };
    } finally {
      found.mockRestore();
      view.mockRestore();
      paired.mockRestore();
    }
  };

  it('ranks the lines a scan would pay for, most worth it first', async () => {
    const body = await readDetail([4]);

    // Real ranked output: the echoed name outranks the failed arithmetic,
    // which outranks the merely expensive line.
    expect(body.scanHints.map((h) => h.lineNo)).toEqual([1, 5, 2]);
    expect(body.scanHints[0]).toEqual({
      lineNo: 1,
      score: 73,
      reasons: ['name-echoes-printed', 'abbreviation-only', 'never-verified'],
    });
    expect(body.scanHints[1]!.reasons).toEqual([
      'abbreviation-only',
      'arithmetic-failed',
      'never-verified',
    ]);
    // Expensive is payoff, not doubt: a correctly named, coded line is still
    // worth confirming, and it is still on the list.
    expect(body.scanHints[2]!.reasons).toEqual(['expensive', 'never-verified']);
  });

  it('never ranks a discount, and drops a line nothing fires on', async () => {
    const body = await readDetail([4]);
    const ranked = body.scanHints.map((h) => h.lineNo);
    expect(ranked).not.toContain(3); // the coupon
    expect(ranked).not.toContain(4); // already scanned by a person
  });

  it('reads the pairing memory: an unscanned line is hinted, a scanned one is not', async () => {
    // The SAME rows with nothing paired. Line 4 appears, which is what proves
    // the pairing read feeds the ranking rather than being fetched and ignored
    // (an already-scanned line sent back to the scanner is R4's own failure).
    const withNothingPaired = await readDetail([]);
    expect(withNothingPaired.scanHints.map((h) => h.lineNo)).toContain(4);
    expect(
      withNothingPaired.scanHints.find((h) => h.lineNo === 4)!.reasons,
    ).toEqual(['abbreviation-only', 'never-verified']);

    const withLine4Paired = await readDetail([4]);
    expect(withLine4Paired.scanHints.map((h) => h.lineNo)).not.toContain(4);
  });

  it('ranks over the pairing map the line view returned, and reads it nowhere else (B.2)', async () => {
    // One read: the pairing map rides the line view (the paired record's name
    // is a layer of its resolver, P5), so the lines, their `scn` marks and the
    // hints are drawn from one answer and cannot disagree about which lines
    // are known products. `readDetail` above throws from the route's OLD
    // parallel read, so this passing IS the proof it is not called.
    const body = await readDetail([4]);
    expect(body.lines.map((l) => l.id)).toEqual(['l1', 'l2', 'l3', 'l4', 'l5']);
    expect(body.scanHints.map((h) => h.lineNo)).toEqual([1, 5, 2]);
  });

  it('guides effort without gating it: every line still comes back, in order', async () => {
    // Strategy 6.6. The lines are untouched and unreordered beside the ranking,
    // so nothing a client renders can be hidden or resequenced by a hint, and a
    // line the ranking omits is one nothing fired on rather than one that is
    // off limits.
    const body = await readDetail([4]);
    expect(body.lines.map((l) => l.line)).toEqual([1, 2, 3, 4, 5]);
    expect(body.lines.map((l) => l.id)).toEqual(['l1', 'l2', 'l3', 'l4', 'l5']);
  });
});
