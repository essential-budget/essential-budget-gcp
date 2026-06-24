/**
 * Refund auto-detection integration tests (Plan 5 Phase 2, R7), real DB.
 *
 * Exercises the service that wraps the pure matcher: loadRefundDetectReceipts
 * (SQL flag derivation), detectRefundProposalForReceipt (per-receipt
 * suggestion), and buildTaxReport's "N possible refunds not accounted for"
 * surface. R5 invariant: detection only PROPOSES; linking stays the user's
 * setReceiptAdjustsTarget call, after which the surface goes quiet.
 */

import { describe, test, expect, beforeAll, afterAll } from 'bun:test';
import { sql } from '../src/db/config';
import { randomUUID } from 'crypto';
import { createReceiptRepository } from '../src/repositories/receipt.repository';
import {
  loadRefundDetectReceipts,
  detectRefundProposalForReceipt,
} from '../src/services/receipt-refund-detect.service';
import {
  buildTaxReport,
  taxReportToCsv,
  taxReportToPdf,
} from '../src/services/receipt-tax-report.service';

const RUN_ID = randomUUID().slice(0, 8);
const FIREBASE_UID = (id: string) => `firebase_${id}`;

let userId: string;
let budgetId: string;
const repo = () =>
  createReceiptRepository({ firebaseUid: FIREBASE_UID(userId) });

// Ids of the fixtures.
let p1 = ''; // deductible purchase, "Detect Co"
let r1 = ''; // all-credit refund, "Detect Co" -> proposes p1 (deductible)
let lookalike = ''; // plain smaller later purchase, "Detect Co" -> no proposal
let p2 = ''; // NON-deductible purchase, "Plain Co"
let r2 = ''; // all-credit refund, "Plain Co" -> proposes p2 (not deductible)

beforeAll(async () => {
  userId = randomUUID();
  await sql`
    INSERT INTO users (id, firebase_uid, email)
    VALUES (${userId}, ${FIREBASE_UID(userId)}, ${`receipt-refund-${RUN_ID}@example.com`})
  `;
  budgetId = randomUUID();
  await sql`INSERT INTO budgets (id, name, currency) VALUES (${budgetId}, 'Refund Detect', 'USD')`;
  await sql`
    INSERT INTO budget_access (budget_id, shared_with_user_id, shared_with_email, permission, accepted_at)
    VALUES (${budgetId}, ${userId}, ${`receipt-refund-${RUN_ID}@example.com`}, 'owner', NOW())
  `;

  // A purchase with a deductible line; merchant_normalized must be set since
  // the matcher keys on it.
  const purchase = async (
    mer: string,
    merN: string,
    dt: string,
    cents: number,
    deductibleLine: boolean,
    tag: string,
  ): Promise<string> => {
    const r = await repo().create(userId, budgetId, {
      pst: 'C',
      mer,
      merN,
      dt,
      sub: cents,
      tot: cents,
      fp: `fp-${tag}-${RUN_ID}`,
      createdBy: userId,
    });
    await repo().insertLineItems(userId, budgetId, r!.id, [
      { line: 1, raw: tag, nm: tag, tot: cents, ded: deductibleLine },
    ]);
    return r!.id;
  };

  // An all-credit (every line is_discount) refund: refund-shaped without a
  // negative total, which is how a store return / credit slip parses.
  const creditRefund = async (
    mer: string,
    merN: string,
    dt: string,
    cents: number,
    tag: string,
  ): Promise<string> => {
    const r = await repo().create(userId, budgetId, {
      pst: 'C',
      mer,
      merN,
      dt,
      tot: cents,
      fp: `fp-${tag}-${RUN_ID}`,
      createdBy: userId,
    });
    await repo().insertLineItems(userId, budgetId, r!.id, [
      { line: 1, raw: tag, nm: tag, tot: cents, disc: true },
    ]);
    return r!.id;
  };

  p1 = await purchase(
    'Detect Co',
    'DETECT CO',
    '2026-02-01',
    10000,
    true,
    'p1',
  );
  r1 = await creditRefund('Detect Co', 'DETECT CO', '2026-03-01', 3000, 'r1');
  lookalike = await purchase(
    'Detect Co',
    'DETECT CO',
    '2026-04-01',
    2000,
    false,
    'look',
  );
  p2 = await purchase('Plain Co', 'PLAIN CO', '2026-02-01', 8000, false, 'p2');
  r2 = await creditRefund('Plain Co', 'PLAIN CO', '2026-03-01', 2000, 'r2');
});

