/**
 * In-process route tests for the receipt-association routes (slices 3a + 3b): GET
 * .../proposed-association and POST .../confirm-association. No running server, no
 * DB: auth + budget-access middleware and the DB layer are stubbed with bun:test's
 * mock.module so the handlers run in isolation.
 *
 * It drives the REAL services (computeProposedAssociation, confirmAssociation)
 * against ONE dispatching `sql` stub - deliberately NOT mocking the services or
 * their loader, so this file's mocks never collide with the service/loader unit
 * tests (a mocked service module would leak globally and break them). Both route
 * tests share this single db/config mock; a second file mocking db/config would
 * leak across the suite and clobber it. Covers the wiring the service tests do not:
 * the access gate, the success envelopes, not-found -> 404, and (confirm) the
 * rejected -> 400-with-reason + bad-body -> 400 + no-op -> 200 paths.
 */

import {
  describe,
  it,
  expect,
  beforeEach,
  afterEach,
  mock,
  afterAll,
  spyOn,
} from 'bun:test';
import type { Context, Next } from 'hono';
import type { BuildProposalInput } from '../../services/receipt/receipt-association.core';

process.env.DATABASE_URL ||= 'postgresql://localhost:5432/unused';
process.env.FIREBASE_PROJECT_ID ||= 'test-project';
process.env.FRONTEND_URL ||= 'http://localhost:3000';
process.env.PORT ||= '3461';
process.env.NODE_ENV ||= 'test';
process.env.GEMINI_API_KEY ||= 'test';
process.env.CRON_AUTH_TOKEN ||= 'test';
process.env.PLAID_CLIENT_ID ||= 'test';
process.env.PLAID_SECRET ||= 'test';

const PG_USER_ID = '11111111-1111-4111-8111-111111111111';
const RECEIPT_ID = '22222222-2222-4222-8222-222222222222';

// Toggles which rows the reads return: the receipt row(s) (found vs 404) and the
// product line row(s) (used by the confirm cases to drive unmapped vs no-op).
const receiptsResult = { value: [] as object[] };
const linesResult = { value: [] as object[] };
// Slice 3c: toggle for the confirm commit's REVERSE phase, which runs over the
// transaction client below. `reverseDeleted` is what the open-event DELETE returns;
// each row's `balance_applied` flag (captured at apply time, migration 097) drives
// whether the reversal reverses that row's balance - true = reverse, false/null =
// skip. The reversal no longer reads the receipt's matched_transaction_hash.
const reverseDeleted = {
  value: [] as Array<{
    flow_id: string;
    position: number;
    hash: string | null;
    amount: number;
    balance_applied: boolean | null;
  }>,
};
// Toggle for the attach-route D8 test: the receipt FOR UPDATE read returns this
// unlinked row so `attachReceipt` proceeds to the guarded UPDATE (blocked below)
// and the disambiguation (which reports a posting), throwing the bank-match
// exclusivity error the route maps to 409. Null otherwise so no other path sees a
// receipt row over the transaction client.
const attachReceiptRow = {
  value: null as null | {
    version: number;
    schedule_id: null;
    history_id: null;
  },
};
// Toggle for the attach-route SUCCESS test (S3 rule hook): what the guarded
// UPDATE returns. Default [] keeps the D8 test's blocked-UPDATE behavior.
const attachUpdateRows = { value: [] as object[] };
// Toggle for the S3 hook's schedule->flow resolution (non-transaction sql).
const scheduleFlowRows = { value: [] as Array<{ flow_id: string }> };

// A real product line carrying a canonical, with no mapping rule -> unmapped.
function lineRow() {
  return {
    id: 'l1',
    receipt_id: RECEIPT_ID,
    budget_id: 'b1',
    line_no: 1,
    raw_text: 'MILK 3.99',
    name_normalized: 'milk',
    brand: null,
    product_canonical: 'milk',
    quantity: null,
    unit: null,
    unit_price: null,
    total_price: 399,
    is_discount: false,
    category_hint: null,
    is_taxable: true,
    is_tax_deductible: false,
    taxonomy_version: 1,
    created_at: new Date('2026-06-15T00:00:00.000Z'),
  };
}

