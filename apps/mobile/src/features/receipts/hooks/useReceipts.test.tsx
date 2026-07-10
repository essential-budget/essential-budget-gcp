/**
 * Unit tests: useReceipts server-driven paging + liveness (receipt plan 1,
 * 7.4 infinite scroll, 7.5 reliability rules).
 *
 * Covers: page-0 load, loadMore appending the next page, hasMore flipping on a
 * short page, reset-to-page-0 on a query or budget change, the SSE-driven
 * refetch of the loaded range (debounced, scroll depth preserved), and the
 * processing-card poll fallback merging a refreshed row into the paged list.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import type { Receipt } from '@my-eb-app/shared/schemas/budget-tracker';

const { mockService, changedSubject } = vi.hoisted(() => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { Subject } = require('rxjs');
  const changedSubject = new Subject();
  return {
    changedSubject,
    mockService: {
      receiptsChanged$: changedSubject.asObservable(),
      queryList: vi.fn(),
      refreshOne: vi.fn(),
    },
  };
});

vi.mock('../services/ReceiptApiService', () => ({
  receiptApiService: mockService,
  // Faithful copy of the real predicate so isFiltered assertions hold without
  // importing the real module (which would spin up the SSE singleton).
  isActiveReceiptQuery: (q: Record<string, unknown>) =>
    Boolean(
      q.attachment ||
        q.merchant ||
        q.account ||
        q.notItemized ||
        q.review ||
        (q.sort && q.sort !== 'date') ||
        (q.dir && q.dir !== 'desc'),
    ),
}));

import {
  useReceipts,
  PROCESSING_POLL_TIMEOUT_MS,
  RECEIPT_LIST_PAGE_SIZE,
  RECEIPT_LIST_REFETCH_DEBOUNCE_MS,
} from './useReceipts';

function makeReceipt(overrides: Partial<Receipt> = {}): Receipt {
  return {
    id: 'r-1',
    bgt: 'b-1',
    ver: 1,
    pst: 'C',
    cur: 'USD',
    lineCount: 0,
    review: false,
    dismissed: [],
    corrected: false,
    segs: 1,
    cre: new Date(),
    upd: new Date(),
    ...overrides,
  } as Receipt;
}

/** A page of `n` distinct receipts (unique ids so appends never dedupe away). */
function page(
  n: number,
  prefix = 'r',
  extra: Partial<Receipt> = {},
): Receipt[] {
  return Array.from({ length: n }, (_, i) =>
    makeReceipt({ id: `${prefix}-${i}`, ...extra }),
  );
}

/** A page response; `next` is the keyset token (null = nothing to resume). */
const result = (
  receipts: Receipt[],
  reviewCount = 0,
  next: string | null = receipts.length > 0 ? 'cur-next' : null,
) => ({
  receipts,
  reviewCount,
  next,
});

/** Flush pending microtasks (a resolved queryList) under fake timers. */
async function flush() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
}

type PageResult = {
  receipts: Receipt[];
  reviewCount: number;
  next: string | null;
};

