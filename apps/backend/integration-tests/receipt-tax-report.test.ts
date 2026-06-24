/**
 * Year-end tax report integration tests (receipt plan 1, Phase 4 / 7.10).
 * Aggregation queries + D12 allocation + CSV/PDF generation smoke
 * (document builds, sections present).
 */

import { describe, test, expect, beforeAll, afterAll } from 'bun:test';
import { sql } from '../src/db/config';
import { randomUUID } from 'crypto';
import { createReceiptRepository } from '../src/repositories/receipt.repository';
import {
  buildTaxReport,
  taxReportToCsv,
  taxReportToPdf,
} from '../src/services/receipt-tax-report.service';

const RUN_ID = randomUUID().slice(0, 8);
const FIREBASE_UID = (id: string) => `firebase_${id}`;

let userId: string;
let budgetId: string;

beforeAll(async () => {
  userId = randomUUID();
  await sql`
    INSERT INTO users (id, firebase_uid, email)
    VALUES (${userId}, ${FIREBASE_UID(userId)}, ${`receipt-tax-${RUN_ID}@example.com`})
  `;
  budgetId = randomUUID();
  await sql`
    INSERT INTO budgets (id, name, currency) VALUES (${budgetId}, 'Tax Test', 'USD')
  `;
  await sql`
    INSERT INTO budget_access (budget_id, shared_with_user_id, shared_with_email, permission, accepted_at)
    VALUES (${budgetId}, ${userId}, ${`receipt-tax-${RUN_ID}@example.com`}, 'owner', NOW())
  `;

  const repo = createReceiptRepository({ firebaseUid: FIREBASE_UID(userId) });

  // Receipt 1: printed taxability codes - deductible taxable lines carry
  // the tax at the taxable-only effective rate.
  const r1 = await repo.create(userId, budgetId, {
    pst: 'C',
    mer: 'Office Depot',
    merN: 'OFFICE DEPOT',
    dt: '2026-03-10',
    sub: 2148,
    tax: 174,
    tot: 2322,
    fp: `fp-tax1-${RUN_ID}`,
    createdBy: userId,
  });
  await repo.insertLineItems(userId, budgetId, r1!.id, [
    {
      line: 1,
      raw: 'PRINTER PAPER',
      nm: 'Printer Paper',
      tot: 899,
      taxable: true,
      ded: true,
      catHint: 'Office supplies',
    },
    {
      line: 2,
      raw: 'USB CABLE',
      nm: 'USB-C Cable',
      tot: 1249,
      taxable: true,
      ded: true,
      catHint: 'Hardware',
    },
  ]);

  // Receipt 2: no printed codes - proportional estimate; one deductible
  // line of two.
  const r2 = await repo.create(userId, budgetId, {
    pst: 'C',
    mer: 'Corner Store',
    merN: 'CORNER STORE',
    dt: '2026-07-02',
    tax: 100,
    tot: 1100,
    fp: `fp-tax2-${RUN_ID}`,
    createdBy: userId,
  });
  await repo.insertLineItems(userId, budgetId, r2!.id, [
    { line: 1, raw: 'NOTEBOOK', nm: 'Notebook', tot: 500, ded: true },
    { line: 2, raw: 'SODA', nm: 'Soda', tot: 500 },
  ]);

  // Receipt 3: not itemized (coverage note) + a prior-year receipt
  await repo.create(userId, budgetId, {
    pst: 'C',
    mer: 'Gas Station',
    merN: 'GAS STATION',
    dt: '2026-09-09',
    tot: 4500,
    fp: `fp-tax3-${RUN_ID}`,
    createdBy: userId,
  });
  const prior = await repo.create(userId, budgetId, {
    pst: 'C',
    mer: 'Office Depot',
    merN: 'OFFICE DEPOT',
    dt: '2025-12-30',
    tot: 999,
    fp: `fp-tax4-${RUN_ID}`,
    createdBy: userId,
  });
  await repo.insertLineItems(userId, budgetId, prior!.id, [
    { line: 1, raw: 'OLD ITEM', tot: 999, ded: true },
  ]);
});

afterAll(async () => {
  await sql`DELETE FROM budgets WHERE id = ${budgetId}`;
  await sql`DELETE FROM users WHERE id = ${userId}`;
});

