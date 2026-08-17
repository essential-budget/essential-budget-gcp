/**
 * ReceiptApiService - receipt CRUD + capture upload + live cache
 * (receipt plan 1, Phase 2).
 *
 * Budget-scoped list cache kept fresh by SSE `receipt` / `receipt-bulk`
 * events with VERSION-GATED application (plan 7.5 reliability rules):
 * an event applies only when its summary version exceeds the locally
 * cached one, so duplicate or out-of-order delivery is a no-op. Missed
 * events heal via reconnection cache clear + refetch-on-load; the
 * processing-card poll fallback lives in useReceipts.
 */

import { BehaviorSubject, Subject } from 'rxjs';
import { ApiClient } from '@/services/api/ApiClient';
import { EntityStateStore } from '@/services/api/EntityStateStore';
import { dataSyncSSE } from '@/services/DataSyncSSEService';
import { fetchWithAuth } from '@/services/api/fetchWithAuth';
import type {
  Receipt,
  ReceiptLineItem,
  ReceiptSummary,
  ReceiptBatchCounts,
  ReceiptOverviewReport,
  ReceiptSpendingReport,
  ReceiptPricesReport,
  ReceiptPriceDetail,
  ReceiptStoresReport,
  ReceiptAreaReport,
  ReceiptAreaSeries,
  CommunityGeoLevel,
  ReceiptRecap,
  ReceiptShareSettings,
  ReceiptShareArea,
  ProposedAssociation,
  AssociationEventChoice,
  ConfirmAssociationResponse,
  SetProductMapping,
  ReceiptSyncStatus,
  TriggerReceiptSyncResponse,
  ApplyReceiptSyncProposalRequest,
  ApplyReceiptSyncProposalResult,
} from '@my-eb-app/shared/schemas/budget-tracker';
import type { ApiCallOptions } from '@/core/hooks/useApiRequest';

/** A `receipt-batch` SSE update (excessive tier, Plan 3): counts only. */
export interface ReceiptBatchUpdate {
  operation: 'progress' | 'complete';
  budgetId: string;
  batchId: string;
  counts: ReceiptBatchCounts;
}

/** A `receipt-sync` SSE update (v2 Sync engine, S4/S7): job phase while
 * running, then one terminal state. Consumers refetch the status GET on a
 * terminal - the event itself never carries the proposal. */
export interface ReceiptSyncUpdate {
  operation: 'progress' | 'complete';
  budgetId: string;
  phase?: 'evidence' | 'model' | 'finalize';
  state?: 'ready' | 'failed';
  error?: string;
  blocked?: 'credits';
}

/** Authoritative batch state (triage screen + progress poll fallback). */
export interface ReceiptBatchState {
  batchId: string;
  counts: ReceiptBatchCounts;
  receipts: Receipt[];
}

/** One bulk-link candidate (Plan 3 B-3 "Matched events"): a parsed, unlinked
 * backfill receipt and the strongest suggestion the engine found for it. */
export interface ReceiptMatchCandidate {
  receiptId: string;
  merchant: string | null;
  total: number | null;
  date: string | null;
  suggestion: {
    stage: 'transaction' | 'merchant' | 'matcher';
    confidence: 'high' | 'medium';
    schId: string;
    pos: number;
    histId?: string;
    txHash?: string;
    flowId: string;
    flowName: string;
    eventDate?: string;
  };
}

export interface ReceiptQuota {
  /** Whether a scan can start now. Free: scan AND attempt headroom AND the AI
   * budget can cover a scan. Premium: AI budget can cover a scan. Drives the
   * scan button's disabled state for both tiers. */
  canScan: boolean;
  isPremium: boolean;
  /** Free-tier LIFETIME scan allowance ("X of N scans left", v2 pricing D1).
   * null for premium, which has no count cap (bounded by the shared monthly
   * AI budget instead). */
  used: number | null;
  limit: number | null;
  remaining: number | null;
  /** Free-tier lifetime parse-attempt headroom (D3: failed parses release
   * the scan but consume an attempt). null for premium. */
  attemptsRemaining: number | null;
}

export interface ReceiptListState {
  budgetId: string;
  receipts: Receipt[];
  reviewCount: number;
}

/**
 * Interactive list reads fail fast enough to escape a stale client connection.
 * The shared ApiClient default is intentionally longer for endpoints that can
 * do substantial work, but the indexed receipt list normally returns in well
 * under a second. Two total attempts cap a transport stall at about 11 seconds
 * including the retry delay, instead of allowing one attempt to hang for 30.
 */
export const RECEIPT_LIST_TIMEOUT_MS = 5_000;
export const RECEIPT_LIST_MAX_ATTEMPTS = 2;

const RECEIPT_LIST_REQUEST_OPTIONS = {
  timeoutMs: RECEIPT_LIST_TIMEOUT_MS,
  maxRetries: RECEIPT_LIST_MAX_ATTEMPTS,
} as const;

interface UploadResponse {
  receipt: Receipt;
  duplicateWarning: boolean;
  /** True when the row was HELD as a near-duplicate (pst 'H', not parsed).
   * Held rows are excluded from the main list, so callers must not insert
   * them optimistically (async-offload plan Track 2, D12b). */
  held?: boolean;
  quota: { used: number; limit: number; isPremium: boolean };
}

export interface ReceiptSuggestion {
  stage: 'transaction' | 'merchant' | 'matcher';
  confidence: 'high' | 'medium';
  autoAttach: boolean;
  schId: string;
  pos: number;
  histId?: string;
  txHash?: string;
  flowId: string;
  flowName: string;
  eventDate?: string;
}

/** Server-side list sort + filters (Plan 1 7.4). All optional; an all-empty
 * query is the default view (receipt date, newest first, no filter). */
export interface ReceiptListQuery {
  sort?: 'date' | 'amount' | 'merchant';
  dir?: 'asc' | 'desc';
  attachment?: 'attached' | 'resolved' | 'unattached';
  merchant?: string;
  notItemized?: boolean;
  review?: boolean;
}

/** True when the query asks for anything beyond the default (date desc, no
 * filter), i.e. the list must be served from the backend rather than the
 * SSE-cached default view. */
export function isActiveReceiptQuery(q: ReceiptListQuery): boolean {
  return Boolean(
    q.attachment ||
      q.merchant ||
      q.notItemized ||
      q.review ||
      (q.sort && q.sort !== 'date') ||
      (q.dir && q.dir !== 'desc'),
  );
}

