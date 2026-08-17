/**
 * ONE name per line, and where it comes from, over the real routes against a
 * real Postgres (photo-first capture B.2; requirement P5, decision D8).
 *
 * The receipt detail read shows one name per line with the precedence typed >
 * scanned record > parse, marks a record-supplied name `scn` and a typed one
 * `rem`, and the record's name is a layer of the ONE display resolver - so a
 * line-items save that echoes it back is an echo (no memory row, and
 * `name_normalized` untouched), and the read's token detects a stale editor.
 * Driven end to end, in the order a person produces it:
 *
 *   1. the parse's name, no mark;
 *   2. a capture write through the real route: the record's name, `scn`;
 *   3. a line-items save of an UNRELATED edit that echoes every displayed name
 *      back: 200, no memory row, `name_normalized` unchanged, still `scn`;
 *   4. a rename: the typed name, `rem`, no `scn`;
 *   5. a save built before the scan is refused: the token moved.
 *
 * ONE SEAM ONLY: `authMiddleware`, which needs a Firebase token this test has
 * no emulator for, is replaced by a header carrying the PostgreSQL user id.
 * Everything under it is the real thing: the real `requireBudgetAccess`
 * against real rows, the real write, the real resolver, the real save. The
 * rate counter is pinned on the redis seam every route suite pins.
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
import { mkdtemp, rm } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import sharp from 'sharp';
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
const { createReceiptPackageReadRepository } = await import(
  '../src/repositories/receipt-package-read.repository'
);
const { redisService } = await import('../src/services/redis');
const { isVersionConflictError } = await import(
  '../src/errors/version-conflict.error'
);

const app = new Hono();
app.route('/api', receiptsApp);
// The one piece of the server's global error handler this file needs: the
// route RETHROWS a version conflict for `index.ts` to answer 409, exactly as
// the receipt's own `version` conflict is answered.
app.onError((err, c) =>
  isVersionConflictError(err)
    ? c.json({ error: err.message, code: err.code }, 409)
    : c.json({ error: 'Internal error' }, 500),
);

/** Coca-Cola, whose check digit holds (gtin ground truth section 2). */
const COKE = '00049000028911';
const PUBLIX = 'PUBLIX';
const COKE_RAW = 'COKE CLASSIC 12PK 7.49 T F';
/** The parser's read of that line, as `name_normalized` stores it. */
const PARSED_NAME = 'Coke Classic';
const SCANNED_NAME = 'Coca-Cola Classic';
const TYPED_NAME = 'Our Cola';

const RUN_ID = randomUUID().slice(0, 8);

let ownerId: string;
let budgetId: string;
let receiptId: string;
let dir: string;
let publishSpy: ReturnType<typeof spyOn>;
let rateSpy: ReturnType<typeof spyOn>;

interface DetailLine {
  line: number;
  nm?: string;
  rem?: true;
  scn?: true;
  qty?: number;
  raw: string;
  tot: number;
  [key: string]: unknown;
}
interface DetailAnswer {
  receipt: { ver: number };
  lines: DetailLine[];
  nameToken: string;
}

function asUser(pgUserId: string, init: RequestInit = {}): RequestInit {
  return {
    ...init,
    headers: {
      ...(init.headers as Record<string, string> | undefined),
      'x-test-pg-user': pgUserId,
      'Content-Type': 'application/json',
    },
  };
}

async function detail(): Promise<DetailAnswer> {
  const res = await app.request(
    `/api/budgets/${budgetId}/receipts/${receiptId}`,
    asUser(ownerId),
  );
  expect(res.status).toBe(200);
  return (await res.json()) as DetailAnswer;
}

/** The line-items save, as the editor sends it: every line back, plus the token. */
async function saveLines(
  lines: DetailLine[],
  nameToken: string,
): Promise<Response> {
  return app.request(
    `/api/budgets/${budgetId}/receipts/${receiptId}/lines`,
    asUser(ownerId, {
      method: 'PUT',
      body: JSON.stringify({
        lines: lines.map((l) => ({
          line: l.line,
          raw: l.raw,
          tot: l.tot,
          ...(l.nm !== undefined && { nm: l.nm }),
          ...(l.qty !== undefined && { qty: l.qty }),
        })),
        nameToken,
      }),
    }),
  );
}

async function packageFront(): Promise<Buffer> {
  const width = 32;
  const height = 40;
  const data = Buffer.alloc(width * height * 3);
  for (let i = 0; i < data.length; i++) data[i] = (i * 11) % 256;
  return sharp(data, { raw: { width, height, channels: 3 } })
    .jpeg()
    .toBuffer();
}