/** A queryList promise whose resolution we control, to hold a fetch in flight. */
function deferred(): {
  promise: Promise<PageResult>;
  resolve: (value: PageResult) => void;
} {
  let resolve!: (value: PageResult) => void;
  const promise = new Promise<PageResult>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

beforeEach(() => {
  vi.useFakeTimers();
  mockService.queryList.mockReset().mockResolvedValue(result([]));
  mockService.refreshOne.mockReset().mockResolvedValue(makeReceipt());
});

afterEach(() => {
  vi.useRealTimers();
});

describe('useReceipts page-0 load', () => {
  it('loads the first page on mount with hasMore', async () => {
    mockService.queryList.mockResolvedValueOnce(result(page(50), 3));
    const { result: hook } = renderHook(() => useReceipts('b-1'));
    await flush();

    expect(mockService.queryList).toHaveBeenCalledWith(
      'b-1',
      {},
      RECEIPT_LIST_PAGE_SIZE,
    );
    expect(hook.current.receipts).toHaveLength(50);
    expect(hook.current.hasMore).toBe(true); // a full page may have more
    expect(hook.current.isLoading).toBe(false);
    expect(hook.current.isFiltered).toBe(false);
  });

  it('a short first page ends the list (hasMore false)', async () => {
    mockService.queryList.mockResolvedValueOnce(result(page(12), 0));
    const { result: hook } = renderHook(() => useReceipts('b-1'));
    await flush();
    expect(hook.current.receipts).toHaveLength(12);
    expect(hook.current.hasMore).toBe(false);
  });

  it('surfaces a load error and clears the list', async () => {
    mockService.queryList.mockRejectedValueOnce(new Error('boom'));
    const { result: hook } = renderHook(() => useReceipts('b-1'));
    await flush();
    expect(hook.current.error).toBe('boom');
    expect(hook.current.receipts).toHaveLength(0);
    expect(hook.current.isLoading).toBe(false);
  });
});

describe('useReceipts loadMore', () => {
  it('appends the next page via the previous `next` token and flips hasMore on a short page', async () => {
    mockService.queryList
      .mockResolvedValueOnce(result(page(50, 'a'), 0, 'cur-p1')) // page 0 (full)
      .mockResolvedValueOnce(result(page(10, 'b'))); // loadMore (short)
    const { result: hook } = renderHook(() => useReceipts('b-1'));
    await flush();
    expect(hook.current.hasMore).toBe(true);

    await act(async () => {
      await hook.current.loadMore();
    });

    expect(mockService.queryList).toHaveBeenNthCalledWith(
      2,
      'b-1',
      {},
      RECEIPT_LIST_PAGE_SIZE,
      'cur-p1', // the token page 0 returned
    );
    expect(hook.current.receipts).toHaveLength(60);
    expect(hook.current.hasMore).toBe(false);
  });

  it('does not fetch again once the list is exhausted', async () => {
    mockService.queryList.mockResolvedValueOnce(result(page(20, 'a'))); // short -> end
    const { result: hook } = renderHook(() => useReceipts('b-1'));
    await flush();
    expect(hook.current.hasMore).toBe(false);

    await act(async () => {
      await hook.current.loadMore();
    });
    expect(mockService.queryList).toHaveBeenCalledTimes(1); // loadMore was a no-op
  });

  it('a full page with a null token still ends the list', async () => {
    // Defensive: without a boundary there is nothing to resume from, so a
    // cursorless loadMore (which would re-append page 1) must be unreachable.
    mockService.queryList.mockResolvedValueOnce(result(page(50, 'a'), 0, null));
    const { result: hook } = renderHook(() => useReceipts('b-1'));
    await flush();
    expect(hook.current.hasMore).toBe(false);
  });

  it('continues from the refetched range boundary, not the pre-refetch one', async () => {
    mockService.queryList
      .mockResolvedValueOnce(result(page(50, 'a'), 0, 'cur-old')) // page 0
      .mockResolvedValueOnce(result(page(50, 'c'), 0, 'cur-fresh')) // SSE refetch
      .mockResolvedValueOnce(result(page(10, 'd'))); // loadMore
    const { result: hook } = renderHook(() => useReceipts('b-1'));
    await flush();

    act(() => changedSubject.next('b-1'));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(RECEIPT_LIST_REFETCH_DEBOUNCE_MS + 5);
    });

    await act(async () => {
      await hook.current.loadMore();
    });
    expect(mockService.queryList).toHaveBeenNthCalledWith(
      3,
      'b-1',
      {},
      RECEIPT_LIST_PAGE_SIZE,
      'cur-fresh', // the refreshed range's boundary
    );
  });
});