function receiptRow() {
  return {
    id: RECEIPT_ID,
    budget_id: 'b1',
    schedule_id: null,
    position: null,
    history_id: null,
    attach_mode: null,
    matched_transaction_hash: null,
    paid_from_account_id: null,
    dismissed_reconciliation_hashes: [],
    parse_status: 'C',
    parse_error: null,
    merchant_raw: 'Test Mart',
    merchant_normalized: 'test mart',
    store_address_raw: null,
    store_city: null,
    store_state: null,
    store_postal: null,
    store_country: null,
    receipt_date: new Date('2026-06-15T00:00:00.000Z'),
    subtotal_amount: null,
    tax_amount: null,
    tip_amount: null,
    total_amount: 100,
    currency: 'USD',
    image_path: null,
    thumbnail_path: null,
    image_phash: null,
    image_sha256: null,
    line_item_count: 0,
    parse_model: null,
    parse_confidence: null,
    user_corrected: false,
    fingerprint: null,
    needs_review: false,
    created_by_user_id: null,
    image_segment_count: 1,
    capture_method: 'camera',
    is_pdf: false,
    upload_batch_id: null,
    duplicate_of_receipt_id: null,
    adjusts_receipt_id: null,
    contribution_exempt: false,
    created_at: new Date('2026-06-15T00:00:00.000Z'),
    updated_at: new Date('2026-06-15T00:00:00.000Z'),
    version: 1,
  };
}

// Every mock below spreads the real module and gates its overrides on this
// flag (flipped in afterAll): bun's mock.module is process-global with no
// unmock, so an un-gated replacement here becomes the module every later
// file runs against (D-035).
let routeMockActive = true;
afterAll(() => {
  routeMockActive = false;
});

const realAuth = { ...(await import('../../middleware/auth')) };
const realAccessControl = { ...(await import('../../utils/access-control')) };
const realDb = await import('../../db/config');
const realRateLimiter = { ...(await import('../../utils/rate-limiter')) };
const realSubscriptionModule = {
  ...(await import('../../lib/services/subscription.service')),
};
const realRefundDetect = {
  ...(await import('../../services/receipt-refund-detect.service')),
};

