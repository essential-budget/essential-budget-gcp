/**
 * Typed errors for receipt operations (Plan 5: refund/credit linking).
 *
 * instanceof checks instead of fragile message matching, so the route maps a
 * bad link request (target missing, different currency, or a cycle) to a 400
 * the user can act on, while a real fault still surfaces as a 500.
 */

/** A refund/credit link that cannot be honored as asked (decisions R1/R5):
 * the target original is missing from this budget, is in a different
 * currency, or would form a direct cycle. */
export class ReceiptAdjustLinkError extends Error {
  readonly statusCode = 400;
  readonly code = 'RECEIPT_ADJUST_LINK_INVALID';

  constructor(message: string) {
    super(message);
    this.name = 'ReceiptAdjustLinkError';
  }
}

/** Check if an error is a receipt adjust-link error. */
export function isReceiptAdjustLinkError(
  error: unknown,
): error is ReceiptAdjustLinkError {
  return error instanceof ReceiptAdjustLinkError;
}
