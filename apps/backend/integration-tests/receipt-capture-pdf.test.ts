/**
 * Electronic receipt (PDF) capture integration tests (Plan 4 Milestone A).
 *
 * Real-DB coverage of migration 087: capture_method + is_pdf persist through
 * the repository INSERT and round-trip on read, the camera default holds, and
 * an is_pdf receipt parses to C via the stubbed worker without losing the flag.
 * Repository + parse-worker level (no HTTP server / Firebase emulator); the
 * full route handler is covered by the distributed harness.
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
import { sql } from '../src/db/config';
import sharp from 'sharp';
import { randomUUID } from 'crypto';
import { writeFile, unlink } from 'fs/promises';
import {
  createReceiptRepository,
  ReceiptRepository,
} from '../src/repositories/receipt.repository';
import { runReceiptParse } from '../src/services/receipt-parse.service';
import { UNREADABLE_RECEIPT_MESSAGE } from '../src/services/receipt-parse.schema';
import { processReceiptPdf } from '../src/services/receipt-image.service';
import { redisService } from '../src/services/redis';

const RUN_ID = randomUUID().slice(0, 8);
const FIREBASE_UID = `firebase_pdf_${RUN_ID}`;

// Sha-keyed stub fixtures merged via E2E_PARSE_FIXTURES_PATH in beforeAll.
const FIXTURES_PATH = `/tmp/receipt-stub-fixtures-${RUN_ID}.json`;

// A parse that extracts nothing usable (blank page / non-receipt photo).
const EMPTY_SHA = 'a'.repeat(64);

// One purchase, three "files" (the emailed receipt plus its invoice and receipt
// PDF attachments). They are different files (different shas), but all parse to
// the same merchant + date + total, so they share ONE layer-3 fingerprint.
const DUP_SHAS = ['b'.repeat(64), 'c'.repeat(64), 'd'.repeat(64)];
const SAME_PURCHASE_PARSE = {
  merchant: 'Globex Software',
  storeAddressRaw: null,
  storeCity: null,
  storeState: null,
  storePostal: null,
  storeCountry: null,
  receiptDate: '2026-06-12',
  subtotalCents: 14810,
  taxCents: 0,
  printedTaxBlocks: [],
  tipCents: null,
  totalCents: 14810,
  currency: 'USD',
  confidence: 0.95,
  lineItems: [
    {
      lineNo: 1,
      rawText: 'Max plan - 20x',
      upc: null,
      name: 'Max plan - 20x',
      brand: null,
      canonicalProduct: null,
      quantity: 1,
      unit: null,
      unitPriceCents: 20000,
      totalPriceCents: 20000,
      isDiscount: false,
      isTaxable: null,
      categoryHint: null,
    },
    {
      lineNo: 2,
      rawText: 'Unused time on Max plan - 5x',
      upc: null,
      name: 'Unused time credit',
      brand: null,
      canonicalProduct: null,
      quantity: 1,
      unit: null,
      unitPriceCents: null,
      totalPriceCents: 5190,
      isDiscount: true,
      isTaxable: null,
      categoryHint: null,
    },
  ],
};

const STUB_FIXTURES: Record<string, unknown> = {
  [EMPTY_SHA]: {
    merchant: null,
    storeAddressRaw: null,
    storeCity: null,
    storeState: null,
    storePostal: null,
    storeCountry: null,
    receiptDate: null,
    subtotalCents: null,
    taxCents: null,
    printedTaxBlocks: null,
    tipCents: null,
    totalCents: null,
    currency: null,
    confidence: 0.2,
    lineItems: [],
  },
  ...Object.fromEntries(DUP_SHAS.map((sha) => [sha, SAME_PURCHASE_PARSE])),
};

let userId: string;
let budgetId: string;
let publishSpy: ReturnType<typeof spyOn>;

// Extra isolated users/budgets created by tests that need their own quota
// ledger (scan-cap), torn down in afterAll alongside the shared fixture.
const extraUserIds: string[] = [];
const extraBudgetIds: string[] = [];

function repo() {
  return createReceiptRepository({ firebaseUid: FIREBASE_UID });
}

/**
 * A fresh user + owned budget with its own (empty) scan-usage ledger, so a
 * quota-boundary test is not polluted by the shared fixture's prior scans.
 */
