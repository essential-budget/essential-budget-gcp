/**
 * Shared receipt line-item predicates.
 *
 * `isUnclearLine` previously lived in `ClarifyProductsDialog.tsx`; it moved
 * here (Track 3, slice C1) so the unified `ReceiptLineItemsCard` and the
 * review body can share it without importing the dialog component. The
 * clarify dialog itself is slated for deletion in slice C3 (old plan D3).
 */

import type { ReceiptLineItem } from '@my-eb-app/shared/schemas/budget-tracker';

/**
 * A product line the scan could not confidently place: no canonical, or the
 * catch-all 'other'. Reductions are never "unclear" (they are not products).
 */
export function isUnclearLine(l: ReceiptLineItem): boolean {
  return !l.disc && (!l.prod || l.prod === 'other');
}