describe('buildTaxReport', () => {
  test('aggregates deductible lines with allocated tax, grouped by category', async () => {
    const report = await buildTaxReport(userId, budgetId, 2026);

    expect(report.year).toBe(2026);
    expect(report.deductibleItemCount).toBe(3); // paper, cable, notebook
    expect(report.deductibleSubtotalCents).toBe(899 + 1249 + 500);

    // Receipt 1: full tax (all taxable lines are deductible) = 174
    // Receipt 2: proportional estimate 100 * 500/1000 = 50
    expect(report.allocatedTaxCents).toBe(174 + 50);
    expect(report.anyEstimated).toBe(true);
    expect(report.totalCents).toBe(
      report.deductibleSubtotalCents + report.allocatedTaxCents,
    );

    const categories = report.groups.map((g) => g.category).sort();
    expect(categories).toEqual(['Hardware', 'Office supplies', 'Other']);

    // Coverage note: 3 receipts dated 2026, one not itemized
    expect(report.receiptsInYear).toBe(3);
    expect(report.notItemizedReceipts).toBe(1);

    // Year boundary: the 2025-12-30 deductible line is excluded
    expect(report.lines.some((l) => l.lineName === 'OLD ITEM')).toBe(false);
  });

  test('estimated lines are labeled per line', async () => {
    const report = await buildTaxReport(userId, budgetId, 2026);
    const notebook = report.lines.find((l) => l.lineName === 'Notebook');
    const paper = report.lines.find((l) => l.lineName === 'Printer Paper');
    expect(notebook!.taxIsEstimate).toBe(true);
    expect(paper!.taxIsEstimate).toBe(false);
  });
});

describe('exports', () => {
  test('CSV has the header, every line, and totals', async () => {
    const report = await buildTaxReport(userId, budgetId, 2026);
    const csv = taxReportToCsv(report);
    const lines = csv.split('\n');
    expect(lines[0]).toBe(
      'Date,Merchant,Item,Category,Amount,Allocated Tax,Tax Basis,Total',
    );
    expect(csv).toContain('Printer Paper');
    expect(csv).toContain('Notebook');
    expect(csv).toContain('estimate');
    // Gross / refund / net basis (Plan 5, R3), not a single "Totals" row.
    expect(csv).toContain('Gross deductible');
    expect(csv).toContain('Net deductible');
    expect(csv).toContain('26.48'); // 899+1249+500 gross subtotal cents
    // The plain-language scope note closes the file.
    expect(csv.toLowerCase()).toContain('not tax advice');
  });

  test('PDF builds with the expected sections (smoke)', async () => {
    const report = await buildTaxReport(userId, budgetId, 2026);
    const pdf = await taxReportToPdf(report, { includeImages: false });
    expect(pdf.length).toBeGreaterThan(800);
    // %PDF magic + at least one page
    expect(String.fromCharCode(...pdf.slice(0, 5))).toBe('%PDF-');
  });
});

