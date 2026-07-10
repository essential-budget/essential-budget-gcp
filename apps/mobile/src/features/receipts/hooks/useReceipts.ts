/**
 * Receipts list state hook (receipt plan 1, Phase 2; infinite scroll 7.4).
 *
 * Server-driven, paged model for BOTH the default and any sorted/filtered view
 * (mirrors the History tab): the list fetches one page at a time via
 * ReceiptApiService.queryList and accumulates pages as the user scrolls, so a
 * budget with thousands of receipts after a backfill is fully reachable.
 * Pages resume via the backend's keyset `next` token (value-based, so
 * concurrent inserts cannot shift page boundaries the way an offset does). A
 * monotonic token drops a stale page whenever a filter change, budget change,
 * or SSE-driven refetch overlaps an in-flight fetch (UI race guard, CLAUDE.md
 * rule 8). "There may be more" is a full page (count === page size); a short
 * page is the end, so paging needs no COUNT query.
 *
 * Liveness without optimistic cache mutation: every receipt SSE event for the
 * budget fires receiptApiService.receiptsChanged$, which refetches the loaded
 * range (page 0..current length) and replaces it, so new scans, parse
 * completions, and deletes reflect without losing the user's scroll depth.
 * The SSE-backed list cache (loadList / currentList) is left intact for its
 * other consumers (RefundLinkSection, the bulk backfill flow); this hook no
 * longer reads it.
 *
 * The processing-card poll fallback (plan 7.5) still runs over the paged list:
 * a receipt stuck in 'P' with no event within ~30s refreshes THAT receipt once,
 * then goes passive - a missed parse-completion must never leave an eternal
 * spinner.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import type { Receipt } from '@my-eb-app/shared/schemas/budget-tracker';
import {
  receiptApiService,
  isActiveReceiptQuery,
  type ReceiptListQuery,
} from '../services/ReceiptApiService';

export const PROCESSING_POLL_TIMEOUT_MS = 30_000;

/** Rows fetched per page for infinite scroll. The backend caps a page at 500. */
export const RECEIPT_LIST_PAGE_SIZE = 50;

/** SSE bursts (multi-scan, a wave of parse completions, a finished backfill)
 * coalesce into one refetch of the loaded range rather than one per event. */
export const RECEIPT_LIST_REFETCH_DEBOUNCE_MS = 250;

