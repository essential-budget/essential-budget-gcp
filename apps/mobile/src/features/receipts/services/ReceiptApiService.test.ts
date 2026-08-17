/**
 * Unit Tests: receipt SSE cache application (receipt plan 1, 7.5
 * reliability rules). Version-gated application makes delivery idempotent
 * (duplicates are no-ops) and order-safe (stale events are no-ops).
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Receipt } from '@my-eb-app/shared/schemas/budget-tracker';

const { mockApiClient, mockSseSubscribe, mockReconnected$ } = vi.hoisted(
  () => ({
    mockApiClient: { request: vi.fn() },
    mockSseSubscribe: vi.fn(),
    mockReconnected$: { subscribe: vi.fn() },
  }),
);

vi.mock('@/services/api/ApiClient', () => ({
  ApiClient: { getInstance: () => mockApiClient },
}));
vi.mock('@/services/api/EntityStateStore', () => ({
  EntityStateStore: {
    getInstance: () => ({ sseReconnected$: mockReconnected$ }),
  },
}));
vi.mock('@/services/DataSyncSSEService', () => ({
  dataSyncSSE: { subscribe: mockSseSubscribe },
}));
vi.mock('@/services/api/fetchWithAuth', () => ({
  fetchWithAuth: vi.fn(),
}));

import { fetchWithAuth } from '@/services/api/fetchWithAuth';

import {
  RECEIPT_LIST_MAX_ATTEMPTS,
  RECEIPT_LIST_TIMEOUT_MS,
  ReceiptApiService,
  applyReceiptSummary,
  isActiveReceiptQuery,
} from './ReceiptApiService';

function makeReceipt(overrides: Partial<Receipt> = {}): Receipt {
  return {
    id: 'r-1',
    bgt: 'b-1',
    ver: 2,
    pst: 'C',
    mer: 'Walmart',
    tot: 1493,
    lineCount: 3,
    review: false,
    dismissed: [],
    cur: 'USD',
    corrected: false,
    cre: new Date(),
    upd: new Date(),
    ...overrides,
  } as Receipt;
}

describe('applyReceiptSummary (version gating)', () => {
  const summary = {
    id: 'r-1',
    bgt: 'b-1',
    ver: 3,
    pst: 'C' as const,
    mer: 'Walmart Supercenter',
    tot: 1500,
    lineCount: 3,
    review: true,
  };

  it('applies when the event version is newer', () => {
    const next = applyReceiptSummary(makeReceipt({ ver: 2 }), summary);
    expect(next!.ver).toBe(3);
    expect(next!.mer).toBe('Walmart Supercenter');
    expect(next!.review).toBe(true);
  });

  it('duplicate delivery is a no-op (same version)', () => {
    const current = makeReceipt({ ver: 3 });
    expect(applyReceiptSummary(current, summary)).toBe(current);
  });

  it('stale (out-of-order) delivery is a no-op', () => {
    const current = makeReceipt({ ver: 5 });
    expect(applyReceiptSummary(current, summary)).toBe(current);
  });

  it('detach events clear attachment fields', () => {
    const attached = makeReceipt({ ver: 1, schId: 's-1', pos: 2 });
    const detached = applyReceiptSummary(attached, {
      ...summary,
      ver: 2,
      schId: undefined,
      pos: undefined,
    });
    expect(detached!.schId).toBeUndefined();
    expect(detached!.pos).toBeUndefined();
  });
});

describe('ReceiptApiService event handlers', () => {
  let service: ReceiptApiService;

  beforeEach(() => {
    ReceiptApiService._resetForTesting();
    service = ReceiptApiService.getInstance();
  });

  it('bulk events merge every summary, version-gated per row', () => {
    service._setListForTesting({
      budgetId: 'b-1',
      receipts: [
        makeReceipt({ id: 'r-1', ver: 1, schId: 's-1', pos: 1 }),
        makeReceipt({ id: 'r-2', ver: 9, schId: 's-1', pos: 2 }),
      ],
      reviewCount: 0,
    });

    service.handleReceiptBulkEvent({
      budgetId: 'b-1',
      data: [
        // newer: applies (detach)
        {
          id: 'r-1',
          bgt: 'b-1',
          ver: 2,
          pst: 'C',
          lineCount: 3,
          review: false,
        },
        // stale: no-op
        {
          id: 'r-2',
          bgt: 'b-1',
          ver: 3,
          pst: 'C',
          lineCount: 3,
          review: false,
        },
      ],
    });

    const receipts = service.currentList!.receipts;
    expect(receipts.find((r) => r.id === 'r-1')!.schId).toBeUndefined();
    expect(receipts.find((r) => r.id === 'r-2')!.schId).toBe('s-1');
    expect(receipts.find((r) => r.id === 'r-2')!.ver).toBe(9);
  });

  it('events for another budget are ignored', () => {
    const state = {
      budgetId: 'b-1',
      receipts: [makeReceipt()],
      reviewCount: 0,
    };
    service._setListForTesting(state);
    service.handleReceiptEvent({
      operation: 'deleted',
      budgetId: 'b-OTHER',
      entityId: 'r-1',
      data: {
        id: 'r-1',
        bgt: 'b-OTHER',
        ver: 99,
        pst: 'C',
        lineCount: 0,
        review: false,
      },
    });
    expect(service.currentList!.receipts).toHaveLength(1);
  });

  it('deleted events remove the row; created events prepend once', () => {
    service._setListForTesting({
      budgetId: 'b-1',
      receipts: [makeReceipt({ id: 'r-1' })],
      reviewCount: 0,
    });
    const createdSummary = {
      id: 'r-new',
      bgt: 'b-1',
      ver: 1,
      pst: 'P' as const,
      lineCount: 0,
      review: false,
    };
    service.handleReceiptEvent({
      operation: 'created',
      budgetId: 'b-1',
      entityId: 'r-new',
      data: createdSummary,
    });
    // duplicate created event is a no-op
    service.handleReceiptEvent({
      operation: 'created',
      budgetId: 'b-1',
      entityId: 'r-new',
      data: createdSummary,
    });
    expect(service.currentList!.receipts.map((r) => r.id)).toEqual([
      'r-new',
      'r-1',
    ]);

    service.handleReceiptEvent({
      operation: 'deleted',
      budgetId: 'b-1',
      entityId: 'r-1',
      data: {
        id: 'r-1',
        bgt: 'b-1',
        ver: 3,
        pst: 'C',
        lineCount: 0,
        review: false,
      },
    });
    expect(service.currentList!.receipts.map((r) => r.id)).toEqual(['r-new']);
  });

  it('upload response after the SSE created event does not duplicate the row', async () => {
    service._setListForTesting({
      budgetId: 'b-1',
      receipts: [],
      reviewCount: 0,
    });
    // SSE created (post-commit publish) wins the race...
    service.handleReceiptEvent({
      operation: 'created',
      budgetId: 'b-1',
      entityId: 'r-up',
      data: {
        id: 'r-up',
        bgt: 'b-1',
        ver: 1,
        pst: 'P' as const,
        lineCount: 0,
        review: false,
      },
    });
    // ...then the HTTP response lands with the full row
    mockApiClient.request.mockResolvedValueOnce({
      receipt: makeReceipt({ id: 'r-up', ver: 1, pst: 'P' }),
      duplicateWarning: false,
      quota: { used: 1, limit: 10, isPremium: false },
    });
    await service.upload('b-1', 'base64', 'image/jpeg');
    expect(
      service.currentList!.receipts.filter((r) => r.id === 'r-up'),
    ).toHaveLength(1);
  });

  it('upload sends the PDF, src and segmentMode fields when provided', async () => {
    mockApiClient.request.mockResolvedValueOnce({
      receipt: makeReceipt({ id: 'r-pdf', ver: 1, pst: 'P' }),
      duplicateWarning: false,
      quota: { used: 1, limit: 10, isPremium: false },
    });
    await service.upload(
      'b-1',
      'IMG',
      'image/jpeg',
      undefined,
      undefined,
      undefined,
      { src: 'file', pdfBase64: 'PDFDATA' },
    );
    const body = mockApiClient.request.mock.calls.at(-1)?.[2] as Record<
      string,
      unknown
    >;
    expect(body).toMatchObject({
      imageBase64: 'IMG',
      pdfBase64: 'PDFDATA',
      src: 'file',
    });
    expect(body.segmentMode).toBeUndefined();
  });

  it('upload omits the electronic-receipt fields for a plain photo', async () => {
    mockApiClient.request.mockResolvedValueOnce({
      receipt: makeReceipt({ id: 'r-img', ver: 1, pst: 'P' }),
      duplicateWarning: false,
      quota: { used: 1, limit: 10, isPremium: false },
    });
    await service.upload('b-1', 'IMG', 'image/jpeg');
    const body = mockApiClient.request.mock.calls.at(-1)?.[2] as Record<
      string,
      unknown
    >;
    expect(body.pdfBase64).toBeUndefined();
    expect(body.src).toBeUndefined();
    expect(body.segmentMode).toBeUndefined();
  });

  it('review count tracks review-flag transitions from updates', () => {
    service._setListForTesting({
      budgetId: 'b-1',
      receipts: [makeReceipt({ id: 'r-1', ver: 1, review: false })],
      reviewCount: 0,
    });
    service.handleReceiptEvent({
      operation: 'updated',
      budgetId: 'b-1',
      entityId: 'r-1',
      data: {
        id: 'r-1',
        bgt: 'b-1',
        ver: 2,
        pst: 'C',
        lineCount: 0,
        review: true,
      },
    });
    expect(service.currentList!.reviewCount).toBe(1);
  });
});

describe('receipt-batch (excessive tier) handler', () => {
  let service: ReceiptApiService;

  beforeEach(() => {
    ReceiptApiService._resetForTesting();
    service = ReceiptApiService.getInstance();
    mockApiClient.request.mockReset();
  });

  const counts = {
    total: 10,
    parsed: 4,
    failed: 1,
    held: 2,
    duplicates: 3,
    pending: 3,
  };

  it('progress emits to batchUpdates$ and never reloads the list', () => {
    service._setListForTesting({
      budgetId: 'b-1',
      receipts: [],
      reviewCount: 0,
    });
    const seen: Array<{ operation: string; batchId: string }> = [];
    const sub = service.batchUpdates$.subscribe((u) =>
      seen.push({ operation: u.operation, batchId: u.batchId }),
    );

    service.handleReceiptBatchEvent({
      operation: 'progress',
      budgetId: 'b-1',
      data: { batchId: 'batch-1', counts },
    });

    expect(seen).toEqual([{ operation: 'progress', batchId: 'batch-1' }]);
    // Progress is transient; no refetch (that is the per-entity storm we avoid).
    expect(mockApiClient.request).not.toHaveBeenCalled();
    sub.unsubscribe();
  });

  it('complete emits and triggers one list refetch for the loaded budget', () => {
    service._setListForTesting({
      budgetId: 'b-1',
      receipts: [],
      reviewCount: 0,
    });
    mockApiClient.request.mockResolvedValue({ receipts: [], reviewCount: 0 });

    service.handleReceiptBatchEvent({
      operation: 'complete',
      budgetId: 'b-1',
      data: { batchId: 'batch-1', counts },
    });

    expect(mockApiClient.request).toHaveBeenCalledTimes(1);
    expect(mockApiClient.request).toHaveBeenCalledWith(
      'GET',
      '/api/budgets/b-1/receipts',
      undefined,
      {
        timeoutMs: RECEIPT_LIST_TIMEOUT_MS,
        maxRetries: RECEIPT_LIST_MAX_ATTEMPTS,
      },
    );
  });

  it('complete for a different budget does not refetch', () => {
    service._setListForTesting({
      budgetId: 'b-1',
      receipts: [],
      reviewCount: 0,
    });
    service.handleReceiptBatchEvent({
      operation: 'complete',
      budgetId: 'b-OTHER',
      data: { batchId: 'batch-2', counts },
    });
    expect(mockApiClient.request).not.toHaveBeenCalled();
  });
});

describe('bulk-attach (B-3) API methods', () => {
  let service: ReceiptApiService;
  beforeEach(() => {
    vi.clearAllMocks();
    ReceiptApiService._resetForTesting();
    service = ReceiptApiService.getInstance();
  });

  it('getBatchMatchedEvents GETs the matched-events endpoint', async () => {
    mockApiClient.request.mockResolvedValueOnce({
      candidates: [{ receiptId: 'r-9' }],
    });
    const out = await service.getBatchMatchedEvents('b-1', 'batch-1');
    expect(mockApiClient.request).toHaveBeenCalledWith(
      'GET',
      '/api/budgets/b-1/receipts/batch/batch-1/matched-events',
    );
    expect(out).toEqual([{ receiptId: 'r-9' }]);
  });

  it('bulkAttach POSTs the targets with the correlation id', async () => {
    mockApiClient.request.mockResolvedValueOnce({ attached: 2, skipped: 1 });
    const targets = [
      { receiptId: 'r-1', schId: 's-1', pos: 1, stage: 'matcher' as const },
      { receiptId: 'r-2', schId: 's-2', pos: 2, histId: 'h-2' },
    ];
    const out = await service.bulkAttach('b-1', 'batch-1', targets, {
      correlationId: 'corr-1',
    });
    expect(mockApiClient.request).toHaveBeenCalledWith(
      'POST',
      '/api/budgets/b-1/receipts/batch/batch-1/bulk-attach',
      { targets },
      { correlationId: 'corr-1' },
    );
    expect(out).toEqual({ attached: 2, skipped: 1 });
  });
});

describe('itemized association API methods (slice 5b)', () => {
  let service: ReceiptApiService;
  beforeEach(() => {
    vi.clearAllMocks();
    ReceiptApiService._resetForTesting();
    service = ReceiptApiService.getInstance();
  });

  it('getProposedAssociation GETs the endpoint and unwraps { proposal }', async () => {
    const proposal = { receiptId: 'r-1', buckets: [], needsMapping: [] };
    mockApiClient.request.mockResolvedValueOnce({ proposal });
    const out = await service.getProposedAssociation('b-1', 'r-1');
    expect(mockApiClient.request).toHaveBeenCalledWith(
      'GET',
      '/api/budgets/b-1/receipts/r-1/proposed-association',
    );
    expect(out).toBe(proposal);
  });

  it('confirmAssociation POSTs the event overrides with the correlation id', async () => {
    mockApiClient.request.mockResolvedValueOnce({
      posted: 2,
      resolved: 0,
      flowsTracked: ['i-1'],
    });
    const events = [{ flowId: 'i-1', schId: 's-1', pos: 3 }];
    const out = await service.confirmAssociation('b-1', 'r-1', events, {
      correlationId: 'corr-9',
    });
    expect(mockApiClient.request).toHaveBeenCalledWith(
      'POST',
      '/api/budgets/b-1/receipts/r-1/confirm-association',
      { events },
      { correlationId: 'corr-9' },
    );
    expect(out).toEqual({ posted: 2, resolved: 0, flowsTracked: ['i-1'] });
  });

  it('confirmAssociation sends an empty body when no overrides are given', async () => {
    mockApiClient.request.mockResolvedValueOnce({
      posted: 0,
      resolved: 0,
      flowsTracked: [],
    });
    await service.confirmAssociation('b-1', 'r-1');
    expect(mockApiClient.request).toHaveBeenCalledWith(
      'POST',
      '/api/budgets/b-1/receipts/r-1/confirm-association',
      {},
      { correlationId: undefined },
    );
  });
});

describe('receiptsChanged$ (live-refresh signal for derived views)', () => {
  let service: ReceiptApiService;
  beforeEach(() => {
    ReceiptApiService._resetForTesting();
    service = ReceiptApiService.getInstance();
  });

  const summary = {
    id: 'r-1',
    bgt: 'b-9',
    ver: 1,
    pst: 'C' as const,
    lineCount: 0,
    review: false,
  };
  const counts = {
    total: 0,
    parsed: 0,
    failed: 0,
    held: 0,
    duplicates: 0,
    pending: 0,
  };

  it('emits the budgetId on a receipt event even when the list is not loaded', () => {
    // The Insights dashboard relies on this: it must learn about a change even
    // when the receipts LIST was never loaded for that budget.
    const seen: (string | null)[] = [];
    service.receiptsChanged$.subscribe((b) => seen.push(b));
    service.handleReceiptEvent({
      operation: 'updated',
      budgetId: 'b-9',
      entityId: 'r-1',
      data: summary,
    });
    expect(seen).toEqual(['b-9']);
  });

  it('emits on a bulk event', () => {
    const seen: (string | null)[] = [];
    service.receiptsChanged$.subscribe((b) => seen.push(b));
    service.handleReceiptBulkEvent({ budgetId: 'b-9', data: [summary] });
    expect(seen).toEqual(['b-9']);
  });

  it('emits on batch complete but not on batch progress', () => {
    const seen: (string | null)[] = [];
    service.receiptsChanged$.subscribe((b) => seen.push(b));
    service.handleReceiptBatchEvent({
      operation: 'progress',
      budgetId: 'b-9',
      data: { batchId: 'x', counts },
    });
    service.handleReceiptBatchEvent({
      operation: 'complete',
      budgetId: 'b-9',
      data: { batchId: 'x', counts },
    });
    expect(seen).toEqual(['b-9']);
  });
});

describe('report endpoints (URL construction)', () => {
  let service: ReceiptApiService;

  beforeEach(() => {
    ReceiptApiService._resetForTesting();
    service = ReceiptApiService.getInstance();
    mockApiClient.request.mockReset().mockResolvedValue({});
  });

  it('report fetchers hit the reports endpoints', async () => {
    await service.getOverviewReport('b1');
    expect(mockApiClient.request).toHaveBeenLastCalledWith(
      'GET',
      '/api/budgets/b1/receipts/reports/overview',
    );
    await service.getSpendingReport('b1');
    expect(mockApiClient.request).toHaveBeenLastCalledWith(
      'GET',
      '/api/budgets/b1/receipts/reports/spending',
    );
    await service.getPricesReport('b1');
    expect(mockApiClient.request).toHaveBeenLastCalledWith(
      'GET',
      '/api/budgets/b1/receipts/reports/prices',
    );
    await service.getPricesReport('b1', 'olive oil');
    expect(mockApiClient.request).toHaveBeenLastCalledWith(
      'GET',
      '/api/budgets/b1/receipts/reports/prices?q=olive%20oil',
    );
    await service.getStoresReport('b1');
    expect(mockApiClient.request).toHaveBeenLastCalledWith(
      'GET',
      '/api/budgets/b1/receipts/reports/stores',
    );
  });

  it('getPriceDetail URL-encodes the product', async () => {
    await service.getPriceDetail('b1', 'comm milk');
    expect(mockApiClient.request).toHaveBeenLastCalledWith(
      'GET',
      '/api/budgets/b1/receipts/reports/prices/comm%20milk',
    );
  });

  it('recaps hit the reports recap endpoints', async () => {
    await service.getRecapYear('b1', '2026');
    expect(mockApiClient.request).toHaveBeenLastCalledWith(
      'GET',
      '/api/budgets/b1/receipts/reports/recap/year/2026',
    );
    await service.getRecapMonth('b1', '2026-06');
    expect(mockApiClient.request).toHaveBeenLastCalledWith(
      'GET',
      '/api/budgets/b1/receipts/reports/recap/month/2026-06',
    );
  });

  it('getRefundSuggestion GETs the per-receipt endpoint and returns the payload (Plan 5 Phase 2)', async () => {
    const suggestion = {
      originalId: 'o1',
      merchant: 'Desk Co',
      date: '2026-02-01',
      totalCents: 10000,
    };
    mockApiClient.request.mockResolvedValueOnce({ suggestion });
    const result = await service.getRefundSuggestion('b1', 'r1');
    expect(mockApiClient.request).toHaveBeenLastCalledWith(
      'GET',
      '/api/budgets/b1/receipts/r1/refund-suggestion',
    );
    expect(result).toEqual({ suggestion });
  });

  it('queryList builds the receipts URL with every sort/filter param (Plan 1 7.4)', async () => {
    mockApiClient.request.mockResolvedValueOnce({ receipts: [] });
    await service.queryList(
      'b1',
      {
        sort: 'amount',
        dir: 'asc',
        attachment: 'unattached',
        merchant: 'walmart',
        notItemized: true,
        review: true,
      },
      200,
      'tok-abc',
    );
    const url = mockApiClient.request.mock.calls.at(-1)?.[1] as string;
    expect(url.startsWith('/api/budgets/b1/receipts?')).toBe(true);
    for (const part of [
      'sort=amount',
      'dir=asc',
      'attachment=unattached',
      'merchant=walmart',
      'notItemized=true',
      'review=true',
      'limit=200',
      'cursor=tok-abc',
    ]) {
      expect(url).toContain(part);
    }
  });

  it('queryList omits unset params and defaults the limit', async () => {
    mockApiClient.request.mockResolvedValueOnce({ receipts: [] });
    await service.queryList('b1', {});
    const url = mockApiClient.request.mock.calls.at(-1)?.[1] as string;
    expect(url).not.toContain('sort=');
    expect(url).not.toContain('merchant=');
    expect(url).not.toContain('attachment=');
    // First page: no cursor, and the legacy offset param is never sent.
    expect(url).not.toContain('cursor=');
    expect(url).not.toContain('offset=');
    expect(url).toContain('limit=50');
  });

  it('queryList fails fast and retries once on a stalled connection', async () => {
    mockApiClient.request.mockResolvedValueOnce({ receipts: [] });

    await service.queryList('b1', {});

    expect(mockApiClient.request).toHaveBeenLastCalledWith(
      'GET',
      '/api/budgets/b1/receipts?limit=50',
      undefined,
      {
        timeoutMs: RECEIPT_LIST_TIMEOUT_MS,
        maxRetries: RECEIPT_LIST_MAX_ATTEMPTS,
      },
    );
  });

  it('caches an unfiltered first page for immediate budget-scoped detail rendering', async () => {
    const cached = makeReceipt({ id: 'r-cached', bgt: 'b1' });
    mockApiClient.request.mockResolvedValueOnce({
      receipts: [cached],
      reviewCount: 1,
    });

    await service.queryList('b1', {});

    expect(service.getCachedReceipt('b1', 'r-cached')).toBe(cached);
    expect(service.getCachedReceipt('other-budget', 'r-cached')).toBeNull();
  });

  it('does not replace the default cache with a filtered query', async () => {
    const cached = makeReceipt({ id: 'r-default', bgt: 'b1' });
    mockApiClient.request.mockResolvedValueOnce({ receipts: [cached] });
    await service.queryList('b1', {});

    mockApiClient.request.mockResolvedValueOnce({
      receipts: [makeReceipt({ id: 'r-filtered', bgt: 'b1' })],
    });
    await service.queryList('b1', { merchant: 'shop' });

    expect(service.getCachedReceipt('b1', 'r-default')).toBe(cached);
    expect(service.getCachedReceipt('b1', 'r-filtered')).toBeNull();
  });

  it('queryList returns { receipts, reviewCount, next }, defaulting the extras', async () => {
    // The paging hook reads reviewCount for the review chip and `next` as the
    // keyset boundary off every page, so the shape is a contract: passthrough
    // when present, safe defaults when the backend omits them (e.g. an older
    // response).
    const receipts = [makeReceipt({ id: 'r1' })];
    mockApiClient.request.mockResolvedValueOnce({
      receipts,
      reviewCount: 4,
      next: 'tok-next',
    });
    expect(await service.queryList('b1', {})).toEqual({
      receipts,
      reviewCount: 4,
      next: 'tok-next',
    });

    mockApiClient.request.mockResolvedValueOnce({ receipts: [] });
    expect(await service.queryList('b1', {})).toEqual({
      receipts: [],
      reviewCount: 0,
      next: null,
    });
  });
});

describe('isActiveReceiptQuery', () => {
  it('treats the default view (date desc, no filter) as inactive', () => {
    expect(isActiveReceiptQuery({})).toBe(false);
    expect(isActiveReceiptQuery({ sort: 'date', dir: 'desc' })).toBe(false);
  });

  it('treats any filter or non-default sort as active', () => {
    expect(isActiveReceiptQuery({ sort: 'amount' })).toBe(true);
    expect(isActiveReceiptQuery({ dir: 'asc' })).toBe(true);
    expect(isActiveReceiptQuery({ merchant: 'x' })).toBe(true);
    expect(isActiveReceiptQuery({ attachment: 'unattached' })).toBe(true);
    expect(isActiveReceiptQuery({ notItemized: true })).toBe(true);
    expect(isActiveReceiptQuery({ review: true })).toBe(true);
  });
});

describe('loadList out-of-order sequencing', () => {
  let service: ReceiptApiService;

  beforeEach(() => {
    ReceiptApiService._resetForTesting();
    service = ReceiptApiService.getInstance();
    mockApiClient.request.mockReset();
  });

  it('drops a stale resolution: the newest loadList wins', async () => {
    // Two overlapping loads; resolve the FIRST (older) one LAST.
    let resolveFirst: (v: unknown) => void = () => {};
    let resolveSecond: (v: unknown) => void = () => {};
    mockApiClient.request
      .mockImplementationOnce(() => new Promise((r) => (resolveFirst = r)))
      .mockImplementationOnce(() => new Promise((r) => (resolveSecond = r)));

    const first = service.loadList('b-1');
    const second = service.loadList('b-1');

    // Newest (second) resolves first and applies.
    resolveSecond({
      receipts: [makeReceipt({ id: 'r-new' })],
      reviewCount: 1,
    });
    await second;
    expect(service.currentList?.receipts.map((r) => r.id)).toEqual(['r-new']);

    // Older (first) resolves later and must NOT clobber the newer cache.
    resolveFirst({
      receipts: [makeReceipt({ id: 'r-old' })],
      reviewCount: 0,
    });
    await first;
    expect(service.currentList?.receipts.map((r) => r.id)).toEqual(['r-new']);
  });
});

describe('queryList cache out-of-order sequencing', () => {
  let service: ReceiptApiService;

  beforeEach(() => {
    ReceiptApiService._resetForTesting();
    service = ReceiptApiService.getInstance();
    mockApiClient.request.mockReset();
  });

  it('keeps the newest default first page when requests resolve out of order', async () => {
    let resolveFirst: (value: unknown) => void = () => {};
    let resolveSecond: (value: unknown) => void = () => {};
    mockApiClient.request
      .mockImplementationOnce(() => new Promise((r) => (resolveFirst = r)))
      .mockImplementationOnce(() => new Promise((r) => (resolveSecond = r)));

    const first = service.queryList('b-1', {});
    const second = service.queryList('b-1', {});

    resolveSecond({ receipts: [makeReceipt({ id: 'r-new' })] });
    await second;
    resolveFirst({ receipts: [makeReceipt({ id: 'r-old' })] });
    await first;

    expect(service.currentList?.receipts.map((receipt) => receipt.id)).toEqual([
      'r-new',
    ]);
  });
});

describe('synthetic SSE-created placeholder priority', () => {
  let service: ReceiptApiService;

  beforeEach(() => {
    ReceiptApiService._resetForTesting();
    service = ReceiptApiService.getInstance();
    mockApiClient.request.mockReset();
  });

  it('a real fetched receipt replaces the synthetic placeholder at equal version', async () => {
    service._setListForTesting({
      budgetId: 'b-1',
      receipts: [],
      reviewCount: 0,
    });

    // SSE 'created' lands first: synthetic row (hardcoded USD, no lines).
    service.handleReceiptEvent({
      operation: 'created',
      budgetId: 'b-1',
      entityId: 'r-1',
      data: {
        id: 'r-1',
        bgt: 'b-1',
        ver: 1,
        pst: 'P',
        lineCount: 0,
        review: false,
      },
    });
    expect(service.currentList?.receipts[0].cur).toBe('USD');

    // The real detail fetch resolves at the SAME version: it must win.
    mockApiClient.request.mockResolvedValueOnce({
      receipt: makeReceipt({
        id: 'r-1',
        ver: 1,
        cur: 'CAD',
        mer: 'Real Store',
      }),
      lines: [],
    });
    await service.refreshOne('b-1', 'r-1');

    const row = service.currentList?.receipts.find((r) => r.id === 'r-1');
    expect(row?.cur).toBe('CAD');
    expect(row?.mer).toBe('Real Store');
  });
});

describe('delete (keepTransactions query)', () => {
  let service: ReceiptApiService;
  beforeEach(() => {
    service = ReceiptApiService.getInstance();
    mockApiClient.request.mockReset().mockResolvedValue(undefined);
  });

  it('omits the query by default (transactions are reversed server-side)', async () => {
    await service.delete('b-1', 'r-1');
    expect(mockApiClient.request).toHaveBeenCalledWith(
      'DELETE',
      '/api/budgets/b-1/receipts/r-1',
      undefined,
      expect.anything(),
    );
  });

  it('appends keepTransactions=true when keeping the transactions', async () => {
    await service.delete('b-1', 'r-2', { keepTransactions: true });
    expect(mockApiClient.request).toHaveBeenCalledWith(
      'DELETE',
      '/api/budgets/b-1/receipts/r-2?keepTransactions=true',
      undefined,
      expect.anything(),
    );
  });
});

describe('sync endpoints (AI Sync engine)', () => {
  let service: ReceiptApiService;

  beforeEach(() => {
    ReceiptApiService._resetForTesting();
    service = ReceiptApiService.getInstance();
    mockApiClient.request.mockReset();
  });

  it('getSyncStatus GETs the sync endpoint and returns the payload', async () => {
    const payload = {
      state: 'idle',
      phase: null,
      evidence: { receipts: 4, residueMerchants: 2, residueProducts: 0 },
      proposal: null,
      error: null,
      retryable: null,
      blocked: null,
      built: false,
    };
    mockApiClient.request.mockResolvedValue(payload);

    const result = await service.getSyncStatus('b-1');
    expect(mockApiClient.request).toHaveBeenCalledWith(
      'GET',
      '/api/budgets/b-1/receipts/sync',
    );
    expect(result).toEqual(payload);
  });

  it('triggerSync POSTs the trigger endpoint', async () => {
    mockApiClient.request.mockResolvedValue({
      state: 'running',
      alreadyRunning: false,
    });

    const result = await service.triggerSync('b-1');
    expect(mockApiClient.request).toHaveBeenCalledWith(
      'POST',
      '/api/budgets/b-1/receipts/sync',
      {},
    );
    expect(result).toEqual({ state: 'running', alreadyRunning: false });
  });

  it('applySyncProposal POSTs the request body with the correlationId (SSE confirmation)', async () => {
    const applyResult = {
      accountId: 'a-1',
      accountCreated: false,
      createdCategories: 1,
      reusedCategories: 0,
      createdFlows: 1,
      adoptedFlows: 0,
      revisedFlows: 0,
      removedFlows: 0,
      rulesWritten: 2,
      skipped: [],
      backfill: {
        postedTransactions: 2,
        resolvedPeriods: 1,
        attachedReceipts: 2,
        droppedReceipts: 0,
      },
    };
    mockApiClient.request.mockResolvedValue(applyResult);
    const request = {
      residueHash: 'h1',
      flows: [{ ref: 1, amountCents: 45000 }],
      rules: [{ kind: 'merchant' as const, key: 'FRESHMART' }],
      revisions: [],
      removals: [],
      account: { kind: 'existing' as const, id: 'a-1' },
    };

    const result = await service.applySyncProposal('b-1', request, {
      correlationId: 'corr-9',
    });
    expect(mockApiClient.request).toHaveBeenCalledWith(
      'POST',
      '/api/budgets/b-1/receipts/sync/apply',
      request,
      { correlationId: 'corr-9' },
    );
    expect(result).toEqual(applyResult);
  });
});

describe('receipt-sync SSE relay (S7)', () => {
  let service: ReceiptApiService;

  beforeEach(() => {
    ReceiptApiService._resetForTesting();
    service = ReceiptApiService.getInstance();
  });

  it('the receipt-sync SSE subscription routes wire events through the relay', () => {
    // The constructor registered the wire handler; drive it like the bus.
    const call = [...mockSseSubscribe.mock.calls]
      .reverse()
      .find(([eventType]) => eventType === 'receipt-sync');
    expect(call).toBeDefined();
    const seen: unknown[] = [];
    const subscription = service.syncUpdates$.subscribe((update) =>
      seen.push(update),
    );
    (call![1] as (event: unknown) => void)({
      operation: 'progress',
      budgetId: 'b-9',
      data: { phase: 'evidence' },
    });
    subscription.unsubscribe();
    expect(seen).toEqual([
      { operation: 'progress', budgetId: 'b-9', phase: 'evidence' },
    ]);
  });

  it('fans sync events out to subscribers with a flattened payload', () => {
    const seen: unknown[] = [];
    const subscription = service.syncUpdates$.subscribe((update) =>
      seen.push(update),
    );
    service.handleReceiptSyncEvent({
      operation: 'progress',
      budgetId: 'b-1',
      data: { phase: 'model' },
    });
    service.handleReceiptSyncEvent({
      operation: 'complete',
      budgetId: 'b-1',
      data: { state: 'failed', error: 'boom', blocked: 'credits' },
    });
    subscription.unsubscribe();
    expect(seen).toEqual([
      { operation: 'progress', budgetId: 'b-1', phase: 'model' },
      {
        operation: 'complete',
        budgetId: 'b-1',
        state: 'failed',
        error: 'boom',
        blocked: 'credits',
      },
    ]);
  });
});

describe('getProductPhotoUrl: the front of a package, by trade item (C.6)', () => {
  let service: ReceiptApiService;
  const COKE = '00049000028911';

  beforeEach(() => {
    ReceiptApiService._resetForTesting();
    service = ReceiptApiService.getInstance();
    vi.mocked(fetchWithAuth).mockReset();
    vi.spyOn(URL, 'createObjectURL')
      .mockReturnValue('blob:front-of-package')
      .mockClear();
  });

  it('asks for the photograph by GTIN, never by a location', async () => {
    // The bytes live under the PHOTOGRAPHER's prefix, which under B6 is
    // frequently another member of the household, and no client is ever told
    // where. The URL is built from ids this caller already holds, exactly as
    // the receipt image and thumbnail URLs are.
    vi.mocked(fetchWithAuth).mockResolvedValue({
      ok: true,
      blob: async () => new Blob(['jpeg']),
    } as unknown as Response);

    expect(await service.getProductPhotoUrl('b1', COKE)).toBe(
      'blob:front-of-package',
    );
    expect(fetchWithAuth).toHaveBeenCalledWith(
      `/api/budgets/b1/receipts/product-photos/${COKE}`,
      { method: 'GET' },
    );
  });

  it("carries the record's photo version as ?v=, so a replaced photograph is not served from cache (P4)", async () => {
    // A capture REPLACES the photograph at the SAME path (D3), and the route
    // serves that path with a day-long immutable cache. The version is what
    // changes the URL when the bytes do; a caller holding none keeps the bare
    // URL (the test above).
    vi.mocked(fetchWithAuth).mockResolvedValue({
      ok: true,
      blob: async () => new Blob(['jpeg']),
    } as unknown as Response);

    await service.getProductPhotoUrl('b1', COKE, '2026-08-16T12:00:00.000Z');
    expect(fetchWithAuth).toHaveBeenCalledWith(
      `/api/budgets/b1/receipts/product-photos/${COKE}?v=2026-08-16T12%3A00%3A00.000Z`,
      { method: 'GET' },
    );

    // A null version (a record with no photograph to version) is no version.
    vi.mocked(fetchWithAuth).mockClear();
    await service.getProductPhotoUrl('b1', COKE, null);
    expect(fetchWithAuth).toHaveBeenCalledWith(
      `/api/budgets/b1/receipts/product-photos/${COKE}`,
      { method: 'GET' },
    );
  });

  it('answers null on a refusal rather than throwing', async () => {
    // 404 is the ORDINARY answer here: a trade item nobody photographed, or
    // one this person may not see a photograph of. A missing thumbnail is a
    // row without a picture, never a page that fails to load.
    vi.mocked(fetchWithAuth).mockResolvedValue({
      ok: false,
      status: 404,
    } as unknown as Response);
    expect(await service.getProductPhotoUrl('b1', COKE)).toBeNull();
    expect(URL.createObjectURL).not.toHaveBeenCalled();
  });

  it('answers null when the request never completes', async () => {
    vi.mocked(fetchWithAuth).mockRejectedValue(new Error('offline'));
    expect(await service.getProductPhotoUrl('b1', COKE)).toBeNull();
  });
});