/** Plan 5 Phase 2 (R7): the proposed original purchase for an unlinked refund. */
export interface RefundSuggestion {
  originalId: string;
  merchant: string | null;
  date: string | null;
  totalCents: number | null;
}

export interface ReceiptSettlementCandidate {
  receiptId: string;
  receiptMerchant: string | null;
  receiptDate: string;
  receiptTotal: number;
  bankHash: string;
  bankDescription: string;
  bankDate: string;
  bankAmount: number;
  tipDelta: number;
  lowConfidence: boolean;
}

/**
 * One line's place in the "where is a scan worth taking" ranking, as the
 * receipt detail read returns it (barcode identity D.5; R16, strategy 6.6).
 *
 * The ranking itself is the server's and stays there: it is built from facts
 * that can be CHECKED (a missing name, a name that is the printed text handed
 * back, a line nothing remembers, money that does not multiply out, a costly
 * line) and NEVER from the model's own confidence about the parse. This type is
 * the wire shape only.
 *
 * The list arrives ORDERED, most worth scanning first, and this client hands
 * the card an unordered SET of line numbers instead. That is deliberate: the
 * hint guides effort and never gates it, so nothing downstream may reorder,
 * hide or disable a row by it, and a set is a shape that cannot.
 */
export interface ReceiptScanHint {
  /** The receipt line this ranks, by its printed line number. */
  lineNo: number;
  /** Summed signal weights. Ordinal: an ordering, not a probability. */
  score: number;
  /** Every signal that fired, strongest first. Never empty. */
  reasons: string[];
}

/** Merge a summary event into a cached receipt, version-gated. */
export function applyReceiptSummary(
  current: Receipt | undefined,
  summary: ReceiptSummary,
): Receipt | undefined {
  if (!current) return undefined;
  if (summary.ver <= (current.ver ?? 0)) return current; // stale/duplicate: no-op
  return {
    ...current,
    ver: summary.ver,
    pst: summary.pst,
    mer: summary.mer ?? current.mer,
    dt: summary.dt ?? current.dt,
    tot: summary.tot ?? current.tot,
    schId: summary.schId,
    pos: summary.pos,
    histId: summary.histId,
    mode: summary.mode,
    lineCount: summary.lineCount,
    review: summary.review,
    adj: summary.adj ?? current.adj,
  };
}

export class ReceiptApiService {
  private static instance: ReceiptApiService;
  private apiClient = ApiClient.getInstance();

  private listSubject = new BehaviorSubject<ReceiptListState | null>(null);
  public readonly list$ = this.listSubject.asObservable();

  // Excessive-tier batch updates (Plan 3): the triage screen and any
  // progress UI subscribe; transient, no replay (lossy by design).
  private batchUpdatesSubject = new Subject<ReceiptBatchUpdate>();
  public readonly batchUpdates$ = this.batchUpdatesSubject.asObservable();

  private syncUpdatesSubject = new Subject<ReceiptSyncUpdate>();
  public readonly syncUpdates$ = this.syncUpdatesSubject.asObservable();

  // Live-refresh signal for DERIVED receipt views (the Insights dashboard,
  // Plan 2 2.0b): fires the budgetId whenever any receipt event for that
  // budget arrives, or null on SSE reconnect (global invalidation). Decoupled
  // from list$ on purpose - it must fire even when the receipts LIST is not
  // loaded for that budget (the user can be on Insights without ever having
  // opened the Receipts tab), so subscribers debounce + refetch on their own.
  private receiptsChangedSubject = new Subject<string | null>();
  public readonly receiptsChanged$ = this.receiptsChangedSubject.asObservable();

  private thumbnailUrls = new Map<string, string>();

  // Monotonic token so overlapping loadList calls cannot clobber newer cache
  // state with an older response: only the latest dispatched request applies.
  private loadListToken = 0;

  // The paged receipts screen normally owns queryList race reconciliation.
  // It also seeds the shared first-page cache for instant detail navigation,
  // so independently guard that cache write when page-0 requests overlap.
  private queryListCacheToken = 0;

  // Ids of receipts whose cached row is the optimistic SSE-created PLACEHOLDER
  // (synthetic: hardcoded cur 'USD', no real lines). A real fetched/detail row
  // for the same id must win at EQUAL version (mergeFull is `ver >=`), so we
  // never let the placeholder's guessed fields stick once real data arrives.
  private syntheticIds = new Set<string>();

  private constructor() {
    EntityStateStore.getInstance().sseReconnected$.subscribe(() => {
      // Missed-event healing: drop the cache; pages refetch on demand
      this.listSubject.next(null);
      // Global invalidation for derived views (insights): they may have missed
      // receipt events while disconnected, so refetch regardless of budget.
      this.receiptsChangedSubject.next(null);
    });

    dataSyncSSE.subscribe('receipt', (event) =>
      this.handleReceiptEvent(
        event as {
          operation: string;
          budgetId: string;
          entityId: string;
          data: ReceiptSummary;
        },
      ),
    );
    dataSyncSSE.subscribe('receipt-bulk', (event) =>
      this.handleReceiptBulkEvent(
        event as { budgetId: string; data: ReceiptSummary[] },
      ),
    );
    dataSyncSSE.subscribe('receipt-batch', (event) =>
      this.handleReceiptBatchEvent(
        event as {
          operation: 'progress' | 'complete';
          budgetId: string;
          data: { batchId: string; counts: ReceiptBatchCounts };
        },
      ),
    );
    dataSyncSSE.subscribe('receipt-sync', (event) =>
      this.handleReceiptSyncEvent(
        event as {
          operation: 'progress' | 'complete';
          budgetId: string;
          data: {
            phase?: 'evidence' | 'model' | 'finalize';
            state?: 'ready' | 'failed';
            error?: string;
            blocked?: 'credits';
          };
        },
      ),
    );
  }

  static getInstance(): ReceiptApiService {
    if (!ReceiptApiService.instance) {
      ReceiptApiService.instance = new ReceiptApiService();
    }
    return ReceiptApiService.instance;
  }

  /** @internal test seam */
  static _resetForTesting(): void {
    ReceiptApiService.instance = undefined as unknown as ReceiptApiService;
  }

  get currentList(): ReceiptListState | null {
    return this.listSubject.value;
  }

  getCachedReceipt(budgetId: string, receiptId: string): Receipt | null {
    const current = this.listSubject.value;
    if (!current || current.budgetId !== budgetId) return null;
    return current.receipts.find((receipt) => receipt.id === receiptId) ?? null;
  }

  /** @internal exposed for SSE handler tests */
  _setListForTesting(state: ReceiptListState | null): void {
    this.listSubject.next(state);
  }