describe('useReceipts reset on query / budget change', () => {
  it('a query change resets to page 0 and replaces the accumulated rows', async () => {
    mockService.queryList
      .mockResolvedValueOnce(result(page(50, 'a'))) // page 0 default
      .mockResolvedValueOnce(result(page(10, 'b'))) // loadMore
      .mockResolvedValueOnce(result(page(5, 'c'))); // page 0 filtered
    const { result: hook } = renderHook(() => useReceipts('b-1'));
    await flush();
    await act(async () => {
      await hook.current.loadMore();
    });
    expect(hook.current.receipts).toHaveLength(60);

    act(() => hook.current.setQuery({ sort: 'amount' }));
    await flush();

    expect(hook.current.receipts).toHaveLength(5); // replaced, not 65
    expect(hook.current.isFiltered).toBe(true);
    expect(mockService.queryList).toHaveBeenLastCalledWith(
      'b-1',
      { sort: 'amount' },
      RECEIPT_LIST_PAGE_SIZE,
    );
  });

  it('a budget change reloads page 0 for the new budget', async () => {
    mockService.queryList.mockImplementation((bid: string) =>
      Promise.resolve(
        bid === 'b-2' ? result(page(3, 'b')) : result(page(50, 'a'), 1),
      ),
    );
    const { result: hook, rerender } = renderHook(({ id }) => useReceipts(id), {
      initialProps: { id: 'b-1' },
    });
    await flush();
    expect(hook.current.receipts).toHaveLength(50);

    rerender({ id: 'b-2' });
    await flush();

    expect(mockService.queryList).toHaveBeenLastCalledWith(
      'b-2',
      {},
      RECEIPT_LIST_PAGE_SIZE,
    );
    expect(hook.current.receipts).toHaveLength(3);
  });
});

describe('useReceipts SSE-driven refetch', () => {
  it('refetches the loaded range (debounced) without losing scroll depth', async () => {
    mockService.queryList
      .mockResolvedValueOnce(result(page(50, 'a'), 4)) // page 0
      .mockResolvedValueOnce(result(page(30, 'b'), 4)) // loadMore -> 80, end
      .mockResolvedValueOnce(result(page(79, 'c'), 2)); // refetch range
    const { result: hook } = renderHook(() => useReceipts('b-1'));
    await flush();
    await act(async () => {
      await hook.current.loadMore();
    });
    expect(hook.current.receipts).toHaveLength(80);
    expect(hook.current.hasMore).toBe(false);

    act(() => changedSubject.next('b-1'));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(RECEIPT_LIST_REFETCH_DEBOUNCE_MS - 1);
    });
    expect(mockService.queryList).toHaveBeenCalledTimes(2); // still debouncing

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2);
    });
    // Refetched the whole loaded range, page-aligned (ceil(80/50)*50 = 100),
    // from the top (no cursor).
    expect(mockService.queryList).toHaveBeenNthCalledWith(3, 'b-1', {}, 100);
    expect(hook.current.receipts).toHaveLength(79); // a delete reflected
  });

  it('coalesces a burst of receipt changes into a single refetch', async () => {
    mockService.queryList.mockResolvedValue(result(page(50, 'a')));
    renderHook(() => useReceipts('b-1'));
    await flush();
    expect(mockService.queryList).toHaveBeenCalledTimes(1);

    act(() => {
      changedSubject.next('b-1');
      changedSubject.next('b-1');
      changedSubject.next(null); // reconnect invalidation counts as this budget
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(RECEIPT_LIST_REFETCH_DEBOUNCE_MS + 5);
    });
    expect(mockService.queryList).toHaveBeenCalledTimes(2); // one refetch
  });

  it('ignores a receipt change for a different budget', async () => {
    mockService.queryList.mockResolvedValue(result(page(50, 'a')));
    renderHook(() => useReceipts('b-1'));
    await flush();
    expect(mockService.queryList).toHaveBeenCalledTimes(1);

    act(() => changedSubject.next('b-OTHER'));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(RECEIPT_LIST_REFETCH_DEBOUNCE_MS + 10);
    });
    expect(mockService.queryList).toHaveBeenCalledTimes(1); // no refetch
  });
});

