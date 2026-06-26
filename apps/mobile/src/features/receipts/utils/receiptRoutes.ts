import { ROUTES } from '@/core/features/app/Routes';

/**
 * Build the deep-linkable receipt detail page route (D7 / slice 5a).
 *
 * Centralizes the budgetId/receiptId interpolation so every open site (the
 * receipts list row, the insights "View receipt" drill-down, the post-upload
 * auto-link toast, the event strip, ...) navigates to the SAME path instead of
 * each repeating `ROUTES.BUDGET_TRACKER_RECEIPT_DETAIL.replace(...).replace(...)`.
 *
 * `targetEvent` (slice 8 / D5): when a receipt is opened from inside an event
 * (scanning, or tapping an event-attached receipt row), the event the receipt
 * belongs to rides the URL as `?evSch=<schId>&evPos=<pos>` so the detail page
 * can pre-select that event as the association target for the receipt's
 * products. Omitted for opens that carry no event context (the receipts list,
 * insights, History attachments).
 */
export function receiptDetailPath(
  budgetId: string,
  receiptId: string,
  targetEvent?: { schId: string; pos: number },
): string {
  const base = ROUTES.BUDGET_TRACKER_RECEIPT_DETAIL.replace(
    ':budgetId',
    budgetId,
  ).replace(':receiptId', receiptId);
  if (!targetEvent) return base;
  const query = new URLSearchParams({
    evSch: targetEvent.schId,
    evPos: String(targetEvent.pos),
  });
  return `${base}?${query.toString()}`;
}