  handleReceiptEvent(event: {
    operation: string;
    budgetId: string;
    entityId: string;
    data: ReceiptSummary;
  }): void {
    // Signal derived views BEFORE the list-state early return: the Insights
    // dashboard must learn about the change even when the receipts list is not
    // loaded for this budget.
    this.receiptsChangedSubject.next(event.budgetId);
    const state = this.listSubject.value;
    if (!state || state.budgetId !== event.budgetId) return;

    if (event.operation === 'deleted') {
      this.syntheticIds.delete(event.entityId);
      this.listSubject.next({
        ...state,
        receipts: state.receipts.filter((r) => r.id !== event.entityId),
        reviewCount: state.receipts.find(
          (r) => r.id === event.entityId && r.review,
        )
          ? Math.max(0, state.reviewCount - 1)
          : state.reviewCount,
      });
      return;
    }

    if (event.operation === 'created') {
      if (state.receipts.some((r) => r.id === event.entityId)) return;
      const summary = event.data;
      const created: Receipt = {
        id: summary.id,
        bgt: summary.bgt,
        ver: summary.ver,
        pst: summary.pst,
        mer: summary.mer,
        dt: summary.dt,
        tot: summary.tot,
        schId: summary.schId,
        pos: summary.pos,
        histId: summary.histId,
        mode: summary.mode,
        lineCount: summary.lineCount,
        review: summary.review,
        dismissed: [],
        cur: 'USD',
        corrected: false,
        segs: 1,
        src: 'camera',
        pdf: false,
        cre: new Date(),
        upd: new Date(),
      } as Receipt;
      this.syntheticIds.add(created.id);
      this.listSubject.next({
        ...state,
        receipts: [created, ...state.receipts],
      });
      return;
    }

    // updated: version-gated merge
    let reviewDelta = 0;
    const receipts = state.receipts.map((r) => {
      if (r.id !== event.entityId) return r;
      const next = applyReceiptSummary(r, event.data);
      if (next && next !== r) {
        reviewDelta += (next.review ? 1 : 0) - (r.review ? 1 : 0);
      }
      return next ?? r;
    });
    this.listSubject.next({
      ...state,
      receipts,
      reviewCount: Math.max(0, state.reviewCount + reviewDelta),
    });
  }

  handleReceiptBulkEvent(event: {
    budgetId: string;
    data: ReceiptSummary[];
  }): void {
    this.receiptsChangedSubject.next(event.budgetId);
    const state = this.listSubject.value;
    if (!state || state.budgetId !== event.budgetId) return;
    const byId = new Map(event.data.map((s) => [s.id, s]));
    let reviewDelta = 0;
    const receipts = state.receipts.map((r) => {
      const summary = byId.get(r.id);
      if (!summary) return r;
      const next = applyReceiptSummary(r, summary);
      if (next && next !== r) {
        reviewDelta += (next.review ? 1 : 0) - (r.review ? 1 : 0);
      }
      return next ?? r;
    });
    this.listSubject.next({
      ...state,
      receipts,
      reviewCount: Math.max(0, state.reviewCount + reviewDelta),
    });
  }

  /**
   * Excessive tier (Plan 3): batch progress/complete carry counts only,
   * never per-receipt rows. Progress feeds subscribers (triage screen,
   * progress UI); complete additionally triggers ONE list refetch so the
   * batch's new receipts appear for every connected member without the
   * per-entity event storm the tier exists to avoid.
   */
  handleReceiptBatchEvent(event: {
    operation: 'progress' | 'complete';
    budgetId: string;
    data: { batchId: string; counts: ReceiptBatchCounts };
  }): void {
    this.batchUpdatesSubject.next({
      operation: event.operation,
      budgetId: event.budgetId,
      batchId: event.data.batchId,
      counts: event.data.counts,
    });
    if (event.operation === 'complete') {
      // A backfill finished landing: refresh derived views (insights) and, if
      // the list is loaded for this budget, refetch it too.
      this.receiptsChangedSubject.next(event.budgetId);
      if (this.listSubject.value?.budgetId === event.budgetId) {
        void this.loadList(event.budgetId).catch(() => {
          // Refetch is best-effort; focus/reconnect healing is the backstop.
        });
      }
    }
  }

  /**
   * Sync job events (v2 Sync engine, S4/S7): publish-only progress/terminal
   * signals, fanned out to subscribers (the Receipts page's sync states).
   * The event never carries the proposal - a terminal makes the consumer
   * refetch the status GET, and the running state polls that GET as a
   * backstop (the backend's publish is best-effort), so a lost terminal
   * event still converges on the server truth instead of spinning forever.
   */
  handleReceiptSyncEvent(event: {
    operation: 'progress' | 'complete';
    budgetId: string;
    data: {
      phase?: 'evidence' | 'model' | 'finalize';
      state?: 'ready' | 'failed';
      error?: string;
      blocked?: 'credits';
    };
  }): void {
    this.syncUpdatesSubject.next({
      operation: event.operation,
      budgetId: event.budgetId,
      ...(event.data.phase !== undefined && { phase: event.data.phase }),
      ...(event.data.state !== undefined && { state: event.data.state }),
      ...(event.data.error !== undefined && { error: event.data.error }),
      ...(event.data.blocked !== undefined && { blocked: event.data.blocked }),
    });
  }

  // ==========================================================================
  // API calls (all mutations accept (opts) for correlation flow)
  // ==========================================================================

  /**
   * Server-side sort + filter + paging query (Plan 1 7.4; infinite scroll).
   * The default first page also seeds the shared SSE cache so tapping one of
   * those visible rows can paint its summary immediately while detail loads.
   * Filtered and continuation pages do not replace that canonical cache.
   * Paging is keyset-based: omit `cursor` for the first page, then echo the
   * `next` token from the previous response verbatim (opaque to the client;
   * stable under concurrent inserts, unlike the old offset). A full page
   * (returned count === limit) means "there may be more"; a short page is the
   * end. `reviewCount` is the budget-wide needs-review count (unaffected by the
   * filter), so the review chip can read it from any page response.
   */
  async queryList(
    budgetId: string,
    query: ReceiptListQuery,
    limit = 50,
    cursor?: string,
  ): Promise<{
    receipts: Receipt[];
    reviewCount: number;
    next: string | null;
  }> {
    const seedsCache = !cursor && !isActiveReceiptQuery(query);
    const cacheToken = seedsCache ? ++this.queryListCacheToken : null;
    const params = new URLSearchParams();
    if (query.sort) params.set('sort', query.sort);
    if (query.dir) params.set('dir', query.dir);
    if (query.attachment) params.set('attachment', query.attachment);
    if (query.merchant) params.set('merchant', query.merchant);
    if (query.notItemized) params.set('notItemized', 'true');
    if (query.review) params.set('review', 'true');
    params.set('limit', String(limit));
    if (cursor) params.set('cursor', cursor);
    const response = await this.apiClient.request<{
      receipts: Receipt[];
      reviewCount?: number;
      next?: string | null;
    }>(
      'GET',
      `/api/budgets/${budgetId}/receipts?${params.toString()}`,
      undefined,
      RECEIPT_LIST_REQUEST_OPTIONS,
    );
    const result = {
      receipts: response.receipts,
      reviewCount: response.reviewCount ?? 0,
      next: response.next ?? null,
    };
    if (cacheToken !== null && cacheToken === this.queryListCacheToken) {
      this.listSubject.next({
        budgetId,
        receipts: result.receipts,
        reviewCount: result.reviewCount,
      });
    }
    return result;
  }