describe('useReceipts race safety + concurrency (rule 8)', () => {
  it('drops a stale loadMore page when a query-change reset lands first', async () => {
    const heldLoadMore = deferred();
    mockService.queryList
      .mockResolvedValueOnce(result(page(50, 'a'))) // page 0 default
      .mockReturnValueOnce(heldLoadMore.promise) // loadMore, held in flight
      .mockResolvedValueOnce(result(page(5, 'c'))); // page 0 after the filter
    const { result: hook } = renderHook(() => useReceipts('b-1'));
    await flush();

    // Start loadMore, then change the filter before it resolves.
    let loadMoreCall: Promise<void> = Promise.resolve();
    act(() => {
      loadMoreCall = hook.current.loadMore();
    });
    act(() => hook.current.setQuery({ sort: 'amount' }));
    await flush();
    expect(hook.current.receipts).toHaveLength(5);

    // The stale loadMore now resolves; its page must be dropped, not appended.
    await act(async () => {
      heldLoadMore.resolve(result(page(50, 'b')));
      await loadMoreCall;
    });
    expect(hook.current.receipts).toHaveLength(5); // not 55
  });

  it('ignores a second loadMore while one is already in flight', async () => {
    const heldLoadMore = deferred();
    mockService.queryList
      .mockResolvedValueOnce(result(page(50, 'a'))) // page 0
      .mockReturnValueOnce(heldLoadMore.promise); // first loadMore, held
    const { result: hook } = renderHook(() => useReceipts('b-1'));
    await flush();

    let calls: Array<Promise<void>> = [];
    act(() => {
      calls = [hook.current.loadMore(), hook.current.loadMore()];
    });
    // Only the first issued a fetch (page 0 + one loadMore = 2 total).
    expect(mockService.queryList).toHaveBeenCalledTimes(2);

    await act(async () => {
      heldLoadMore.resolve(result(page(10, 'b')));
      await Promise.all(calls);
    });
    expect(hook.current.receipts).toHaveLength(60);
  });

  it('keeps the loaded rows when loadMore fails', async () => {
    mockService.queryList
      .mockResolvedValueOnce(result(page(50, 'a')))
      .mockRejectedValueOnce(new Error('net'));
    const { result: hook } = renderHook(() => useReceipts('b-1'));
    await flush();

    await act(async () => {
      await hook.current.loadMore();
    });
    expect(hook.current.receipts).toHaveLength(50); // unchanged
    expect(hook.current.hasMore).toBe(true); // still retryable on the next scroll
    expect(hook.current.isLoadingMore).toBe(false);
  });

  it('reload() resets to page 0 (post-backfill refresh)', async () => {
    mockService.queryList
      .mockResolvedValueOnce(result(page(50, 'a'))) // page 0
      .mockResolvedValueOnce(result(page(10, 'b'))) // loadMore -> 60
      .mockResolvedValueOnce(result(page(7, 'c'))); // reload -> page 0
    const { result: hook } = renderHook(() => useReceipts('b-1'));
    await flush();
    await act(async () => {
      await hook.current.loadMore();
    });
    expect(hook.current.receipts).toHaveLength(60);

    await act(async () => {
      await hook.current.reload();
    });
    expect(hook.current.receipts).toHaveLength(7);
    expect(mockService.queryList).toHaveBeenLastCalledWith(
      'b-1',
      {},
      RECEIPT_LIST_PAGE_SIZE,
    );
  });
});