export function useReceipts(budgetId: string) {
  const [receipts, setReceipts] = useState<Receipt[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Server-side sort/filter (Plan 1 7.4). The default ({}) is date desc, no
  // filter; any non-default query is "filtered" (drives the UI label + empty
  // copy). Both default and filtered views page through the same query path.
  const [query, setQueryState] = useState<ReceiptListQuery>({});

  // Monotonic fetch token: every reset (budget/query change) and every
  // SSE-driven range refetch bumps it; an in-flight loadMore or refetch whose
  // token no longer matches drops its result, so a stale page can never clobber
  // a newer one (CLAUDE.md rule 8).
  const fetchToken = useRef(0);
  // Mirror of `receipts` so the paging callbacks read the current length/ids
  // without being re-created (and re-subscribed) on every appended page.
  const receiptsRef = useRef<Receipt[]>(receipts);
  useEffect(() => {
    receiptsRef.current = receipts;
  }, [receipts]);
  // In-flight guard for loadMore (a ref, not state, so a fast second scroll
  // cannot slip past a stale closure).
  const loadingMoreRef = useRef(false);
  // Keyset paging: the `next` token from the latest page/refetch response.
  // loadMore echoes it verbatim; the boundary is value-based (last row's sort
  // key + id), so a prepended insertReceipt row or an SSE-driven refetch can
  // never shift it the way an offset shifts.
  const nextCursorRef = useRef<string | null>(null);

  const active = isActiveReceiptQuery(query);

  // Page 0: the reset path (mount, budget change, query change, manual reload).
  // Clears the accumulated rows and replaces them with the first page.
  const loadPage0 = useCallback(async () => {
    const token = ++fetchToken.current;
    loadingMoreRef.current = false;
    setIsLoading(true);
    setError(null);
    try {
      const { receipts: rows, next } = await receiptApiService.queryList(
        budgetId,
        query,
        RECEIPT_LIST_PAGE_SIZE,
      );
      if (token !== fetchToken.current) return;
      setReceipts(rows);
      nextCursorRef.current = next;
      setHasMore(rows.length === RECEIPT_LIST_PAGE_SIZE && next !== null);
    } catch (loadError) {
      if (token !== fetchToken.current) return;
      setError(
        loadError instanceof Error
          ? loadError.message
          : 'Failed to load receipts',
      );
      setReceipts([]);
      setHasMore(false);
    } finally {
      if (token === fetchToken.current) {
        setIsLoading(false);
        setIsLoadingMore(false);
      }
    }
  }, [budgetId, query]);

  // A filter must not leak across budgets. Reset it only on a REAL budget change
  // (not the initial mount), and only when a filter is actually active: the
  // functional updater returns the SAME reference for the default view so React
  // bails out and the page-0 effect fires just once for the new budget.
  const prevBudgetRef = useRef(budgetId);
  useEffect(() => {
    if (prevBudgetRef.current !== budgetId) {
      prevBudgetRef.current = budgetId;
      setQueryState((q) => (isActiveReceiptQuery(q) ? {} : q));
    }
  }, [budgetId]);

  // Initial load + reload to page 0 whenever the budget or active query changes.
  useEffect(() => {
    void loadPage0();
  }, [loadPage0]);

  // Append the next page (infinite scroll). Echoes the latest `next` token;
  // the token check drops the append if a reset/refetch landed first.
  const loadMore = useCallback(async () => {
    if (loadingMoreRef.current || isLoading || !hasMore) return;
    // No boundary token means there is nothing to resume from (hasMore should
    // already be false); never fall through to a cursorless fetch, which would
    // re-append page 1.
    const cursor = nextCursorRef.current;
    if (!cursor) return;
    loadingMoreRef.current = true;
    const token = fetchToken.current;
    setIsLoadingMore(true);
    try {
      const { receipts: page, next } = await receiptApiService.queryList(
        budgetId,
        query,
        RECEIPT_LIST_PAGE_SIZE,
        cursor,
      );
      if (token !== fetchToken.current) return;
      setReceipts((prev) => [...prev, ...page]);
      nextCursorRef.current = next;
      setHasMore(page.length === RECEIPT_LIST_PAGE_SIZE && next !== null);
    } catch {
      // Keep what we have; the cursor is untouched, so the next scroll
      // retries the same boundary.
    } finally {
      loadingMoreRef.current = false;
      if (token === fetchToken.current) setIsLoadingMore(false);
    }
  }, [budgetId, query, hasMore, isLoading]);

  // Refetch the whole loaded range and replace it in place (SSE-driven). It
  // does not RAISE `isLoading` (it is a background refresh that keeps rows and
  // scroll depth in place), but it must still SETTLE the loading flags when it
  // holds the latest token: bumping the token invalidates an in-flight
  // loadPage0, whose finally then skips its own cleanup - without the finally
  // below, an SSE event racing the initial load stranded `isLoading` true
  // forever (blank list, empty-state never shown, infinite scroll disabled).
  // Page-aligns the limit so a short result correctly ends the list.
  const refetchLoaded = useCallback(async () => {
    const token = ++fetchToken.current;
    const currentLen = receiptsRef.current.length;
    const limit = Math.max(
      RECEIPT_LIST_PAGE_SIZE,
      Math.ceil(currentLen / RECEIPT_LIST_PAGE_SIZE) * RECEIPT_LIST_PAGE_SIZE,
    );
    try {
      const { receipts: rows, next } = await receiptApiService.queryList(
        budgetId,
        query,
        limit,
      );
      if (token !== fetchToken.current) return;
      setReceipts(rows);
      // The refetched range ends at a new last row; its token replaces the
      // old boundary so the next scroll continues from the refreshed state.
      nextCursorRef.current = next;
      setHasMore(rows.length === limit && next !== null);
    } catch (refetchError) {
      if (token !== fetchToken.current) return;
      // With rows on screen, stay silent (reconnect/focus healing is the
      // backstop). With NO rows yet (this refetch displaced the initial load),
      // surface the failure so the page offers a retry instead of a false
      // "no receipts" empty state.
      if (receiptsRef.current.length === 0) {
        setError(
          refetchError instanceof Error
            ? refetchError.message
            : 'Failed to load receipts',
        );
      }
    } finally {
      if (token === fetchToken.current) {
        setIsLoading(false);
        setIsLoadingMore(false);
      }
    }
  }, [budgetId, query]);

  // Instant processing row (async-offload plan Track 2, D12): prepend the real
  // receipt the upload 201 returned so its 'P' card shows at HTTP time instead
  // of after the receipt.created SSE round-trip. No rollback machinery: the
  // row already exists server-side, and the next SSE-driven refetchLoaded
  // replaces the paged state wholesale, which also dedupes the insert. Bumping
  // the fetch token invalidates any in-flight page fetch so a stale result
  // cannot clobber the prepend (D12a); the flags are settled here for the same
  // reason refetchLoaded's finally settles them - the displaced in-flight
  // fetch skips its own cleanup once its token no longer matches.
  const insertReceipt = useCallback((receipt: Receipt) => {
    fetchToken.current += 1;
    loadingMoreRef.current = false;
    setReceipts((prev) =>
      prev.some((r) => r.id === receipt.id) ? prev : [receipt, ...prev],
    );
    setIsLoading(false);
    setIsLoadingMore(false);
    // A row on screen supersedes a failed-list error state; the SSE-driven
    // refetch (receipt.created is moments away) restores the full list.
    setError(null);
  }, []);

  // Keep the list live: a receipt SSE event for this budget (or a reconnect
  // invalidation, signalled as null) refetches the loaded range. Debounced so a
  // burst (multi-scan, a finished backfill) collapses into one refetch.
  const refetchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    const sub = receiptApiService.receiptsChanged$.subscribe((changed) => {
      if (changed !== null && changed !== budgetId) return;
      if (refetchTimer.current) clearTimeout(refetchTimer.current);
      refetchTimer.current = setTimeout(() => {
        refetchTimer.current = null;
        void refetchLoaded();
      }, RECEIPT_LIST_REFETCH_DEBOUNCE_MS);
    });
    return () => {
      sub.unsubscribe();
      if (refetchTimer.current) {
        clearTimeout(refetchTimer.current);
        refetchTimer.current = null;
      }
    };
  }, [budgetId, refetchLoaded]);

  // Processing-card poll fallback: one poll per stuck receipt, then passive.
  // Each stuck 'P' receipt schedules its OWN ~30s timer keyed by id, so an
  // unrelated state change (frequent on an active budget) cannot clear a pending
  // poll before it fires. The refreshed row is merged straight into the paged
  // state (the hook no longer reads the SSE cache).
  const polledIds = useRef(new Set<string>());
  const pollTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  useEffect(() => {
    const pendingIds = new Set(
      receipts.filter((r) => r.pst === 'P').map((r) => r.id),
    );

    for (const id of pendingIds) {
      if (pollTimers.current.has(id) || polledIds.current.has(id)) continue;
      const timer = setTimeout(() => {
        pollTimers.current.delete(id);
        polledIds.current.add(id);
        void receiptApiService
          .refreshOne(budgetId, id)
          .then((fresh) => {
            setReceipts((prev) =>
              prev.map((r) =>
                r.id === fresh.id && (fresh.ver ?? 0) >= (r.ver ?? 0)
                  ? fresh
                  : r,
              ),
            );
          })
          .catch(() => {
            // passive after the single poll; reaper + reconnect heal the rest
          });
      }, PROCESSING_POLL_TIMEOUT_MS);
      pollTimers.current.set(id, timer);
    }

    // Cancel a pending poll for a receipt that is no longer stuck (parse
    // completed before the timeout): its timer is moot.
    for (const [id, timer] of pollTimers.current) {
      if (!pendingIds.has(id)) {
        clearTimeout(timer);
        pollTimers.current.delete(id);
      }
    }
  }, [receipts, budgetId]);

  // Clear every pending poll timer on unmount.
  useEffect(() => {
    const timers = pollTimers.current;
    return () => {
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
    };
  }, []);

  return {
    receipts,
    isLoading,
    isLoadingMore,
    hasMore,
    error,
    loadMore,
    // Instant processing row: prepend the receipt an upload 201 just returned.
    insertReceipt,
    // Reset to page 0 with the current query (post-batch refresh, manual retry).
    reload: loadPage0,
    query,
    setQuery: setQueryState,
    isFiltered: active,
  };
}