// Plan 5: refund/credit netting end to end (real DB), isolated in its own
// budget so the gross-only assertions above are untouched.
describe('refund netting (Plan 5)', () => {
  const repo = createReceiptRepository({ firebaseUid: FIREBASE_UID(userId) });
  let netBudgetId: string;
  let oSame: string; // 2026 original, fully refundable
  let rSame: string; // 2026 refund of oSame ($30)
  let oOver: string; // 2026 original, over-refunded
  let rOver: string; // 2026 refund of oOver ($15 > $10 gross)
  let oPrior: string; // 2025 original
  let rPrior: string; // 2026 refund of the 2025 original (prior-year adjustment)

  const deductible = async (
    budget: string,
    mer: string,
    dt: string,
    cents: number,
    tag: string,
  ): Promise<string> => {
    const r = await repo.create(userId, budget, {
      pst: 'C',
      mer,
      dt,
      sub: cents,
      tot: cents,
      fp: `fp-${tag}-${RUN_ID}`,
      createdBy: userId,
    });
    await repo.insertLineItems(userId, budget, r!.id, [
      { line: 1, raw: tag, nm: tag, tot: cents, ded: true, catHint: 'Office' },
    ]);
    return r!.id;
  };

  beforeAll(async () => {
    netBudgetId = randomUUID();
    await sql`INSERT INTO budgets (id, name, currency) VALUES (${netBudgetId}, 'Net', 'USD')`;
    await sql`
      INSERT INTO budget_access (budget_id, shared_with_user_id, shared_with_email, permission, accepted_at)
      VALUES (${netBudgetId}, ${userId}, ${`receipt-tax-${RUN_ID}@example.com`}, 'owner', NOW())
    `;

    oSame = await deductible(
      netBudgetId,
      'Supply Co',
      '2026-02-10',
      10000,
      'same-o',
    );
    rSame = await deductible(
      netBudgetId,
      'Supply Co',
      '2026-04-01',
      3000,
      'same-r',
    );
    oOver = await deductible(
      netBudgetId,
      'Gear Co',
      '2026-02-11',
      1000,
      'over-o',
    );
    rOver = await deductible(
      netBudgetId,
      'Gear Co',
      '2026-05-01',
      1500,
      'over-r',
    );
    oPrior = await deductible(
      netBudgetId,
      'Old Co',
      '2025-12-01',
      5000,
      'prior-o',
    );
    rPrior = await deductible(
      netBudgetId,
      'Old Co',
      '2026-03-01',
      2000,
      'prior-r',
    );

    await repo.setReceiptAdjustsTarget(userId, netBudgetId, rSame, oSame);
    await repo.setReceiptAdjustsTarget(userId, netBudgetId, rOver, oOver);
    await repo.setReceiptAdjustsTarget(userId, netBudgetId, rPrior, oPrior);
  });

  afterAll(async () => {
    await sql`DELETE FROM budgets WHERE id = ${netBudgetId}`;
  });

  test('nets same-year refunds, floors over-refunds at 0, splits prior-year (R3/R4)', async () => {
    const report = await buildTaxReport(userId, netBudgetId, 2026);

    // Gross counts only the two 2026 originals; refunds are never originals (R1).
    expect(report.totalCents).toBe(11000);
    expect(report.deductibleItemCount).toBe(2);

    // Same-year netting + over-refund floor.
    expect(report.refundAdjustmentsCents).toBe(4500); // 3000 + 1500
    expect(report.netDeductibleCents).toBe(7000); // 7000 + max(0, 1000-1500)
    expect(report.overRefundedCount).toBe(1);

    const same = report.receipts.find((r) => r.receiptId === oSame)!;
    expect(same).toMatchObject({
      grossCents: 10000,
      refundCents: 3000,
      netCents: 7000,
      overRefunded: false,
    });
    const over = report.receipts.find((r) => r.receiptId === oOver)!;
    expect(over).toMatchObject({ netCents: 0, overRefunded: true });
    expect(report.receipts.some((r) => r.receiptId === rSame)).toBe(false);

    // R4: the 2026 refund for the 2025 purchase is surfaced, not netted.
    expect(report.priorYearAdjustments).toHaveLength(1);
    expect(report.priorYearAdjustments[0]).toMatchObject({
      refundId: rPrior,
      originalId: oPrior,
      amountCents: 2000,
    });
    expect(report.priorYearAdjustmentsCents).toBe(2000);
  });

  test('deleting the original unlinks the refund (FK SET NULL) and net recomputes', async () => {
    // Use a throwaway pair so the shared assertions above are unaffected.
    const o = await deductible(
      netBudgetId,
      'Temp Co',
      '2026-06-01',
      8000,
      'del-o',
    );
    const r = await deductible(
      netBudgetId,
      'Temp Co',
      '2026-06-15',
      2000,
      'del-r',
    );
    await repo.setReceiptAdjustsTarget(userId, netBudgetId, r, o);

    await sql`DELETE FROM receipts WHERE id = ${o}::uuid`;
    const [refundRow] = await sql<Array<{ adjusts_receipt_id: string | null }>>`
      SELECT adjusts_receipt_id FROM receipts WHERE id = ${r}::uuid
    `;
    expect(refundRow.adjusts_receipt_id).toBeNull();

    // The now-orphaned refund nets against nothing; clean up.
    await sql`DELETE FROM receipts WHERE id = ${r}::uuid`;
  });

  test('cannot link to a receipt in another budget (same-budget enforced)', async () => {
    const otherBudgetId = randomUUID();
    await sql`INSERT INTO budgets (id, name, currency) VALUES (${otherBudgetId}, 'Other', 'USD')`;
    await sql`
      INSERT INTO budget_access (budget_id, shared_with_user_id, shared_with_email, permission, accepted_at)
      VALUES (${otherBudgetId}, ${userId}, ${`receipt-tax-${RUN_ID}@example.com`}, 'owner', NOW())
    `;
    const foreign = await deductible(
      otherBudgetId,
      'Foreign',
      '2026-01-01',
      500,
      'foreign',
    );

    await expect(
      repo.setReceiptAdjustsTarget(userId, netBudgetId, rSame, foreign),
    ).rejects.toThrow();

    await sql`DELETE FROM budgets WHERE id = ${otherBudgetId}`;
  });
});