  async loadList(
    budgetId: string,
    review?: boolean,
  ): Promise<ReceiptListState> {
    // Tag this request; only the newest one is allowed to write the cache.
    const token = ++this.loadListToken;
    const query = review !== undefined ? `?review=${review}` : '';
    const response = await this.apiClient.request<{
      receipts: Receipt[];
      reviewCount: number;
    }>(
      'GET',
      `/api/budgets/${budgetId}/receipts${query}`,
      undefined,
      RECEIPT_LIST_REQUEST_OPTIONS,
    );
    const state: ReceiptListState = {
      budgetId,
      receipts: response.receipts,
      reviewCount: response.reviewCount,
    };
    // Drop a stale resolution: a newer loadList was dispatched after this one,
    // so applying this older response would clobber the fresher cache.
    if (review === undefined && token === this.loadListToken) {
      this.listSubject.next(state);
    }
    return state;
  }

  // ==========================================================================
  // Receipt reports (reports rebuild). All free for everyone (decision 10),
  // RLS-scoped server-side via requireBudgetAccess('view'). Read-only.
  // ==========================================================================

  async getOverviewReport(budgetId: string): Promise<ReceiptOverviewReport> {
    return this.apiClient.request<ReceiptOverviewReport>(
      'GET',
      `/api/budgets/${budgetId}/receipts/reports/overview`,
    );
  }

  async getSpendingReport(budgetId: string): Promise<ReceiptSpendingReport> {
    return this.apiClient.request<ReceiptSpendingReport>(
      'GET',
      `/api/budgets/${budgetId}/receipts/reports/spending`,
    );
  }

  async getPricesReport(
    budgetId: string,
    q?: string,
  ): Promise<ReceiptPricesReport> {
    const query = q?.trim() ? `?q=${encodeURIComponent(q.trim())}` : '';
    return this.apiClient.request<ReceiptPricesReport>(
      'GET',
      `/api/budgets/${budgetId}/receipts/reports/prices${query}`,
    );
  }

  /** Per-product price detail incl. the community band when eligible.
   * Pass a receipt-name variant to restrict the series to that name. */
  async getPriceDetail(
    budgetId: string,
    product: string,
    name?: string,
  ): Promise<ReceiptPriceDetail> {
    const query = name ? `?name=${encodeURIComponent(name)}` : '';
    return this.apiClient.request<ReceiptPriceDetail>(
      'GET',
      `/api/budgets/${budgetId}/receipts/reports/prices/${encodeURIComponent(product)}${query}`,
    );
  }

  async getStoresReport(budgetId: string): Promise<ReceiptStoresReport> {
    return this.apiClient.request<ReceiptStoresReport>(
      'GET',
      `/api/budgets/${budgetId}/receipts/reports/stores`,
    );
  }

  /** Area Prices (the community report). `geo` pins the level (N/S/C/P). */
  async getAreaReport(
    budgetId: string,
    geo?: CommunityGeoLevel,
  ): Promise<ReceiptAreaReport> {
    const query = geo ? `?geo=${geo}` : '';
    return this.apiClient.request<ReceiptAreaReport>(
      'GET',
      `/api/budgets/${budgetId}/receipts/reports/area${query}`,
    );
  }

  /** Weekly area series for one product (the Area Prices chart). */
  async getAreaSeries(
    budgetId: string,
    product: string,
    geo?: CommunityGeoLevel,
  ): Promise<ReceiptAreaSeries> {
    const query = geo ? `?geo=${geo}` : '';
    return this.apiClient.request<ReceiptAreaSeries>(
      'GET',
      `/api/budgets/${budgetId}/receipts/reports/area/series/${encodeURIComponent(product)}${query}`,
    );
  }

  /**
   * Year in Receipts recap, computed on demand. Recaps are FREE for everyone
   * (decision 10); rich stats are nullable only for a sparse period.
   */
  async getRecapYear(budgetId: string, year: string): Promise<ReceiptRecap> {
    return this.apiClient.request<ReceiptRecap>(
      'GET',
      `/api/budgets/${budgetId}/receipts/reports/recap/year/${year}`,
    );
  }

  /** Month in Receipts recap. `month` is 'YYYY-MM'. */
  async getRecapMonth(budgetId: string, month: string): Promise<ReceiptRecap> {
    return this.apiClient.request<ReceiptRecap>(
      'GET',
      `/api/budgets/${budgetId}/receipts/reports/recap/month/${month}`,
    );
  }

  /**
   * One receipt with its lines, and the token for the name answers those lines
   * were RESOLVED through (I.5).
   *
   * A line's `nm` is the budget's own name for the product where it has one,
   * re-derived server-side, and the editor sends every line back on save - so
   * the save has to say which answers it was looking at. `nameToken` is opaque
   * and is only ever echoed back to `replaceLines`, where a token that has moved
   * (someone corrected that product in the meantime) is refused rather than
   * saved over.
   *
   * It also carries `scanHints`: which of those lines a barcode scan would pay
   * for, most worth it first (D.5). They ride THIS read - the server computes
   * them from the rows it is already holding - so reading them costs no second
   * request, and a page that shows them starts no fetch of its own.
   */
  async getDetail(
    budgetId: string,
    receiptId: string,
  ): Promise<{
    receipt: Receipt;
    lines: ReceiptLineItem[];
    nameToken?: string;
    scanHints?: ReceiptScanHint[];
  }> {
    return this.apiClient.request(
      'GET',
      `/api/budgets/${budgetId}/receipts/${receiptId}`,
    );
  }

