/**
 * Build review markers (receipt-first workflow, D6 prompt discipline).
 *
 * Two per-budget, per-device markers in localStorage (the ShoppingFirstRunCard
 * precedent) keep the receipt-first prompts quiet:
 *
 * - **Auto-open marker.** Entering Setup on a receipts-first budget whose
 *   proposal is 'ready' opens the Build review directly ONCE. After that,
 *   no automatic modal ever again (D6), whether the user built or canceled.
 *
 * - **Last-reviewed marker.** The receipt count the budget had the last time
 *   the user OPENED the Build review (from any surface: Setup's card, the
 *   Receipts journey card, or the auto-open). Setup's card shows its change
 *   badge only when receipts have arrived since (D6: "new receipts since the
 *   last build/review"), never on a timer.
 *
 * When localStorage is unavailable (private mode, disabled storage) the
 * failed write falls back to an in-memory record, so within one app session
 * a prompt still never repeats; a fresh session may then prompt once more,
 * which errs on the harmless side. Markers key on the budget id (unique per
 * budget), so a device shared across accounts can never leak more than a
 * receipt COUNT between users.
 */

const AUTO_OPENED_PREFIX = 'receiptBuild.autoOpened.';
const REVIEWED_PREFIX = 'receiptBuild.reviewedReceipts.';

// Session fallbacks, populated ONLY when a localStorage write fails.
const sessionAutoOpened = new Set<string>();
const sessionReviewed = new Map<string, number>();

/** Has the Build review ever auto-opened for this budget on this device? */
export function hasAutoOpenedBuildReview(budgetId: string): boolean {
  if (sessionAutoOpened.has(budgetId)) return true;
  try {
    return localStorage.getItem(`${AUTO_OPENED_PREFIX}${budgetId}`) === 'true';
  } catch {
    return false;
  }
}

/** Record that the D6 auto-open fired; it never fires again (D6). */
export function recordBuildReviewAutoOpened(budgetId: string): void {
  try {
    localStorage.setItem(`${AUTO_OPENED_PREFIX}${budgetId}`, 'true');
  } catch {
    // Private mode / storage disabled: remember for this session only.
    sessionAutoOpened.add(budgetId);
  }
}

/**
 * The budget's receipt count when the user last opened the Build review on
 * this device, or null when they never have.
 */
export function lastReviewedReceiptCount(budgetId: string): number | null {
  const session = sessionReviewed.get(budgetId) ?? null;
  try {
    const raw = localStorage.getItem(`${REVIEWED_PREFIX}${budgetId}`);
    if (raw !== null) {
      const parsed = Number.parseInt(raw, 10);
      if (Number.isFinite(parsed)) return parsed;
    }
    return session;
  } catch {
    return session;
  }
}

/** Record a Build review open: the badge's "last reviewed" baseline. */
export function recordBuildReviewSeen(
  budgetId: string,
  receipts: number,
): void {
  try {
    localStorage.setItem(`${REVIEWED_PREFIX}${budgetId}`, String(receipts));
  } catch {
    // Private mode / storage disabled: remember for this session only.
    sessionReviewed.set(budgetId, receipts);
  }
}

/**
 * Should Setup's card carry the change badge? Only when new receipts have
 * arrived since the last build/review (D6). A device that has never opened
 * the review (marker null) shows the badge: the actionable diff exists and
 * this device has not reviewed it.
 */
export function hasNewReceiptsSinceReview(
  budgetId: string,
  currentReceipts: number,
): boolean {
  const reviewed = lastReviewedReceiptCount(budgetId);
  return reviewed === null || currentReceipts > reviewed;
}
