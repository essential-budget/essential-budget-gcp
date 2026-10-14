/**
 * Unit coverage for the v2 lifetime quota SQL (D1/D3): the atomic dual-cap
 * guard embedded in `ReceiptRepository.create`, the scan vs attempt ledger
 * counters, and the grant-epoch read. BEHAVIOR against a real DB (including
 * the advisory-lock race) is proven in integration-tests/receipt-capture.test.ts
 * and receipt-quota-concurrency.test.ts; this drives the methods over a
 * capturing `sql` stub so the guard's lines are exercised by the unit suite
 * that collects coverage from (the integration suite is not run under coverage),
 * while pinning the query semantics: scans count ('P','C'), attempts count
 * ('P','C','F'), and the grant epoch filters both.
 */

import { describe, it, expect, beforeEach } from 'bun:test';
import type postgres from 'postgres';

// Standalone-run env BEFORE the dynamic imports below (static imports hoist
// above statements): db/config throws at import without a DATABASE_URL.
process.env.DATABASE_URL ||= 'postgresql://localhost:5432/unused';
process.env.FIREBASE_PROJECT_ID ||= 'test-project';

const { createReceiptRepository } = await import('../receipt.repository');
const { createUserRepository } = await import('../user.repository');

const PG_USER = '11111111-1111-4111-8111-111111111111';
const BUDGET = '22222222-2222-4222-8222-222222222222';

/** Every template call's joined text, so nested guard fragments are visible. */
let captured: string[] = [];

function stubSql(rows: (query: string) => unknown[]): postgres.TransactionSql {
  return ((strings: TemplateStringsArray) => {
    const q = strings.join(' ');
    captured.push(q);
    return Promise.resolve(rows(q));
  }) as unknown as postgres.TransactionSql;
}

const countRows = (query: string) =>
  /COUNT\(\*\) as count/.test(query) ? [{ count: '7' }] : [];

function receiptRepo(rows: (query: string) => unknown[] = () => []) {
  // No firebaseUid -> no SSE publish; transactionClient makes
  // executeInTransaction (the advisory-lock path) run inline over the stub.
  return createReceiptRepository({ transactionClient: stubSql(rows) });
}

beforeEach(() => {
  captured = [];
});

describe('create() dual-cap atomic guard (v2 pricing D1/D3)', () => {
  it('embeds BOTH lifetime caps, each filtered to the grant epoch', async () => {
    const result = await receiptRepo().create(
      PG_USER,
      BUDGET,
      { pst: 'P', createdBy: PG_USER },
      {
        scanLimit: 10,
        attemptLimit: 20,
        grantAt: new Date('2026-08-08T00:00:00Z'),
      },
    );
    // The stubbed INSERT matches no row (a cap refused it) -> null.
    expect(result).toBeNull();

    const guard = captured.find(
      (q) => q.includes("IN ('P', 'C')") && q.includes("IN ('P', 'C', 'F')"),
    );
    // One fragment carries both subqueries: scans ('P','C') and attempts
    // (+'F'), so the INSERT enforces them in a single atomic statement.
    expect(guard).toBeDefined();
    expect(guard).toContain('receipt_scan_usage');
    // Both counts are filtered to the grant epoch (D2: pre-grant history is
    // free of charge).
    const epochFilters = captured.filter((q) =>
      q.includes('q.created_at >='),
    ).length;
    expect(epochFilters).toBe(2);
    // The quota path serializes through the per-user advisory lock.
    expect(captured.some((q) => q.includes('pg_advisory_xact_lock'))).toBe(
      true,
    );
  });

  it('a null grant epoch counts every ledger row (conservative fallback)', async () => {
    await receiptRepo().create(
      PG_USER,
      BUDGET,
      { pst: 'P', createdBy: PG_USER },
      { scanLimit: 10, attemptLimit: 20, grantAt: null },
    );
    expect(captured.some((q) => q.includes('receipt_scan_usage'))).toBe(true);
    expect(captured.some((q) => q.includes('q.created_at >='))).toBe(false);
  });

  it('no quota guard (premium / held): the INSERT carries no ledger subquery and no lock', async () => {
    await receiptRepo().create(PG_USER, BUDGET, {
      pst: 'P',
      createdBy: PG_USER,
    });
    expect(captured.some((q) => q.includes('receipt_scan_usage'))).toBe(false);
    expect(captured.some((q) => q.includes('pg_advisory_xact_lock'))).toBe(
      false,
    );
  });
});

// ---------------------------------------------------------------------------
// Parse re-entering transitions (keep H->P, retry F->P): the ledger sync
// trigger flips those rows to 'P', so each guarded method must embed the SAME
// dual-cap condition and take the per-scanner advisory lock - an unguarded
// transition is the cap-bypass hole (held stockpiles / failed retries turned
// into scans past the lifetime grant).
// ---------------------------------------------------------------------------
const RECEIPT = '33333333-3333-4333-8333-333333333333';
const BATCH = '44444444-4444-4444-8444-444444444444';

