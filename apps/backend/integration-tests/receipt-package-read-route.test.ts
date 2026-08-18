/**
 * The capture flow's read route against a real Postgres, real `budget_access`
 * rows and the REAL `requireBudgetAccess` middleware (photo-first product
 * capture, slice B.1; requirements P1 and P2, decisions D5, D6, D12).
 *
 * The in-process route test (`src/routes/__tests__/receipts-package-read-
 * route.test.ts`) proves the wiring over a repository double. What only a
 * database can prove is here:
 *
 *   - an EDITOR's read holds a real row for the caller: `receipt_package_reads`
 *     carries their PostgreSQL id, this budget, the SHA-256 of the decoded
 *     bytes, the stub's all-null facts and the model, and the response's
 *     `readId` and `expiresAt` are that row's;
 *   - a `view` member is refused 403 by the real middleware BEFORE the model is
 *     called (P1): with the stub off and a provider double counting calls, the
 *     viewer's request reaches no model, while an editor's does and holds the
 *     facts the model read (real normalised facts, in a real row);
 *   - a non-member is refused the same way, and holds nothing;
 *   - a second read by the same person holds a second row (nothing here is
 *     single-use until the write consumes it);
 *   - the stubbed read (`E2E_STUB_PARSE=1`, the e2e and dev flag) reads nothing
 *     and STILL stores a row, so the whole flow after it runs without a model.
 *
 * ONE SEAM ONLY: `authMiddleware`, which needs a Firebase token this test has
 * no emulator for, is replaced by a header carrying the PostgreSQL user id.
 * Everything under it is the real thing. The model is the parse stub, which is
 * what every e2e and dev run of this route uses; a live model call is a
 * benchmark's job, not this file's. The rate counter is pinned on the redis
 * seam every other route suite pins, so this file's answer does not depend on
 * whether a container is running.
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
import { createHash, randomUUID } from 'crypto';
import { Hono } from 'hono';
import type { Context, Next } from 'hono';

process.env.DATABASE_URL ||= 'postgresql://localhost:5432/my_eb_app_dev';
process.env.FIREBASE_PROJECT_ID ||= 'test-project';
process.env.FRONTEND_URL ||= 'http://localhost:3000';
process.env.NODE_ENV ||= 'test';
process.env.GEMINI_API_KEY ||= 'test';
// The read under the stub: no vision call, all-null facts, model 'stub'.
process.env.E2E_STUB_PARSE = '1';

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
const { redisService } = await import('../src/services/redis');
const { RATE_LIMITS } = await import('../src/utils/rate-limiter');
const { PACKAGE_READ_USABLE_FOR } = await import(
  '../src/repositories/receipt-package-read.repository'
);
const { frontOfPackageDeps, FRONT_OF_PACKAGE_AI_ENDPOINT } = await import(
  '../src/services/receipt-front-of-package.service'
);

const app = new Hono();
app.route('/api', receiptsApp);

const RUN_ID = randomUUID().slice(0, 8);
const HOUR_MS = 60 * 60 * 1000;

let ownerId: string;
let editorId: string;
let viewerId: string;
let outsiderId: string;
let householdBudgetId: string;
let outsiderBudgetId: string;
let publishSpy: ReturnType<typeof spyOn>;
let rateSpy: ReturnType<typeof spyOn>;

/** The photograph, as bytes, and as the client encodes it. */
const PHOTO_BYTES = Buffer.from(
  'the front of a hummus tub, photographed before any barcode was scanned, ' +
    'long enough to clear the field guard on the base64 it becomes when the ' +
    'client encodes it for the wire',
);
const PHOTO_BASE64 = PHOTO_BYTES.toString('base64');
const PHOTO_SHA256 = createHash('sha256').update(PHOTO_BYTES).digest('hex');

const readUrl = (budgetId: string) =>
  `/api/budgets/${budgetId}/receipts/package-reads`;

