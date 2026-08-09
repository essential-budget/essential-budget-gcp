/**
 * Scan-quota display helpers (v2 pricing D1/D3): the FREE-tier lifetime
 * allowance ("X of N scans left") is always visible on the Receipts tab.
 * Premium has no count cap (it is bounded by the shared AI credit
 * allowance, shown in the main menu meter), so it gets no allowance line. Pure
 * functions, unit-tested.
 */

import type { ReceiptQuota } from '../services/ReceiptApiService';

export const SCAN_QUOTA_WARNING_THRESHOLD = 0.2;

/**
 * Notice shown when a PREMIUM member's shared AI credit allowance cannot
 * cover one more scan (the free tier's count caps bite first). One string
 * for the toolbar line, the disabled scan button's tooltip, and the
 * drag-and-drop toast, so the blocked state reads identically everywhere.
 * Credits-only wording (v2 pricing D7): never "budget", never dollars.
 */
export const OUT_OF_AI_CREDITS_NOTICE = 'Out of AI credits';

/** Free-tier count label. Returns null for premium (no count line). */
export function scanQuotaLabel(quota: ReceiptQuota): string | null {
  if (quota.limit === null || quota.remaining === null) return null;
  return `${quota.remaining} of ${quota.limit} scans left`;
}

export function scanQuotaColor(
  quota: ReceiptQuota,
): 'medium' | 'warning' | 'danger' {
  // Premium (no count cap): neutral unless the shared AI credit allowance
  // blocks a scan.
  if (quota.limit === null || quota.remaining === null) {
    return quota.canScan ? 'medium' : 'danger';
  }
  if (quota.remaining <= 0) return 'danger';
  // Attempt cap exhausted (D3): scans may remain on the label, but no scan
  // can start, so the line reads as blocked too.
  if (quota.attemptsRemaining !== null && quota.attemptsRemaining <= 0) {
    return 'danger';
  }
  if (
    quota.limit > 0 &&
    quota.remaining / quota.limit <= SCAN_QUOTA_WARNING_THRESHOLD
  ) {
    return 'warning';
  }
  return 'medium';
}

/**
 * Whether a FREE scanner has exhausted their lifetime allowance - scans (D1)
 * or parse attempts (D3) - and should see the upgrade paywall instead of the
 * capture sheet (the primary conversion surface). A premium user hitting
 * their AI credit ceiling is handled by the server 429 + a toast, not a
 * paywall; a still-loading quota (null) is never the cap.
 */
export function isAtFreeScanCap(quota: ReceiptQuota | null): boolean {
  if (quota === null || quota.isPremium) return false;
  return (
    (quota.remaining !== null && quota.remaining <= 0) ||
    (quota.attemptsRemaining !== null && quota.attemptsRemaining <= 0)
  );
}

/**
 * Which exhausted allowance the paywall copy should name: 'scans' once the
 * lifetime scan grant is gone (the meaningful conversion message), else
 * 'attempts' when only the attempt backstop tripped.
 */
export function freeScanCapKind(
  quota: ReceiptQuota | null,
): 'scans' | 'attempts' | null {
  if (!isAtFreeScanCap(quota) || quota === null) return null;
  return quota.remaining !== null && quota.remaining <= 0
    ? 'scans'
    : 'attempts';
}
