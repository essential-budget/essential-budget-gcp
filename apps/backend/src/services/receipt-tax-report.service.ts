/**
 * Year-end tax report (receipt plan 1, section 7.10).
 *
 * Pure SQL over indexed line items + the shared D12 allocation math
 * (allocation is computed here at query time, never persisted, so a
 * corrected receipt retroactively fixes every line's share). Exports:
 * PDF (primary artifact, pdf-lib - no headless browser), CSV, and the
 * supporting receipt images as ZIP. Generated on demand, streamed,
 * never stored server-side.
 */

import { sql as defaultSql } from '../db/config';
import type postgres from 'postgres';
import { computeTaxAllocation } from '@my-eb-app/shared';
import { corroborateTaxability } from './receipt-parse.schema';
import { downloadReceiptImage } from './receipt-image.service';
import {
  displayNameResolver,
  fetchRememberedNamesByMerchant,
} from './receipt-display-names';
import {
  netRefundsAgainstGross,
  type TaxReportReceipt,
  type TaxReportRefund,
  type ClassifiedRefund,
  type GrossReceipt,
} from './receipt-tax-report.netting';
import {
  loadRefundDetectReceipts,
  buildUnlinkedRefundSurface,
  type UnlinkedRefundSuggestion,
} from './receipt-refund-detect.service';

export type { TaxReportReceipt, TaxReportRefund, UnlinkedRefundSuggestion };

/**
 * What the report is entitled to say about how this line's tax was arrived at
 * (R24, D-074). Three states, because there are three:
 *
 * - `checked`: the taxability the allocation used was corroborated against the
 *   receipt's own printed tax - either when it was parsed (`corroborated`
 *   receipts) or here, on the stored rows (`unchecked` ones).
 * - `unverified`: the allocation used per-line taxability that nothing has
 *   checked. A receipt the user corrected by hand: the values are theirs and
 *   are left alone, but no arithmetic backs them.
 * - `estimate`: no line carries a usable taxability, so the printed tax is
 *   spread across the receipt in proportion (the D12 fallback).
 */
export type TaxBasisLabel = 'checked' | 'unverified' | 'estimate';

export interface TaxReportLine {
  receiptId: string;
  merchant: string | null;
  receiptDate: string | null; // ISO
  lineName: string;
  categoryHint: string | null;
  amountCents: number;
  allocatedTaxCents: number;
  taxIsEstimate: boolean;
  taxBasis: TaxBasisLabel;
}

export interface TaxReportGroup {
  category: string;
  itemCount: number;
  subtotalCents: number;
  taxCents: number;
}

export interface TaxReport {
  year: number;
  deductibleItemCount: number;
  // Gross (pre-refund) deductible - the existing basis.
  deductibleSubtotalCents: number;
  allocatedTaxCents: number;
  totalCents: number; // gross total = deductible subtotal + allocated tax
  // Refund netting (Plan 5, R3/R4): same-tax-year, same-currency linked
  // refunds only. Shown alongside gross so the basis is always auditable.
  refundAdjustmentsCents: number; // total refund applied against gross this year
  netDeductibleCents: number; // Σ per-receipt max(0, gross - refund)
  overRefundedCount: number; // receipts whose refunds exceeded gross (floored at 0)
  currencyMismatchCount: number; // linked refunds skipped: different currency
  anyEstimated: boolean;
  groups: TaxReportGroup[];
  lines: TaxReportLine[];
  receipts: TaxReportReceipt[];
  // R4: refunds dated in THIS year for a deduction taken in an EARLIER year.
  // Not netted here; surfaced so the user/CPA can apply the tax-benefit rule.
  priorYearAdjustments: TaxReportRefund[];
  priorYearAdjustmentsCents: number;
  // R7: refund-shaped receipts dated this year that the user has NOT linked to
  // a purchase, but the matcher proposes a deductible original for. A nudge -
  // never netted, never auto-linked; the user confirms each from the receipt.
  unlinkedRefundCount: number;
  unlinkedRefunds: UnlinkedRefundSuggestion[];
  /** Coverage note: receipts in the year with zero line items. */
  receiptsInYear: number;
  notItemizedReceipts: number;
}

