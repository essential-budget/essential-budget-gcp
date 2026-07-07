/**
 * Client-side "Reading receipt…" placeholder (instant-upload plan, IP1-IP7).
 *
 * The instant a user picks/takes a receipt image, ReceiptsPage shows a
 * processing card BEFORE the upload POST is even sent, so the feedback never
 * waits on the backend. That card is a synthetic, ephemeral Receipt in
 * `pst:'P'` - the exact state ReceiptListItem renders as the "Reading receipt…"
 * card (IP3), so it is visually identical to a real processing row with no new
 * component divergence.
 *
 * The placeholder carries a clearly-synthetic `pending:<n>` id (IP7) that is
 * NEVER sent to the backend and never collides with a real receipt id (those
 * are UUIDs). It lives only in ReceiptsPage's `uploadingPlaceholders` list
 * (IP2), so a concurrent SSE-driven `refetchLoaded()` of useReceipts cannot
 * wipe an in-flight upload's card. It is dropped on handoff to the real 201 row
 * (IP4) or on upload error (IP5).
 */
import type { Receipt } from '@my-eb-app/shared/schemas/budget-tracker';
import type { ReceiptCaptureSource } from '../hooks/useReceiptCapture';

/** Prefix marking an id as a client-only upload placeholder (IP7). */
const UPLOAD_PLACEHOLDER_ID_PREFIX = 'pending:';

/**
 * Build the ephemeral `pst:'P'` receipt the list renders as an instant
 * "Reading receipt…" card. Only the fields the processing-card render path
 * reads (`pst`) are load-bearing; the rest just satisfy the Receipt shape.
 * `counter` is a monotonic per-page value so successive temp ids never collide.
 */
export function createUploadPlaceholder(
  counter: number,
  budgetId: string,
  src: ReceiptCaptureSource,
): Receipt {
  const now = new Date();
  return {
    id: `${UPLOAD_PLACEHOLDER_ID_PREFIX}${counter}`,
    bgt: budgetId,
    cre: now,
    upd: now,
    ver: 1,
    pst: 'P',
    cur: 'USD',
    src,
    dismissed: [],
    lineCount: 0,
    corrected: false,
    review: false,
    segs: 1,
    pdf: false,
  };
}