  async getQuota(budgetId: string): Promise<ReceiptQuota> {
    return this.apiClient.request(
      'GET',
      `/api/budgets/${budgetId}/receipts/quota`,
    );
  }

  // ==========================================================================
  // AI Sync engine (v2, slices S4/S5/S7)
  // ==========================================================================

  /**
   * Where the async Sync job stands, and - when 'ready' - the assembled
   * proposal, served from the residue-hash cache with no AI call. Also
   * carries `built` (structure presence), which the Create Budget dialog's
   * already-collecting notice reads. Read-only; PREMIUM (v2 pricing D5) on
   * top of view permission - callers pre-check isPremium and treat the
   * server's SUBSCRIPTION_REQUIRED refusal as the upgrade paywall, never a
   * plain error.
   */
  async getSyncStatus(budgetId: string): Promise<ReceiptSyncStatus> {
    return this.apiClient.request<ReceiptSyncStatus>(
      'GET',
      `/api/budgets/${budgetId}/receipts/sync`,
    );
  }

  /**
   * Start the async Sync build (S4). Returns 202 immediately; progress and
   * the terminal outcome arrive as `receipt-sync` SSE events (syncUpdates$),
   * with the status GET as the refetchable source of truth. Costs credits
   * only when new residue reaches the model (E8); the route's 429s are the
   * daily rate limit and the out-of-credits block (the purchase surface).
   */
  async triggerSync(budgetId: string): Promise<TriggerReceiptSyncResponse> {
    return this.apiClient.request<TriggerReceiptSyncResponse>(
      'POST',
      `/api/budgets/${budgetId}/receipts/sync`,
      {},
    );
  }

  /**
   * Apply the confirmed Sync review (S5 + update mode): confirmed flows and
   * rules from the cached validated build named by `residueHash`, plus
   * amount revisions and obsolete-flow removals on existing structure - one
   * request, structure in one server transaction, History backfilled through
   * the association engine. A mutation: pass `(opts)` so the correlationId
   * flows through for SSE confirmation.
   */
  async applySyncProposal(
    budgetId: string,
    request: ApplyReceiptSyncProposalRequest,
    opts?: ApiCallOptions,
  ): Promise<ApplyReceiptSyncProposalResult> {
    return this.apiClient.request<ApplyReceiptSyncProposalResult>(
      'POST',
      `/api/budgets/${budgetId}/receipts/sync/apply`,
      request,
      { correlationId: opts?.correlationId },
    );
  }

  // ==========================================================================
  // Itemized event association (association plan, slices 3a/3b -> page 5b)
  // ==========================================================================

  /**
   * Receipt -> event itemized split PREVIEW (slice 3a). Read-only: how the
   * receipt's product lines would split across budget Flows + their open events,
   * with tax/fees allocated proportionally and any unmapped product surfaced in
   * `needsMapping`. Scanning posts nothing (D1); the user confirms in a separate
   * step. The route wraps it as `{ proposal }`.
   */
  async getProposedAssociation(
    budgetId: string,
    receiptId: string,
    draft?: SetProductMapping[],
  ): Promise<ProposedAssociation> {
    const url = `/api/budgets/${budgetId}/receipts/${receiptId}/proposed-association`;
    // With un-saved draft mapping picks, POST them for a preview computed as if
    // they were saved (nothing persists; the drafts flow through the bulk
    // mapping save when the user hits the page's Save).
    const { proposal } =
      draft && draft.length > 0
        ? await this.apiClient.request<{ proposal: ProposedAssociation }>(
            'POST',
            url,
            { draft },
          )
        : await this.apiClient.request<{ proposal: ProposedAssociation }>(
            'GET',
            url,
          );
    return proposal;
  }

  /**
   * COMMIT the itemized split (slice 3b): posts one transaction per mapped Flow
   * toward its chosen event and turns tracking ON for every involved Flow (D4).
   * The server recomputes the proposal authoritatively; the body carries only the
   * user's per-bucket event overrides (omit to accept each default). Re-confirming
   * reverses then reposts (idempotent). A mutation: pass `(opts)` so the
   * correlationId flows through for SSE confirmation.
   */
  async confirmAssociation(
    budgetId: string,
    receiptId: string,
    events?: AssociationEventChoice[],
    opts?: ApiCallOptions,
  ): Promise<ConfirmAssociationResponse> {
    return this.apiClient.request<ConfirmAssociationResponse>(
      'POST',
      `/api/budgets/${budgetId}/receipts/${receiptId}/confirm-association`,
      events ? { events } : {},
      { correlationId: opts?.correlationId },
    );
  }

  // Account-level "share my receipts" toggle (Plan 2 decisions 7/8/10). Not
  // budget-scoped: the consent is per user. Feeds Plan 2.5's community pool.
  async getShareSettings(): Promise<ReceiptShareSettings> {
    return this.apiClient.request('GET', `/api/receipt-sharing`);
  }

  async setShareSettings(enabled: boolean): Promise<ReceiptShareSettings> {
    return this.apiClient.request('PUT', `/api/receipt-sharing`, { enabled });
  }

  /** Save the user's self-specified community area (Plan 2.5). */
  async setShareArea(area: ReceiptShareArea): Promise<ReceiptShareSettings> {
    return this.apiClient.request('PUT', `/api/receipt-sharing`, { area });
  }

  async upload(
    budgetId: string,
    imageBase64: string,
    mimeType: string,
    attachment?: { schId: string; pos: number; histId?: string },
    opts?: ApiCallOptions,
    /** Long receipts: extra overlapping photos of the SAME receipt,
     * top-to-bottom order; merged into one parse server-side. For an
     * oversized PDF (extras.segmentMode 'distinct') these are non-overlapping
     * rasterized pages instead. */
    additionalImagesBase64?: string[],
    /** Electronic receipt + capture-source metadata (Plan 4). `pdfBase64` is
     * the original document (parsed natively); `imageBase64` then carries the
     * rendered first page. `src` is the capture method. */
    extras?: {
      src?: 'camera' | 'library' | 'file' | 'share';
      pdfBase64?: string;
      segmentMode?: 'overlap' | 'distinct';
    },
  ): Promise<UploadResponse> {
    const response = await this.apiClient.request<UploadResponse>(
      'POST',
      `/api/budgets/${budgetId}/receipts`,
      {
        imageBase64,
        mimeType,
        ...(additionalImagesBase64?.length && { additionalImagesBase64 }),
        ...(extras?.pdfBase64 && { pdfBase64: extras.pdfBase64 }),
        ...(extras?.src && { src: extras.src }),
        ...(extras?.segmentMode && { segmentMode: extras.segmentMode }),
        ...attachment,
      },
      { correlationId: opts?.correlationId, timeoutMs: 30000 },
    );
    // Seed the cache so the processing card appears instantly. mergeFull
    // dedupes by id: the SSE receipt.created event (published post-commit)
    // can arrive BEFORE this HTTP response.
    this.mergeFull(response.receipt);
    return response;
  }