/** A capture write through the real route: the read held, then the barcode. */
async function captureWrite(): Promise<Response> {
  const bytes = await packageFront();
  const held = await createReceiptPackageReadRepository({
    firebaseUid: `firebase_${ownerId}`,
  }).create(ownerId, budgetId, {
    photoSha256: createHash('sha256').update(bytes).digest('hex'),
    facts: {
      nm: SCANNED_NAME,
      sizeQuantity: null,
      sizeUnit: null,
      packCount: null,
    },
    model: 'stub',
  });
  return app.request(
    `/api/budgets/${budgetId}/receipts/${receiptId}/lines/1/product-record`,
    asUser(ownerId, {
      method: 'POST',
      body: JSON.stringify({
        gtin: COKE,
        gtinSrc: 'decoder_verified',
        capture: {
          photoData: {
            mimeType: 'image/jpeg',
            base64: bytes.toString('base64'),
          },
          readId: held!.id,
          nm: SCANNED_NAME,
        },
      }),
    }),
  );
}

async function nameMemoryRows(): Promise<number> {
  const [row] = await sql<[{ n: string }]>`
    SELECT COUNT(*)::text AS n FROM receipt_product_names
    WHERE owner_user_id = ${ownerId}::uuid OR owner_budget_id = ${budgetId}::uuid
  `;
  return Number(row.n);
}

async function storedName(): Promise<string | null> {
  const [row] = await sql<[{ name_normalized: string | null }]>`
    SELECT name_normalized FROM receipt_line_items
    WHERE receipt_id = ${receiptId}::uuid AND line_no = 1
  `;
  return row.name_normalized;
}

beforeAll(async () => {
  ownerId = randomUUID();
  await sql`
    INSERT INTO users (id, firebase_uid, email)
    VALUES (${ownerId}, ${`firebase_${ownerId}`},
            ${`receipt-name-precedence-owner-${RUN_ID}@example.com`})
  `;
  budgetId = randomUUID();
  await sql`
    INSERT INTO budgets (id, name, currency) VALUES (${budgetId}, 'Mine', 'USD')
  `;
  await sql`
    INSERT INTO budget_access
      (budget_id, shared_with_user_id, shared_with_email, permission, accepted_at)
    VALUES (${budgetId}, ${ownerId},
            ${`receipt-name-precedence-owner-${RUN_ID}@example.com`}, 'owner', NOW())
  `;
});

afterAll(async () => {
  await sql`
    DELETE FROM receipt_product_pairings
    WHERE owner_budget_id = ${budgetId}::uuid OR owner_user_id = ${ownerId}::uuid
  `;
  await sql`
    DELETE FROM receipt_product_records
    WHERE owner_budget_id = ${budgetId}::uuid OR owner_user_id = ${ownerId}::uuid
  `;
  await sql`DELETE FROM budgets WHERE id = ${budgetId}::uuid`;
  await sql`DELETE FROM users WHERE id = ${ownerId}::uuid`;
});

beforeEach(async () => {
  publishSpy = spyOn(redisService, 'publish').mockImplementation(
    () => Promise.resolve() as Promise<never>,
  );
  // The capture write's daily bound reads its counter through the publisher;
  // pinned well under the cap, and deliberately (Redis may not be running).
  rateSpy = spyOn(redisService, 'getPublisher').mockReturnValue({
    incr: async () => 1,
    expire: async () => 1,
    ttl: async () => 3600,
  } as unknown as ReturnType<typeof redisService.getPublisher>);
  dir = await mkdtemp(join(tmpdir(), 'name-precedence-int-'));
  process.env.RECEIPT_STORAGE_DIR = dir;
  await sql`
    DELETE FROM receipt_product_pairings
    WHERE owner_budget_id = ${budgetId}::uuid OR owner_user_id = ${ownerId}::uuid
  `;
  await sql`
    DELETE FROM receipt_product_records
    WHERE owner_budget_id = ${budgetId}::uuid OR owner_user_id = ${ownerId}::uuid
  `;
  await sql`
    DELETE FROM receipt_product_names
    WHERE owner_budget_id = ${budgetId}::uuid OR owner_user_id = ${ownerId}::uuid
  `;
  await sql`DELETE FROM receipt_package_reads WHERE user_id = ${ownerId}::uuid`;
  await sql`DELETE FROM receipts WHERE budget_id = ${budgetId}::uuid`;

  // One receipt whose one line the parser named.
  const receipts = createReceiptRepository({
    firebaseUid: `firebase_${ownerId}`,
  });
  const receipt = await receipts.create(ownerId, budgetId, {
    pst: 'C',
    mer: PUBLIX,
    merN: PUBLIX,
    dt: '2026-08-12',
    sub: 749,
    tot: 749,
    fp: `fp-${randomUUID().slice(0, 12)}`,
    createdBy: ownerId,
  });
  receiptId = receipt!.id;
  await receipts.insertLineItems(ownerId, budgetId, receiptId, [
    { line: 1, raw: COKE_RAW, nm: PARSED_NAME, tot: 749 },
  ]);
});