mock.module('../../middleware/auth', () => ({
  ...realAuth,
  authMiddleware: async (c: Context, next: Next) => {
    if (!routeMockActive) return realAuth.authMiddleware(c, next);
    c.set('user', { uid: 'fb-uid' });
    c.set('pgUserId', PG_USER_ID);
    await next();
  },
}));
mock.module('../../utils/access-control', () => ({
  ...realAccessControl,
  requireBudgetAccess: (
    ...gateArgs: Parameters<typeof realAccessControl.requireBudgetAccess>
  ) => {
    const realGate = realAccessControl.requireBudgetAccess(...gateArgs);
    return async (c: Context, next: Next) => {
      if (!routeMockActive) return realGate(c, next);
      c.set('pgUserId', PG_USER_ID);
      c.set('budgetId', c.req.param('budgetId'));
      await next();
    };
  },
}));
// Dispatching sql stub: the receipts read returns the toggled receipt rows, the
// line read returns the toggled line rows; every other list query (mappings,
// items, changes, accounts, categories) returns none, so the real service builds
// an empty (but non-null) proposal for a found receipt with no mapped lines.
// The transaction client the confirm commit's two phases run over. It dispatches
// on the query text so the REAL reverseReceiptPostings (phase 1) can be driven:
// the open-event DELETE returns `reverseDeleted` (whose per-row balance_applied
// drives the reversal). Every other query (phase-2 engine reads,
// applyTransactionBalanceImpact's item/account SQL) returns none, so the commit
// posts nothing and reverses against empty accounts - enough to exercise the lines.
const txClient = (strings: TemplateStringsArray) => {
  const q = strings.join(' ');
  if (/DELETE FROM transactions t/.test(q))
    return Promise.resolve(reverseDeleted.value);
  // Attach-route D8 path: the guarded UPDATE matches no row and the
  // disambiguation finds an existing posting, so attachReceipt throws the
  // bank-match exclusivity error. None of these queries run in the confirm tests.
  if (/UPDATE receipts r/.test(q))
    return Promise.resolve(attachUpdateRows.value);
  if (/SELECT 1 AS one FROM transactions/.test(q))
    return Promise.resolve([{ one: 1 }]);
  if (/FROM receipts r/.test(q))
    return Promise.resolve(
      attachReceiptRow.value ? [attachReceiptRow.value] : [],
    );
  return Promise.resolve([]);
};
const stubSql = (strings: TemplateStringsArray) => {
  const q = strings.join(' ');
  if (/FROM receipts r/.test(q)) return Promise.resolve(receiptsResult.value);
  if (/FROM receipt_line_items/.test(q))
    return Promise.resolve(linesResult.value);
  if (/FROM schedules s/.test(q))
    return Promise.resolve(scheduleFlowRows.value);
  return Promise.resolve([]);
};
mock.module('../../db/config', () => ({
  sql: new Proxy(realDb.sql, {
    apply: (target, thisArg, args) =>
      routeMockActive
        ? stubSql(args[0] as TemplateStringsArray)
        : Reflect.apply(target, thisArg, args as never[]),
    get: (target, prop, receiver) =>
      routeMockActive ? undefined : Reflect.get(target, prop, receiver),
  }),
  transaction: async (cb: (tx: unknown) => Promise<unknown>) =>
    routeMockActive ? cb(txClient) : realDb.transaction(async (tx) => cb(tx)),
  checkConnection: async () =>
    routeMockActive ? true : realDb.checkConnection(),
  closeConnection: async () =>
    routeMockActive ? undefined : realDb.closeConnection(),
}));
mock.module('../../utils/rate-limiter', () => ({
  ...realRateLimiter,
  checkRateLimit: ((
    ...args: Parameters<typeof realRateLimiter.checkRateLimit>
  ) =>
    routeMockActive
      ? Promise.resolve({ allowed: true } as never)
      : realRateLimiter.checkRateLimit(
          ...args,
        )) as typeof realRateLimiter.checkRateLimit,
  RATE_LIMITS: new Proxy(realRateLimiter.RATE_LIMITS, {
    get: (target, prop, receiver) =>
      routeMockActive
        ? { windowMs: 1000, max: 1 }
        : Reflect.get(target, prop, receiver),
  }) as typeof realRateLimiter.RATE_LIMITS,
}));
mock.module('../../lib/services/subscription.service', () => ({
  ...realSubscriptionModule,
  createSubscriptionService: (
    ...args: Parameters<typeof realSubscriptionModule.createSubscriptionService>
  ) =>
    routeMockActive
      ? ({
          getSubscriptionStatus: async () => ({ isPremium: true }),
        } as unknown as ReturnType<
          typeof realSubscriptionModule.createSubscriptionService
        >)
      : realSubscriptionModule.createSubscriptionService(...args),
}));
mock.module('../../services/receipt-refund-detect.service', () => ({
  ...realRefundDetect,
  detectRefundProposalForReceipt: ((...args: never[]) =>
    routeMockActive
      ? Promise.resolve(null)
      : (
          realRefundDetect.detectRefundProposalForReceipt as (
            ...a: never[]
          ) => unknown
        )(...args)) as typeof realRefundDetect.detectRefundProposalForReceipt,
  loadRefundDetectReceipts: ((...args: never[]) =>
    routeMockActive
      ? Promise.resolve([])
      : (
          realRefundDetect.loadRefundDetectReceipts as (
            ...a: never[]
          ) => unknown
        )(...args)) as typeof realRefundDetect.loadRefundDetectReceipts,
  buildUnlinkedRefundSurface: ((...args: never[]) =>
    routeMockActive
      ? []
      : (
          realRefundDetect.buildUnlinkedRefundSurface as (
            ...a: never[]
          ) => unknown
        )(...args)) as typeof realRefundDetect.buildUnlinkedRefundSurface,
}));
// Capture the events withTransaction flushes to Redis after commit, so the
// confirm tests can assert on the queued composites (e.g. the vacated-event
// refresh). Without this mock the publishes just fail silently against a
// non-running Redis; other files (atomic-operations-sse.test.ts) re-mock this
// path the same way at their own load time.
const publishedEvents: Array<{ channel: string; event: unknown }> = [];
// redisService is a singleton OBJECT: spyOn patches the one instance every
// importer holds, in any load order; the module itself is never mocked
// (a naked replacement here gutted the singleton for later files, D-035).
import { redisService } from '../../services/redis';
const publishRecorderSpy = spyOn(redisService, 'publish').mockImplementation(
  (async (channel: string, event: unknown) => {
    publishedEvents.push({ channel, event });
  }) as unknown as typeof redisService.publish,
);
const receiptsGetPublisherSpy = spyOn(
  redisService,
  'getPublisher',
).mockReturnValue({
  get: async () => null,
  set: async () => 'OK',
  setex: async () => 'OK',
  del: async () => 1,
  mget: async () => [],
  eval: async () => null,
} as unknown as ReturnType<typeof redisService.getPublisher>);
afterAll(() => {
  publishRecorderSpy.mockRestore();
  receiptsGetPublisherSpy.mockRestore();
});

