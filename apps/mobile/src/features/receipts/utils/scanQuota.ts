/**
 * Scan-quota display helpers (receipt plan 1, 7.8 follow-up): the FREE-tier
 * allowance ("X of N scans left") is always visible on the Receipts tab. Premium
 * has no count cap (it is bounded by the shared monthly AI budget, shown in the
 * main menu meter), so it gets no allowance line. Pure functions, unit-tested.
 */

import type { ReceiptQuota } from '../services/ReceiptApiService';

export const SCAN_QUOTA_WARNING_THRESHOLD = 0.2;

/** Free-tier count label. Returns null for premium (no count line). */
export function scanQuotaLabel(quota: ReceiptQuota): string | null {
  if (quota.limit === null || quota.remaining === null) return null;
  return `${quota.remaining} of ${quota.limit} scans left this month`;
}

export function scanQuotaColor(
  quota: ReceiptQuota,
): 'medium' | 'warning' | 'danger' {
  // Premium (no count cap): neutral unless the shared AI budget blocks a scan.
  if (quota.limit === null || quota.remaining === null) {
    return quota.canScan ? 'medium' : 'danger';
  }
  if (quota.remaining <= 0) return 'danger';
  if (
    quota.limit > 0 &&
    quota.remaining / quota.limit <= SCAN_QUOTA_WARNING_THRESHOLD
  ) {
    return 'warning';
  }
  return 'medium';
}

/**
 * Whether a FREE scanner has used their monthly allowance and should see the
 * upgrade paywall instead of the capture sheet (Plan 2 decision 10 - the
 * primary conversion surface). A premium user hitting their ceiling is handled
 * by the server 429 + a toast, not a paywall; a still-loading quota (null) is
 * never the cap.
 */
export function isAtFreeScanCap(quota: ReceiptQuota | null): boolean {
  return (
    quota !== null &&
    !quota.isPremium &&
    quota.remaining !== null &&
    quota.remaining <= 0
  );
}
