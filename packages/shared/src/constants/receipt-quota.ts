/**
 * Free-tier receipt scan allowance (Plan 2 decision 10; owner update
 * 2026-08-07). One definition serves backend enforcement (the upload INSERT
 * counts against it atomically) and the mobile plan captions (D12).
 *
 * Two dials:
 * - FIRST_MONTH: the user's first anniversary window after sign-up (the
 *   window containing the allowance anchor). Sized so a receipts-first
 *   month of real scanning comfortably crosses the budget-proposal unlock
 *   dials without touching the cap.
 * - MONTHLY: every window after the first. The scan-cap 429 stays the
 *   primary conversion surface.
 */
export const RECEIPT_QUOTA_FREE_FIRST_MONTH = 50;
export const RECEIPT_QUOTA_FREE_MONTHLY = 10;
