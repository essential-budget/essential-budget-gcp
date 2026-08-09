/**
 * useReceiptBudgetSync (S7): the sync flow's state machine. Pins:
 * - nothing runs on mount (no page-load request);
 * - tap routing off the fresh status GET: ready -> review / caught-up toast /
 *   no-receipts toast; idle -> the credits-cost CONFIRM (never a silent
 *   spend, D7); running -> the progress state; failed -> the failure state;
 * - the trigger path: confirm -> POST -> running; the out-of-credits 429
 *   (matched byte-for-byte against the shared refusal) -> blocked failure
 *   with the purchase surface (D8); other refusals -> toast + idle;
 * - SSE: progress feeds the phase (and surfaces a co-member's run); the
 *   terminal 'ready' refetches ONCE and auto-opens the review only for the
 *   INITIATOR; 'failed' lands in the retryable failure state (E1);
 * - the running-state POLL backstop: the backend's terminal publish is
 *   best-effort (a Redis outage completes the job with NO event and nothing
 *   replayed), so while running the hook polls the status GET at a bounded
 *   cadence and converges on the server truth - ready/failed/idle - instead
 *   of spinning forever; a background read (the poll, and an observer's
 *   terminal refetch) never opens a spend confirm, never toasts, and never
 *   stomps a state that already resolved;
 * - SUBSCRIPTION_REQUIRED surfaces as the paywall signal (D5);
 * - budget switches drop stale responses and reset the flow.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import { Subject } from 'rxjs';
import {
  RECEIPT_SYNC_CREDITS_MESSAGE,
  RECEIPT_SYNC_EST_CREDITS,
} from '@my-eb-app/shared';
import type { ReceiptSyncProposal } from '@my-eb-app/shared/schemas/budget-tracker';

const { getSyncStatus, triggerSync, present, sseHolder } = vi.hoisted(() => ({
  getSyncStatus: vi.fn(),
  triggerSync: vi.fn(),
  present: vi.fn(),
  // Filled with a REAL rxjs Subject after imports evaluate (vi.hoisted runs
  // before the rxjs import, so the holder defers the reference).
  sseHolder: { subject: null as unknown },
}));

vi.mock('../services/ReceiptApiService', () => ({
  receiptApiService: {
    getSyncStatus,
    triggerSync,
    // The hook reads this at subscribe time (inside an effect), which is
    // after module init - the getter defers to the filled holder.
    get syncUpdates$() {
      return sseHolder.subject;
    },
  },
}));

// The SSE relay seam the tests push events into.
const syncUpdates$ = new Subject<Record<string, unknown>>();
sseHolder.subject = syncUpdates$;
vi.mock('@/core/hooks/useAppToast', () => ({
  useAppToast: () => ({ present }),
}));

import {
  SYNC_RUNNING_POLL_MS,
  useReceiptBudgetSync,
} from './useReceiptBudgetSync';

const BUDGET = 'b-1';

const proposal = (
  overrides: Partial<ReceiptSyncProposal> = {},
): ReceiptSyncProposal => ({
  residueHash: 'h1',
  model: 'fake-pro',
  cur: 'USD',
  newCategories: [],
  flows: [
    {
      ref: 1,
      name: 'Fresh Mart',
      categoryId: 'cat-1',
      newCategoryRef: null,
      cadence: 'monthly',
      amountBasis: 'variable',
      amountCents: 3500,
      basis: {
        receipts: 3,
        firstDate: '2026-06-01',
        lastDate: '2026-08-01',
        coveredPeriods: 2,
        periodTotalsCents: [3000, 4000],
        observedTotalCents: 7000,
      },
      history: { backdatedEvents: 2, resolvedPeriods: 2 },
    },
  ],
  rules: [
    {
      kind: 'merchant',
      key: 'FRESHMART',
      name: 'Fresh Mart',
      existingFlowId: null,
      newFlowRef: 1,
    },
  ],
  update: { amountRevisions: [], obsoleteFlows: [] },
  ...overrides,
});

const emptyProposal = (): ReceiptSyncProposal =>
  proposal({ flows: [], rules: [] });

const status = (overrides: Record<string, unknown> = {}) => ({
  state: 'ready',
  phase: null,
  evidence: { receipts: 5, residueMerchants: 1, residueProducts: 0 },
  proposal: proposal(),
  error: null,
  retryable: null,
  blocked: null,
  ...overrides,
});

function renderSync(budgetId = BUDGET) {
  return renderHook(({ id }) => useReceiptBudgetSync(id), {
    initialProps: { id: budgetId },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  getSyncStatus.mockResolvedValue(status());
  triggerSync.mockResolvedValue({ state: 'running', alreadyRunning: false });
});

describe('mount', () => {
  it('makes NO request (the page pays nothing for the button)', () => {
    renderSync();
    expect(getSyncStatus).not.toHaveBeenCalled();
    expect(triggerSync).not.toHaveBeenCalled();
  });
});

describe('tap routing (fresh status GET)', () => {
  it('ready with content -> review on that snapshot', async () => {
    const { result } = renderSync();
    act(() => result.current.start());
    await waitFor(() => expect(result.current.state.kind).toBe('review'));
    expect(
      result.current.state.kind === 'review' &&
        result.current.state.proposal.residueHash,
    ).toBe('h1');
  });

  it('ready but empty with receipts -> the caught-up toast, no dialog', async () => {
    getSyncStatus.mockResolvedValue(status({ proposal: emptyProposal() }));
    const { result } = renderSync();
    act(() => result.current.start());
    await waitFor(() => expect(present).toHaveBeenCalled());
    expect(present.mock.calls[0][0].message).toContain('already matches');
    expect(result.current.state.kind).toBe('idle');
  });

  it('ready but empty with NO receipts -> the scan-first toast', async () => {
    getSyncStatus.mockResolvedValue(
      status({
        proposal: emptyProposal(),
        evidence: { receipts: 0, residueMerchants: 0, residueProducts: 0 },
      }),
    );
    const { result } = renderSync();
    act(() => result.current.start());
    await waitFor(() => expect(present).toHaveBeenCalled());
    expect(present.mock.calls[0][0].message).toContain(
      'no receipts to build from yet',
    );
    expect(result.current.state.kind).toBe('idle');
  });

  it('idle with residue -> the credits-cost confirm, NOT a silent spend', async () => {
    getSyncStatus.mockResolvedValue(status({ state: 'idle', proposal: null }));
    const { result } = renderSync();
    act(() => result.current.start());
    await waitFor(() => expect(result.current.state.kind).toBe('confirm'));
    expect(
      result.current.state.kind === 'confirm' &&
        result.current.state.estCredits,
    ).toBe(RECEIPT_SYNC_EST_CREDITS);
    expect(triggerSync).not.toHaveBeenCalled();
  });

  it('idle with no receipts -> the scan-first toast, never a confirm', async () => {
    getSyncStatus.mockResolvedValue(
      status({
        state: 'idle',
        proposal: null,
        evidence: { receipts: 0, residueMerchants: 0, residueProducts: 0 },
      }),
    );
    const { result } = renderSync();
    act(() => result.current.start());
    await waitFor(() => expect(present).toHaveBeenCalled());
    expect(result.current.state.kind).toBe('idle');
  });

  it('running -> the progress state (a co-member or another tab started it)', async () => {
    getSyncStatus.mockResolvedValue(
      status({ state: 'running', phase: 'model', proposal: null }),
    );
    const { result } = renderSync();
    act(() => result.current.start());
    await waitFor(() => expect(result.current.state.kind).toBe('running'));
    expect(
      result.current.state.kind === 'running' && result.current.state.phase,
    ).toBe('model');
  });

  it('failed -> the failure state with its reason', async () => {
    getSyncStatus.mockResolvedValue(
      status({
        state: 'failed',
        proposal: null,
        error: 'The sync could not finish. Nothing was changed. Try again.',
        retryable: true,
      }),
    );
    const { result } = renderSync();
    act(() => result.current.start());
    await waitFor(() => expect(result.current.state.kind).toBe('failed'));
  });

  it('a failed read answers with a Try Again toast, never silence', async () => {
    getSyncStatus.mockRejectedValue(new Error('offline'));
    const { result } = renderSync();
    act(() => result.current.start());
    await waitFor(() => expect(present).toHaveBeenCalled());
    const call = present.mock.calls[0][0];
    expect(call.message).toContain('could not be read');
    expect(call.buttons?.[0]?.text).toBe('Try Again');
    expect(result.current.state.kind).toBe('idle');
  });

  it('the Try Again toast button re-reads the status and can open the review', async () => {
    getSyncStatus.mockRejectedValueOnce(new Error('offline'));
    getSyncStatus.mockResolvedValueOnce(status());
    const { result } = renderSync();
    act(() => result.current.start());
    await waitFor(() => expect(present).toHaveBeenCalled());
    const handler = present.mock.calls[0][0].buttons[0].handler as () => void;
    act(() => handler());
    await waitFor(() => expect(result.current.state.kind).toBe('review'));
    expect(getSyncStatus).toHaveBeenCalledTimes(2);
  });

  it('closing the review returns to idle', async () => {
    const { result } = renderSync();
    act(() => result.current.start());
    await waitFor(() => expect(result.current.state.kind).toBe('review'));
    act(() => result.current.closeReview());
    expect(result.current.state.kind).toBe('idle');
  });

  it('SUBSCRIPTION_REQUIRED surfaces the paywall signal (D5)', async () => {
    getSyncStatus.mockRejectedValue(
      Object.assign(new Error('Premium required'), {
        code: 'SUBSCRIPTION_REQUIRED',
      }),
    );
    const { result } = renderSync();
    act(() => result.current.start());
    await waitFor(() => expect(result.current.subscriptionRequired).toBe(true));
    act(() => result.current.clearSubscriptionRequired());
    expect(result.current.subscriptionRequired).toBe(false);
  });
});

describe('the trigger path', () => {
  async function reachConfirm() {
    getSyncStatus.mockResolvedValue(status({ state: 'idle', proposal: null }));
    const rendered = renderSync();
    act(() => rendered.result.current.start());
    await waitFor(() =>
      expect(rendered.result.current.state.kind).toBe('confirm'),
    );
    return rendered;
  }

  it('confirmStart POSTs the trigger and enters running', async () => {
    const { result } = await reachConfirm();
    act(() => result.current.confirmStart());
    await waitFor(() => expect(triggerSync).toHaveBeenCalledWith(BUDGET));
    expect(result.current.state.kind).toBe('running');
  });

  it('dismiss from the confirm never spends anything', async () => {
    const { result } = await reachConfirm();
    act(() => result.current.dismiss());
    expect(result.current.state.kind).toBe('idle');
    expect(triggerSync).not.toHaveBeenCalled();
  });

  it('the out-of-credits refusal becomes the blocked failure (purchase surface)', async () => {
    triggerSync.mockRejectedValue(new Error(RECEIPT_SYNC_CREDITS_MESSAGE));
    const { result } = await reachConfirm();
    act(() => result.current.confirmStart());
    await waitFor(() => expect(result.current.state.kind).toBe('failed'));
    expect(
      result.current.state.kind === 'failed' && result.current.state.blocked,
    ).toBe('credits');
  });

  it('a rate-limit refusal toasts the server message and returns to idle', async () => {
    triggerSync.mockRejectedValue(
      new Error('Too many sync requests today. Try again tomorrow.'),
    );
    const { result } = await reachConfirm();
    act(() => result.current.confirmStart());
    await waitFor(() => expect(present).toHaveBeenCalled());
    expect(present.mock.calls[0][0].message).toContain('Too many sync');
    expect(result.current.state.kind).toBe('idle');
  });

  it('a lapsed subscription at the trigger surfaces the paywall signal (D5)', async () => {
    triggerSync.mockRejectedValue(
      Object.assign(new Error('Premium required'), {
        code: 'SUBSCRIPTION_REQUIRED',
      }),
    );
    const { result } = await reachConfirm();
    act(() => result.current.confirmStart());
    await waitFor(() => expect(result.current.subscriptionRequired).toBe(true));
    expect(result.current.state.kind).toBe('idle');
  });

  it('retry from the failure re-triggers without a second confirm', async () => {
    triggerSync.mockRejectedValueOnce(new Error(RECEIPT_SYNC_CREDITS_MESSAGE));
    const { result } = await reachConfirm();
    act(() => result.current.confirmStart());
    await waitFor(() => expect(result.current.state.kind).toBe('failed'));
    act(() => result.current.retry());
    await waitFor(() => expect(triggerSync).toHaveBeenCalledTimes(2));
    expect(result.current.state.kind).toBe('running');
  });
});

describe('SSE stream', () => {
  it('progress feeds the phase while running', async () => {
    getSyncStatus.mockResolvedValue(status({ state: 'idle', proposal: null }));
    const { result } = renderSync();
    act(() => result.current.start());
    await waitFor(() => expect(result.current.state.kind).toBe('confirm'));
    act(() => result.current.confirmStart());
    await waitFor(() => expect(result.current.state.kind).toBe('running'));
    act(() =>
      syncUpdates$.next({
        operation: 'progress',
        budgetId: BUDGET,
        phase: 'model',
      }),
    );
    expect(
      result.current.state.kind === 'running' && result.current.state.phase,
    ).toBe('model');
  });

  it("another budget's events never land here", async () => {
    const { result } = renderSync();
    act(() =>
      syncUpdates$.next({
        operation: 'progress',
        budgetId: 'other',
        phase: 'model',
      }),
    );
    expect(result.current.state.kind).toBe('idle');
  });

  it("a co-member's progress surfaces the running strip from idle", () => {
    const { result } = renderSync();
    act(() =>
      syncUpdates$.next({
        operation: 'progress',
        budgetId: BUDGET,
        phase: 'evidence',
      }),
    );
    expect(result.current.state.kind).toBe('running');
  });

  it('terminal ready refetches once and opens the review for the INITIATOR', async () => {
    getSyncStatus.mockResolvedValueOnce(
      status({ state: 'idle', proposal: null }),
    );
    const { result } = renderSync();
    act(() => result.current.start());
    await waitFor(() => expect(result.current.state.kind).toBe('confirm'));
    act(() => result.current.confirmStart());
    await waitFor(() => expect(result.current.state.kind).toBe('running'));
    getSyncStatus.mockResolvedValueOnce(status());
    act(() =>
      syncUpdates$.next({
        operation: 'complete',
        budgetId: BUDGET,
        state: 'ready',
      }),
    );
    await waitFor(() => expect(result.current.state.kind).toBe('review'));
    expect(getSyncStatus).toHaveBeenCalledTimes(2);
  });

  it('terminal ready for an OBSERVER clears the strip without a surprise modal', async () => {
    const { result } = renderSync();
    act(() =>
      syncUpdates$.next({
        operation: 'progress',
        budgetId: BUDGET,
        phase: 'model',
      }),
    );
    expect(result.current.state.kind).toBe('running');
    act(() =>
      syncUpdates$.next({
        operation: 'complete',
        budgetId: BUDGET,
        state: 'ready',
      }),
    );
    await waitFor(() => expect(result.current.state.kind).toBe('idle'));
    expect(present).not.toHaveBeenCalled();
  });

  it("an OBSERVER's terminal refetch answering 'idle' never opens a surprise confirm", async () => {
    // The job vanished between the terminal event and the refetch (residue
    // changed / instance restart): the observer asked for nothing, so the
    // background answer downgrades to idle - never a spend surface.
    getSyncStatus.mockResolvedValue(status({ state: 'idle', proposal: null }));
    const { result } = renderSync();
    act(() =>
      syncUpdates$.next({
        operation: 'progress',
        budgetId: BUDGET,
        phase: 'model',
      }),
    );
    expect(result.current.state.kind).toBe('running');
    act(() =>
      syncUpdates$.next({
        operation: 'complete',
        budgetId: BUDGET,
        state: 'ready',
      }),
    );
    await waitFor(() => expect(getSyncStatus).toHaveBeenCalled());
    await waitFor(() => expect(result.current.state.kind).toBe('idle'));
    expect(present).not.toHaveBeenCalled();
  });

  it('terminal failed lands in the retryable failure state, blocked included', async () => {
    const { result } = renderSync();
    act(() =>
      syncUpdates$.next({
        operation: 'progress',
        budgetId: BUDGET,
        phase: 'model',
      }),
    );
    act(() =>
      syncUpdates$.next({
        operation: 'complete',
        budgetId: BUDGET,
        state: 'failed',
        error: RECEIPT_SYNC_CREDITS_MESSAGE,
        blocked: 'credits',
      }),
    );
    await waitFor(() => expect(result.current.state.kind).toBe('failed'));
    expect(
      result.current.state.kind === 'failed' && result.current.state.blocked,
    ).toBe('credits');
  });

  it('a terminal never stomps an open review', async () => {
    const { result } = renderSync();
    act(() => result.current.start());
    await waitFor(() => expect(result.current.state.kind).toBe('review'));
    act(() =>
      syncUpdates$.next({
        operation: 'complete',
        budgetId: BUDGET,
        state: 'failed',
        error: 'boom',
      }),
    );
    expect(result.current.state.kind).toBe('review');
  });
});

describe('running-state poll backstop (lossy SSE)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  /** Flush mock-promise microtasks without waitFor (fake timers are on). */
  const flush = () =>
    act(async () => {
      await Promise.resolve();
    });

  const tick = (ms = SYNC_RUNNING_POLL_MS) =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });

  /** Confirm-and-trigger a sync so THIS client is the running initiator. */
  async function reachRunningAsInitiator() {
    getSyncStatus.mockResolvedValueOnce(
      status({ state: 'idle', proposal: null }),
    );
    const rendered = renderSync();
    act(() => rendered.result.current.start());
    await flush();
    expect(rendered.result.current.state.kind).toBe('confirm');
    act(() => rendered.result.current.confirmStart());
    await flush();
    expect(rendered.result.current.state.kind).toBe('running');
    return rendered;
  }

  it('a LOST terminal event heals: the poll finds ready and opens the review for the initiator', async () => {
    const { result } = await reachRunningAsInitiator();
    getSyncStatus.mockResolvedValueOnce(status());
    await tick();
    expect(result.current.state.kind).toBe('review');
    // One tap read + one poll read: the poll replaced the lost SSE event.
    expect(getSyncStatus).toHaveBeenCalledTimes(2);
  });

  it("the poll clears an OBSERVER's strip on ready without a surprise modal", async () => {
    const { result } = renderSync();
    act(() =>
      syncUpdates$.next({
        operation: 'progress',
        budgetId: BUDGET,
        phase: 'model',
      }),
    );
    expect(result.current.state.kind).toBe('running');
    getSyncStatus.mockResolvedValueOnce(status());
    await tick();
    expect(result.current.state.kind).toBe('idle');
    expect(present).not.toHaveBeenCalled();
  });

  it('the poll lands a lost failure in the retryable failure state, blocked included', async () => {
    const { result } = await reachRunningAsInitiator();
    getSyncStatus.mockResolvedValueOnce(
      status({
        state: 'failed',
        proposal: null,
        error: RECEIPT_SYNC_CREDITS_MESSAGE,
        retryable: true,
        blocked: 'credits',
      }),
    );
    await tick();
    expect(result.current.state.kind).toBe('failed');
    expect(
      result.current.state.kind === 'failed' && result.current.state.blocked,
    ).toBe('credits');
  });

  it('a vanished job downgrades honestly to idle and re-enables the sync button', async () => {
    const { result } = await reachRunningAsInitiator();
    getSyncStatus.mockResolvedValueOnce(
      status({ state: 'idle', proposal: null }),
    );
    await tick();
    expect(result.current.state.kind).toBe('idle');
    // The healing tap is possible again (the button is no longer disabled)...
    expect(result.current.isBusy).toBe(false);
    // ...and the background poll never opened a spend confirm or toasted.
    expect(present).not.toHaveBeenCalled();
    expect(triggerSync).toHaveBeenCalledTimes(1);
  });

  it('a transient poll error keeps the strip quiet; the NEXT tick retries and resolves', async () => {
    const { result } = await reachRunningAsInitiator();
    getSyncStatus.mockRejectedValueOnce(new Error('offline'));
    await tick();
    expect(result.current.state.kind).toBe('running');
    expect(present).not.toHaveBeenCalled();
    getSyncStatus.mockResolvedValueOnce(status());
    await tick();
    expect(result.current.state.kind).toBe('review');
  });

  it('a still-running answer refreshes the phase and the poll keeps going', async () => {
    const { result } = await reachRunningAsInitiator();
    getSyncStatus.mockResolvedValueOnce(
      status({ state: 'running', phase: 'finalize', proposal: null }),
    );
    await tick();
    expect(
      result.current.state.kind === 'running' && result.current.state.phase,
    ).toBe('finalize');
    getSyncStatus.mockResolvedValueOnce(status());
    await tick();
    expect(result.current.state.kind).toBe('review');
  });

  it('the poll stops the moment the state leaves running', async () => {
    const { result } = await reachRunningAsInitiator();
    getSyncStatus.mockResolvedValueOnce(status());
    await tick();
    expect(result.current.state.kind).toBe('review');
    const settled = getSyncStatus.mock.calls.length;
    await tick(SYNC_RUNNING_POLL_MS * 3);
    expect(getSyncStatus).toHaveBeenCalledTimes(settled);
  });

  it('a late poll answer never stomps a state that already resolved (SSE won the race)', async () => {
    const { result } = await reachRunningAsInitiator();
    // The poll tick's read hangs...
    let resolvePoll: (value: unknown) => void = () => {};
    getSyncStatus.mockImplementationOnce(
      () => new Promise((resolve) => (resolvePoll = resolve)),
    );
    await tick();
    expect(result.current.state.kind).toBe('running');
    // ...the SSE terminal lands first and opens the review...
    getSyncStatus.mockResolvedValueOnce(status());
    act(() =>
      syncUpdates$.next({
        operation: 'complete',
        budgetId: BUDGET,
        state: 'ready',
      }),
    );
    await flush();
    expect(result.current.state.kind).toBe('review');
    // ...then the stale poll answer claims 'running': it must be ignored.
    act(() =>
      resolvePoll(status({ state: 'running', phase: 'model', proposal: null })),
    );
    await flush();
    expect(result.current.state.kind).toBe('review');
  });

  it('a poll answer landing DURING the trigger POST never tears down the running strip (it predates the claim)', async () => {
    // Reach the confirm, then make the trigger POST hang past a poll tick.
    getSyncStatus.mockResolvedValueOnce(
      status({ state: 'idle', proposal: null }),
    );
    const { result } = renderSync();
    act(() => result.current.start());
    await flush();
    expect(result.current.state.kind).toBe('confirm');
    let resolveTrigger: (value: unknown) => void = () => {};
    triggerSync.mockImplementationOnce(
      () => new Promise((resolve) => (resolveTrigger = resolve)),
    );
    act(() => result.current.confirmStart());
    await flush();
    expect(result.current.state.kind).toBe('running');

    // The tick's status read resolves 'idle' while OUR spend-bearing POST is
    // still in flight: the server has not claimed the job yet, so this
    // answer describes the PRE-trigger world and must be dropped - no strip
    // teardown, no re-enabled sync button inviting a double-spend re-tap.
    getSyncStatus.mockResolvedValueOnce(
      status({ state: 'idle', proposal: null }),
    );
    await tick();
    expect(result.current.state.kind).toBe('running');
    expect(result.current.isBusy).toBe(true);

    // The POST settles; the initiator claim survived the stale answer: the
    // terminal SSE still auto-opens the review for this client.
    act(() => resolveTrigger({ state: 'running', alreadyRunning: false }));
    await flush();
    getSyncStatus.mockResolvedValueOnce(status());
    act(() =>
      syncUpdates$.next({
        operation: 'complete',
        budgetId: BUDGET,
        state: 'ready',
      }),
    );
    await flush();
    expect(result.current.state.kind).toBe('review');
  });

  it('a stale pre-trigger FAILED answer during the retry POST is dropped; polling resumes after settle', async () => {
    // A failed job is being retried: the durable failure row still exists
    // server-side until the trigger claims it, so a poll tick racing the
    // retry POST can answer with the OLD failure. It must not stomp the
    // running strip of the request the user just paid to send.
    getSyncStatus.mockResolvedValueOnce(
      status({ state: 'idle', proposal: null }),
    );
    const { result } = renderSync();
    act(() => result.current.start());
    await flush();
    act(() => result.current.confirmStart());
    await flush();
    getSyncStatus.mockResolvedValueOnce(
      status({
        state: 'failed',
        proposal: null,
        error: 'The sync could not finish. Nothing was changed. Try again.',
        retryable: true,
      }),
    );
    await tick();
    expect(result.current.state.kind).toBe('failed');

    let resolveTrigger: (value: unknown) => void = () => {};
    triggerSync.mockImplementationOnce(
      () => new Promise((resolve) => (resolveTrigger = resolve)),
    );
    act(() => result.current.retry());
    await flush();
    expect(result.current.state.kind).toBe('running');
    // The racing tick answers with the stale durable failure: dropped.
    getSyncStatus.mockResolvedValueOnce(
      status({
        state: 'failed',
        proposal: null,
        error: 'The sync could not finish. Nothing was changed. Try again.',
        retryable: true,
      }),
    );
    await tick();
    expect(result.current.state.kind).toBe('running');

    // After the POST settles, background answers apply again: the next tick
    // converges on the server truth.
    act(() => resolveTrigger({ state: 'running', alreadyRunning: false }));
    await flush();
    getSyncStatus.mockResolvedValueOnce(status());
    await tick();
    expect(result.current.state.kind).toBe('review');
  });
});