/** Plain-language scope note shown on the report (R3/R4): what it nets and
 * what it deliberately leaves to the user or their CPA. No em dashes. */
export const TAX_REPORT_SCOPE_NOTE =
  'This report sums the items you marked tax-deductible (gross), subtracts ' +
  'refunds and credits you linked that fall in the same tax year and currency ' +
  '(refunds), and shows the result (net). Net is never less than zero. Refunds ' +
  'you received this year for a purchase deducted in an earlier year are listed ' +
  'separately and are not subtracted here; how to treat them is your or your ' +
  "CPA's call. Sales tax is shared out across the items on each receipt from " +
  'the tax that receipt printed. An item is marked "checked against receipt ' +
  'tax" when the receipt\'s own tax confirms which items it was charged on, ' +
  '"unverified" when the split rests on a reading nothing has confirmed (a ' +
  'receipt scanned before that check existed, or one you edited by hand), and ' +
  '"estimate" when nothing identifies the taxed items and the tax is spread ' +
  'across the receipt in proportion. This report is generated from your ' +
  'receipts and is not tax advice.';

/**
 * The label the tax report prints for each basis, in the CSV's Tax Basis column
 * and beside the PDF's per-line tax (R24).
 *
 * NEVER "printed codes", which is what this column said before D-074 was fixed
 * and was never true of any receipt: no code's MEANING is read anywhere in this
 * pipeline. `corroborateTaxability` treats the printed marks as OPAQUE tokens
 * whose only job is to separate the taxed lines from the untaxed ones, and
 * decides taxability by whether the claimed base reproduces the tax the receipt
 * printed, at the rate the receipt printed or implies. A letter table was tried
 * and deleted (E.1): five real receipts print thirteen different marks between
 * them, two marks after one price, and one mark to the left of the description.
 */
export const TAX_BASIS_TEXT: Record<TaxBasisLabel, string> = {
  checked: 'checked against receipt tax',
  unverified: 'unverified',
  estimate: 'estimate',
};

/** The same three states beside a PDF line, where the row has no column for
 * them: the checked basis is the unremarkable one and prints nothing. */
const PDF_BASIS_MARKER: Record<TaxBasisLabel, string> = {
  checked: '',
  unverified: ' (unverified)',
  estimate: ' (est.)',
};

/**
 * `receipts.taxability_basis` for a receipt parsed before taxability was ever
 * corroborated (migration 138). Its stored `is_taxable` values carry whatever
 * the old prompt read, which on a register printing two marks is the food /
 * SNAP flag rather than the tax code (D-074).
 */
const UNCHECKED_TAXABILITY_BASIS = 'unchecked';

interface ReportReceiptRow {
  id: string;
  merchant_raw: string | null;
  /** The scope the label half of the name-memory key is matched inside (I7). */
  merchant_normalized: string | null;
  receipt_date: Date | null;
  tax_amount: number | null;
  store_country: string | null;
  thumbnail_path: string | null;
  image_path: string | null;
  /** Was this receipt's per-line taxability ever checked? (migration 138.) */
  taxability_basis: string;
  /** The schema's only record of a human correction (see `decideTaxability`). */
  user_corrected: boolean;
}

interface ReportLineRow {
  id: string;
  receipt_id: string;
  raw_text: string;
  /** The printed product code, the stronger half of the name-memory key (I1). */
  upc: string | null;
  name_normalized: string | null;
  category_hint: string | null;
  total_price: number;
  is_discount: boolean;
  is_taxable: boolean | null;
  is_tax_deductible: boolean;
}

/** A linked refund receipt dated in the report year, joined to the original
 * it adjusts (Plan 5). */
interface RefundRow {
  id: string;
  merchant_raw: string | null;
  receipt_date: Date | null;
  tax_amount: number | null;
  store_country: string | null;
  currency: string;
  original_id: string;
  original_merchant: string | null;
  original_date: Date | null;
  original_currency: string;
  taxability_basis: string;
  user_corrected: boolean;
}

/** The per-line taxability the allocation should use, and whether anything has
 * ever checked it. */