const SCANNER_GUARD = {
  scanLimit: 10,
  attemptLimit: 20,
  grantAt: new Date('2026-08-08T00:00:00Z'),
  scannerPgUserId: PG_USER,
};

const dualCapFragment = () =>
  captured.find(
    (q) => q.includes("IN ('P', 'C')") && q.includes("IN ('P', 'C', 'F')"),
  );

/** Minimal ReceiptRow the transform can digest (unconditional fields only). */
const fakeRow = (id: string) => ({
  id,
  budget_id: BUDGET,
  parse_status: 'P',
  currency: 'USD',
  line_item_count: 0,
  user_corrected: false,
  needs_review: false,
  dismissed_reconciliation_hashes: [],
  image_segment_count: 1,
  capture_method: 'camera',
  is_pdf: false,
  created_by_user_id: PG_USER,
  created_at: new Date('2026-08-08T00:00:00Z'),
  updated_at: new Date('2026-08-08T00:00:00Z'),
  version: 2,
  schedule_id: null,
  position: null,
  history_id: null,
  attach_mode: null,
  matched_transaction_hash: null,
  parse_error: null,
  merchant_raw: null,
  merchant_normalized: null,
  store_address_raw: null,
  store_city: null,
  store_state: null,
  store_postal: null,
  store_country: null,
  receipt_date: null,
  subtotal_amount: null,
  tax_amount: null,
  tip_amount: null,
  total_amount: null,
  image_path: null,
  thumbnail_path: null,
  image_phash: null,
  image_sha256: null,
  parse_model: null,
  parse_confidence: null,
  fingerprint: null,
  upload_batch_id: BATCH,
  duplicate_of_receipt_id: null,
  adjusts_receipt_id: null,
  paid_from_account_id: null,
  contribution_exempt: false,
});

describe('keep/retry transitions carry the dual-cap guard (D1/D3)', () => {
  it('keepHeldReceipt: guarded H->P embeds both caps, pins the scanner, locks', async () => {
    const result = await receiptRepo().keepHeldReceipt(
      PG_USER,
      BUDGET,
      RECEIPT,
      SCANNER_GUARD,
    );
    expect(result).toBeNull(); // stub matches no row (cap refused)
    expect(dualCapFragment()).toBeDefined();
    const update = captured.find((q) => q.includes('UPDATE receipts'));
    expect(update).toContain("r.parse_status = 'H'");
    // The flip only matches a row actually owned by the guarded scanner
    // (the pin travels as its own nested fragment).
    expect(captured.some((q) => q.includes('r.created_by_user_id ='))).toBe(
      true,
    );
    expect(captured.some((q) => q.includes('pg_advisory_xact_lock'))).toBe(
      true,
    );
  });

  it('keepHeldReceipt without a guard (premium scanner) stays unguarded', async () => {
    await receiptRepo().keepHeldReceipt(PG_USER, BUDGET, RECEIPT);
    expect(captured.some((q) => q.includes('receipt_scan_usage'))).toBe(false);
    expect(captured.some((q) => q.includes('pg_advisory_xact_lock'))).toBe(
      false,
    );
  });

  it('resetForRetry: guarded F->P embeds both caps, pins the scanner, locks', async () => {
    const result = await receiptRepo().resetForRetry(
      PG_USER,
      BUDGET,
      RECEIPT,
      SCANNER_GUARD,
    );
    expect(result).toBeNull();
    expect(dualCapFragment()).toBeDefined();
    const update = captured.find((q) => q.includes('UPDATE receipts'));
    expect(update).toContain("r.parse_status = 'F'");
    expect(captured.some((q) => q.includes('r.created_by_user_id ='))).toBe(
      true,
    );
    expect(captured.some((q) => q.includes('pg_advisory_xact_lock'))).toBe(
      true,
    );
  });

  it('resetForRetry without a guard stays unguarded (no ledger subquery, no lock)', async () => {
    await receiptRepo().resetForRetry(PG_USER, BUDGET, RECEIPT);
    expect(captured.some((q) => q.includes('receipt_scan_usage'))).toBe(false);
    expect(captured.some((q) => q.includes('pg_advisory_xact_lock'))).toBe(
      false,
    );
  });

  it('resetBatchFailedForRetry: a free scanner row flips via a guarded per-row UPDATE under the lock', async () => {
    const repo = receiptRepo((q) =>
      q.includes('SELECT r.id, r.created_by_user_id')
        ? [{ id: RECEIPT, created_by_user_id: PG_USER }]
        : [],
    );
    const result = await repo.resetBatchFailedForRetry(PG_USER, BUDGET, BATCH, [
      { scannerPgUserId: PG_USER, quota: SCANNER_GUARD },
    ]);
    expect(result).toEqual([]); // the guarded flip matched nothing (cap refused)
    expect(captured.some((q) => q.includes('pg_advisory_xact_lock'))).toBe(
      true,
    );
    expect(dualCapFragment()).toBeDefined();
    expect(captured.some((q) => q.includes('UPDATE receipts'))).toBe(true);
  });

  it('resetBatchFailedForRetry: an unresolved scanner (raced in) is skipped, never flipped unguarded', async () => {
    const OTHER = '55555555-5555-4555-8555-555555555555';
    const repo = receiptRepo((q) =>
      q.includes('SELECT r.id, r.created_by_user_id')
        ? [{ id: RECEIPT, created_by_user_id: OTHER }]
        : [],
    );
    const result = await repo.resetBatchFailedForRetry(PG_USER, BUDGET, BATCH, [
      { scannerPgUserId: PG_USER, quota: SCANNER_GUARD },
    ]);
    expect(result).toEqual([]);
    // The unknown creator's row must NOT be updated at all.
    expect(captured.some((q) => q.includes('UPDATE receipts'))).toBe(false);
  });

  it('resetBatchFailedForRetry: a premium scanner entry (quota null) flips without ledger guard or lock', async () => {
    const repo = receiptRepo((q) => {
      if (q.includes('SELECT r.id, r.created_by_user_id')) {
        return [{ id: RECEIPT, created_by_user_id: PG_USER }];
      }
      return q.includes('UPDATE receipts') ? [fakeRow(RECEIPT)] : [];
    });
    const result = await repo.resetBatchFailedForRetry(PG_USER, BUDGET, BATCH, [
      { scannerPgUserId: PG_USER, quota: null },
    ]);
    // The flip landed and transformed (proves the per-row path returns rows).
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe(RECEIPT);
    expect(result[0].pst).toBe('P');
    expect(captured.some((q) => q.includes('receipt_scan_usage'))).toBe(false);
    expect(captured.some((q) => q.includes('pg_advisory_xact_lock'))).toBe(
      false,
    );
  });

  it('resetBatchFailedForRetry without scannerGuards keeps the legacy one-statement flip', async () => {
    const repo = receiptRepo((q) =>
      q.includes('UPDATE receipts') ? [fakeRow(RECEIPT)] : [],
    );
    const result = await repo.resetBatchFailedForRetry(PG_USER, BUDGET, BATCH);
    expect(result).toHaveLength(1);
    // One multi-row UPDATE: no per-row id SELECT, no lock, no ledger guard.
    expect(
      captured.some((q) => q.includes('SELECT r.id, r.created_by_user_id')),
    ).toBe(false);
    expect(captured.some((q) => q.includes('pg_advisory_xact_lock'))).toBe(
      false,
    );
    expect(captured.some((q) => q.includes('receipt_scan_usage'))).toBe(false);
  });

  it('listBatchFailedScanners lists distinct non-null creators of failed rows (RLS-scoped)', async () => {
    const repo = receiptRepo((q) =>
      q.includes('SELECT DISTINCT r.created_by_user_id')
        ? [{ created_by_user_id: PG_USER }]
        : [],
    );
    const scanners = await repo.listBatchFailedScanners(PG_USER, BUDGET, BATCH);
    expect(scanners).toEqual([PG_USER]);
    const q = captured.find((s) =>
      s.includes('SELECT DISTINCT r.created_by_user_id'),
    );
    expect(q).toContain("r.parse_status = 'F'");
    expect(q).toContain('r.created_by_user_id IS NOT NULL');
    expect(q).toContain('budget_access');
  });
});