  // ==========================================================================
  // Plan 3 bulk backfill: layer-1 precheck, batch upload, status, complete
  // ==========================================================================

  /** Layer-1 dedup: which of these file shas already exist in the budget? */
  async precheck(budgetId: string, shas: string[]): Promise<string[]> {
    if (shas.length === 0) return [];
    const response = await this.apiClient.request<{ known: string[] }>(
      'POST',
      `/api/budgets/${budgetId}/receipts/precheck`,
      { shas },
    );
    return response.known;
  }

  /**
   * Upload one file as part of a backfill batch. Unlike upload(), this does
   * NOT seed the list cache: batch rows are in the excessive SSE tier and
   * the triage screen / batch-complete refetch own their display, so we do
   * not want 156 processing cards fanning into the main list one by one.
   */
  async uploadToBatch(
    budgetId: string,
    imageBase64: string,
    mimeType: string,
    uploadBatchId: string,
    opts?: ApiCallOptions,
  ): Promise<UploadResponse> {
    return this.apiClient.request<UploadResponse>(
      'POST',
      `/api/budgets/${budgetId}/receipts`,
      { imageBase64, mimeType, uploadBatchId },
      { correlationId: opts?.correlationId, timeoutMs: 30000 },
    );
  }

  /** Authoritative batch state for the triage screen / progress poll. */
  async getBatchStatus(
    budgetId: string,
    batchId: string,
  ): Promise<ReceiptBatchState> {
    const response = await this.apiClient.request<{
      batchId: string;
      counts: ReceiptBatchCounts;
      receipts: Receipt[];
    }>('GET', `/api/budgets/${budgetId}/receipts/batch/${batchId}`);
    return response;
  }

  /** Terminal signal: emits one receipt-batch complete to all members. */
  async completeBatch(
    budgetId: string,
    batchId: string,
  ): Promise<ReceiptBatchCounts> {
    const response = await this.apiClient.request<{
      batchId: string;
      counts: ReceiptBatchCounts;
    }>('POST', `/api/budgets/${budgetId}/receipts/batch/${batchId}/complete`);
    return response.counts;
  }

  // -- Triage bulk actions (Plan 3 B-2). Batch rows are SSE-suppressed, so
  // callers refetch batch status on success rather than awaiting SSE. --

  /** Discard every duplicate-flagged (held or fingerprint) row in a batch. */
  async discardBatchDuplicates(
    budgetId: string,
    batchId: string,
    opts?: ApiCallOptions,
  ): Promise<{ deletedCount: number; counts: ReceiptBatchCounts }> {
    return this.apiClient.request(
      'POST',
      `/api/budgets/${budgetId}/receipts/batch/${batchId}/discard-duplicates`,
      undefined,
      { correlationId: opts?.correlationId },
    );
  }

  /** Retry every failed row in a batch (F -> P, bounded re-parse). */
  async retryBatchFailed(
    budgetId: string,
    batchId: string,
    opts?: ApiCallOptions,
  ): Promise<{ retried: number; counts: ReceiptBatchCounts }> {
    return this.apiClient.request(
      'POST',
      `/api/budgets/${budgetId}/receipts/batch/${batchId}/retry-failed`,
      undefined,
      { correlationId: opts?.correlationId },
    );
  }

  /** Bulk-link candidates for a finished batch (the "Matched events" group).
   * Computed on demand (expensive vs counts), so the triage screen fetches it
   * once when parsing settles, not on every status poll. */
  async getBatchMatchedEvents(
    budgetId: string,
    batchId: string,
  ): Promise<ReceiptMatchCandidate[]> {
    const response = await this.apiClient.request<{
      candidates: ReceiptMatchCandidate[];
    }>(
      'GET',
      `/api/budgets/${budgetId}/receipts/batch/${batchId}/matched-events`,
    );
    return response.candidates;
  }

  /** Link the accepted matches in one atomic call (Annotation mode). Batch
   * rows are SSE-suppressed in general, but bulk-attach rides the bulk tier,
   * so the linked rows refresh the main list; the triage screen also refetches
   * its status + matched-events on success. */
  async bulkAttach(
    budgetId: string,
    batchId: string,
    targets: Array<{
      receiptId: string;
      schId: string;
      pos: number;
      histId?: string;
      txHash?: string;
      stage?: 'transaction' | 'merchant' | 'matcher';
    }>,
    opts?: ApiCallOptions,
  ): Promise<{ attached: number; skipped: number }> {
    return this.apiClient.request(
      'POST',
      `/api/budgets/${budgetId}/receipts/batch/${batchId}/bulk-attach`,
      { targets },
      { correlationId: opts?.correlationId },
    );
  }

  /** Keep a held near-duplicate: H -> P + re-parse. */
  async keepHeld(
    budgetId: string,
    receiptId: string,
    opts?: ApiCallOptions,
  ): Promise<Receipt> {
    const response = await this.apiClient.request<{ receipt: Receipt }>(
      'POST',
      `/api/budgets/${budgetId}/receipts/${receiptId}/keep`,
      undefined,
      { correlationId: opts?.correlationId },
    );
    return response.receipt;
  }

  async updateFields(
    budgetId: string,
    receiptId: string,
    patch: Record<string, unknown>,
    opts?: ApiCallOptions,
  ): Promise<Receipt> {
    const response = await this.apiClient.request<{ receipt: Receipt }>(
      'PATCH',
      `/api/budgets/${budgetId}/receipts/${receiptId}`,
      patch,
      { correlationId: opts?.correlationId },
    );
    this.mergeFull(response.receipt);
    return response.receipt;
  }

  /**
   * Save the edited lines. `nameToken` is the one the detail read handed over:
   * it pins the name answers this payload was built from, so a correction made
   * on another device (or by another member of a shared budget) since the editor
   * loaded is a conflict the server refuses rather than a silent revert (I.5).
   */
  async replaceLines(
    budgetId: string,
    receiptId: string,
    lines: Array<Record<string, unknown>>,
    ver?: number,
    nameToken?: string,
    opts?: ApiCallOptions,
  ): Promise<Receipt> {
    const response = await this.apiClient.request<{ receipt: Receipt }>(
      'PUT',
      `/api/budgets/${budgetId}/receipts/${receiptId}/lines`,
      { lines, ver, nameToken },
      { correlationId: opts?.correlationId },
    );
    this.mergeFull(response.receipt);
    return response.receipt;
  }