interface TaxabilityDecision {
  /** Per line, in the order the lines were selected. */
  taxability: Array<boolean | null>;
  /** True when the values are used as stored with nothing corroborating them. */
  unverified: boolean;
}

/**
 * Decide what taxability this receipt's allocation may use (R24, D-074).
 *
 * A receipt parsed before slice E.1 holds a taxability nothing ever checked,
 * and on a register that prints a food / SNAP flag before the price that value
 * is the food flag. Left alone it silently shrinks the allocation base, so the
 * printed tax is divided across too few lines, every deductible line's share is
 * inflated, and the report used to call the result "printed codes".
 *
 * Those receipts are re-corroborated HERE, through the very function the parse
 * seam uses, rather than through a rule restated in SQL: D-074's condition is
 * that this stays ONE rule, because a copy of it drifts. It is handed the
 * evidence a stored row carries - the printed line text, the line amounts, the
 * claimed taxability and the receipt's printed tax - and no printed tax blocks,
 * because those are transcribed at parse time and never persisted. It withdraws
 * what the receipt's own arithmetic cannot support and leaves the rest, so a
 * grocery receipt from a state that does not tax food (the two columns agree,
 * the implied rate is ordinary) keeps its precise allocation, and one from a
 * state that does (food lines stored untaxed, the implied rate absurd) loses
 * every claim and falls back to the honest proportional estimate.
 *
 * A receipt the user has corrected is exempt, in both directions: its values
 * are used exactly as stored, and are reported as `unverified` rather than as
 * checked. `receipts.user_corrected` is the only record this schema keeps of a
 * human correction; it is per receipt rather than per field, so it cannot say
 * that TAXABILITY was what they corrected. Since I8 / OD-1 it is set whenever a
 * save changed a field reaching shared data, and `is_taxable` is one of those
 * (`receipt-shared-data-diff.ts`), so a hand-corrected taxability always sets
 * it - together with money and quantity edits that did not touch taxability,
 * and never for a name-only edit. It is a superset of what is being asked, and
 * this is the only direction a superset is safe in: some hand-edited receipts
 * keep an unchecked taxability, and none has a user's answer withdrawn.
 */
function decideTaxability(
  receipt: Pick<
    ReportReceiptRow,
    'tax_amount' | 'taxability_basis' | 'user_corrected'
  >,
  lines: ReportLineRow[],
): TaxabilityDecision {
  const asStored = (): Array<boolean | null> =>
    lines.map((line) => line.is_taxable);

  if (receipt.user_corrected) {
    return { taxability: asStored(), unverified: true };
  }
  if (receipt.taxability_basis !== UNCHECKED_TAXABILITY_BASIS) {
    return { taxability: asStored(), unverified: false };
  }
  const { taxability } = corroborateTaxability({
    taxCents: receipt.tax_amount,
    printedTaxBlocks: [],
    lineItems: lines.map((line) => ({
      rawText: line.raw_text,
      totalPriceCents: Number(line.total_price),
      isDiscount: line.is_discount,
      isTaxable: line.is_taxable,
    })),
  });
  return { taxability, unverified: false };
}

/** What the report may claim about an allocation it just computed. */
function basisLabelFor(
  isEstimate: boolean,
  decision: TaxabilityDecision,
): TaxBasisLabel {
  if (isEstimate) return 'estimate';
  return decision.unverified ? 'unverified' : 'checked';
}

