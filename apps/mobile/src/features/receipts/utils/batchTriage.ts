/**
 * Triage grouping (Plan 3 section 5). Splits a batch's receipts into the
 * worklists the triage screen renders. A duplicate (held OR fingerprint-
 * flagged) always goes to Duplicates - that side-by-side keep/discard
 * decision takes precedence over the needs-review queue, so a flagged
 * receipt is never asked about twice.
 *
 * Pure function: unit-tested without the modal.
 */

import type { Receipt } from '@my-eb-app/shared/schemas/budget-tracker';
import type { ReceiptMatchCandidate } from '../services/ReceiptApiService';

export interface BatchTriageGroups {
  /** pst 'C', confident, not a duplicate - filed automatically. */
  saved: Receipt[];
  /** pst 'C', low confidence / non-reconciling - must be verified. */
  needsReview: Receipt[];
  /** held ('H') or fingerprint-flagged - keep/discard, side by side. */
  duplicates: Receipt[];
  /** pst 'F' - kept, retryable without re-upload. */
  failed: Receipt[];
  /** pst 'P' - still parsing/queued (shown as a progress line, not a group). */
  pending: Receipt[];
}

export function groupBatchReceipts(receipts: Receipt[]): BatchTriageGroups {
  const groups: BatchTriageGroups = {
    saved: [],
    needsReview: [],
    duplicates: [],
    failed: [],
    pending: [],
  };
  for (const r of receipts) {
    if (r.dupeOf || r.pst === 'H') groups.duplicates.push(r);
    else if (r.pst === 'F') groups.failed.push(r);
    else if (r.pst === 'P') groups.pending.push(r);
    else if (r.pst === 'C' && r.review) groups.needsReview.push(r);
    else groups.saved.push(r);
  }
  return groups;
}

/**
 * Default-checked set for the "Matched events" bulk-accept list (Plan 3
 * section 4 step 6): high-confidence matches are pre-selected so the common
 * case is one tap; medium (matcher) matches start unchecked, an explicit
 * opt-in. Pure - unit-tested without the modal.
 */
export function defaultSelectedMatchIds(
  candidates: ReceiptMatchCandidate[],
): Set<string> {
  return new Set(
    candidates
      .filter((c) => c.suggestion.confidence === 'high')
      .map((c) => c.receiptId),
  );
}
