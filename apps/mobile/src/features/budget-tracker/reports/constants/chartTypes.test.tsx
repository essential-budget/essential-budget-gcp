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
