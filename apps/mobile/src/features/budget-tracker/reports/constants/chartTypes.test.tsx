/**
 * migrateReportId + Receipts group tests (reports rebuild): saved ids of
 * removed reports fold into their successors so a bookmark never renders a
 * blank body; the Receipts group carries the six rebuilt reports.
 */

import { describe, it, expect } from 'vitest';
import {
  migrateReportId,
  chartTypes,
  isReceiptReport,
  gateBudgetReports,
  BUDGET_REPORT_GATE_NOTE,
  RECEIPT_REPORT_IDS,
} from './chartTypes';

describe('migrateReportId', () => {
  it('folds top-products into insights', () => {
    expect(migrateReportId('top-products')).toBe('insights');
  });

  it('folds the removed community charts into their successors', () => {
    expect(migrateReportId('community-trend')).toBe('receipt-prices');
    expect(migrateReportId('community-savings')).toBe('receipt-stores');
    expect(migrateReportId('community-stores')).toBe('receipt-stores');
    expect(migrateReportId('community-basket')).toBe('receipt-stores');
  });

  it('passes other ids, null, and undefined through unchanged', () => {
    expect(migrateReportId('insights')).toBe('insights');
    expect(migrateReportId('account-balance')).toBe('account-balance');
    expect(migrateReportId(undefined)).toBeUndefined();
    expect(migrateReportId(null)).toBeNull();
  });
});

describe('Cash Flow report names (R014)', () => {
  it('names the two Cash Flow reports exactly as requested', () => {
    const cashflow = chartTypes.find((c) => c.id === 'cashflow');
    expect(cashflow?.children?.map((c) => [c.id, c.name])).toEqual([
      ['cashflow-bars', 'Cash Flow Bar Chart'],
      ['cashflow-sankey', 'Cash Flow Diagram'],
    ]);
  });
});

describe('Receipts report group', () => {
  it('groups the six rebuilt reports under a Receipts parent', () => {
    const receipts = chartTypes.find((c) => c.id === 'receipts');
    expect(receipts).toBeTruthy();
    const childIds = receipts!.children?.map((c) => c.id) ?? [];
    expect(childIds).toEqual([
      'insights',
      'receipt-spending',
      'receipt-prices',
      'receipt-stores',
      'receipt-area',
      'receipt-recap',
    ]);
    // Insights is not a top-level entry (it lives under Receipts).
    expect(chartTypes.some((c) => c.id === 'insights')).toBe(false);
  });

  it('isReceiptReport covers every receipt report, nothing else', () => {
    for (const id of RECEIPT_REPORT_IDS) {
      expect(isReceiptReport(id)).toBe(true);
    }
    expect(isReceiptReport('cashflow-bars')).toBe(false);
    expect(isReceiptReport('subscriptions')).toBe(false);
  });
});

describe('gateBudgetReports (owner, 2026-08-07)', () => {
  it('leaves everything alone when the budget has structure', () => {
    expect(gateBudgetReports(chartTypes, true)).toBe(chartTypes);
  });

  it('disables the budget reports and keeps every receipt report selectable', () => {
    const gated = gateBudgetReports(chartTypes, false);

    // A top-level budget report: listed, but unselectable, and its description
    // is replaced by what unlocks it.
    const balances = gated.find((c) => c.id === 'account-balance')!;
    expect(balances.disabled).toBe(true);
    expect(balances.disabledNote).toBe(BUDGET_REPORT_GATE_NOTE);

    // Children are gated too (Cashflow's bars/sankey read budget events), and
    // the group heading dims with them so a bright heading never sits above
    // greyed-out rows.
    const cashflow = gated.find((c) => c.id === 'cashflow')!;
    for (const child of cashflow.children ?? []) {
      expect(child.disabled).toBe(true);
    }
    expect(cashflow.disabled).toBe(true);

    // Every receipt report stays open: they read scanned receipts only.
    const receipts = gated.find((c) => c.id === 'receipts')!;
    expect(receipts.disabled).toBeUndefined();
    for (const child of receipts.children ?? []) {
      expect(isReceiptReport(child.id)).toBe(true);
      expect(child.disabled).toBeUndefined();
      expect(child.disabledNote).toBeUndefined();
    }
  });

  it('never mutates the shared catalog', () => {
    gateBudgetReports(chartTypes, false);
    expect(chartTypes.find((c) => c.id === 'account-balance')?.disabled).toBe(
      undefined,
    );
    expect(
      chartTypes
        .find((c) => c.id === 'cashflow')
        ?.children?.every((child) => child.disabled === undefined),
    ).toBe(true);
  });
});