async function readAs(pgUserId: string, budgetId: string): Promise<Response> {
  return app.request(readUrl(budgetId), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-test-pg-user': pgUserId,
    },
    body: JSON.stringify({
      photoData: { mimeType: 'image/jpeg', base64: PHOTO_BASE64 },
    }),
  });
}

interface HeldRow {
  id: string;
  user_id: string;
  budget_id: string;
  photo_sha256: string;
  name: string | null;
  size_quantity: string | null;
  size_unit: string | null;
  pack_count: number | null;
  model: string;
  created_at: Date;
}

async function heldRowsFor(pgUserId: string): Promise<HeldRow[]> {
  return sql<HeldRow[]>`
    SELECT id, user_id, budget_id, photo_sha256, name, size_quantity,
           size_unit, pack_count, model, created_at
    FROM receipt_package_reads
    WHERE user_id = ${pgUserId}::uuid
    ORDER BY created_at
  `;
}

async function makeUser(label: string): Promise<string> {
  const id = randomUUID();
  await sql`
    INSERT INTO users (id, firebase_uid, email)
    VALUES (${id}, ${`firebase_${id}`},
            ${`receipt-package-read-route-${label}-${RUN_ID}@example.com`})
  `;
  return id;
}

beforeAll(async () => {
  ownerId = await makeUser('owner');
  editorId = await makeUser('editor');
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
    `receipt-package-read-route-${id.slice(0, 8)}-${RUN_ID}@example.com`;
  await sql`
    INSERT INTO budget_access
      (budget_id, shared_with_user_id, shared_with_email, permission, accepted_at)
    VALUES
      (${householdBudgetId}, ${ownerId}, ${email(ownerId)}, 'owner', NOW()),
      (${householdBudgetId}, ${editorId}, ${email(editorId)}, 'edit', NOW()),
      (${householdBudgetId}, ${viewerId}, ${email(viewerId)}, 'view', NOW()),
      (${outsiderBudgetId}, ${outsiderId}, ${email(outsiderId)}, 'owner', NOW())
  `;
});

afterAll(async () => {
  delete process.env.E2E_STUB_PARSE;
  const budgets = [householdBudgetId, outsiderBudgetId];
  const users = [ownerId, editorId, viewerId, outsiderId];
  // Migration 142 cascades the reads with their user and their budget; the
  // explicit delete is belt and braces so a failed cascade cannot leak rows
  // into the next run.
  await sql`DELETE FROM receipt_package_reads WHERE user_id = ANY(${users}::uuid[])`;
  await sql`DELETE FROM budgets WHERE id = ANY(${budgets}::uuid[])`;
  await sql`DELETE FROM users WHERE id = ANY(${users}::uuid[])`;
});

beforeEach(async () => {
  // Nothing here publishes to a client, and the harness's Redis is not this
  // test's subject: the same seams the other route suites use. The counter
  // reads 1: well under the daily bound, and the bound itself is proved in
  // the in-process route test.
  publishSpy = spyOn(redisService, 'publish').mockImplementation(
    () => Promise.resolve() as Promise<never>,
  );
  rateSpy = spyOn(redisService, 'getPublisher').mockReturnValue({
    incr: async () => 1,
    expire: async () => 1,
    ttl: async () => 3600,
  } as unknown as ReturnType<typeof redisService.getPublisher>);
  const users = [ownerId, editorId, viewerId, outsiderId];
  await sql`DELETE FROM receipt_package_reads WHERE user_id = ANY(${users}::uuid[])`;
});

afterEach(() => {
  publishSpy.mockRestore();
  rateSpy.mockRestore();
});

