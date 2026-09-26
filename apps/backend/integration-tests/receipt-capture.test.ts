/**
 * Receipt capture pipeline integration tests (receipt plan 1, Phase 2).
 *
 * Real-DB coverage of the D8 state machine (P -> C, P -> F, F -> retry),
 * atomic quota accounting (pending reserves, success consumes, failure
 * releases; no overspend at the boundary), the stuck-parse reaper, the
 * stubbed parse worker end-to-end (incl. fingerprint-duplicate flagging),
 * and the user-edit surfaces (field edit recompute semantics, Itemize
 * line replacement).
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
import { randomUUID } from 'crypto';
import { createReceiptRepository } from '../src/repositories/receipt.repository';
import {
  RECEIPT_QUOTA_FREE_LIFETIME,
  RECEIPT_SCAN_ATTEMPT_CAP_FREE,
} from '../src/services/receipt-quota';
import { runReceiptParse } from '../src/services/receipt-parse.service';
import { STUCK_PARSE_TIMEOUT_MINUTES } from '../src/repositories/receipt.repository';
import { redisService } from '../src/services/redis';

const RUN_ID = randomUUID().slice(0, 8);
const FIREBASE_UID = (id: string) => `firebase_${id}`;

let userId: string;
let budgetId: string;
let publishSpy: ReturnType<typeof spyOn>;

function repo() {
  return createReceiptRepository({ firebaseUid: FIREBASE_UID(userId) });
}

async function createPending(
  overrides: { sha?: string; createdBy?: string } = {},
) {
  const receipt = await repo().create(userId, budgetId, {
    pst: 'P',
    sha: overrides.sha,
    createdBy: overrides.createdBy ?? userId,
  });
  expect(receipt).not.toBeNull();
  return receipt!;
}

/**
 * A d585d0c6-shaped under-parse: a $157.83 subtotal + $1.08 tax = $158.91
 * total, but only 3 line items summing $12.64 were read - so the lines do not
 * reconcile to the subtotal and the parse flags the receipt for review.
 */
async function createUnderParse(fp: string) {
  const receipt = await createPending();
  await repo().completeParse(
    userId,
    budgetId,
    receipt.id,
    {
      mer: 'Walmart',
      merN: 'WALMART',
      dt: '2026-06-08',
      sub: 15783,
      tax: 108,
      tot: 15891,
      model: 'gemini-3.5-flash',
      conf: 0.5,
      fp,
      review: true,
    },
    [
      { line: 1, raw: 'GV WATER', tot: 400 },
      { line: 2, raw: 'KLX ML 4X', tot: 400 },
      { line: 3, raw: 'BANANAS', tot: 464 },
    ],
  );
  return receipt;
}

beforeAll(async () => {
  process.env.E2E_STUB_PARSE = '1';
  userId = randomUUID();
  await sql`
    INSERT INTO users (id, firebase_uid, email)
    VALUES (${userId}, ${FIREBASE_UID(userId)}, ${`receipt-capture-${RUN_ID}@example.com`})
  `;
  budgetId = randomUUID();
  await sql`
    INSERT INTO budgets (id, name, currency) VALUES (${budgetId}, 'Capture Test', 'USD')
  `;
  await sql`
    INSERT INTO budget_access (budget_id, shared_with_user_id, shared_with_email, permission, accepted_at)
    VALUES (${budgetId}, ${userId}, ${`receipt-capture-${RUN_ID}@example.com`}, 'owner', NOW())
  `;
});