const { default: receiptsApp } = await import('../receipts');
const { confirmAssociation, computeProposedAssociation } = await import(
  '../../services/receipt/receipt-association.service'
);
// The S3 rule-write hooks are observed through their deps seam (the
// established receiptQuotaContextDeps discipline: originals captured at load,
// stub installed per test, restored in afterEach) - never mock.module.
const { receiptSyncRuleHookDeps } = await import(
  '../../services/receipt-sync-rule-hooks'
);
const hookUpsertUserRule = mock(async () => null);
const originalHookDeps = { ...receiptSyncRuleHookDeps };
const installHookRepoStub = () => {
  hookUpsertUserRule.mockClear();
  receiptSyncRuleHookDeps.createReceiptSyncRuleRepository = (() => ({
    upsertUserRule: hookUpsertUserRule,
  })) as unknown as typeof receiptSyncRuleHookDeps.createReceiptSyncRuleRepository;
};
afterEach(() => {
  Object.assign(receiptSyncRuleHookDeps, originalHookDeps);
});

const url = `/budgets/b1/receipts/${RECEIPT_ID}/proposed-association`;
const confirmUrl = `/budgets/b1/receipts/${RECEIPT_ID}/confirm-association`;
const postConfirm = (body: unknown) =>
  receiptsApp.request(confirmUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

describe('GET receipts/:receiptId/proposed-association (in-process)', () => {
  beforeEach(() => {
    receiptsResult.value = [];
    linesResult.value = [];
  });

  it('returns 200 with the proposal envelope when the receipt is found', async () => {
    receiptsResult.value = [receiptRow()];
    const res = await receiptsApp.request(url);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      proposal: { receiptId: string; associated: boolean };
    };
    expect(body.proposal.receiptId).toBe(RECEIPT_ID);
    // No receipt_transaction_lines rows over the stub -> not yet associated.
    expect(body.proposal.associated).toBe(false);
  });

  it('returns 404 when the receipt is not accessible (no row)', async () => {
    receiptsResult.value = [];
    const res = await receiptsApp.request(url);
    expect(res.status).toBe(404);
    expect(((await res.json()) as { error: string }).error).toBe(
      'Receipt not found',
    );
  });
});

describe('POST receipts/:receiptId/proposed-association preview (in-process)', () => {
  const postPreview = (body: unknown) =>
    receiptsApp.request(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });

  beforeEach(() => {
    receiptsResult.value = [];
    linesResult.value = [];
  });

  it('returns 200 with the proposal envelope for a valid draft body', async () => {
    receiptsResult.value = [receiptRow()];
    linesResult.value = [lineRow()];
    const res = await postPreview({
      draft: [{ prod: 'milk', taxonomyVer: 1, flowId: 'A' }],
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      proposal: { receiptId: string; needsMapping: unknown[] };
    };
    expect(body.proposal.receiptId).toBe(RECEIPT_ID);
    // Item 'A' does not exist over the empty-items stub, so the drafted line
    // degrades to unmapped (the builder's not-in-budget guard); the overlay
    // mechanics are proven in the service-level describe below.
    expect(body.proposal.needsMapping).toHaveLength(1);
  });

  it('returns 400 when the draft body is malformed', async () => {
    receiptsResult.value = [receiptRow()];
    const res = await postPreview({ draft: 'not-an-array' });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe(
      'Invalid request body',
    );
  });

  it('returns 404 when the receipt is not accessible (no row)', async () => {
    const res = await postPreview({
      draft: [{ prod: 'milk', taxonomyVer: 1, flowId: 'A' }],
    });
    expect(res.status).toBe(404);
  });
});