afterEach(async () => {
  publishSpy.mockRestore();
  rateSpy.mockRestore();
  await rm(dir, { recursive: true, force: true });
  delete process.env.RECEIPT_STORAGE_DIR;
});

describe('P5: one name per line, typed > scanned record > parse', () => {
  test('parse, then scanned, then an echoing save, then typed', async () => {
    // 1. The parse's name, no mark.
    const parsed = await detail();
    expect(parsed.lines[0]!.nm).toBe(PARSED_NAME);
    expect('scn' in parsed.lines[0]!).toBe(false);
    expect('rem' in parsed.lines[0]!).toBe(false);

    // 2. A capture write: the record's name, marked scanned.
    const written = await captureWrite();
    expect(written.status).toBe(200);
    const scanned = await detail();
    expect(scanned.lines[0]!.nm).toBe(SCANNED_NAME);
    expect(scanned.lines[0]!.scn).toBe(true);
    expect('rem' in scanned.lines[0]!).toBe(false);
    // The token moved: the pairing layer is pinned in it.
    expect(scanned.nameToken).not.toBe(parsed.nameToken);
    // Nothing stored on the line changed: the record's name is resolved on
    // the way out, never written into the row.
    expect(await storedName()).toBe(PARSED_NAME);

    // 3. An UNRELATED edit (a quantity), echoing every displayed name back as
    //    the editor does. An echo, not a rename: 200, no memory row,
    //    name_normalized untouched, still scanned.
    const echoed = await saveLines(
      scanned.lines.map((l) => ({ ...l, qty: 2 })),
      scanned.nameToken,
    );
    expect(echoed.status).toBe(200);
    expect(await nameMemoryRows()).toBe(0);
    expect(await storedName()).toBe(PARSED_NAME);
    const afterEcho = await detail();
    expect(afterEcho.lines[0]!.nm).toBe(SCANNED_NAME);
    expect(afterEcho.lines[0]!.scn).toBe(true);
    expect(afterEcho.lines[0]!.qty).toBe(2);
    // The token is unchanged by an echo: the resolver's answers did not move.
    expect(afterEcho.nameToken).toBe(scanned.nameToken);

    // 4. A rename: the typed name wins (D8), marked remembered, not scanned.
    const renamed = await saveLines(
      afterEcho.lines.map((l) => ({ ...l, nm: TYPED_NAME })),
      afterEcho.nameToken,
    );
    expect(renamed.status).toBe(200);
    expect(await nameMemoryRows()).toBe(1);
    const typed = await detail();
    expect(typed.lines[0]!.nm).toBe(TYPED_NAME);
    expect(typed.lines[0]!.rem).toBe(true);
    expect('scn' in typed.lines[0]!).toBe(false);
    expect(typed.nameToken).not.toBe(afterEcho.nameToken);
  });

  test('a save built BEFORE the scan is refused: the token moved (D-I5-c)', async () => {
    // The editor loaded the parse's name; a scan since paired the label to a
    // named record. Every untouched line would now read as a rename of the
    // record's name, so the save is refused rather than guessed at.
    const parsed = await detail();
    expect((await captureWrite()).status).toBe(200);

    const stale = await saveLines(parsed.lines, parsed.nameToken);

    expect(stale.status).toBe(409);
    expect(await nameMemoryRows()).toBe(0);
    expect(await storedName()).toBe(PARSED_NAME);
  });

  test('a scan on a line the person already renamed leaves the typed name showing (D8)', async () => {
    // Rename first, then scan without "Use the package name": the rename is
    // the later deliberate act as far as the row is concerned, and it wins.
    const parsed = await detail();
    expect(
      (
        await saveLines(
          parsed.lines.map((l) => ({ ...l, nm: TYPED_NAME })),
          parsed.nameToken,
        )
      ).status,
    ).toBe(200);
    expect((await captureWrite()).status).toBe(200);

    const after = await detail();
    expect(after.lines[0]!.nm).toBe(TYPED_NAME);
    expect(after.lines[0]!.rem).toBe(true);
    expect('scn' in after.lines[0]!).toBe(false);
  });
});