describe('budget switching', () => {
  it('a switch resets the flow and drops the stale response', async () => {
    let resolveStatus: (value: unknown) => void = () => {};
    getSyncStatus.mockImplementation(
      () => new Promise((resolve) => (resolveStatus = resolve)),
    );
    const { result, rerender } = renderSync();
    act(() => result.current.start());
    expect(result.current.state.kind).toBe('checking');
    rerender({ id: 'b-2' });
    act(() => resolveStatus(status()));
    // The stale b-1 response must never open b-2's review.
    await waitFor(() => expect(result.current.state.kind).toBe('idle'));
  });
});

describe('after apply', () => {
  it('handleApplied toasts the outcome', () => {
    const { result } = renderSync();
    act(() =>
      result.current.handleApplied({
        accountCreated: false,
        createdCategories: 0,
        reusedCategories: 0,
        createdFlows: 0,
        adoptedFlows: 0,
        revisedFlows: 2,
        removedFlows: 0,
        rulesWritten: 0,
        skipped: [],
        backfill: {
          postedTransactions: 0,
          resolvedPeriods: 0,
          attachedReceipts: 0,
          droppedReceipts: 0,
        },
      }),
    );
    expect(present).toHaveBeenCalledTimes(1);
    expect(present.mock.calls[0][0].message).toContain('2 amounts updated');
  });
});