describe('P1: an editor reads, and the read is held for the caller', () => {
  test('holds a real row and answers its id, its facts and its expiry', async () => {
    const res = await readAs(editorId, householdBudgetId);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      readId: string;
      facts: unknown;
      expiresAt: string;
    };

    const rows = await heldRowsFor(editorId);
    expect(rows).toHaveLength(1);
    const row = rows[0]!;
    // The caller's own row (the PostgreSQL id the middleware set, never the
    // Firebase uid), in the budget from the path, keyed by the DECODED bytes.
    expect(row.user_id).toBe(editorId);
    expect(row.budget_id).toBe(householdBudgetId);
    expect(row.photo_sha256).toBe(PHOTO_SHA256);
    // The stub reads nothing: a row of nulls, attributed to the stub.
    expect(row.name).toBeNull();
    expect(row.size_quantity).toBeNull();
    expect(row.size_unit).toBeNull();
    expect(row.pack_count).toBeNull();
    expect(row.model).toBe('stub');

    // The answer IS the row: its id, its facts, and its clock plus the usable
    // window the write's lock binds.
    expect(body.readId).toBe(row.id);
    expect(body.facts).toEqual({
      nm: null,
      sizeQuantity: null,
      sizeUnit: null,
      packCount: null,
    });
    expect(PACKAGE_READ_USABLE_FOR).toBe('1 hour');
    expect(new Date(body.expiresAt).getTime()).toBe(
      row.created_at.getTime() + HOUR_MS,
    );
    // The row is under a second old, and its expiry an hour out.
    expect(Math.abs(Date.now() - row.created_at.getTime())).toBeLessThan(
      10_000,
    );
  });

  test('the owner reads too, and a second read holds a second row', async () => {
    // Nothing here is single-use: the WRITE consumes a read, and until then a
    // person who photographs twice holds two. (The stale ones are purged by
    // their next create after a day: proved in receipt-package-read.test.ts.)
    const first = await readAs(ownerId, householdBudgetId);
    const second = await readAs(ownerId, householdBudgetId);
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    const firstBody = (await first.json()) as { readId: string };
    const secondBody = (await second.json()) as { readId: string };
    expect(firstBody.readId).not.toBe(secondBody.readId);
    const rows = await heldRowsFor(ownerId);
    expect(rows.map((r) => r.id).sort()).toEqual(
      [firstBody.readId, secondBody.readId].sort(),
    );
    // Both under the owner, both in this budget, both the same photograph.
    for (const row of rows) {
      expect(row.budget_id).toBe(householdBudgetId);
      expect(row.photo_sha256).toBe(PHOTO_SHA256);
    }
  });

  test('says nothing about the row beyond the contract', async () => {
    const res = await readAs(editorId, householdBudgetId);
    const raw = await res.text();
    expect(raw).not.toContain(PHOTO_SHA256);
    expect(raw).not.toContain(editorId);
    expect(raw).not.toContain(householdBudgetId);
    expect(Object.keys(JSON.parse(raw) as object).sort()).toEqual([
      'expiresAt',
      'facts',
      'readId',
    ]);
  });

  test('the daily bound the route binds to is the receipt upload’s 60 (P2)', () => {
    // Pinned here, where the module is real: the in-process route test proves
    // the route counts under its own key against THIS config and refuses the
    // read past `maxRequests`, but it runs in a process where another file may
    // have replaced the module, so the number itself is asserted in a clean
    // one. P2's words: 60 per user per day, both plans, nothing new.
    expect(RATE_LIMITS.RECEIPT_UPLOAD).toEqual({
      maxRequests: 60,
      windowSeconds: 86400,
    });
  });
});

/**
 * A provider double, installed through the service's OWN injection point for
 * the cases that need to know whether the model was REACHED. The stub is
 * turned off for those cases (it answers before the provider is asked), so a
 * gate that let a caller through would show up as a counted call.
 */
interface ModelCall {
  userId: string;
  endpoint: string;
}