describe('useReceipts initial-load vs SSE-refetch race (stranded isLoading)', () => {
  it('settles isLoading when an SSE refetch displaces the in-flight initial load', async () => {
    const heldPage0 = deferred();
    mockService.queryList
      .mockReturnValueOnce(heldPage0.promise) // page 0, held in flight
      .mockResolvedValueOnce(result(page(5, 'b'))); // the SSE-driven refetch
    const { result: hook } = renderHook(() => useReceipts('b-1'));
    expect(hook.current.isLoading).toBe(true);

    // A receipt event (or an SSE reconnect) lands mid-initial-load: the
    // refetch bumps the token, displacing page 0.
    act(() => changedSubject.next('b-1'));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(RECEIPT_LIST_REFETCH_DEBOUNCE_MS + 5);
    });

    // The refetch's rows land AND the loading flag settles. It used to stay
    // true forever (blank list, empty-state unreachable, infinite scroll
    // disabled) because page 0's finally saw a stale token.
    expect(hook.current.receipts).toHaveLength(5);
    expect(hook.current.isLoading).toBe(false);

    // The displaced page-0 result is still dropped when it finally resolves.
    await act(async () => {
      heldPage0.resolve(result(page(50, 'a')));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(hook.current.receipts).toHaveLength(5);
    expect(hook.current.isLoading).toBe(false);
  });

  it('surfaces an error (not a false empty state) when the displacing refetch fails with nothing loaded', async () => {
    const heldPage0 = deferred();
    mockService.queryList
      .mockReturnValueOnce(heldPage0.promise) // page 0, held
      .mockRejectedValueOnce(new Error('net down')); // the refetch fails
    const { result: hook } = renderHook(() => useReceipts('b-1'));

    act(() => changedSubject.next('b-1'));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(RECEIPT_LIST_REFETCH_DEBOUNCE_MS + 5);
    });

    expect(hook.current.isLoading).toBe(false);
    expect(hook.current.error).toBe('net down');
  });

  it('a background refetch failure with rows on screen stays silent', async () => {
    mockService.queryList
      .mockResolvedValueOnce(result(page(10, 'a')))
      .mockRejectedValueOnce(new Error('blip'));
    const { result: hook } = renderHook(() => useReceipts('b-1'));
    await flush();
    expect(hook.current.receipts).toHaveLength(10);

    act(() => changedSubject.next('b-1'));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(RECEIPT_LIST_REFETCH_DEBOUNCE_MS + 5);
    });
    expect(hook.current.error).toBeNull();
    expect(hook.current.receipts).toHaveLength(10);
  });
});

