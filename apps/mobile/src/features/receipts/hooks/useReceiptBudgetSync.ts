/**
 * useReceiptBudgetSync - the Sync flow's client state machine (v2 Sync
 * engine, slice S7; decisions E1/E8, pricing D5/D7/D8).
 *
 * One owner for the whole flow so the toolbar button, the page's sync
 * states, and the review dialog can never disagree:
 *
 * - a tap reads the status GET fresh (no mount request - the Receipts page
 *   pays nothing for having the button);
 * - a cached/caught-up proposal opens the review with NO AI call (E8);
 * - a model-calling sync is CONFIRMED first with its credits cost (D7): the
 *   user always knows before spending;
 * - the running job streams `receipt-sync` SSE progress; the terminal event
 *   triggers ONE status refetch (the event never carries the proposal);
 * - while running, an authoritative status POLL backstops the SSE (the batch
 *   triage pattern): the backend's publish is best-effort by design (a Redis
 *   outage completes the job with no event and nothing replayed), so the
 *   running strip converges on the status GET's truth by itself - a missed
 *   terminal event must never leave an eternal spinner. The status GET is
 *   instance-independent (the durable migration-128 job row), so a single
 *   answer is trustworthy; the ONE window where it is not is our own
 *   trigger POST still in flight (the server may not have claimed the job
 *   yet), so background answers are dropped until the POST settles - a poll
 *   tick must never tear down a spend-bearing request's UI;
 * - a failure is retryable (E1); the out-of-credits block pairs with the
 *   "Add 500 AI Credits" purchase surface (D8), matched byte-for-byte
 *   against the shared refusal constant;
 * - the server's SUBSCRIPTION_REQUIRED refusal surfaces as
 *   `subscriptionRequired` so the host re-routes to the upgrade paywall
 *   (D5) - a stale free client converts instead of dead-ending.
 *
 * Stale-response discipline: every async continuation is guarded by a
 * generation counter bumped on budget switch and unmount, so a slow response
 * can never publish into another budget's UI.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  RECEIPT_SYNC_CREDITS_MESSAGE,
  RECEIPT_SYNC_EST_CREDITS,
} from '@my-eb-app/shared';
import type {
  ApplyReceiptSyncProposalResult,
  ReceiptSyncProposal,
} from '@my-eb-app/shared/schemas/budget-tracker';
import { useAppToast } from '@/core/hooks/useAppToast';
import { isSubscriptionRequiredError } from '@/services/api/apiErrors';
import { receiptApiService } from '../services/ReceiptApiService';
import {
  syncApplyToastMessage,
  syncProposalIsEmpty,
} from '../utils/proposalCopy';

export type ReceiptSyncPhase = 'evidence' | 'model' | 'finalize';

/** The sync flow's UI state (one surface active at a time). */
export type ReceiptSyncUiState =
  | { kind: 'idle' }
  /** Status GET in flight after a tap (button spinner only). */
  | { kind: 'checking' }
  /** A model call is needed: asking the user to confirm the credits cost. */
  | { kind: 'confirm'; estCredits: number }
  /** The async job is running (SSE progress feeds `phase`). */
  | { kind: 'running'; phase: ReceiptSyncPhase | null }
  /** The proposal is ready and under review. */
  | { kind: 'review'; proposal: ReceiptSyncProposal }
  /** The last job failed (retryable, E1); blocked = out of credits (D8). */
  | { kind: 'failed'; error: string; blocked: 'credits' | null };

export interface ReceiptSyncController {
  state: ReceiptSyncUiState;
  /** True while a tap should not start another read (button spinner). */
  isBusy: boolean;
  /** The server refused with SUBSCRIPTION_REQUIRED: show the paywall. */
  subscriptionRequired: boolean;
  clearSubscriptionRequired: () => void;
  /** The sync tap (host pre-checks isPremium; free taps never call this). */
  start: () => void;
  /** The user accepted the credits cost: trigger the job. */
  confirmStart: () => void;
  /** Retry from the failed state (the cost was already disclosed). */
  retry: () => void;
  /** Dismiss the confirm or failed surface. */
  dismiss: () => void;
  closeReview: () => void;
  /** The review applied successfully: toast the outcome and close. */
  handleApplied: (result: ApplyReceiptSyncProposalResult) => void;
}

const READ_FAILED_MESSAGE = 'Your receipts could not be read just now.';

/**
 * Authoritative status-poll cadence while a sync job is running. The terminal
 * `receipt-sync` SSE event is the fast path, but the backend publishes it
 * best-effort (non-fatal: a Redis outage completes the job with NO event and
 * nothing pending to replay), so the running state polls the status GET as
 * the backstop - the sibling of BatchTriageModal's TRIAGE_POLL_MS and
 * EventReceiptsStrip's PARSE_BLOCK_TIMEOUT_MS: a missed completion event must
 * never leave an eternal spinner. The GET is authoritative on ANY backend
 * instance (the durable job row), and cheap while running (one row read).
 */
export const SYNC_RUNNING_POLL_MS = 5_000;