describe('ledger counters (scan vs attempt, D3)', () => {
  it('countQuotaUsage counts scans only: (P,C), never F', async () => {
    const repo = receiptRepo(countRows);
    const used = await repo.countQuotaUsage(
      PG_USER,
      new Date('2026-08-08T00:00:00Z'),
    );
    expect(used).toBe(7);
    const q = captured.find((s) => s.includes('COUNT(*) as count'));
    expect(q).toContain("IN ('P', 'C')");
    expect(q).not.toContain("'F'");
    expect(captured.some((s) => s.includes('q.created_at >='))).toBe(true);
  });

  it('countAttemptUsage includes failed parses: (P,C,F)', async () => {
    const repo = receiptRepo(countRows);
    const used = await repo.countAttemptUsage(PG_USER, null);
    expect(used).toBe(7);
    const q = captured.find((s) => s.includes('COUNT(*) as count'));
    expect(q).toContain("IN ('P', 'C', 'F')");
    // No epoch -> no created_at filter.
    expect(captured.some((s) => s.includes('q.created_at >='))).toBe(false);
  });
});

describe('UserRepository.getFreeScanGrantAt (grant epoch read)', () => {
  it('returns the stored epoch', async () => {
    const grantAt = new Date('2026-08-08T09:00:00Z');
    const repo = createUserRepository({
      transactionClient: stubSql((q) =>
        /free_scan_grant_at/.test(q) ? [{ free_scan_grant_at: grantAt }] : [],
      ),
    });
    expect(await repo.getFreeScanGrantAt(PG_USER)).toEqual(grantAt);
  });

  it('returns null for a missing user row', async () => {
    const repo = createUserRepository({ transactionClient: stubSql(() => []) });
    expect(await repo.getFreeScanGrantAt(PG_USER)).toBeNull();
  });
});