  /**
   * Clear the needs-review flag with no correction: the user looked at the
   * parse from the review page and saved it as-is. Idempotent; never marks
   * the receipt user-corrected.
   */
  async markReviewed(
    budgetId: string,
    receiptId: string,
    opts?: ApiCallOptions,
  ): Promise<Receipt> {
    const response = await this.apiClient.request<{ receipt: Receipt }>(
      'POST',
      `/api/budgets/${budgetId}/receipts/${receiptId}/mark-reviewed`,
      undefined,
      { correlationId: opts?.correlationId },
    );
    this.mergeFull(response.receipt);
    return response.receipt;
  }

  /**
   * Plan 5 (R1/R5): mark this receipt as a refund/credit for `adj` (the
   * original it adjusts), or unlink with `adj = null`. The tax report nets at
   * query time; the changed row comes back to merge + confirm over SSE.
   */
  async setAdjusts(
    budgetId: string,
    receiptId: string,
    adj: string | null,
    ver?: number,
    opts?: ApiCallOptions,
  ): Promise<Receipt> {
    const response = await this.apiClient.request<{ receipt: Receipt }>(
      'PUT',
      `/api/budgets/${budgetId}/receipts/${receiptId}/adjusts`,
      { adj, ver },
      { correlationId: opts?.correlationId },
    );
    this.mergeFull(response.receipt);
    return response.receipt;
  }

  async retryParse(
    budgetId: string,
    receiptId: string,
    opts?: ApiCallOptions,
  ): Promise<Receipt> {
    const response = await this.apiClient.request<{ receipt: Receipt }>(
      'POST',
      `/api/budgets/${budgetId}/receipts/${receiptId}/retry-parse`,
      undefined,
      { correlationId: opts?.correlationId },
    );
    this.mergeFull(response.receipt);
    return response.receipt;
  }

  async delete(
    budgetId: string,
    receiptId: string,
    opts?: ApiCallOptions & { keepTransactions?: boolean },
  ): Promise<void> {
    // keepTransactions=true keeps the receipt's posted budget transactions as
    // standalone records (balance untouched); default reverses them + restores it.
    const query = opts?.keepTransactions ? '?keepTransactions=true' : '';
    await this.apiClient.request(
      'DELETE',
      `/api/budgets/${budgetId}/receipts/${receiptId}${query}`,
      undefined,
      { correlationId: opts?.correlationId },
    );
    const state = this.listSubject.value;
    if (state && state.budgetId === budgetId) {
      this.listSubject.next({
        ...state,
        receipts: state.receipts.filter((r) => r.id !== receiptId),
      });
    }
  }

  // ==========================================================================
  // Phase 3: suggestions, link/unlink, reconciliation (7.3/7.7)
  // ==========================================================================

  async getSuggestions(
    budgetId: string,
    receiptId: string,
  ): Promise<{
    suggestions: ReceiptSuggestion[];
    bnkOffer?: { flowId: string; flowName: string; merchant: string };
  }> {
    return this.apiClient.request(
      'GET',
      `/api/budgets/${budgetId}/receipts/${receiptId}/suggestions`,
    );
  }

  /**
   * Plan 5 Phase 2 (R7): the deterministic matcher's proposed original for an
   * unlinked refund, or null. A proposal only - applying it is the user's
   * setAdjusts call (R5: app proposes, user confirms).
   */
  async getRefundSuggestion(
    budgetId: string,
    receiptId: string,
  ): Promise<{ suggestion: RefundSuggestion | null }> {
    return this.apiClient.request(
      'GET',
      `/api/budgets/${budgetId}/receipts/${receiptId}/refund-suggestion`,
    );
  }

  async attach(
    budgetId: string,
    receiptId: string,
    target: {
      schId: string;
      pos: number;
      /** Annotation only; the Record-mode ('R') path was retired (D6). */
      mode: 'A';
      histId?: string;
      txHash?: string;
      ver?: number;
      source?: 'suggestion' | 'auto' | 'manual' | 'override';
      stage?: 'transaction' | 'merchant' | 'matcher';
    },
    opts?: ApiCallOptions,
  ): Promise<Receipt> {
    const response = await this.apiClient.request<{ receipt: Receipt }>(
      'POST',
      `/api/budgets/${budgetId}/receipts/${receiptId}/attach`,
      target,
      { correlationId: opts?.correlationId },
    );
    this.mergeFull(response.receipt);
    return response.receipt;
  }

  async detach(
    budgetId: string,
    receiptId: string,
    options?: { ver?: number; wasAutoAttach?: boolean },
    opts?: ApiCallOptions,
  ): Promise<{ receipt: Receipt; removedTransaction: boolean }> {
    const response = await this.apiClient.request<{
      receipt: Receipt;
      removedTransaction: boolean;
    }>(
      'POST',
      `/api/budgets/${budgetId}/receipts/${receiptId}/detach`,
      options ?? {},
      { correlationId: opts?.correlationId },
    );
    this.mergeFull(response.receipt);
    return response;
  }

  async acceptBnkOffer(
    budgetId: string,
    receiptId: string,
    flowId: string,
    opts?: ApiCallOptions,
  ): Promise<void> {
    await this.apiClient.request(
      'POST',
      `/api/budgets/${budgetId}/receipts/${receiptId}/accept-bnk-offer`,
      { flowId },
      { correlationId: opts?.correlationId },
    );
  }

  async listForAttachment(
    budgetId: string,
    where: { schId?: string; pos?: number; histId?: string },
  ): Promise<Receipt[]> {
    const params = new URLSearchParams();
    if (where.schId) params.set('schId', where.schId);
    if (where.pos !== undefined) params.set('pos', String(where.pos));
    if (where.histId) params.set('histId', where.histId);
    const response = await this.apiClient.request<{ receipts: Receipt[] }>(
      'GET',
      `/api/budgets/${budgetId}/receipts-for-attachment?${params.toString()}`,
    );
    return response.receipts;
  }

  async countForSchedules(
    budgetId: string,
    scheduleIds: string[],
  ): Promise<number> {
    if (scheduleIds.length === 0) return 0;
    const response = await this.apiClient.request<{ count: number }>(
      'GET',
      `/api/budgets/${budgetId}/receipts-count-for-schedules?scheduleIds=${scheduleIds.join(',')}`,
    );
    return response.count;
  }