afterAll(async () => {
  await sql`DELETE FROM budgets WHERE id = ${budgetId}`;
  await sql`DELETE FROM users WHERE id = ${userId}`;
});

describe('loadRefundDetectReceipts', () => {
  test('derives refundShaped + hasDeductibleLines from line flags', async () => {
    const rows = await loadRefundDetectReceipts(userId, budgetId);
    const byId = new Map(rows.map((row) => [row.id, row]));

    // All-credit receipts are refund-shaped; plain purchases are not.
    expect(byId.get(r1)?.refundShaped).toBe(true);
    expect(byId.get(r2)?.refundShaped).toBe(true);
    expect(byId.get(p1)?.refundShaped).toBe(false);
    expect(byId.get(lookalike)?.refundShaped).toBe(false);

    // Deductible flag rides the line's is_tax_deductible.
    expect(byId.get(p1)?.hasDeductibleLines).toBe(true);
    expect(byId.get(p2)?.hasDeductibleLines).toBe(false);
    // The raw merchant is carried for the prompt; the match key is normalized.
    expect(byId.get(p1)?.merchantRaw).toBe('Detect Co');
  });
});

describe('detectRefundProposalForReceipt', () => {
  test('proposes the deductible original for an all-credit refund', async () => {
    const suggestion = await detectRefundProposalForReceipt(
      userId,
      budgetId,
      r1,
    );
    expect(suggestion).toEqual({
      originalId: p1,
      merchant: 'Detect Co',
      date: '2026-02-01',
      totalCents: 10000,
    });
  });

  test('offers a match even when the original is not deductible (per-receipt offers all)', async () => {
    const suggestion = await detectRefundProposalForReceipt(
      userId,
      budgetId,
      r2,
    );
    expect(suggestion?.originalId).toBe(p2);
  });

  test('returns null for a plain purchase (not refund-shaped) and for an original', async () => {
    expect(
      await detectRefundProposalForReceipt(userId, budgetId, lookalike),
    ).toBeNull();
    expect(
      await detectRefundProposalForReceipt(userId, budgetId, p1),
    ).toBeNull();
  });
});

describe('tax report "N possible refunds not accounted for" surface', () => {
  test('counts only in-year unlinked refunds whose original is deductible', async () => {
    const report = await buildTaxReport(userId, budgetId, 2026);
    // r1 (Detect Co, deductible original) counts; r2 (Plain Co, original not
    // deductible) does not - it would not change the report.
    expect(report.unlinkedRefundCount).toBe(1);
    expect(report.unlinkedRefunds).toHaveLength(1);
    expect(report.unlinkedRefunds[0]).toMatchObject({
      refundId: r1,
      originalId: p1,
      merchant: 'Detect Co',
      originalMerchant: 'Detect Co',
      refundDate: '2026-03-01',
      originalDate: '2026-02-01',
    });

    // The surface must reach the accountant-facing exports, not just JSON.
    const csv = taxReportToCsv(report);
    expect(csv).toContain('1 possible refund not accounted for');
    // The refund + its proposed original are both named in the CSV rows.
    const surfaceLine = csv
      .split('\n')
      .find((l) => l.includes('2026-03-01') && l.includes('Detect Co'));
    expect(surfaceLine).toBeDefined();

    // The PDF's new unlinked-refund branch builds without throwing (smoke,
    // matching the existing PDF test's standard - pdf-lib output is binary).
    const pdf = await taxReportToPdf(report, { includeImages: false });
    expect(String.fromCharCode(...pdf.slice(0, 5))).toBe('%PDF-');
  });

  test('linking the refund (R5: user confirms) clears it from the surface', async () => {
    await repo().setReceiptAdjustsTarget(userId, budgetId, r1, p1);
    try {
      const report = await buildTaxReport(userId, budgetId, 2026);
      expect(report.unlinkedRefundCount).toBe(0);
      // And the per-receipt suggestion goes quiet for a now-linked refund.
      expect(
        await detectRefundProposalForReceipt(userId, budgetId, r1),
      ).toBeNull();
    } finally {
      // Restore for any re-run isolation within the suite.
      await repo().setReceiptAdjustsTarget(userId, budgetId, r1, null);
    }
  });
});
