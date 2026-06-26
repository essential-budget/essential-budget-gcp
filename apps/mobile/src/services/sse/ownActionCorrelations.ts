/**
 * Own-action correlation registry (D9 / slice 7b-2).
 *
 * A small, dedicated record of the correlation IDs THIS client minted for its
 * own mutations. The balance-change toast (and any future own-action SSE
 * feature) uses it to answer "did I cause this change?" so a co-editor's
 * change on a shared budget never toasts at this user.
 *
 * Why a separate registry (not the optimistic store or the confirmation
 * tracker): both of those DELETE an entry the moment they finish their job -
 * `EntityStateStore.confirmOptimistic` on the confirming SSE event, and
 * `MutationConfirmationTracker.handleEvent` likewise. A balance toast is
 * debounced (~500ms) and fires AFTER those have already cleared the entry, and
 * a balance-moving mutation (e.g. the receipt confirm) registers SSE
 * confirmation but NOT optimistic state, so neither lifecycle is a reliable
 * "is this mine" source at toast time. This registry instead keeps a
 * short-lived, lifecycle-independent record keyed by correlation ID, pruned by
 * TTL and a hard cap so it can never grow unbounded.
 *
 * Correlation IDs are globally unique (`generateCorrelationId` = timestamp +
 * random), so there is no reuse/collision risk across the TTL window.
 */

/** How long a minted correlation ID stays "mine". Generously covers the
 * HTTP round-trip + SSE propagation + the 500ms toast debounce. */
const TTL_MS = 30_000;

/** Hard cap on retained IDs (defence against a pathological mutation burst). */
const MAX_ENTRIES = 200;

/** correlationId -> mint timestamp (ms). Module-level: one registry per app. */
const issued = new Map<string, number>();

/** Drop expired entries, then enforce the cap by evicting the oldest. */
function prune(now: number): void {
  for (const [id, ts] of issued) {
    if (now - ts > TTL_MS) issued.delete(id);
  }
  if (issued.size > MAX_ENTRIES) {
    // Map preserves insertion order, so the leading keys are the oldest.
    const overflow = issued.size - MAX_ENTRIES;
    let removed = 0;
    for (const id of issued.keys()) {
      if (removed >= overflow) break;
      issued.delete(id);
      removed += 1;
    }
  }
}

/**
 * Record a correlation ID this client just minted for one of its own
 * mutations. Call once at mint time (see `useApiRequest`).
 */
export function recordOwnAction(correlationId: string): void {
  const now = Date.now();
  issued.set(correlationId, now);
  prune(now);
}

/**
 * Did THIS client mint `correlationId` within the TTL window? Returns false
 * for an absent/expired/foreign ID (and lazily evicts an expired hit).
 */
export function isOwnAction(correlationId: string | undefined): boolean {
  if (!correlationId) return false;
  const ts = issued.get(correlationId);
  if (ts === undefined) return false;
  if (Date.now() - ts > TTL_MS) {
    issued.delete(correlationId);
    return false;
  }
  return true;
}

/** @internal Clear the registry between tests. */
export function _resetOwnActionsForTesting(): void {
  issued.clear();
}