describe('POST receipts/:receiptId/confirm-association (in-process)', () => {
  beforeEach(() => {
    receiptsResult.value = [];
    linesResult.value = [];
  });

  it('returns 404 when the receipt is not accessible (no row)', async () => {
    const res = await postConfirm({});
    expect(res.status).toBe(404);
    expect(((await res.json()) as { error: string }).error).toBe(
      'Receipt not found',
    );
  });

  it('returns 400 with a reason when a real product line is unmapped', async () => {
    receiptsResult.value = [receiptRow()];
    linesResult.value = [lineRow()]; // a product line, no mapping -> unmapped
    const res = await postConfirm({});
    expect(res.status).toBe(400);
    expect(((await res.json()) as { reason: string }).reason).toBe('unmapped');
  });

  it('returns 200 with a no-op summary for a receipt that maps to nothing', async () => {
    receiptsResult.value = [receiptRow()];
    linesResult.value = []; // no product lines -> nothing to post
    const res = await postConfirm({ events: [] });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      posted: 0,
      resolved: 0,
    });
  });

  it('returns 400 when the request body is malformed', async () => {
    receiptsResult.value = [receiptRow()];
    const res = await postConfirm({ events: 'not-an-array' });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe(
      'Invalid request body',
    );
  });

  it('accepts an event choice keyed by flowId (slice 5.1 wire)', async () => {
    receiptsResult.value = [receiptRow()];
    linesResult.value = []; // nothing maps -> no-op 200; the schema gate is the point
    const res = await postConfirm({
      events: [{ flowId: 'A', schId: 's1', pos: 0 }],
    });
    expect(res.status).toBe(200);
  });

  it('rejects an event choice without flowId, including the retired legacy itemId key (400)', async () => {
    receiptsResult.value = [receiptRow()];
    for (const events of [
      [{ schId: 's1', pos: 0 }], // no key
      [{ itemId: 'A', schId: 's1', pos: 0 }], // retired legacy key
    ]) {
      const res = await postConfirm({ events });
      expect(res.status).toBe(400);
      expect(((await res.json()) as { error: string }).error).toBe(
        'Invalid request body',
      );
    }
  });
});