describe('useReceipts processing-card poll', () => {
  it('polls a stuck processing receipt once and merges the refreshed row', async () => {
    mockService.queryList.mockResolvedValueOnce(
      result([makeReceipt({ id: 'r-stuck', pst: 'P', ver: 1 })]),
    );
    mockService.refreshOne.mockResolvedValueOnce(
      makeReceipt({ id: 'r-stuck', pst: 'C', ver: 2 }),
    );
    const { result: hook } = renderHook(() => useReceipts('b-1'));
    await flush();
    expect(hook.current.receipts[0].pst).toBe('P');

    await act(async () => {
      await vi.advanceTimersByTimeAsync(PROCESSING_POLL_TIMEOUT_MS + 5);
    });

    expect(mockService.refreshOne).toHaveBeenCalledTimes(1);
    expect(mockService.refreshOne).toHaveBeenCalledWith('b-1', 'r-stuck');
    expect(hook.current.receipts[0].pst).toBe('C'); // merged into the paged list
  });

  it('never arms the poll for a non-processing receipt', async () => {
    mockService.queryList.mockResolvedValueOnce(
      result([makeReceipt({ id: 'r-done', pst: 'C' })]),
    );
    renderHook(() => useReceipts('b-1'));
    await flush();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(PROCESSING_POLL_TIMEOUT_MS * 2);
    });
    expect(mockService.refreshOne).not.toHaveBeenCalled();
  });

  it('polls a still-stuck receipt only once, then stays passive', async () => {
    mockService.queryList.mockResolvedValue(
      result([makeReceipt({ id: 'r-stuck', pst: 'P' })]),
    );
    // The refresh shows it is genuinely still pending (parse really is slow).
    mockService.refreshOne.mockResolvedValue(
      makeReceipt({ id: 'r-stuck', pst: 'P', ver: 2 }),
    );
    renderHook(() => useReceipts('b-1'));
    await flush();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(PROCESSING_POLL_TIMEOUT_MS + 5);
    });
    expect(mockService.refreshOne).toHaveBeenCalledTimes(1);

    // Still pending after the single poll: never polls the same receipt again.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(PROCESSING_POLL_TIMEOUT_MS * 2);
    });
    expect(mockService.refreshOne).toHaveBeenCalledTimes(1);
  });

  it('does not reset a stuck receipt poll when unrelated refetches churn the list', async () => {
    // Regression: the poll effect re-runs on every receipts change. A frequent
    // SSE stream on an active budget must NOT keep re-arming (resetting) the
    // stuck receipt's ~30s timer, or it would never fire. Each refetch keeps
    // r-stuck pending and churns a sibling so the array reference changes.
    let churn = 0;
    mockService.queryList.mockImplementation(() =>
      Promise.resolve(
        result([
          makeReceipt({ id: 'r-stuck', pst: 'P' }),
          makeReceipt({ id: `sibling-${churn++}`, pst: 'C', ver: 9 }),
        ]),
      ),
    );
    mockService.refreshOne.mockResolvedValue(
      makeReceipt({ id: 'r-stuck', pst: 'C', ver: 2 }),
    );
    renderHook(() => useReceipts('b-1'));
    await flush();

    for (let i = 0; i < 5; i++) {
      await act(async () => {
        changedSubject.next('b-1');
        await vi.advanceTimersByTimeAsync(PROCESSING_POLL_TIMEOUT_MS / 6);
      });
    }
    // Just past the original 30s from when r-stuck first appeared.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(PROCESSING_POLL_TIMEOUT_MS / 6 + 5);
    });

    expect(mockService.refreshOne).toHaveBeenCalledTimes(1);
    expect(mockService.refreshOne).toHaveBeenCalledWith('b-1', 'r-stuck');
  });

  it('cancels the poll when a refetch shows the parse completed before the timeout', async () => {
    mockService.queryList
      .mockResolvedValueOnce(result([makeReceipt({ id: 'r-fast', pst: 'P' })])) // page 0
      .mockResolvedValueOnce(
        result([makeReceipt({ id: 'r-fast', pst: 'C', ver: 2 })]),
      ); // parse-complete refetch
    renderHook(() => useReceipts('b-1'));
    await flush();

    await act(async () => {
      changedSubject.next('b-1');
      await vi.advanceTimersByTimeAsync(1000); // past the debounce, before the poll
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(PROCESSING_POLL_TIMEOUT_MS * 2);
    });
    expect(mockService.refreshOne).not.toHaveBeenCalled();
  });
});