export async function buildTaxReport(
  pgUserId: string,
  budgetId: string,
  year: number,
  sql: postgres.Sql | postgres.TransactionSql = defaultSql,
): Promise<TaxReport> {
  const yearStart = `${year}-01-01`;
  const yearEnd = `${year}-12-31`;
  const isoDateOf = (d: Date | null): string | null =>
    d ? new Date(d).toISOString().split('T')[0] : null;
  const inReportYear = (d: Date | null): boolean =>
    d !== null && new Date(d).getUTCFullYear() === year;

  // Original (non-refund) receipts in the year that carry at least one
  // deductible line, plus coverage counts. RLS via budget_access join. The
  // `adjusts_receipt_id IS NULL` filter keeps a linked refund from being
  // counted as its own deduction (decision R1) - it only ever subtracts.
  const receipts = await sql<ReportReceiptRow[]>`
    SELECT DISTINCT r.id, r.merchant_raw, r.merchant_normalized, r.receipt_date,
           r.tax_amount, r.store_country, r.thumbnail_path, r.image_path,
           r.taxability_basis, r.user_corrected
    FROM receipts r
    INNER JOIN budget_access ba ON ba.budget_id = r.budget_id
    INNER JOIN receipt_line_items rli ON rli.receipt_id = r.id
    WHERE r.budget_id = ${budgetId}::uuid
      AND r.adjusts_receipt_id IS NULL
      AND r.receipt_date BETWEEN ${yearStart} AND ${yearEnd}
      AND rli.is_tax_deductible = true
      AND ba.shared_with_user_id = ${pgUserId}::uuid
      AND ba.accepted_at IS NOT NULL
  `;

  const [coverage] = await sql<
    Array<{ receipts_in_year: string; not_itemized: string }>
  >`
    SELECT COUNT(*) as receipts_in_year,
           COUNT(*) FILTER (WHERE r.line_item_count = 0) as not_itemized
    FROM receipts r
    INNER JOIN budget_access ba ON ba.budget_id = r.budget_id
    WHERE r.budget_id = ${budgetId}::uuid
      AND r.receipt_date BETWEEN ${yearStart} AND ${yearEnd}
      AND ba.shared_with_user_id = ${pgUserId}::uuid
      AND ba.accepted_at IS NOT NULL
  `;

  // The line NAMES this report prints are re-derived through the budget's name
  // memory (I.5, I9), so a product corrected once reads the same way on every
  // year already filed. Read ONCE for the whole report rather than inside the
  // per-receipt loop below. It moves the label only: every amount here comes
  // from `computeTaxAllocation` over the stored money columns.
  const resolveName = displayNameResolver(
    await fetchRememberedNamesByMerchant(pgUserId, budgetId, sql),
  );

  const lines: TaxReportLine[] = [];
  const groupMap = new Map<string, TaxReportGroup>();
  // Gross (pre-refund) deductible per original receipt, used to net refunds.
  const grossByReceipt = new Map<
    string,
    { merchant: string | null; date: string | null; gross: number }
  >();
  let anyEstimated = false;

  for (const receipt of receipts) {
    const receiptLines = await sql<ReportLineRow[]>`
      SELECT rli.id, rli.receipt_id, rli.raw_text, rli.upc,
             rli.name_normalized, rli.category_hint, rli.total_price,
             rli.is_discount, rli.is_taxable, rli.is_tax_deductible
      FROM receipt_line_items rli
      WHERE rli.receipt_id = ${receipt.id}::uuid
        AND rli.budget_id = ${budgetId}::uuid
      ORDER BY rli.line_no
    `;

    // Shared D12 allocation over the WHOLE receipt's lines, on the taxability
    // this receipt can actually support (R24).
    const decision = decideTaxability(receipt, receiptLines);
    const allocation = computeTaxAllocation({
      taxAmount: receipt.tax_amount ?? undefined,
      storeCountry: receipt.store_country?.trim() ?? undefined,
      lines: receiptLines.map((line, index) => ({
        id: line.id,
        tot: Number(line.total_price),
        disc: line.is_discount,
        taxable: decision.taxability[index] ?? null,
        ded: line.is_tax_deductible,
      })),
    });
    const taxBasis = basisLabelFor(allocation.isEstimate, decision);
    if (allocation.isEstimate && allocation.deductibleTax > 0) {
      anyEstimated = true;
    }
    grossByReceipt.set(receipt.id, {
      merchant: receipt.merchant_raw,
      date: isoDateOf(receipt.receipt_date),
      gross: allocation.deductibleSubtotal + allocation.deductibleTax,
    });

    for (const line of receiptLines) {
      if (!line.is_tax_deductible || line.is_discount) continue;
      const taxShare = allocation.taxByLineId.get(line.id) ?? 0;
      const category = line.category_hint?.trim() || 'Other';
      lines.push({
        receiptId: receipt.id,
        merchant: receipt.merchant_raw,
        receiptDate: isoDateOf(receipt.receipt_date),
        lineName:
          resolveName(receipt.merchant_normalized, {
            upc: line.upc,
            name: line.name_normalized,
            rawText: line.raw_text,
          }) ?? line.raw_text,
        categoryHint: line.category_hint,
        amountCents: Number(line.total_price),
        allocatedTaxCents: taxShare,
        taxIsEstimate: allocation.isEstimate,
        taxBasis,
      });

      const group = groupMap.get(category) ?? {
        category,
        itemCount: 0,
        subtotalCents: 0,
        taxCents: 0,
      };
      group.itemCount += 1;
      group.subtotalCents += Number(line.total_price);
      group.taxCents += taxShare;
      groupMap.set(category, group);
    }
  }

  // Linked refunds/credits dated in THIS year, joined to the original they
  // adjust. DISTINCT collapses the per-deductible-line fan-out from the join.
  const refundRows = await sql<RefundRow[]>`
    SELECT DISTINCT r.id, r.merchant_raw, r.receipt_date, r.tax_amount,
           r.store_country, r.currency,
           r.taxability_basis, r.user_corrected,
           r.adjusts_receipt_id AS original_id,
           o.merchant_raw AS original_merchant,
           o.receipt_date AS original_date,
           o.currency AS original_currency
    FROM receipts r
    INNER JOIN budget_access ba ON ba.budget_id = r.budget_id
    INNER JOIN receipts o
      ON o.id = r.adjusts_receipt_id AND o.budget_id = r.budget_id
    INNER JOIN receipt_line_items rli ON rli.receipt_id = r.id
    WHERE r.budget_id = ${budgetId}::uuid
      AND r.adjusts_receipt_id IS NOT NULL
      AND r.receipt_date BETWEEN ${yearStart} AND ${yearEnd}
      AND rli.is_tax_deductible = true
      AND ba.shared_with_user_id = ${pgUserId}::uuid
      AND ba.accepted_at IS NOT NULL
  `;

  // Allocate each refund's OWN deductible (R2: the same per-line flag + shared
  // allocation math, applied in the subtract direction) and classify it. The
  // netting rules themselves are the pure netRefundsAgainstGross.
  const classifiedRefunds: ClassifiedRefund[] = [];
  for (const refund of refundRows) {
    const refundLines = await sql<ReportLineRow[]>`
      SELECT rli.id, rli.receipt_id, rli.raw_text, rli.upc,
             rli.name_normalized, rli.category_hint, rli.total_price,
             rli.is_discount, rli.is_taxable, rli.is_tax_deductible
      FROM receipt_line_items rli
      WHERE rli.receipt_id = ${refund.id}::uuid
        AND rli.budget_id = ${budgetId}::uuid
      ORDER BY rli.line_no
    `;
    // Same rule in the subtract direction (R2): a refund receipt parsed before
    // the taxability check has the same unchecked values its purchase does.
    const refundDecision = decideTaxability(refund, refundLines);
    const allocation = computeTaxAllocation({
      taxAmount: refund.tax_amount ?? undefined,
      storeCountry: refund.store_country?.trim() ?? undefined,
      lines: refundLines.map((line, index) => ({
        id: line.id,
        tot: Number(line.total_price),
        disc: line.is_discount,
        taxable: refundDecision.taxability[index] ?? null,
        ded: line.is_tax_deductible,
      })),
    });
    classifiedRefunds.push({
      refundId: refund.id,
      merchant: refund.merchant_raw,
      refundDate: isoDateOf(refund.receipt_date),
      originalId: refund.original_id,
      originalMerchant: refund.original_merchant,
      originalDate: isoDateOf(refund.original_date),
      amountCents: allocation.deductibleSubtotal + allocation.deductibleTax,
      originalInReportYear: inReportYear(refund.original_date),
      sameCurrency: refund.currency.trim() === refund.original_currency.trim(),
    });
  }

  const grossReceipts: GrossReceipt[] = [...grossByReceipt.entries()].map(
    ([receiptId, g]) => ({
      receiptId,
      merchant: g.merchant,
      receiptDate: g.date,
      grossCents: g.gross,
    }),
  );
  const netting = netRefundsAgainstGross(grossReceipts, classifiedRefunds);

  // R7: refund-shaped receipts this year the user never linked, whose proposed
  // original is deductible. Detection scans the WHOLE budget (an original may
  // predate the report year), then we keep refunds dated in-year.
  const detectRows = await loadRefundDetectReceipts(pgUserId, budgetId, sql);
  const unlinkedRefunds = buildUnlinkedRefundSurface(detectRows, year);

  const deductibleSubtotalCents = lines.reduce(
    (sum, l) => sum + l.amountCents,
    0,
  );
  const allocatedTaxCents = lines.reduce(
    (sum, l) => sum + l.allocatedTaxCents,
    0,
  );

  return {
    year,
    deductibleItemCount: lines.length,
    deductibleSubtotalCents,
    allocatedTaxCents,
    totalCents: deductibleSubtotalCents + allocatedTaxCents,
    refundAdjustmentsCents: netting.refundAdjustmentsCents,
    netDeductibleCents: netting.netDeductibleCents,
    overRefundedCount: netting.overRefundedCount,
    currencyMismatchCount: netting.currencyMismatchCount,
    anyEstimated,
    groups: [...groupMap.values()].sort(
      (a, b) => b.subtotalCents - a.subtotalCents,
    ),
    lines: lines.sort((a, b) =>
      (a.receiptDate ?? '').localeCompare(b.receiptDate ?? ''),
    ),
    receipts: netting.receipts,
    priorYearAdjustments: netting.priorYearAdjustments,
    priorYearAdjustmentsCents: netting.priorYearAdjustmentsCents,
    unlinkedRefundCount: unlinkedRefunds.length,
    unlinkedRefunds,
    receiptsInYear: Number(coverage?.receipts_in_year ?? 0),
    notItemizedReceipts: Number(coverage?.not_itemized ?? 0),
  };
}