// The REAL commit (reverse + track-enable + engine post) only runs on a VALID plan,
// which the route handler cannot reach with the empty-events stub above. Drive it
// here over the same db/config stub (this file owns that mock) by feeding the real
// `defaultCommit` a fully-mapped input through `loadInput` - so its orchestration
// lines run (against a stub that posts nothing). The real posting behavior is
// proven against a real DB in integration-tests/receipt-association-confirm.test.ts.
describe('confirmAssociation real commit path (over the stub)', () => {
  const validInput = (): BuildProposalInput => ({
    receiptId: RECEIPT_ID,
    receiptDateIso: '2026-06-15',
    totals: { sub: 399, tax: 0, tip: null, tot: 399 },
    lines: [{ id: 'l1', prod: 'milk', taxonomyVer: 1, tot: 399, disc: false }],
    rules: [{ prod: 'milk', taxonomyVer: 1, flowId: 'A' }],
    flows: [{ id: 'A', nm: 'Groceries' }],
    events: [
      {
        schId: 'sch-A',
        pos: 0,
        payOn: new Date('2026-06-15T12:00:00.000Z'),
        dueOn: new Date('2026-06-15T12:00:00.000Z'),
        sts: 'S',
        periodStart: '2026-06-01',
        periodEnd: '2026-06-30',
        displayName: 'Groceries Jun',
        item: { id: 'A' },
      },
    ],
  });

  beforeEach(() => {
    reverseDeleted.value = [];
  });

  const loadValid = (bankMatched: boolean) => async () => ({
    input: validInput(),
    receiptDateIso: '2026-06-15',
    description: 'Test Mart',
    bankMatched,
  });

  it('reverses, turns tracking on, and posts via the engine (0 over the stub)', async () => {
    const result = await confirmAssociation(
      { pgUserId: PG_USER_ID, budgetId: 'b1', receiptId: RECEIPT_ID },
      { firebaseUid: 'fb-uid' },
      { loadInput: loadValid(false) },
    );
    expect(result).toEqual({
      status: 'ok',
      // The stub posts nothing, but the commit orchestration ran end to end and
      // flagged Flow A to turn tracking on.
      response: {
        posted: 0,
        resolved: 0,
      },
    });
  });

  it('reverses the balance of prior postings whose balance_applied is true (D8)', async () => {
    // A prior cash posting exists (balance_applied=true) -> the reverse phase
    // deletes it and reverses its balance.
    reverseDeleted.value = [
      {
        flow_id: 'A',
        position: 0,
        hash: 'h1',
        amount: 399,
        balance_applied: true,
      },
    ];
    const result = await confirmAssociation(
      { pgUserId: PG_USER_ID, budgetId: 'b1', receiptId: RECEIPT_ID },
      { firebaseUid: 'fb-uid' },
      { loadInput: loadValid(false) },
    );
    // Commit still succeeds; the reversal ran against (empty) accounts over the stub.
    expect(result?.status).toBe('ok');
  });

  it('skips the balance reversal for a balance-inert (bank-matched) posting (D8 guard)', async () => {
    // The prior posting was balance-inert (balance_applied=false), so reversal
    // touches no balance - immune to the receipt's matched_transaction_hash state.
    reverseDeleted.value = [
      {
        flow_id: 'A',
        position: 0,
        hash: 'h1',
        amount: 399,
        balance_applied: false,
      },
    ];
    const result = await confirmAssociation(
      { pgUserId: PG_USER_ID, budgetId: 'b1', receiptId: RECEIPT_ID },
      { firebaseUid: 'fb-uid' },
      { loadInput: loadValid(true) },
    );
    expect(result?.status).toBe('ok');
  });

  it('queues a composite refresh for VACATED events (reversed but not re-posted)', async () => {
    // The prior posting sat at (A, 5); the plan re-posts to (A, 0). Without a
    // vacated-event composite, the old event keeps showing the deleted
    // transaction on every client (the phase-2 composite only carries the
    // events it posts to). Over the stub the item/change reads return no rows,
    // so the tuple resolves as a bare removal key.
    publishedEvents.length = 0;
    reverseDeleted.value = [
      {
        flow_id: 'A',
        position: 5,
        hash: 'h1',
        amount: 399,
        balance_applied: false,
      },
    ];
    const result = await confirmAssociation(
      { pgUserId: PG_USER_ID, budgetId: 'b1', receiptId: RECEIPT_ID },
      { firebaseUid: 'fb-uid' },
      { loadInput: loadValid(true) },
    );
    expect(result?.status).toBe('ok');
    const composite = publishedEvents
      .map(
        (p) =>
          p.event as {
            eventType?: string;
            context?: { action?: string };
            affectedEntities?: {
              flows?: string[];
              changeRecords?: string[];
              history?: string[];
            };
            data?: { flows?: unknown[]; updatedChangeRecords?: unknown[] };
            correlationId?: string;
          },
      )
      .find(
        (e) =>
          e.eventType === 'composite' &&
          e.context?.action === 'receipt-reverse',
      );
    expect(composite).toBeDefined();
    expect(composite!.affectedEntities).toEqual({
      flows: ['A'],
      changeRecords: ['A|5'],
      history: [],
    });
    expect(composite!.data).toEqual({ flows: [], updatedChangeRecords: [] });
  });

  it('does NOT queue the vacated composite when every reversed event is re-posted', async () => {
    // Same-event re-confirm: the reversed tuple (A, 0) is exactly what the plan
    // posts back to, so phase 2's own composite covers it - no extra event.
    publishedEvents.length = 0;
    reverseDeleted.value = [
      {
        flow_id: 'A',
        position: 0,
        hash: 'h1',
        amount: 399,
        balance_applied: false,
      },
    ];
    const result = await confirmAssociation(
      { pgUserId: PG_USER_ID, budgetId: 'b1', receiptId: RECEIPT_ID },
      { firebaseUid: 'fb-uid' },
      { loadInput: loadValid(true) },
    );
    expect(result?.status).toBe('ok');
    const composite = publishedEvents
      .map((p) => p.event as { context?: { action?: string } })
      .find((e) => e.context?.action === 'receipt-reverse');
    expect(composite).toBeUndefined();
  });
});