  async reconcileCheck(
    budgetId: string,
    transactions: Array<{
      hash: string;
      date: string;
      description: string;
      amount: number;
      accountId?: string;
    }>,
  ): Promise<ReceiptSettlementCandidate[]> {
    const response = await this.apiClient.request<{
      candidates: ReceiptSettlementCandidate[];
    }>('POST', `/api/budgets/${budgetId}/receipts/reconcile-check`, {
      transactions,
    });
    return response.candidates;
  }

  async reconcileApply(
    budgetId: string,
    receiptId: string,
    bank: { hash: string; date: string; description: string; amount: number },
    opts?: ApiCallOptions,
  ): Promise<Receipt> {
    const response = await this.apiClient.request<{ receipt: Receipt }>(
      'POST',
      `/api/budgets/${budgetId}/receipts/${receiptId}/reconcile`,
      { bank },
      { correlationId: opts?.correlationId },
    );
    this.mergeFull(response.receipt);
    return response.receipt;
  }

  async reconcileDismiss(
    budgetId: string,
    receiptId: string,
    bankHash: string,
    opts?: ApiCallOptions,
  ): Promise<void> {
    await this.apiClient.request(
      'POST',
      `/api/budgets/${budgetId}/receipts/${receiptId}/reconcile-dismiss`,
      { bankHash },
      { correlationId: opts?.correlationId },
    );
  }

  /** Refetch one receipt and merge (processing-card poll fallback). */
  async refreshOne(budgetId: string, receiptId: string): Promise<Receipt> {
    const { receipt } = await this.getDetail(budgetId, receiptId);
    this.mergeFull(receipt);
    return receipt;
  }

  /**
   * Merge a REAL (fetched/detail/mutation-response) receipt into the cache.
   * Callers only ever pass real rows here, so an incoming row supersedes a
   * synthetic SSE-created placeholder for the same id even at EQUAL version,
   * and clears the placeholder marker.
   */
  private mergeFull(receipt: Receipt): void {
    const state = this.listSubject.value;
    if (!state || state.budgetId !== receipt.bgt) return;
    const wasSynthetic = this.syntheticIds.delete(receipt.id);
    const exists = state.receipts.some((r) => r.id === receipt.id);
    const receipts = exists
      ? state.receipts.map((r) => {
          if (r.id !== receipt.id) return r;
          // A real row replaces the synthetic placeholder at equal version
          // (the placeholder's cur/lines were guesses); otherwise apply the
          // usual version gate.
          const newerOrEqual = (receipt.ver ?? 0) >= (r.ver ?? 0);
          const placeholderAtEqualVer =
            wasSynthetic && (receipt.ver ?? 0) === (r.ver ?? 0);
          return newerOrEqual || placeholderAtEqualVer ? receipt : r;
        })
      : [receipt, ...state.receipts];
    const reviewCount = receipts.filter((r) => r.review).length;
    this.listSubject.next({ ...state, receipts, reviewCount });
  }

  /**
   * Thumbnails stream through the backend with auth headers, so plain
   * <img src> cannot load them; fetch once and hand out an object URL.
   */
  async getThumbnailUrl(
    budgetId: string,
    receiptId: string,
  ): Promise<string | null> {
    const key = `${budgetId}:${receiptId}`;
    const cached = this.thumbnailUrls.get(key);
    if (cached) return cached;
    try {
      const response = await fetchWithAuth(
        `/api/budgets/${budgetId}/receipts/${receiptId}/thumbnail`,
        { method: 'GET' },
      );
      if (!response.ok) return null;
      const url = URL.createObjectURL(await response.blob());
      this.thumbnailUrls.set(key, url);
      return url;
    } catch {
      return null;
    }
  }

  /**
   * The front-of-package photograph held for one trade item, as a displayable
   * object URL (C.6; R17, B6).
   *
   * ADDRESSED BY TRADE ITEM, never by a location: the bytes live under the
   * PHOTOGRAPHER's prefix, which is frequently another member of the household,
   * and no client is ever told where. This asks for a GTIN in a budget and the
   * server decides whether there is an answer for this caller - so the URL is
   * built here from ids the caller already holds, exactly as the receipt image
   * and thumbnail URLs above are.
   *
   * NULL RATHER THAN A THROW on every refusal, including 404, which is the
   * ordinary answer for a trade item this person may not see a photograph of or
   * that nobody has photographed. A missing thumbnail is a row without a
   * picture, never a page that fails to load.
   *
   * NOT CACHED, deliberately, unlike `getThumbnailUrl`: the caller revokes
   * these object URLs when it unmounts, and a cache handing a second caller a
   * revoked URL would render a broken image with no way to recover it.
   *
   * VERSIONED BY THE RECORD (photo-first capture P4). A capture REPLACES the
   * owner's photograph at the SAME derived path (D3), and the route serves that
   * path with a day-long immutable cache, so the request carries the record's
   * `photoVer` (its `updated_at`) as `?v=`: the URL changes when the bytes do,
   * and a replaced photograph shows at once instead of a day later. The route
   * ignores `v` beyond letting it vary the cache key. Omitted where the caller
   * holds no version (an older read), which keeps the bare URL for it.
   */
  async getProductPhotoUrl(
    budgetId: string,
    gtin: string,
    photoVer?: string | null,
  ): Promise<string | null> {
    try {
      const qs = photoVer ? `?v=${encodeURIComponent(photoVer)}` : '';
      const response = await fetchWithAuth(
        `/api/budgets/${budgetId}/receipts/product-photos/${gtin}${qs}`,
        { method: 'GET' },
      );
      if (!response.ok) return null;
      return URL.createObjectURL(await response.blob());
    } catch {
      return null;
    }
  }

  async getImageUrl(
    budgetId: string,
    receiptId: string,
    segment?: number,
  ): Promise<string | null> {
    try {
      // Long receipts store each captured photo as its own object; segment > 1
      // selects a later one. Segment 1 keeps the bare URL so its cache key (and
      // every existing caller) is unchanged.
      const qs = segment && segment > 1 ? `?segment=${segment}` : '';
      const response = await fetchWithAuth(
        `/api/budgets/${budgetId}/receipts/${receiptId}/image${qs}`,
        { method: 'GET' },
      );
      if (!response.ok) return null;
      return URL.createObjectURL(await response.blob());
    } catch {
      return null;
    }
  }
}

export const receiptApiService = ReceiptApiService.getInstance();
