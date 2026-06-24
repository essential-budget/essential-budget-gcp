/**
 * migrateReportId tests (Plan 2, Phase 2.0b): a saved or bookmarked
 * 'top-products' report id folds into Insights; everything else passes through.
 */

import { describe, it, expect } from 'vitest';
import {
  migrateReportId,
  chartTypes,
  isReceiptReport,
  COMMUNITY_REPORT_IDS,
} from './chartTypes';

describe('migrateReportId', () => {
  it('folds top-products into insights', () => {
    expect(migrateReportId('top-products')).toBe('insights');
  });

  it('passes other ids, null, and undefined through unchanged', () => {
    expect(migrateReportId('insights')).toBe('insights');
    expect(migrateReportId('account-balance')).toBe('account-balance');
    expect(migrateReportId(undefined)).toBeUndefined();
    expect(migrateReportId(null)).toBeNull();
  });
});

describe('Receipts report group', () => {
  it('groups Insights + the four community charts under a Receipts parent', () => {
    const receipts = chartTypes.find((c) => c.id === 'receipts');
    expect(receipts).toBeTruthy();
    const childIds = receipts!.children?.map((c) => c.id) ?? [];
    expect(childIds).toEqual([
      'insights',
      'community-trend',
      'community-savings',
      'community-stores',
      'community-basket',
    ]);
    // Insights is no longer a top-level entry (it moved under Receipts).
    expect(chartTypes.some((c) => c.id === 'insights')).toBe(false);
  });

  it('isReceiptReport covers insights + every community chart, nothing else', () => {
    expect(isReceiptReport('insights')).toBe(true);
    for (const id of COMMUNITY_REPORT_IDS) {
      expect(isReceiptReport(id)).toBe(true);
    }
    expect(isReceiptReport('cashflow-bars')).toBe(false);
    expect(isReceiptReport('subscriptions')).toBe(false);
  });
});