// The draft-rule overlay (edit-mode preview): drafts overlay the persisted
// rules per canonical for the PREVIEW only. Deps injected wholesale (no DB):
// two budget Flows with no events, one milk line; persisted rules vary.
describe('computeProposedAssociation draft-rule overlay (preview-only)', () => {
  const makeDeps = (
    persisted: Array<{ prod: string; taxonomyVer: number; flowId: string }>,
  ) =>
    ({
      loadReceipt: async () =>
        ({
          id: RECEIPT_ID,
          bgt: 'b1',
          ver: 1,
          pst: 'C',
          cur: 'USD',
          sub: 399,
          tax: 0,
          tip: 0,
          tot: 399,
          dt: new Date('2026-06-15T12:00:00.000Z'),
          mer: 'Test Mart',
        }) as never,
      loadLines: async () =>
        [
          {
            id: 'l1',
            line: 1,
            raw: 'MILK 3.99',
            nm: 'milk',
            prod: 'milk',
            taxonomyVer: 1,
            tot: 399,
            disc: false,
            ded: false,
            taxable: true,
          },
        ] as never,
      resolveMappings: async () => persisted as never,
      loadEvents: async () =>
        ({
          flows: [
            { id: 'A', nm: 'Groceries', trk: false },
            { id: 'B', nm: 'Household', trk: false },
          ],
          events: [],
        }) as never,
      hasPostings: async () => false,
      resolvedPostingFlowIds: async () => [],
    }) as never;

  const opts = (draftRules?: Array<Record<string, unknown>>) =>
    ({
      pgUserId: PG_USER_ID,
      budgetId: 'b1',
      receiptId: RECEIPT_ID,
      draftRules,
    }) as never;

  it('a draft rule maps an unmapped product in the preview (nothing persisted)', async () => {
    const proposal = await computeProposedAssociation(
      opts([{ prod: 'milk', taxonomyVer: 1, flowId: 'A', src: 'M' }]),
      undefined,
      makeDeps([]),
    );
    expect(proposal?.needsMapping).toHaveLength(0);
    expect(proposal?.buckets.map((b) => b.flowId)).toEqual(['A']);
  });

  it('a draft rule re-points a persisted rule for the preview', async () => {
    const proposal = await computeProposedAssociation(
      opts([{ prod: 'milk', taxonomyVer: 1, flowId: 'B', src: 'M' }]),
      undefined,
      makeDeps([{ prod: 'milk', taxonomyVer: 1, flowId: 'A' }]),
    );
    expect(proposal?.buckets.map((b) => b.flowId)).toEqual(['B']);
  });

  it('without drafts the persisted rules stand', async () => {
    const proposal = await computeProposedAssociation(
      opts(undefined),
      undefined,
      makeDeps([{ prod: 'milk', taxonomyVer: 1, flowId: 'A' }]),
    );
    expect(proposal?.buckets.map((b) => b.flowId)).toEqual(['A']);
  });

  it('a draft pointing at a Flow not in the budget stays unmapped', async () => {
    const proposal = await computeProposedAssociation(
      opts([{ prod: 'milk', taxonomyVer: 1, flowId: 'not-here', src: 'M' }]),
      undefined,
      makeDeps([]),
    );
    expect(proposal?.needsMapping).toHaveLength(1);
    expect(proposal?.buckets).toHaveLength(0);
  });

  it('confirmAssociation strips preview-only drafts before loading', async () => {
    let seen: { draftRules?: unknown } | undefined;
    const result = await confirmAssociation(
      opts([{ prod: 'milk', taxonomyVer: 1, flowId: 'A', src: 'M' }]),
      { firebaseUid: 'fb-uid' },
      {
        loadInput: async (o) => {
          seen = o as { draftRules?: unknown };
          return null;
        },
      },
    );
    expect(result).toBeNull();
    expect(seen).toBeDefined();
    expect(seen?.draftRules).toBeUndefined();
  });
});

// The attach route maps the D8 bank-match-vs-itemized conflict (a business-rule
// rejection) to 409, not the generic 500 that produced the user-facing
// "Server error. Please try again later." toast.
describe('POST receipts/:receiptId/attach D8 exclusivity (in-process)', () => {
  beforeEach(() => {
    // An unlinked receipt at version 1, so the bank-match attach reaches the
    // guard rather than the version / already-linked / not-found short-circuits.
    attachReceiptRow.value = {
      version: 1,
      schedule_id: null,
      history_id: null,
    };
  });

  it('maps the already-in-budget bank-match conflict to 409, not 500', async () => {
    const res = await receiptsApp.request(
      `/budgets/b1/receipts/${RECEIPT_ID}/attach`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          schId: '44444444-4444-4444-8444-444444444444',
          pos: 1,
          mode: 'A',
          txHash: 'banktxhash000001',
          ver: 1,
        }),
      },
    );
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: string }).error).toContain(
      'already in your budget',
    );
  });
});