/**
 * How a status read was requested, because the two callers must diverge on
 * the non-answer paths:
 * - 'tap' (a user action, or the INITIATOR's terminal refetch): show the
 *   checking spinner, route 'idle' into the credits confirm / scan-first
 *   toast, and answer a read failure with the Try Again toast.
 * - 'background' (the running-state poll backstop, and an OBSERVER's
 *   terminal refetch): the user asked for nothing, so change nothing until
 *   the server has an answer, downgrade a vanished job honestly to 'idle'
 *   (a background read must never open a spend surface or toast), and
 *   swallow transient read errors - the poll's next tick retries.
 */
type ReadStatusMode = 'tap' | 'background';

export function useReceiptBudgetSync(budgetId: string): ReceiptSyncController {
  const { present } = useAppToast();
  const [state, setState] = useState<ReceiptSyncUiState>({ kind: 'idle' });
  const [subscriptionRequired, setSubscriptionRequired] = useState(false);

  // Generation guard: bumped on budget switch/unmount; async continuations
  // and SSE handlers compare before publishing.
  const genRef = useRef(0);
  // Whether THIS client started the running job: only the initiator gets the
  // review auto-opened (a co-member must not get a surprise modal).
  const initiatedRef = useRef(false);
  // True while OUR trigger POST is in flight: the server may not have
  // claimed the job yet, so a concurrently-resolving background status read
  // describes the PRE-trigger world and must not land (it would tear down
  // the running strip - and the initiator claim - mid-request).
  const triggerPendingRef = useRef(false);
  // The live state for SSE handlers (a subscription sees stale closures).
  const stateRef = useRef(state);
  stateRef.current = state;

  useEffect(() => {
    genRef.current += 1;
    initiatedRef.current = false;
    triggerPendingRef.current = false;
    setState({ kind: 'idle' });
    setSubscriptionRequired(false);
    return () => {
      genRef.current += 1;
    };
  }, [budgetId]);

  /** Route a fresh 'ready' status payload (tap or terminal refetch). */
  const openFromStatus = useCallback(
    (proposal: ReceiptSyncProposal, receipts: number) => {
      if (syncProposalIsEmpty(proposal)) {
        present({
          message:
            receipts === 0
              ? 'There are no receipts to build from yet. Scan a receipt, then sync again.'
              : 'Your budget already matches your receipts. Nothing to change.',
          duration: 6000,
        });
        setState({ kind: 'idle' });
        return;
      }
      setState({ kind: 'review', proposal });
    },
    [present],
  );

  const readStatus = useCallback(
    async (openWhenReady: boolean, mode: ReadStatusMode = 'tap') => {
      const gen = genRef.current;
      if (mode === 'tap') {
        setState((prev) =>
          prev.kind === 'running' ? prev : { kind: 'checking' },
        );
      }
      try {
        const status = await receiptApiService.getSyncStatus(budgetId);
        if (gen !== genRef.current) return;
        // A background answer applies only to the strip it was armed for: if
        // the state already resolved another way (the SSE terminal raced
        // ahead and opened the review), a late response must not stomp it.
        if (mode === 'background' && stateRef.current.kind !== 'running')
          return;
        // While OUR trigger POST is in flight the server's answer predates
        // the job we are paying to start (the claim may not exist yet): a
        // background read landing now would clear the running strip and the
        // initiator claim on stale truth. Drop it; the next tick reads the
        // post-claim state.
        if (mode === 'background' && triggerPendingRef.current) return;
        // Any settled answer ends this client's initiator claim: the NEXT
        // running job may be a co-member's, and it must not inherit an
        // auto-opening review.
        if (status.state !== 'running') initiatedRef.current = false;
        switch (status.state) {
          case 'ready':
            if (openWhenReady) {
              openFromStatus(status.proposal!, status.evidence?.receipts ?? 0);
            } else {
              setState({ kind: 'idle' });
            }
            return;
          case 'running':
            setState({ kind: 'running', phase: status.phase });
            return;
          case 'failed':
            setState({
              kind: 'failed',
              error: status.error ?? READ_FAILED_MESSAGE,
              blocked: status.blocked,
            });
            return;
          case 'idle':
            if (mode === 'background') {
              // The job settled and the durable state moved on (for example
              // its result no longer matches the residue because a co-member
              // scanned a new receipt mid-build). The answer is
              // instance-independent server truth, so downgrade honestly:
              // the sync button re-enables, and the next tap reads fresh; a
              // background read never opens a spend confirm.
              setState({ kind: 'idle' });
              return;
            }
            if (status.evidence !== null && status.evidence.receipts === 0) {
              // Nothing to sync from: answer plainly, never open a confirm
              // for a model call that has no evidence.
              present({
                message:
                  'There are no receipts to build from yet. Scan a receipt, then sync again.',
                duration: 6000,
              });
              setState({ kind: 'idle' });
              return;
            }
            // New residue: the model call costs credits - confirm first (D7).
            setState({ kind: 'confirm', estCredits: RECEIPT_SYNC_EST_CREDITS });
            return;
        }
      } catch (error) {
        if (gen !== genRef.current) return;
        if (mode === 'background') {
          // Transient background read failure: keep the running strip as-is;
          // the poll's next tick retries (the batch triage poll's contract).
          return;
        }
        setState({ kind: 'idle' });
        if (isSubscriptionRequiredError(error)) {
          setSubscriptionRequired(true);
          return;
        }
        present({
          message: READ_FAILED_MESSAGE,
          duration: 8000,
          buttons: [
            { text: 'Try Again', handler: () => void readStatus(true) },
          ],
        });
      }
    },
    [budgetId, openFromStatus, present],
  );

  const trigger = useCallback(async () => {
    const gen = genRef.current;
    setState({ kind: 'running', phase: null });
    initiatedRef.current = true;
    triggerPendingRef.current = true;
    try {
      await receiptApiService.triggerSync(budgetId);
    } catch (error) {
      if (gen !== genRef.current) return;
      if (isSubscriptionRequiredError(error)) {
        setState({ kind: 'idle' });
        setSubscriptionRequired(true);
        return;
      }
      const message = error instanceof Error ? error.message : '';
      if (message === RECEIPT_SYNC_CREDITS_MESSAGE) {
        // Out of credits BEFORE the call: the purchase surface (D8).
        setState({ kind: 'failed', error: message, blocked: 'credits' });
        return;
      }
      setState({ kind: 'idle' });
      present({
        message: message || 'The sync could not start. Try again.',
        duration: 8000,
      });
    } finally {
      // Settled either way: background reads are trustworthy again. Gen
      // guard: after a budget switch this settle must not unguard the NEW
      // budget's own in-flight trigger.
      if (gen === genRef.current) triggerPendingRef.current = false;
    }
  }, [budgetId, present]);

  // SSE: progress updates the strip; a terminal refetches the status ONCE.
  useEffect(() => {
    const gen = genRef.current;
    const subscription = receiptApiService.syncUpdates$.subscribe((update) => {
      if (gen !== genRef.current) return;
      if (update.budgetId !== budgetId) return;
      const current = stateRef.current;
      if (update.operation === 'progress') {
        // Upgrade idle -> running too: a co-member's build is visible truth.
        // Never stomp an open review/confirm/failed surface.
        if (current.kind === 'running' || current.kind === 'idle') {
          setState({ kind: 'running', phase: update.phase ?? null });
        }
        return;
      }
      // Terminal 'complete'.
      if (current.kind !== 'running' && current.kind !== 'checking') return;
      if (update.state === 'failed') {
        setState({
          kind: 'failed',
          error: update.error ?? READ_FAILED_MESSAGE,
          blocked: update.blocked ?? null,
        });
        return;
      }
      // 'ready': the event carries no proposal - refetch. Only the initiator
      // gets the review auto-opened; an observer's refetch is a BACKGROUND
      // read (their strip just clears - never a surprise confirm or toast).
      const openWhenReady = initiatedRef.current;
      initiatedRef.current = false;
      void readStatus(openWhenReady, openWhenReady ? 'tap' : 'background');
    });
    return () => subscription.unsubscribe();
  }, [budgetId, readStatus]);

  // Poll backstop while running (the batch triage pattern): the terminal SSE
  // event is the fast path, but its publish is best-effort on the backend, so
  // the strip must converge on the status GET's truth by itself. Keyed on the
  // boolean (not the state object) so phase updates do not re-arm the timer,
  // and a tick that errors still gets a next tick. Stops the moment the state
  // leaves 'running'; budget switches tear it down via the readStatus
  // identity and the reset effect.
  const isRunning = state.kind === 'running';
  useEffect(() => {
    if (!isRunning) return;
    const timer = setInterval(
      () => void readStatus(initiatedRef.current, 'background'),
      SYNC_RUNNING_POLL_MS,
    );
    return () => clearInterval(timer);
  }, [isRunning, readStatus]);

  const start = useCallback(() => {
    const current = stateRef.current;
    if (current.kind === 'checking' || current.kind === 'running') return;
    if (current.kind === 'review') return;
    void readStatus(true);
  }, [readStatus]);

  const confirmStart = useCallback(() => {
    if (stateRef.current.kind !== 'confirm') return;
    void trigger();
  }, [trigger]);

  const retry = useCallback(() => {
    if (stateRef.current.kind !== 'failed') return;
    void trigger();
  }, [trigger]);

  const dismiss = useCallback(() => {
    const current = stateRef.current;
    if (current.kind === 'confirm' || current.kind === 'failed') {
      setState({ kind: 'idle' });
    }
  }, []);

  const closeReview = useCallback(() => {
    if (stateRef.current.kind === 'review') setState({ kind: 'idle' });
  }, []);

  const handleApplied = useCallback(
    (result: ApplyReceiptSyncProposalResult) => {
      present({ message: syncApplyToastMessage(result), duration: 6000 });
    },
    [present],
  );

  const clearSubscriptionRequired = useCallback(
    () => setSubscriptionRequired(false),
    [],
  );

  return {
    state,
    isBusy: state.kind === 'checking' || state.kind === 'running',
    subscriptionRequired,
    clearSubscriptionRequired,
    start,
    confirmStart,
    retry,
    dismiss,
    closeReview,
    handleApplied,
  };
}