async function makeIsolatedScanner(): Promise<{
  pgUserId: string;
  budgetId: string;
  firebaseUid: string;
  repo: () => ReturnType<typeof createReceiptRepository>;
}> {
  const fbUid = `firebase_pdf_iso_${randomUUID().slice(0, 8)}`;
  const uid = randomUUID();
  const email = `receipt-pdf-iso-${uid}@example.com`;
  await sql`INSERT INTO users (id, firebase_uid, email) VALUES (${uid}, ${fbUid}, ${email})`;
  const bid = randomUUID();
  await sql`INSERT INTO budgets (id, name, currency) VALUES (${bid}, 'PDF Scan-Cap Test', 'USD')`;
  await sql`
    INSERT INTO budget_access (budget_id, shared_with_user_id, shared_with_email, permission, accepted_at)
    VALUES (${bid}, ${uid}, ${email}, 'owner', NOW())
  `;
  extraUserIds.push(uid);
  extraBudgetIds.push(bid);
  return {
    pgUserId: uid,
    budgetId: bid,
    firebaseUid: fbUid,
    repo: () => createReceiptRepository({ firebaseUid: fbUid }),
  };
}

/** A minimal valid 1-page PDF (real %PDF- bytes) via pdf-lib, like the e2e fixture. */
async function makeOnePagePdf(label: string): Promise<Buffer> {
  const { PDFDocument } = await import('pdf-lib');
  const doc = await PDFDocument.create();
  const page = doc.addPage([200, 300]);
  page.drawText(label, { x: 20, y: 260, size: 12 });
  return Buffer.from(await doc.save());
}

/** A small synthetic JPEG standing in for the client-rendered first page. */
function renderedPage(gray: number): Promise<Buffer> {
  return sharp({
    create: {
      width: 64,
      height: 96,
      channels: 3,
      background: { r: gray, g: gray, b: gray },
    },
  })
    .jpeg()
    .toBuffer();
}

beforeAll(async () => {
  process.env.E2E_STUB_PARSE = '1';
  // Merge sha-keyed fixtures (empty-parse + same-purchase cross-source set) so
  // those worker paths run end to end (the file loads once, on the first parse
  // below; unknown shas still get the confident default).
  await writeFile(FIXTURES_PATH, JSON.stringify(STUB_FIXTURES));
  process.env.E2E_PARSE_FIXTURES_PATH = FIXTURES_PATH;
  userId = randomUUID();
  await sql`
    INSERT INTO users (id, firebase_uid, email)
    VALUES (${userId}, ${FIREBASE_UID}, ${`receipt-pdf-${RUN_ID}@example.com`})
  `;
  budgetId = randomUUID();
  await sql`
    INSERT INTO budgets (id, name, currency) VALUES (${budgetId}, 'PDF Capture Test', 'USD')
  `;
  await sql`
    INSERT INTO budget_access (budget_id, shared_with_user_id, shared_with_email, permission, accepted_at)
    VALUES (${budgetId}, ${userId}, ${`receipt-pdf-${RUN_ID}@example.com`}, 'owner', NOW())
  `;
});

afterAll(async () => {
  delete process.env.E2E_STUB_PARSE;
  delete process.env.E2E_PARSE_FIXTURES_PATH;
  await unlink(FIXTURES_PATH).catch(() => undefined);
  if (extraBudgetIds.length > 0) {
    await sql`DELETE FROM receipt_scan_usage WHERE user_id = ANY(${extraUserIds}::uuid[])`;
    await sql`DELETE FROM budgets WHERE id = ANY(${extraBudgetIds}::uuid[])`;
    await sql`DELETE FROM users WHERE id = ANY(${extraUserIds}::uuid[])`;
  }
  await sql`DELETE FROM budgets WHERE id = ${budgetId}`;
  await sql`DELETE FROM users WHERE id = ${userId}`;
});

beforeEach(() => {
  publishSpy = spyOn(redisService, 'publish').mockImplementation(
    () => Promise.resolve() as Promise<never>,
  );
});
afterEach(() => {
  publishSpy.mockRestore();
});