// S3 (E8): the attach/confirm routes leave durable sync-rule verdicts. The
// primary mutations run over the harness stubs; the hook's rule write is
// observed through the deps seam.
describe('receipt sync-rule hooks on the attach/confirm routes (S3)', () => {
  const SCH_ID = '44444444-4444-4444-8444-444444444444';

  beforeEach(() => {
    installHookRepoStub();
    receiptsResult.value = [receiptRow()]; // hook merchant lookup (non-tx sql)
    linesResult.value = [];
    scheduleFlowRows.value = [{ flow_id: 'flow-1' }];
    attachReceiptRow.value = {
      version: 1,
      schedule_id: null,
      history_id: null,
    };
    attachUpdateRows.value = [receiptRow()];
  });

  afterEach(() => {
    attachReceiptRow.value = null;
    attachUpdateRows.value = [];
    scheduleFlowRows.value = [];
    receiptsResult.value = [];
  });

  it('a successful attach writes a user merchant ROUTING rule for the schedule flow', async () => {
    const res = await receiptsApp.request(
      `/budgets/b1/receipts/${RECEIPT_ID}/attach`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ schId: SCH_ID, pos: 1, mode: 'A' }),
      },
    );
    expect(res.status).toBe(200);
    expect(hookUpsertUserRule).toHaveBeenCalledTimes(1);
    expect(hookUpsertUserRule.mock.calls[0] as unknown[]).toEqual([
      PG_USER_ID,
      'b1',
      { kind: 'M', key: 'test mart', flowId: 'flow-1' },
    ]);
  });

  it('a refused attach (409) writes no rule', async () => {
    attachUpdateRows.value = []; // the guarded UPDATE rejects
    const res = await receiptsApp.request(
      `/budgets/b1/receipts/${RECEIPT_ID}/attach`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          schId: SCH_ID,
          pos: 1,
          mode: 'A',
          txHash: 'banktxhash000001',
        }),
      },
    );
    expect(res.status).toBe(409);
    expect(hookUpsertUserRule).not.toHaveBeenCalled();
  });

  it('a successful bulk-attach writes one rule per linked receipt', async () => {
    const res = await receiptsApp.request(
      '/budgets/b1/receipts/batch/55555555-5555-4555-8555-555555555555/bulk-attach',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          targets: [{ receiptId: RECEIPT_ID, schId: SCH_ID, pos: 1 }],
        }),
      },
    );
    expect(res.status).toBe(200);
    expect((await res.json()) as object).toEqual({ attached: 1, skipped: 0 });
    expect(hookUpsertUserRule).toHaveBeenCalledTimes(1);
    expect(hookUpsertUserRule.mock.calls[0] as unknown[]).toEqual([
      PG_USER_ID,
      'b1',
      { kind: 'M', key: 'test mart', flowId: 'flow-1' },
    ]);
  });

  it('a skipped bulk-attach target writes no rule', async () => {
    attachUpdateRows.value = []; // every target refused -> skipped
    const res = await receiptsApp.request(
      '/budgets/b1/receipts/batch/55555555-5555-4555-8555-555555555555/bulk-attach',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          targets: [{ receiptId: RECEIPT_ID, schId: SCH_ID, pos: 1 }],
        }),
      },
    );
    expect(res.status).toBe(200);
    expect((await res.json()) as object).toEqual({ attached: 0, skipped: 1 });
    expect(hookUpsertUserRule).not.toHaveBeenCalled();
  });

  it('a successful confirm-association writes a user merchant SKIP verdict (mixed basket)', async () => {
    const res = await postConfirm({ events: [] }); // no-op commit, 200
    expect(res.status).toBe(200);
    expect(hookUpsertUserRule).toHaveBeenCalledTimes(1);
    expect(hookUpsertUserRule.mock.calls[0] as unknown[]).toEqual([
      PG_USER_ID,
      'b1',
      { kind: 'M', key: 'test mart', flowId: null },
    ]);
  });

  it('a rejected confirm-association (unmapped lines) writes no verdict', async () => {
    linesResult.value = [lineRow()]; // unmapped product line -> 400
    const res = await postConfirm({});
    expect(res.status).toBe(400);
    expect(hookUpsertUserRule).not.toHaveBeenCalled();
  });
});