afterAll(async () => {
  delete process.env.E2E_STUB_PARSE;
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

describe('D8 state machine', () => {
  test('completeParse: P -> C writes fields + lines atomically, bumps version', async () => {
    const receipt = await createPending();
    const completed = await repo().completeParse(
      userId,
      budgetId,
      receipt.id,
      {
        mer: 'Walmart',
        merN: 'WALMART',
        dt: '2026-06-08',
        sub: 1381,
        tax: 112,
        tot: 1493,
        cur: 'USD',
        model: 'test-model',
        conf: 0.96,
        fp: 'fp-state-1',
        review: false,
      },
      [
        { line: 1, raw: 'MILK', tot: 348, taxable: false },
        { line: 2, raw: 'PAPER', tot: 899, taxable: true },
      ],
    );
    expect(completed).not.toBeNull();
    expect(completed!.pst).toBe('C');
    expect(completed!.mer).toBe('Walmart');
    expect(completed!.lineCount).toBe(2);
    expect(completed!.ver).toBe(2);
    expect(completed!.review).toBe(false);

    // State guard: completing again is a no-op (returns null)
    const again = await repo().completeParse(
      userId,
      budgetId,
      receipt.id,
      {
        model: 'test-model',
        conf: 0.5,
        fp: 'fp-state-1b',
        review: true,
      },
      [],
    );
    expect(again).toBeNull();
  });

  test('failParse: P -> F with error; resetForRetry: F -> P', async () => {
    const receipt = await createPending();
    await repo().failParse(userId, budgetId, receipt.id, 'Model exploded');

    const [row] = await sql<
      Array<{ parse_status: string; parse_error: string; version: number }>
    >`SELECT parse_status, parse_error, version FROM receipts WHERE id = ${receipt.id}`;
    expect(row.parse_status).toBe('F');
    expect(row.parse_error).toBe('Model exploded');
    expect(row.version).toBe(2);

    const retried = await repo().resetForRetry(userId, budgetId, receipt.id);
    expect(retried).not.toBeNull();
    expect(retried!.pst).toBe('P');
    expect(retried!.perr).toBeUndefined();

    // resetForRetry only applies to F rows
    const again = await repo().resetForRetry(userId, budgetId, receipt.id);
    expect(again).toBeNull();
  });

  test('discardFailedScan: P -> removed; ledger severed at F (quota released)', async () => {
    const receipt = await createPending();
    const result = await repo().discardFailedScan(
      userId,
      budgetId,
      receipt.id,
      'Could not read the receipt',
    );
    expect(result).not.toBeNull();

    // A failed scan is never saved: the receipt row is gone.
    const rows = await sql<
      Array<{ id: string }>
    >`SELECT id FROM receipts WHERE id = ${receipt.id}`;
    expect(rows.length).toBe(0);

    // The durable scan-usage ledger row survives, severed (receipt_id NULL) at
    // 'F' (released), so the discarded scan never counts against the allowance.
    const ledger = await sql<
      Array<{ status: string; receipt_id: string | null }>
    >`SELECT status, receipt_id FROM receipt_scan_usage
        WHERE user_id = ${userId} AND status = 'F' AND receipt_id IS NULL`;
    expect(ledger.length).toBeGreaterThan(0);

    // No-op once the row is gone (the reaper / a double-fire cannot double-act).
    const again = await repo().discardFailedScan(
      userId,
      budgetId,
      receipt.id,
      'x',
    );
    expect(again).toBeNull();
  });
});

describe('quota accounting (atomic, 7.11 no-overspend; v2 lifetime caps D1/D3)', () => {
  let quotaUserId: string;

  // Fresh user per test: every case asserts exact ledger counts, so no rows
  // may leak across tests (the ledger cascades away with the user row).
  beforeEach(async () => {
    quotaUserId = randomUUID();
    await sql`
      INSERT INTO users (id, firebase_uid, email)
      VALUES (${quotaUserId}, ${FIREBASE_UID(quotaUserId)}, ${`receipt-quota-${quotaUserId.slice(0, 8)}-${RUN_ID}@example.com`})
    `;
    await sql`
      INSERT INTO budget_access (budget_id, shared_with_user_id, shared_with_email, permission, accepted_at)
      VALUES (${budgetId}, ${quotaUserId}, ${`receipt-quota-${RUN_ID}@example.com`}, 'edit', NOW())
    `;
  });
  afterEach(async () => {
    await sql`DELETE FROM receipts WHERE created_by_user_id = ${quotaUserId}`;
    await sql`DELETE FROM users WHERE id = ${quotaUserId}`;
  });

  test('pending reserves, failure releases the scan but consumes an attempt', async () => {
    const quotaRepo = createReceiptRepository({
      firebaseUid: FIREBASE_UID(quotaUserId),
    });
    const guard = { scanLimit: 2, attemptLimit: 4, grantAt: null };

    const first = await quotaRepo.create(
      quotaUserId,
      budgetId,
      { pst: 'P', createdBy: quotaUserId },
      guard,
    );
    const second = await quotaRepo.create(
      quotaUserId,
      budgetId,
      { pst: 'P', createdBy: quotaUserId },
      guard,
    );
    expect(first).not.toBeNull();
    expect(second).not.toBeNull();

    // Boundary: third insert is atomically refused at the scan cap
    const third = await quotaRepo.create(
      quotaUserId,
      budgetId,
      { pst: 'P', createdBy: quotaUserId },
      guard,
    );
    expect(third).toBeNull();
    expect(await quotaRepo.countQuotaUsage(quotaUserId, null)).toBe(2);

    // A failed parse releases its scan reservation, but the attempt stays
    // consumed (D3: the AI call already happened).
    await quotaRepo.failParse(quotaUserId, budgetId, first!.id, 'boom');
    expect(await quotaRepo.countQuotaUsage(quotaUserId, null)).toBe(1);
    expect(await quotaRepo.countAttemptUsage(quotaUserId, null)).toBe(2);
    const afterRelease = await quotaRepo.create(
      quotaUserId,
      budgetId,
      { pst: 'P', createdBy: quotaUserId },
      guard,
    );
    expect(afterRelease).not.toBeNull();

    // Grant epoch (D2): usage before the epoch does not count
    const futureEpoch = new Date(Date.now() + 24 * 60 * 60 * 1000);
    expect(await quotaRepo.countQuotaUsage(quotaUserId, futureEpoch)).toBe(0);
    expect(await quotaRepo.countAttemptUsage(quotaUserId, futureEpoch)).toBe(0);
  });

  /**
   * The predicate that replaced the `receipt-parse-reaper` cron. A parse that
   * died leaves its row in 'P'; without this the scanner loses that free-tier
   * scan slot permanently unless something writes 'F' over it.
   *
   * The abuse case is asserted beside the fix, because this is entitlement:
   * exempting aged 'P' from the SCAN cap must not become a way to mine free
   * scans by letting parses hang.
   */
  test('an aged pending parse frees its scan slot but still burns an attempt', async () => {
    const quotaRepo = createReceiptRepository({
      firebaseUid: FIREBASE_UID(quotaUserId),
    });
    const guard = { scanLimit: 1, attemptLimit: 3, grantAt: null };

    const stuck = await quotaRepo.create(
      quotaUserId,
      budgetId,
      { pst: 'P', createdBy: quotaUserId },
      guard,
    );
    expect(stuck).not.toBeNull();

    // Control: while it is FRESH it holds the only scan slot.
    expect(
      await quotaRepo.create(
        quotaUserId,
        budgetId,
        { pst: 'P', createdBy: quotaUserId },
        guard,
      ),
    ).toBeNull();

    // Age the LEDGER row, which is what the guard reads. `updated_at` is the
    // column that means "when this parse attempt started"; ageing `created_at`
    // instead would prove nothing, since a retry keeps the receipt's original
    // creation time.
    await sql`
      UPDATE receipt_scan_usage
      SET updated_at = now() - make_interval(mins => ${STUCK_PARSE_TIMEOUT_MINUTES + 5})
      WHERE receipt_id = ${stuck!.id}
    `;

    // The fix: the stuck row no longer holds the slot.
    const afterStuck = await quotaRepo.create(
      quotaUserId,
      budgetId,
      { pst: 'P', createdBy: quotaUserId },
      guard,
    );
    expect(afterStuck).not.toBeNull();

    // The guard against abuse: the attempt cap still counts the aged row, so
    // hanging parses cannot be farmed for free scans. Two receipts exist and
    // both consumed an attempt.
    expect(await quotaRepo.countAttemptUsage(quotaUserId, null)).toBe(2);

    // And the attempt cap still bites: a third insert is refused once the
    // attempts run out, even though the aged row is exempt from the scan cap.
    await sql`
      UPDATE receipt_scan_usage
      SET updated_at = now() - make_interval(mins => ${STUCK_PARSE_TIMEOUT_MINUTES + 5})
      WHERE receipt_id = ${afterStuck!.id}
    `;
    const third = await quotaRepo.create(
      quotaUserId,
      budgetId,
      { pst: 'P', createdBy: quotaUserId },
      { scanLimit: 1, attemptLimit: 2, grantAt: null },
    );
    expect(third).toBeNull();
  });

  test('the attempt cap alone refuses the insert while scans have headroom (D3)', async () => {
    const quotaRepo = createReceiptRepository({
      firebaseUid: FIREBASE_UID(quotaUserId),
    });
    const guard = { scanLimit: 2, attemptLimit: 2, grantAt: null };

    // Two attempts, both failed: 0 live scans, 2 attempts burned.
    for (let i = 0; i < 2; i++) {
      const r = await quotaRepo.create(
        quotaUserId,
        budgetId,
        { pst: 'P', createdBy: quotaUserId },
        guard,
      );
      expect(r).not.toBeNull();
      await quotaRepo.failParse(quotaUserId, budgetId, r!.id, 'unreadable');
    }
    expect(await quotaRepo.countQuotaUsage(quotaUserId, null)).toBe(0);
    expect(await quotaRepo.countAttemptUsage(quotaUserId, null)).toBe(2);

    // Scan headroom exists (0 < 2) but the attempt cap atomically refuses.
    const refused = await quotaRepo.create(
      quotaUserId,
      budgetId,
      { pst: 'P', createdBy: quotaUserId },
      guard,
    );
    expect(refused).toBeNull();
  });

  test('the real lifetime dials: 11th scan and 21st attempt are refused', async () => {
    const quotaRepo = createReceiptRepository({
      firebaseUid: FIREBASE_UID(quotaUserId),
    });
    const guard = {
      scanLimit: RECEIPT_QUOTA_FREE_LIFETIME,
      attemptLimit: RECEIPT_SCAN_ATTEMPT_CAP_FREE,
      grantAt: null,
    };

    // 10 scans succeed; the 11th is atomically refused (the route turns a
    // null insert into the scan-cap 429).
    const scans = [];
    for (let i = 0; i < RECEIPT_QUOTA_FREE_LIFETIME; i++) {
      const r = await quotaRepo.create(
        quotaUserId,
        budgetId,
        { pst: 'P', createdBy: quotaUserId },
        guard,
      );
      expect(r).not.toBeNull();
      scans.push(r!);
    }
    expect(
      await quotaRepo.create(
        quotaUserId,
        budgetId,
        { pst: 'P', createdBy: quotaUserId },
        guard,
      ),
    ).toBeNull();

    // Fail every scan: slots all release, and scanning resumes ('F' rows
    // keep counting as attempts).
    for (const r of scans) {
      await quotaRepo.failParse(quotaUserId, budgetId, r.id, 'unreadable');
    }
    expect(await quotaRepo.countQuotaUsage(quotaUserId, null)).toBe(0);

    // Burn the remaining attempts (10 used, cap 20): 10 more succeed, and
    // the 21st attempt is refused even though no scan slot is held.
    for (
      let i = RECEIPT_QUOTA_FREE_LIFETIME;
      i < RECEIPT_SCAN_ATTEMPT_CAP_FREE;
      i++
    ) {
      const r = await quotaRepo.create(
        quotaUserId,
        budgetId,
        { pst: 'P', createdBy: quotaUserId },
        guard,
      );
      expect(r).not.toBeNull();
      await quotaRepo.failParse(quotaUserId, budgetId, r!.id, 'unreadable');
    }
    expect(await quotaRepo.countAttemptUsage(quotaUserId, null)).toBe(
      RECEIPT_SCAN_ATTEMPT_CAP_FREE,
    );
    expect(
      await quotaRepo.create(
        quotaUserId,
        budgetId,
        { pst: 'P', createdBy: quotaUserId },
        guard,
      ),
    ).toBeNull();
  });

  test('guarded retry (F->P) cannot convert failed attempts into scans past the cap', async () => {
    const quotaRepo = createReceiptRepository({
      firebaseUid: FIREBASE_UID(quotaUserId),
    });
    const guard = { scanLimit: 1, attemptLimit: 10, grantAt: null };
    const scannerGuard = { ...guard, scannerPgUserId: quotaUserId };

    // First scan fails: slot released, attempt burned.
    const failed = await quotaRepo.create(
      quotaUserId,
      budgetId,
      { pst: 'P', createdBy: quotaUserId },
      guard,
    );
    await quotaRepo.failParse(quotaUserId, budgetId, failed!.id, 'unreadable');
    // A second scan takes the single lifetime slot.
    const live = await quotaRepo.create(
      quotaUserId,
      budgetId,
      { pst: 'P', createdBy: quotaUserId },
      guard,
    );
    expect(live).not.toBeNull();

    // At the scan cap the guarded F->P flip refuses atomically; the row
    // stays failed and the ledger stays uncharged.
    expect(
      await quotaRepo.resetForRetry(
        quotaUserId,
        budgetId,
        failed!.id,
        scannerGuard,
      ),
    ).toBeNull();
    expect(await quotaRepo.countQuotaUsage(quotaUserId, null)).toBe(1);

    // Once the slot releases (the live scan fails too), the retry passes and
    // re-reserves exactly one scan.
    await quotaRepo.failParse(quotaUserId, budgetId, live!.id, 'unreadable');
    const retried = await quotaRepo.resetForRetry(
      quotaUserId,
      budgetId,
      failed!.id,
      scannerGuard,
    );
    expect(retried!.pst).toBe('P');
    expect(await quotaRepo.countQuotaUsage(quotaUserId, null)).toBe(1);
  });

  test('guarded retry refuses at the attempt cap even with scan headroom (D3)', async () => {
    const quotaRepo = createReceiptRepository({
      firebaseUid: FIREBASE_UID(quotaUserId),
    });
    const guard = { scanLimit: 10, attemptLimit: 2, grantAt: null };
    const scannerGuard = { ...guard, scannerPgUserId: quotaUserId };

    // Two attempts, both failed: 0 live scans, the attempt cap is exhausted.
    const failures = [];
    for (let i = 0; i < 2; i++) {
      const r = await quotaRepo.create(
        quotaUserId,
        budgetId,
        { pst: 'P', createdBy: quotaUserId },
        guard,
      );
      await quotaRepo.failParse(quotaUserId, budgetId, r!.id, 'unreadable');
      failures.push(r!);
    }

    // Scan headroom exists (0 < 10) but re-entering parsing is refused: at
    // the attempt cap, nothing may spend AI again.
    expect(
      await quotaRepo.resetForRetry(
        quotaUserId,
        budgetId,
        failures[0].id,
        scannerGuard,
      ),
    ).toBeNull();
    expect(await quotaRepo.countQuotaUsage(quotaUserId, null)).toBe(0);
    expect(await quotaRepo.countAttemptUsage(quotaUserId, null)).toBe(2);
  });
});

describe('stuck-parse write-on-read reaper (7.11)', () => {
  // The scheduled reaper is gone; this is the write-on-read path the receipt
  // list and batch routes call, which is what still corrects the STORED
  // status. The quota half of what the cron used to do is covered by
  // "an aged pending parse does not hold a scan slot" below.
  test('aged P rows flip to F; fresh ones survive', async () => {
    const stale = await createPending();
    const fresh = await createPending();
    await sql`
      UPDATE receipts SET created_at = NOW() - interval '30 minutes'
      WHERE id = ${stale.id}
    `;

    const byBudget = await createReceiptRepository().failStaleParses(
      STUCK_PARSE_TIMEOUT_MINUTES,
    );
    const reapedCount = [...byBudget.values()].reduce(
      (sum, rows) => sum + rows.length,
      0,
    );
    expect(reapedCount).toBeGreaterThanOrEqual(1);

    const [staleRow] = await sql<
      Array<{ parse_status: string; parse_error: string }>
    >`SELECT parse_status, parse_error FROM receipts WHERE id = ${stale.id}`;
    expect(staleRow.parse_status).toBe('F');
    expect(staleRow.parse_error).toBe('Parse timed out');

    const [freshRow] = await sql<
      Array<{ parse_status: string }>
    >`SELECT parse_status FROM receipts WHERE id = ${fresh.id}`;
    expect(freshRow.parse_status).toBe('P');
  });
});

describe('stubbed parse worker end-to-end', () => {
  test('parses to C with line items, fingerprint, and no review flag', async () => {
    const receipt = await createPending({ sha: 'a'.repeat(64) });
    await runReceiptParse({
      receiptId: receipt.id,
      budgetId,
      pgUserId: userId,
      firebaseUid: FIREBASE_UID(userId),
      imagePath: 'unused-by-stub',
      imageSha256: 'a'.repeat(64),
      imageBase64: 'unused-by-stub',
    });

    const parsed = await repo().findById(userId, budgetId, receipt.id);
    expect(parsed!.pst).toBe('C');
    expect(parsed!.mer).toBe('Walmart');
    expect(parsed!.merN).toBe('WALMART');
    expect(parsed!.tot).toBe(1493);
    expect(parsed!.city).toBe('Denver');
    expect(parsed!.country).toBe('US');
    expect(parsed!.lineCount).toBe(3);
    expect(parsed!.fp).toMatch(/^[0-9a-f]{32}$/);
    expect(parsed!.review).toBe(false);
    expect(parsed!.model).toBe('stub-parse');

    const lines = await repo().getLineItems(userId, budgetId, receipt.id);
    expect(lines).toHaveLength(3);
    expect(lines[0].raw).toBe('GV 2% MLK GAL 007874200011');
    expect(lines[0].taxable).toBe(false);
    expect(lines[2].taxable).toBe(true); // printed 'T' code mapped (D12)
    expect(lines[2].prod).toBe('printer paper');
    // D1: the printed product code is captured, persisted, and read back - a
    // 12-digit UPC-A, a 4-digit produce PLU, and a line printing no code.
    expect(lines[0].upc).toBe('007874200011');
    expect(lines[1].upc).toBe('4011');
    expect(lines[2].upc).toBeUndefined();
    // The code never leaks into the display name.
    expect(lines[0].nm).toBe('Great Value 2% Milk');
  });

  test('a second identical parse is fingerprint-flagged for review', async () => {
    const receipt = await createPending({ sha: 'b'.repeat(64) });
    await runReceiptParse({
      receiptId: receipt.id,
      budgetId,
      pgUserId: userId,
      firebaseUid: FIREBASE_UID(userId),
      imagePath: 'unused-by-stub',
      imageSha256: 'b'.repeat(64),
    });
    const parsed = await repo().findById(userId, budgetId, receipt.id);
    expect(parsed!.pst).toBe('C');
    expect(parsed!.review).toBe(true); // duplicate of the previous test's receipt

    const reviewCount = await repo().countNeedsReview(userId, budgetId);
    expect(reviewCount).toBeGreaterThanOrEqual(1);
    const { receipts: reviewList } = await repo().listByBudget(
      userId,
      budgetId,
      { review: true },
    );
    expect(reviewList.some((r) => r.id === receipt.id)).toBe(true);
  });

  test('phashDuplicate flag from the upload pre-check forces review', async () => {
    const receipt = await createPending({ sha: 'c'.repeat(64) });
    await runReceiptParse({
      receiptId: receipt.id,
      budgetId,
      pgUserId: userId,
      firebaseUid: FIREBASE_UID(userId),
      imagePath: 'unused-by-stub',
      imageSha256: 'c'.repeat(64),
      phashDuplicate: true,
    });
    const parsed = await repo().findById(userId, budgetId, receipt.id);
    expect(parsed!.review).toBe(true);
  });
});

describe('user edits', () => {
  // A pure-metadata edit (rename / date / fingerprint, no money or line change)
  // clears review as before - it is not a math change, so the reconciliation
  // guard does not run. This receipt has no line items and a $14.93 total that
  // could never reconcile, proving the carve-out: review still clears.
  test('updateReceiptFields marks corrected, clears review, bumps version', async () => {
    const receipt = await createPending();
    await repo().completeParse(
      userId,
      budgetId,
      receipt.id,
      {
        mer: 'Walmrt', // OCR typo
        merN: 'WALMRT',
        dt: '2026-06-08',
        tot: 1493,
        model: 'test',
        conf: 0.5,
        fp: 'fp-edit-1',
        review: true,
      },
      [],
    );

    const updated = await repo().updateReceiptFields(
      userId,
      budgetId,
      receipt.id,
      { mer: 'Walmart', merN: 'WALMART', fp: 'fp-edit-1-fixed' },
    );
    expect(updated!.mer).toBe('Walmart');
    expect(updated!.corrected).toBe(true);
    expect(updated!.review).toBe(false);
    expect(updated!.ver).toBe(3); // create(1) -> complete(2) -> edit(3)
    expect(updated!.fp).toBe('fp-edit-1-fixed');
  });

  test('updateReceiptFields enforces version conflicts', async () => {
    const receipt = await createPending();
    await expect(
      repo().updateReceiptFields(
        userId,
        budgetId,
        receipt.id,
        { mer: 'X' },
        99,
      ),
    ).rejects.toThrow(/This receipt changed since you opened it/);
  });

  // A money-field edit re-runs the reconciliation guard against the receipt's
  // current line items: editing the totals into a state whose lines no longer
  // sum flags the receipt for review even if it was clear before.
  test('updateReceiptFields flags review when a money edit breaks reconciliation', async () => {
    const receipt = await createPending();
    await repo().completeParse(
      userId,
      budgetId,
      receipt.id,
      {
        mer: 'Walmart',
        merN: 'WALMART',
        dt: '2026-06-08',
        sub: 200,
        tot: 200,
        model: 'test',
        conf: 0.95,
        fp: `fp-money-break-${RUN_ID}`,
        review: false,
      },
      [{ line: 1, raw: 'ONE ITEM', tot: 200 }],
    );

    // Raise the total to $9.99 while the lone line still reads $2.00 -> the
    // receipt no longer sums -> review is (re)raised.
    const updated = await repo().updateReceiptFields(
      userId,
      budgetId,
      receipt.id,
      { tot: 999 },
    );
    expect(updated!.review).toBe(true);
    expect(updated!.corrected).toBe(true);
  });

  // The under-parse can also be resolved by correcting the totals: dropping the
  // subtotal/total to match the read lines reconciles the receipt and clears review.
  test('updateReceiptFields clears review when a money edit reconciles the totals (d585d0c6)', async () => {
    const receipt = await createUnderParse(`fp-money-fix-${RUN_ID}`);

    // Correct the printed totals down to the 3 lines that were actually read
    // ($12.64, no tax) -> lines now sum to the subtotal/total -> review clears.
    const updated = await repo().updateReceiptFields(
      userId,
      budgetId,
      receipt.id,
      { sub: 1264, tax: 0, tot: 1264 },
    );
    expect(updated!.review).toBe(false);
    expect(updated!.corrected).toBe(true);
  });

  test('replaceLineItems swaps lines and refreshes the count (Itemize save)', async () => {
    const receipt = await createPending();
    await repo().insertLineItems(userId, budgetId, receipt.id, [
      { line: 1, raw: 'OLD LINE', tot: 100 },
    ]);

    const updated = await repo().replaceLineItems(
      userId,
      budgetId,
      receipt.id,
      [
        { line: 1, raw: 'NEW A', tot: 200, ded: true, taxable: true },
        { line: 2, raw: 'NEW B', tot: 300 },
      ],
    );
    expect(updated!.lineCount).toBe(2);
    expect(updated!.corrected).toBe(true);

    const lines = await repo().getLineItems(userId, budgetId, receipt.id);
    expect(lines.map((l) => l.raw)).toEqual(['NEW A', 'NEW B']);
    expect(lines[0].ded).toBe(true);
  });

  // A line-items save re-runs the parse path's reconciliation guard on the
  // resulting lines + totals: it clears the review flag only when the receipt
  // actually sums, so a save cannot hide broken math.
  test('replaceLineItems clears review when the edited lines reconcile', async () => {
    const receipt = await createPending();
    await repo().completeParse(
      userId,
      budgetId,
      receipt.id,
      {
        mer: 'Walmart',
        merN: 'WALMART',
        dt: '2026-06-08',
        sub: 200,
        tot: 200,
        model: 'test',
        conf: 0.5,
        fp: `fp-lines-review-${RUN_ID}`,
        review: true,
      },
      [{ line: 1, raw: 'OLD LINE', tot: 100 }],
    );

    // The replacement line sums to the subtotal/total -> reconciles -> clears.
    const updated = await repo().replaceLineItems(
      userId,
      budgetId,
      receipt.id,
      [{ line: 1, raw: 'NEW LINE', tot: 200 }],
    );
    expect(updated!.review).toBe(false);
    expect(updated!.corrected).toBe(true);
  });

  // The under-parse guard (d585d0c6): the parser read only 3 lines summing
  // $12.64 against a printed $157.83 subtotal ($158.91 total). A user edit that
  // re-saves line items still not summing to the subtotal must KEEP the review
  // flag - the edit path must not blindly clear it the way it used to.
  test('replaceLineItems keeps review when the edited lines do not sum to the subtotal (d585d0c6)', async () => {
    const receipt = await createUnderParse(`fp-underparse-lines-${RUN_ID}`);

    // The user renames the 3 read lines but they still sum to $12.64, far short
    // of the $157.83 subtotal -> cannot reconcile -> stays flagged for review.
    const updated = await repo().replaceLineItems(
      userId,
      budgetId,
      receipt.id,
      [
        { line: 1, raw: 'GREAT VALUE WATER', tot: 400 },
        { line: 2, raw: 'KLEENEX', tot: 400 },
        { line: 3, raw: 'BANANAS', tot: 464 },
      ],
    );
    expect(updated!.review).toBe(true);
    expect(updated!.corrected).toBe(true);
  });

  test('replaceLineItems clears review once the edited lines reconcile to the subtotal (d585d0c6)', async () => {
    const receipt = await createUnderParse(`fp-underparse-fixed-${RUN_ID}`);

    // The user enters the full basket, so the lines now sum to the $157.83
    // subtotal (and subtotal + $1.08 tax = the $158.91 total) -> review clears.
    const updated = await repo().replaceLineItems(
      userId,
      budgetId,
      receipt.id,
      [
        { line: 1, raw: 'GV WATER', tot: 5000 },
        { line: 2, raw: 'KLX ML 4X', tot: 5000 },
        { line: 3, raw: 'BANANAS', tot: 5783 },
      ],
    );
    expect(updated!.review).toBe(false);
    expect(updated!.corrected).toBe(true);
  });

  // D1: the line-items editor REPLACES every line, so a save that did not carry
  // the printed product code would erase, on the first name correction, exactly
  // the identity the scan captured. The code round-trips; a line saved without
  // one simply has none.
  test('replaceLineItems round-trips the printed product code', async () => {
    const receipt = await createUnderParse(`fp-underparse-upc-${RUN_ID}`);

    await repo().replaceLineItems(userId, budgetId, receipt.id, [
      {
        line: 1,
        raw: 'SBR 8OZ PN 040822346130',
        upc: '040822346130',
        tot: 400,
      },
      { line: 2, raw: 'BANANAS 4011', upc: '4011', tot: 400 },
      { line: 3, raw: 'DELI COUNTER', tot: 464 },
    ]);

    const saved = await repo().getLineItems(userId, budgetId, receipt.id);
    expect(saved.map((l) => l.upc)).toEqual([
      '040822346130',
      '4011',
      undefined,
    ]);

    // A later name-only correction that carries the codes back keeps them.
    await repo().replaceLineItems(userId, budgetId, receipt.id, [
      {
        line: 1,
        raw: 'SBR 8OZ PN 040822346130',
        upc: '040822346130',
        nm: 'Sabra Roasted Pine Nut Hummus',
        tot: 400,
      },
      { line: 2, raw: 'BANANAS 4011', upc: '4011', tot: 400 },
      { line: 3, raw: 'DELI COUNTER', tot: 464 },
    ]);
    const corrected = await repo().getLineItems(userId, budgetId, receipt.id);
    expect(corrected[0].upc).toBe('040822346130');
    expect(corrected[0].nm).toBe('Sabra Roasted Pine Nut Hummus');
  });

  test('markReviewed clears the flag WITHOUT marking corrected; idempotent', async () => {
    const receipt = await createPending();
    await repo().completeParse(
      userId,
      budgetId,
      receipt.id,
      {
        mer: 'Walmart',
        merN: 'WALMART',
        dt: '2026-06-08',
        tot: 100,
        model: 'test',
        conf: 0.5,
        fp: `fp-reviewed-${RUN_ID}`,
        review: true,
      },
      [],
    );

    const reviewed = await repo().markReviewed(userId, budgetId, receipt.id);
    expect(reviewed!.review).toBe(false);
    // The parse was RIGHT - a mere "looks good" must not exclude the receipt
    // from community contribution the way a correction does.
    expect(reviewed!.corrected).toBe(false);
    expect(reviewed!.ver).toBe(3); // create(1) -> complete(2) -> reviewed(3)

    // Second call: nothing to clear; returns the row unchanged (no bump).
    const again = await repo().markReviewed(userId, budgetId, receipt.id);
    expect(again!.review).toBe(false);
    expect(again!.ver).toBe(3);
  });

  test('markReviewed denies read-only members (RLS)', async () => {
    const receipt = await createPending();
    await repo().completeParse(
      userId,
      budgetId,
      receipt.id,
      {
        mer: 'Walmart',
        merN: 'WALMART',
        dt: '2026-06-08',
        tot: 100,
        model: 'test',
        conf: 0.5,
        fp: `fp-reviewed-rls-${RUN_ID}`,
        review: true,
      },
      [],
    );
    const readerId = randomUUID();
    await sql`
      INSERT INTO users (id, firebase_uid, email)
      VALUES (${readerId}, ${FIREBASE_UID(readerId)}, ${`receipt-reader-${RUN_ID}@example.com`})
    `;
    await sql`
      INSERT INTO budget_access (budget_id, shared_with_user_id, shared_with_email, permission, accepted_at)
      VALUES (${budgetId}, ${readerId}, ${`receipt-reader-${RUN_ID}@example.com`}, 'view', NOW())
    `;
    try {
      const denied = await createReceiptRepository({
        firebaseUid: FIREBASE_UID(readerId),
      }).markReviewed(readerId, budgetId, receipt.id);
      // The UPDATE is blocked; the read-only fallback still sees the row, so
      // the flag must be untouched.
      expect(denied!.review).toBe(true);
      const row = await repo().findById(userId, budgetId, receipt.id);
      expect(row!.review).toBe(true);
    } finally {
      await sql`DELETE FROM users WHERE id = ${readerId}`;
    }
  });
});

describe('long receipts (multi-segment)', () => {
  test('segment count persists; delete returns every segment path', async () => {
    const receipt = await repo().create(userId, budgetId, {
      pst: 'C',
      mer: 'CostMart',
      merN: 'COSTMART',
      dt: '2026-06-10',
      tot: 18750,
      fp: `fp-long-${RUN_ID}`,
      img: `receipts/${budgetId}/long.jpg`,
      thumb: `receipts/${budgetId}/long_thumb.jpg`,
      createdBy: userId,
      segmentCount: 3,
    });
    expect(receipt!.segs).toBe(3);

    const result = await repo().delete(userId, budgetId, receipt!.id);
    // Paths derive from the receipt's own (budget, id), not the stored
    // image_path (Fix D); the segment count drives the _seg{n} variants.
    expect(result!.imagePaths.sort()).toEqual(
      [
        `receipts/${budgetId}/${receipt!.id}.jpg`,
        `receipts/${budgetId}/${receipt!.id}_seg2.jpg`,
        `receipts/${budgetId}/${receipt!.id}_seg3.jpg`,
        `receipts/${budgetId}/${receipt!.id}_thumb.jpg`,
      ].sort(),
    );
  });

  test('budget-wide image path collection includes segments', async () => {
    const receipt = await repo().create(userId, budgetId, {
      pst: 'C',
      mer: 'CostMart',
      merN: 'COSTMART',
      dt: '2026-06-11',
      tot: 9999,
      fp: `fp-long2-${RUN_ID}`,
      img: `receipts/${budgetId}/long2.jpg`,
      thumb: `receipts/${budgetId}/long2_thumb.jpg`,
      createdBy: userId,
      segmentCount: 2,
    });
    const paths = await repo().listImagePaths(userId, budgetId);
    // Derived from the receipt's own ids (Fix D), not the stored image_path.
    expect(paths).toContain(`receipts/${budgetId}/${receipt!.id}.jpg`);
    expect(paths).toContain(`receipts/${budgetId}/${receipt!.id}_seg2.jpg`);
    expect(paths).toContain(`receipts/${budgetId}/${receipt!.id}_thumb.jpg`);
    await sql`DELETE FROM receipts WHERE id = ${receipt!.id}`;
  });
});

describe('durable scan ledger (migration 077)', () => {
  let ledgerUserId: string;
  const repoFor = () =>
    createReceiptRepository({ firebaseUid: FIREBASE_UID(ledgerUserId) });

  beforeAll(async () => {
    ledgerUserId = randomUUID();
    await sql`
      INSERT INTO users (id, firebase_uid, email)
      VALUES (${ledgerUserId}, ${FIREBASE_UID(ledgerUserId)}, ${`receipt-ledger-${RUN_ID}@example.com`})
    `;
    await sql`
      INSERT INTO budget_access (budget_id, shared_with_user_id, shared_with_email, permission, accepted_at)
      VALUES (${budgetId}, ${ledgerUserId}, ${`receipt-ledger-${RUN_ID}@example.com`}, 'edit', NOW())
    `;
  });
  afterAll(async () => {
    await sql`DELETE FROM receipts WHERE created_by_user_id = ${ledgerUserId}`;
    await sql`DELETE FROM users WHERE id = ${ledgerUserId}`;
  });

  test('deleting a receipt does NOT refund the allowance', async () => {
    const guard = { scanLimit: 2, attemptLimit: 4, grantAt: null };
    const first = await repoFor().create(
      ledgerUserId,
      budgetId,
      { pst: 'P', createdBy: ledgerUserId },
      guard,
    );
    const second = await repoFor().create(
      ledgerUserId,
      budgetId,
      { pst: 'P', createdBy: ledgerUserId },
      guard,
    );
    expect(first).not.toBeNull();
    expect(second).not.toBeNull();
    expect(await repoFor().countQuotaUsage(ledgerUserId, null)).toBe(2);

    // Delete one: the receipt row goes, the ledger row survives
    const deleted = await repoFor().delete(ledgerUserId, budgetId, first!.id);
    expect(deleted).not.toBeNull();
    expect(await repoFor().countQuotaUsage(ledgerUserId, null)).toBe(2);

    // The atomic INSERT guard counts the ledger too: still refused
    const third = await repoFor().create(
      ledgerUserId,
      budgetId,
      { pst: 'P', createdBy: ledgerUserId },
      guard,
    );
    expect(third).toBeNull();
  });

  test('failed parses still release; restored receipts (no scanner) never count', async () => {
    // The surviving receipt from above fails: 2 -> 1
    const [live] = await sql<Array<{ id: string }>>`
      SELECT id FROM receipts WHERE created_by_user_id = ${ledgerUserId}
    `;
    await repoFor().failParse(ledgerUserId, budgetId, live.id, 'boom');
    expect(await repoFor().countQuotaUsage(ledgerUserId, null)).toBe(1);

    // Backup-restore path: created without createdBy -> no ledger row
    const restored = await repoFor().create(ledgerUserId, budgetId, {
      pst: 'C',
      mer: 'Restored Mart',
      merN: 'RESTORED MART',
      dt: '2026-06-01',
      tot: 500,
      fp: `fp-restored-${RUN_ID}`,
    });
    expect(restored).not.toBeNull();
    expect(await repoFor().countQuotaUsage(ledgerUserId, null)).toBe(1);
    await sql`DELETE FROM receipts WHERE id = ${restored!.id}`;
  });
});

describe('Receipt scan-cost gate (shared unified AI budget)', () => {
  let gateUserId: string;

  beforeAll(async () => {
    gateUserId = randomUUID();
    await sql`
      INSERT INTO users (id, firebase_uid, email)
      VALUES (${gateUserId}, ${FIREBASE_UID(gateUserId)}, ${`receipt-gate-${RUN_ID}@example.com`})
    `;
  });
  afterAll(async () => {
    await sql`DELETE FROM users WHERE id = ${gateUserId}`;
  });

  test('all metered AI draws the unified $5 budget; scanning stops when it cannot afford one more scan', async () => {
    const { receiptScanCostGate } = await import('../src/routes/receipts');
    const { createAIUsageRepository } = await import(
      '../src/repositories/ai-usage.repository'
    );
    const usageRepo = createAIUsageRepository();

    // No usage yet: gate passes (full $5 available).
    expect(await receiptScanCostGate(gateUserId)).toBeNull();

    // General AI spend now DOES count toward the same budget, but $2.00 is well
    // under the $5.00 cap, so scanning stays open.
    await usageRepo.recordUsage({
      userId: gateUserId,
      endpoint: 'budget-create',
      model: 'gemini-3.5-flash',
      promptTokens: 1000,
      completionTokens: 500,
      totalTokens: 1500,
      responseTimeMs: 1000,
      promptCostCents: 100,
      completionCostCents: 100,
      totalCostCents: 200,
    });
    expect(await receiptScanCostGate(gateUserId)).toBeNull();

    // Receipt-scan spend draws the SAME budget. $2.00 + $2.50 = $4.50 used,
    // 50c remaining, still enough for one more scan.
    await usageRepo.recordUsage({
      userId: gateUserId,
      endpoint: 'receipt-parse',
      model: 'gemini-3.5-flash',
      promptTokens: 1000,
      completionTokens: 500,
      totalTokens: 1500,
      responseTimeMs: 1000,
      promptCostCents: 125,
      completionCostCents: 125,
      totalCostCents: 250,
    });
    expect(await receiptScanCostGate(gateUserId)).toBeNull();

    // More spend reaches the $5.00 cap, leaving under one scan's headroom.
    await usageRepo.recordUsage({
      userId: gateUserId,
      endpoint: 'receipt-parse',
      model: 'gemini-3.5-flash',
      promptTokens: 1000,
      completionTokens: 500,
      totalTokens: 1500,
      responseTimeMs: 1000,
      promptCostCents: 25,
      completionCostCents: 25,
      totalCostCents: 50,
    });
    // 200 + 250 + 50 = 500c used vs the 500c cap: 0c remaining, refused.
    // The refusal speaks credits, never dollars (v2 pricing D7).
    const refusal = await receiptScanCostGate(gateUserId);
    expect(refusal).toContain('Out of AI credits');
    expect(refusal).not.toContain('$');
  });
});