async function withModelDouble<R>(
  answer: {
    name: string | null;
    measureQuantity: number | null;
    measureUnit: string | null;
    packCount: number | null;
  },
  run: (calls: ModelCall[]) => Promise<R>,
): Promise<R> {
  const calls: ModelCall[] = [];
  const realProvider = frontOfPackageDeps.getTrackedProvider;
  const realFlag = process.env.E2E_STUB_PARSE;
  delete process.env.E2E_STUB_PARSE;
  frontOfPackageDeps.getTrackedProvider = (() => ({
    getCompletion: async (userId: string, endpoint: string) => {
      calls.push({ userId, endpoint });
      return {
        content: JSON.stringify(answer),
        model: 'gemini-3.7-flash',
        requestId: 'package-read-int',
        tokens: { prompt: 10, completion: 5, thinking: 0, total: 15 },
      };
    },
    updateUsageError: async () => {},
  })) as unknown as typeof realProvider;
  try {
    return await run(calls);
  } finally {
    frontOfPackageDeps.getTrackedProvider = realProvider;
    if (realFlag === undefined) delete process.env.E2E_STUB_PARSE;
    else process.env.E2E_STUB_PARSE = realFlag;
  }
}

describe('P1: who may not read, over the real middleware and real rows', () => {
  test('a VIEW member is refused 403 BEFORE the model is called, and holds nothing', async () => {
    await withModelDouble(
      {
        name: 'Sabra Classic Hummus',
        measureQuantity: 10,
        measureUnit: 'oz',
        packCount: null,
      },
      async (calls) => {
        const res = await readAs(viewerId, householdBudgetId);
        expect(res.status).toBe(403);
        // The gate, not the stub, is what stopped this: the provider double
        // was live and counted nothing.
        expect(calls).toEqual([]);
        expect(await heldRowsFor(viewerId)).toEqual([]);

        // The positive control that makes that a statement about the gate:
        // the same request from an editor REACHES the model, is billed to the
        // editor under the front-of-package endpoint, and holds what it read,
        // normalised, in a real row.
        const editor = await readAs(editorId, householdBudgetId);
        expect(editor.status).toBe(200);
        expect(calls).toEqual([
          { userId: editorId, endpoint: FRONT_OF_PACKAGE_AI_ENDPOINT },
        ]);
        const body = (await editor.json()) as { facts: unknown };
        expect(body.facts).toEqual({
          nm: 'Sabra Classic Hummus',
          sizeQuantity: 10,
          sizeUnit: 'oz',
          packCount: null,
        });
        const rows = await heldRowsFor(editorId);
        expect(rows).toHaveLength(1);
        expect(rows[0]!.name).toBe('Sabra Classic Hummus');
        expect(Number(rows[0]!.size_quantity)).toBe(10);
        expect(rows[0]!.size_unit).toBe('oz');
        expect(rows[0]!.pack_count).toBeNull();
        expect(rows[0]!.model).toBe('gemini-3.7-flash');
      },
    );
  });

  test('a non-member is refused 403, and holds nothing', async () => {
    const res = await readAs(outsiderId, householdBudgetId);
    expect(res.status).toBe(403);
    expect(await heldRowsFor(outsiderId)).toEqual([]);
  });

  test('the same outsider reads in their OWN budget: the refusal was about membership', async () => {
    // The positive control that makes the two refusals above about permission
    // rather than about the route or the fixture.
    const res = await readAs(outsiderId, outsiderBudgetId);
    expect(res.status).toBe(200);
    const rows = await heldRowsFor(outsiderId);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.budget_id).toBe(outsiderBudgetId);
  });

  test('a body with no photograph is refused past the gate, and holds nothing', async () => {
    const res = await app.request(readUrl(householdBudgetId), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-test-pg-user': editorId,
      },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(400);
    expect(await heldRowsFor(editorId)).toEqual([]);
  });

  test('a viewer with a malformed body is still told 403: access is decided first', async () => {
    // Gate order. A stale client sending a body this schema would reject must
    // still be told the truth - that it may not read here - rather than a 400
    // that sends it off fixing the wrong thing.
    const res = await app.request(readUrl(householdBudgetId), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-test-pg-user': viewerId,
      },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(403);
  });
});