describe('useReceipts instant insert on upload 201 (Track 2, D12)', () => {
  it('prepends the processing row immediately, before any SSE event', async () => {
    mockService.queryList.mockResolvedValueOnce(result(page(3, 'a')));
    const { result: hook } = renderHook(() => useReceipts('b-1'));
    await flush();
    expect(mockService.queryList).toHaveBeenCalledTimes(1);

    act(() => {
      hook.current.insertReceipt(makeReceipt({ id: 'r-new', pst: 'P' }));
    });

    // The 'P' row is on screen with NO further fetch and NO SSE round-trip.
    expect(hook.current.receipts[0].id).toBe('r-new');
    expect(hook.current.receipts[0].pst).toBe('P');
    expect(hook.current.receipts).toHaveLength(4);
    expect(mockService.queryList).toHaveBeenCalledTimes(1);
  });

  it('a refetch landing after the insert contains the row exactly once', async () => {
    mockService.queryList
      .mockResolvedValueOnce(result(page(3, 'a'))) // page 0
      .mockResolvedValueOnce(
        // The receipt.created refetch: the server list now includes the row.
        result([makeReceipt({ id: 'r-new', pst: 'P' }), ...page(3, 'a')]),
      );
    const { result: hook } = renderHook(() => useReceipts('b-1'));
    await flush();

    act(() => {
      hook.current.insertReceipt(makeReceipt({ id: 'r-new', pst: 'P' }));
    });
    act(() => changedSubject.next('b-1'));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(RECEIPT_LIST_REFETCH_DEBOUNCE_MS + 5);
    });

    const occurrences = hook.current.receipts.filter(
      (r) => r.id === 'r-new',
    ).length;
    expect(occurrences).toBe(1);
    expect(hook.current.receipts).toHaveLength(4);
  });

  it('an in-flight fetch started before the insert cannot clobber the row (D12a)', async () => {
    const heldPage0 = deferred();
    mockService.queryList.mockReturnValueOnce(heldPage0.promise);
    const { result: hook } = renderHook(() => useReceipts('b-1'));
    expect(hook.current.isLoading).toBe(true);

    // Upload 201 lands while page 0 is still in flight.
    act(() => {
      hook.current.insertReceipt(makeReceipt({ id: 'r-new', pst: 'P' }));
    });
    expect(hook.current.receipts.map((r) => r.id)).toEqual(['r-new']);
    // The insert settles the flags the displaced fetch can no longer settle.
    expect(hook.current.isLoading).toBe(false);

    // The stale page 0 resolves WITHOUT the new receipt: it must be dropped,
    // not applied over the prepended row.
    await act(async () => {
      heldPage0.resolve(result(page(5, 'a')));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(hook.current.receipts.map((r) => r.id)).toEqual(['r-new']);
  });

  it('drops an in-flight loadMore append that started before the insert', async () => {
    mockService.queryList.mockResolvedValueOnce(result(page(50, 'a')));
    const heldPage1 = deferred();
    const { result: hook } = renderHook(() => useReceipts('b-1'));
    await flush();
    mockService.queryList.mockReturnValueOnce(heldPage1.promise);

    let loadMorePromise!: Promise<void>;
    act(() => {
      loadMorePromise = hook.current.loadMore();
    });
    act(() => {
      hook.current.insertReceipt(makeReceipt({ id: 'r-new', pst: 'P' }));
    });

    await act(async () => {
      heldPage1.resolve(result(page(50, 'b')));
      await loadMorePromise;
    });
    // The stale append is dropped: prepended row + page 0 only. The SSE-driven
    // refetch (receipt.created) re-syncs the range moments later.
    expect(hook.current.receipts).toHaveLength(51);
    expect(hook.current.receipts[0].id).toBe('r-new');
  });

  it('inserting an id already on screen is a no-op (defensive dedup)', async () => {
    mockService.queryList.mockResolvedValueOnce(
      result([makeReceipt({ id: 'r-dup', pst: 'P' })]),
    );
    const { result: hook } = renderHook(() => useReceipts('b-1'));
    await flush();

    act(() => {
      hook.current.insertReceipt(makeReceipt({ id: 'r-dup', pst: 'P' }));
    });
    expect(hook.current.receipts).toHaveLength(1);
  });

  it('clears a failed-list error once a row is on screen', async () => {
    mockService.queryList.mockRejectedValueOnce(new Error('net down'));
    const { result: hook } = renderHook(() => useReceipts('b-1'));
    await flush();
    expect(hook.current.error).toBe('net down');

    act(() => {
      hook.current.insertReceipt(makeReceipt({ id: 'r-new', pst: 'P' }));
    });
    expect(hook.current.error).toBeNull();
    expect(hook.current.receipts.map((r) => r.id)).toEqual(['r-new']);
  });
});