describe('electronic receipt (PDF) capture - migration 087', () => {
  test('capture_method + is_pdf persist and round-trip through the repository', async () => {
    const created = await repo().create(userId, budgetId, {
      pst: 'P',
      createdBy: userId,
      src: 'file',
      isPdf: true,
    });
    expect(created).not.toBeNull();
    expect(created!.src).toBe('file');
    expect(created!.pdf).toBe(true);

    const readBack = await repo().findById(userId, budgetId, created!.id);
    expect(readBack!.src).toBe('file');
    expect(readBack!.pdf).toBe(true);
  });

  test('a camera scan defaults to capture_method camera and is_pdf false', async () => {
    const created = await repo().create(userId, budgetId, {
      pst: 'P',
      createdBy: userId,
    });
    expect(created!.src).toBe('camera');
    expect(created!.pdf).toBe(false);
  });

  test('an is_pdf receipt parses to C via the stub and keeps the flag', async () => {
    const created = await repo().create(userId, budgetId, {
      pst: 'P',
      createdBy: userId,
      sha: 'e'.repeat(64),
      src: 'file',
      isPdf: true,
    });
    await runReceiptParse({
      receiptId: created!.id,
      budgetId,
      pgUserId: userId,
      firebaseUid: FIREBASE_UID,
      imagePath: `receipts/${budgetId}/${created!.id}.jpg`,
      imageSha256: 'e'.repeat(64),
      pdfBase64: 'unused-by-stub',
      pdfPath: `receipts/${budgetId}/${created!.id}.pdf`,
    });

    const parsed = await repo().findById(userId, budgetId, created!.id);
    expect(parsed!.pst).toBe('C');
    expect(parsed!.model).toBe('stub-parse');
    expect(parsed!.pdf).toBe(true);
  });

  test('deleting a receipt includes the .pdf object in the cleanup paths', async () => {
    const created = await repo().create(userId, budgetId, {
      pst: 'P',
      createdBy: userId,
      src: 'file',
      isPdf: true,
      img: `receipts/${budgetId}/sweep-test.jpg`,
      thumb: `receipts/${budgetId}/sweep-test_thumb.jpg`,
    });

    const result = await repo().delete(userId, budgetId, created!.id);
    expect(result).not.toBeNull();
    // Paths are DERIVED from the receipt's own (budget, id), not the stored
    // image_path (Fix D). The original PDF is swept alongside the image +
    // thumbnail (not orphaned).
    expect(result!.imagePaths).toContain(
      `receipts/${budgetId}/${created!.id}.pdf`,
    );
    expect(result!.imagePaths).toContain(
      `receipts/${budgetId}/${created!.id}.jpg`,
    );
  });

  test('exact dedup keys off the PDF bytes: a re-render of the same PDF is found by sha256', async () => {
    // processReceiptPdf hashes the PDF document, not the rendered first page, so
    // two different renders of the SAME file share one sha256 and dedup against
    // each other. This is the property the upload route relies on at receipts.ts
    // (`sha: processed.sha256`) for electronic-receipt exact-dup detection.
    const pdfBytes = await makeOnePagePdf('Walmart 12.34');
    const a = await processReceiptPdf(pdfBytes, await renderedPage(255));
    const b = await processReceiptPdf(pdfBytes, await renderedPage(180));
    expect(a.sha256).toBe(b.sha256);

    // Persist the first import; the second must surface it as an exact match.
    const first = await repo().create(userId, budgetId, {
      pst: 'P',
      createdBy: userId,
      src: 'file',
      isPdf: true,
      sha: a.sha256,
      phash: a.phash,
    });
    const dedup = await repo().findDedupCandidates(userId, budgetId, b.sha256);
    expect(dedup.exactMatchIds).toContain(first!.id);

    // A genuinely different PDF (different bytes) is NOT a false exact match.
    const other = await processReceiptPdf(
      await makeOnePagePdf('Target 99.99'),
      await renderedPage(255),
    );
    expect(other.sha256).not.toBe(a.sha256);
    const noMatch = await repo().findDedupCandidates(
      userId,
      budgetId,
      other.sha256,
    );
    expect(noMatch.exactMatchIds).not.toContain(first!.id);
  });

  test('a file/PDF import consumes the same lifetime scan quota as a camera scan (the 429 source)', async () => {
    // The upload route turns a null create() under quota into the 429
    // "Free scan limit reached"; an isolated scanner proves the import path
    // (src='file', is_pdf) is gated by the SAME atomic ledger guard, with no
    // source-based bypass. Isolated user so the shared fixture's prior scans
    // don't pre-consume the allowance.
    const iso = await makeIsolatedScanner();
    const LIMIT = 3;
    const quota = {
      scanLimit: LIMIT,
      attemptLimit: LIMIT * 2,
      grantAt: new Date('2026-06-01T00:00:00Z'),
    };

    for (let i = 0; i < LIMIT; i++) {
      const r = await iso.repo().create(
        iso.pgUserId,
        iso.budgetId,
        {
          pst: 'P',
          createdBy: iso.pgUserId,
          src: 'file',
          isPdf: true,
          sha: `${i}`.repeat(64).slice(0, 64),
        },
        quota,
      );
      expect(r).not.toBeNull();
    }

    // The next import is over the cap: the embedded COUNT(*) < limit guard makes
    // the INSERT return null (what the route reports as 429).
    const over = await iso.repo().create(
      iso.pgUserId,
      iso.budgetId,
      {
        pst: 'P',
        createdBy: iso.pgUserId,
        src: 'file',
        isPdf: true,
        sha: 'f'.repeat(64),
      },
      quota,
    );
    expect(over).toBeNull();

    // The ledger counted the imports as scans (no per-source bypass).
    const used = await iso.repo().countQuotaUsage(iso.pgUserId, quota.grantAt);
    expect(used).toBe(LIMIT);
  });

  test('a scan with no readable receipt is discarded with a friendly reason and refunds the scan (not the attempt)', async () => {
    // Blank page / non-receipt photo: the worker must NOT park an empty row in
    // review. It discards the row (a scan the user cannot use is never saved)
    // with a friendly reason, and F releases the scan-usage ledger slot, so
    // the upload does not consume the user's lifetime scan allowance - but
    // the parse ATTEMPT stays consumed (D3: the AI call already happened).
    const iso = await makeIsolatedScanner();
    const quota = {
      scanLimit: 5,
      attemptLimit: 10,
      grantAt: new Date('2026-06-01T00:00:00Z'),
    };
    const created = await iso.repo().create(
      iso.pgUserId,
      iso.budgetId,
      {
        pst: 'P',
        createdBy: iso.pgUserId,
        src: 'file',
        isPdf: true,
        sha: EMPTY_SHA,
      },
      quota,
    );
    expect(created).not.toBeNull();
    // The upload consumed a slot up front.
    expect(await iso.repo().countQuotaUsage(iso.pgUserId, quota.grantAt)).toBe(
      1,
    );

    // The row is removed on discard, so capture the call to prove the friendly,
    // user-visible reason is the one plumbed through to the discard.
    const discardSpy = spyOn(ReceiptRepository.prototype, 'discardFailedScan');

    await runReceiptParse({
      receiptId: created!.id,
      budgetId: iso.budgetId,
      pgUserId: iso.pgUserId,
      firebaseUid: iso.firebaseUid,
      imagePath: `receipts/${iso.budgetId}/${created!.id}.jpg`,
      imageSha256: EMPTY_SHA,
      pdfBase64: 'unused-by-stub',
      pdfPath: `receipts/${iso.budgetId}/${created!.id}.pdf`,
    });

    expect(discardSpy).toHaveBeenCalledWith(
      iso.pgUserId,
      iso.budgetId,
      created!.id,
      UNREADABLE_RECEIPT_MESSAGE,
    );
    discardSpy.mockRestore();

    // A scan the user cannot use is never saved: the row is gone, not parked in 'F'.
    const failed = await iso
      .repo()
      .findById(iso.pgUserId, iso.budgetId, created!.id);
    expect(failed).toBeNull();
    // F released the ledger slot: the unreadable scan was refunded, not
    // parked - while the severed 'F' row still counts as an attempt (D3).
    expect(await iso.repo().countQuotaUsage(iso.pgUserId, quota.grantAt)).toBe(
      0,
    );
    expect(
      await iso.repo().countAttemptUsage(iso.pgUserId, quota.grantAt),
    ).toBe(1);
  });

  test('cross-source dedup: three formats of one purchase collapse to one fingerprint', async () => {
    // The user uploads the emailed receipt AND its invoice + receipt PDF
    // attachments: three different files (distinct shas, so layers 1-2 never
    // match) that parse to the same merchant + date + total. The post-parse
    // fingerprint (layer 3) must recognize them as one purchase and flag the
    // later two for triage rather than silently creating three receipts.
    const iso = await makeIsolatedScanner();
    const ids: string[] = [];
    for (const sha of DUP_SHAS) {
      const created = await iso.repo().create(iso.pgUserId, iso.budgetId, {
        pst: 'P',
        createdBy: iso.pgUserId,
        src: 'file',
        isPdf: true,
        sha,
      });
      expect(created).not.toBeNull();
      ids.push(created!.id);
      // Sequential: each completes before the next parses, so the fingerprint
      // of an earlier upload is visible to the later ones.
      await runReceiptParse({
        receiptId: created!.id,
        budgetId: iso.budgetId,
        pgUserId: iso.pgUserId,
        firebaseUid: iso.firebaseUid,
        imagePath: `receipts/${iso.budgetId}/${created!.id}.jpg`,
        imageSha256: sha,
        pdfBase64: 'unused-by-stub',
        pdfPath: `receipts/${iso.budgetId}/${created!.id}.pdf`,
      });
    }

    const [first, second, third] = await Promise.all(
      ids.map((id) => iso.repo().findById(iso.pgUserId, iso.budgetId, id)),
    );

    // All three parsed (nothing dropped).
    expect(first!.pst).toBe('C');
    expect(second!.pst).toBe('C');
    expect(third!.pst).toBe('C');

    // The first is the canonical receipt; the later two are flagged as
    // duplicates of an earlier upload and routed to review (triage), never
    // silently merged and never silently duplicated.
    expect(first!.dupeOf).toBeFalsy();
    expect(first!.review).toBe(false);
    expect(second!.dupeOf).toBeTruthy();
    expect(second!.review).toBe(true);
    expect(third!.dupeOf).toBeTruthy();
    expect(third!.review).toBe(true);

    // The dedup is fingerprint-based (layer 3), not file-hash: the three files
    // are genuinely distinct bytes.
    expect(new Set(DUP_SHAS).size).toBe(3);
  });
});