function dollars(cents: number): string {
  return (cents / 100).toFixed(2);
}

function csvEscape(value: string): string {
  return /[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

/**
 * One item row of the PDF: the amount, its allocated tax, and what that tax
 * rests on (R24).
 *
 * The basis travels with the number it qualifies rather than being stated once
 * for the report, because it varies per receipt: one year's items can mix a
 * checked allocation, a receipt the user corrected by hand and a proportional
 * estimate. The marker is abbreviated because it sits at the end of a one-line
 * PDF row; the scope note spells all three out in the CSV's words.
 */
export function taxReportPdfItemLine(line: TaxReportLine): string {
  return (
    `${line.receiptDate ?? 'No date'}  ${line.merchant ?? ''}  ` +
    `${line.lineName}  $${dollars(line.amountCents)} + ` +
    `$${dollars(line.allocatedTaxCents)}${PDF_BASIS_MARKER[line.taxBasis]} tax`
  );
}

/** CSV export for spreadsheet workflows. */
export function taxReportToCsv(report: TaxReport): string {
  const rows = [
    'Date,Merchant,Item,Category,Amount,Allocated Tax,Tax Basis,Total',
    ...report.lines.map((line) =>
      [
        line.receiptDate ?? '',
        csvEscape(line.merchant ?? ''),
        csvEscape(line.lineName),
        csvEscape(line.categoryHint ?? 'Other'),
        dollars(line.amountCents),
        dollars(line.allocatedTaxCents),
        csvEscape(TAX_BASIS_TEXT[line.taxBasis]),
        dollars(line.amountCents + line.allocatedTaxCents),
      ].join(','),
    ),
    '',
    // Gross / refund / net basis (R3): three explicit lines, never one number.
    `Gross deductible,,,,${dollars(report.deductibleSubtotalCents)},${dollars(report.allocatedTaxCents)},,${dollars(report.totalCents)}`,
    `Refunds applied (same year),,,,,,,${dollars(-report.refundAdjustmentsCents)}`,
    `Net deductible,,,,,,,${dollars(report.netDeductibleCents)}`,
  ];

  if (report.priorYearAdjustments.length > 0) {
    rows.push(
      '',
      csvEscape(
        `Adjustments received in ${report.year} for prior-year deductions (not netted above)`,
      ),
      'Refund Date,Merchant,For Purchase,Purchase Date,Amount',
      ...report.priorYearAdjustments.map((adj) =>
        [
          adj.refundDate ?? '',
          csvEscape(adj.merchant ?? ''),
          csvEscape(adj.originalMerchant ?? ''),
          adj.originalDate ?? '',
          dollars(adj.amountCents),
        ].join(','),
      ),
    );
  }

  if (report.unlinkedRefunds.length > 0) {
    rows.push(
      '',
      csvEscape(
        `${report.unlinkedRefundCount} possible refund${report.unlinkedRefundCount === 1 ? '' : 's'} not accounted for (review and link to subtract)`,
      ),
      'Refund Date,Merchant,Looks Like A Refund For,Purchase Date',
      ...report.unlinkedRefunds.map((u) =>
        [
          u.refundDate ?? '',
          csvEscape(u.merchant ?? ''),
          csvEscape(u.originalMerchant ?? ''),
          u.originalDate ?? '',
        ].join(','),
      ),
    );
  }

  rows.push('', csvEscape(TAX_REPORT_SCOPE_NOTE));
  return rows.join('\n');
}

/**
 * PDF export (the artifact handed to an accountant). pdf-lib: pure JS,
 * no headless browser on Cloud Run. Optional appendix embeds compressed
 * receipt thumbnails (hundreds of full images would make heavyweight
 * files).
 */
export async function taxReportToPdf(
  report: TaxReport,
  options: {
    includeImages: boolean;
    loadThumbnail?: (receiptId: string) => Promise<Buffer | null>;
  },
): Promise<Uint8Array> {
  const { PDFDocument, StandardFonts, rgb } = await import('pdf-lib');
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);

  const pageSize: [number, number] = [612, 792]; // US Letter
  let page = pdf.addPage(pageSize);
  let y = 740;

  const writeLine = (
    text: string,
    options2: { size?: number; isBold?: boolean; x?: number } = {},
  ) => {
    if (y < 60) {
      page = pdf.addPage(pageSize);
      y = 740;
    }
    page.drawText(text, {
      x: options2.x ?? 50,
      y,
      size: options2.size ?? 10,
      font: options2.isBold ? bold : font,
      color: rgb(0.1, 0.1, 0.1),
    });
    y -= (options2.size ?? 10) + 6;
  };

  // Word-wrap for long paragraphs (the scope note): writeLine does not wrap.
  const writeWrapped = (text: string, size = 8) => {
    const maxWidth = 512;
    let lineText = '';
    for (const word of text.split(' ')) {
      const candidate = lineText ? `${lineText} ${word}` : word;
      if (font.widthOfTextAtSize(candidate, size) > maxWidth && lineText) {
        writeLine(lineText, { size });
        lineText = word;
      } else {
        lineText = candidate;
      }
    }
    if (lineText) writeLine(lineText, { size });
  };

  writeLine(`Tax Report ${report.year}`, { size: 20, isBold: true });
  y -= 8;
  writeLine(`Deductible items: ${report.deductibleItemCount}`);
  writeLine(
    `Gross deductible subtotal: $${dollars(report.deductibleSubtotalCents)}`,
  );
  writeLine(
    `Allocated sales tax${report.anyEstimated ? ' (incl. estimates)' : ''}: $${dollars(report.allocatedTaxCents)}`,
  );
  writeLine(`Gross deductible: $${dollars(report.totalCents)}`, {
    isBold: true,
  });
  writeLine(
    `Refunds applied (same tax year): -$${dollars(report.refundAdjustmentsCents)}`,
  );
  writeLine(`Net deductible: $${dollars(report.netDeductibleCents)}`, {
    isBold: true,
  });
  if (report.overRefundedCount > 0) {
    writeLine(
      `Note: refunds exceeded the deductible on ${report.overRefundedCount} receipt${report.overRefundedCount === 1 ? '' : 's'}; net floored at $0.`,
      { size: 8 },
    );
  }
  if (report.currencyMismatchCount > 0) {
    writeLine(
      `Note: ${report.currencyMismatchCount} linked refund${report.currencyMismatchCount === 1 ? ' was' : 's were'} in a different currency and not applied.`,
      { size: 8 },
    );
  }
  y -= 10;

  writeLine('By category', { size: 14, isBold: true });
  for (const group of report.groups) {
    writeLine(
      `${group.category}: ${group.itemCount} item${group.itemCount === 1 ? '' : 's'}, $${dollars(group.subtotalCents)} + $${dollars(group.taxCents)} tax`,
    );
  }
  y -= 10;

  writeLine('Items', { size: 14, isBold: true });
  for (const line of report.lines) {
    writeLine(taxReportPdfItemLine(line));
  }
  y -= 10;

  if (report.priorYearAdjustments.length > 0) {
    writeLine(
      `Adjustments received in ${report.year} for prior-year deductions`,
      { size: 14, isBold: true },
    );
    writeLine("Not subtracted above; treatment is your or your CPA's call.", {
      size: 8,
    });
    for (const adj of report.priorYearAdjustments) {
      writeLine(
        `${adj.refundDate ?? 'No date'}  ${adj.merchant ?? ''}  for ${adj.originalMerchant ?? 'a prior purchase'} (${adj.originalDate ?? 'n/a'})  $${dollars(adj.amountCents)}`,
      );
    }
    writeLine(
      `Prior-year adjustments total: $${dollars(report.priorYearAdjustmentsCents)}`,
      { isBold: true },
    );
    y -= 10;
  }

  if (report.unlinkedRefunds.length > 0) {
    writeLine(
      `${report.unlinkedRefundCount} possible refund${report.unlinkedRefundCount === 1 ? '' : 's'} not accounted for`,
      { size: 14, isBold: true },
    );
    writeLine(
      'Refund-shaped receipts this year that are not linked to a purchase. Review and link each in the app to subtract it; none are subtracted here.',
      { size: 8 },
    );
    for (const u of report.unlinkedRefunds) {
      writeLine(
        `${u.refundDate ?? 'No date'}  ${u.merchant ?? ''}  looks like a refund for ${u.originalMerchant ?? 'a purchase'} (${u.originalDate ?? 'n/a'})`,
      );
    }
    y -= 10;
  }

  writeLine(
    `From ${report.receiptsInYear} receipt${report.receiptsInYear === 1 ? '' : 's'}; ${report.notItemizedReceipts} receipt${report.notItemizedReceipts === 1 ? ' is' : 's are'} not itemized.`,
  );
  writeWrapped(TAX_REPORT_SCOPE_NOTE, 8);

  if (options.includeImages && options.loadThumbnail) {
    const receiptIds = [...new Set(report.lines.map((l) => l.receiptId))];
    for (const receiptId of receiptIds) {
      const thumbnail = await options.loadThumbnail(receiptId);
      if (!thumbnail) continue;
      try {
        const image = await pdf.embedJpg(thumbnail);
        const appendixPage = pdf.addPage(pageSize);
        const scale = Math.min(500 / image.width, 650 / image.height, 1);
        appendixPage.drawImage(image, {
          x: 56,
          y: 740 - image.height * scale,
          width: image.width * scale,
          height: image.height * scale,
        });
      } catch {
        // Unreadable image: skip; the data section is the report
      }
    }
  }

  return pdf.save();
}

/** ZIP of the supporting receipt images for the year's deductible lines. */
export async function taxReportImagesZip(
  report: TaxReport,
  budgetId: string,
  loadImagePath: (receiptId: string) => Promise<string | null>,
): Promise<Buffer> {
  const JSZip = (await import('jszip')).default;
  const zip = new JSZip();
  const receiptIds = [...new Set(report.lines.map((l) => l.receiptId))];
  for (const receiptId of receiptIds) {
    const path = await loadImagePath(receiptId);
    if (!path) continue;
    try {
      const image = await downloadReceiptImage(path);
      zip.file(`${budgetId}-${receiptId}.jpg`, image);
    } catch {
      // Missing object: skip (image-unavailable rule, 7.11)
    }
  }
  return zip.generateAsync({ type: 'nodebuffer' });
}
