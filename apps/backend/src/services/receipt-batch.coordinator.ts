/**
 * Receipt bulk-backfill batch coordinator (Plan 3, excessive SSE tier;
 * plan 1 section 7.5).
 *
 * A backfill batch emits NO per-entity receipt events. Instead this module
 * publishes a throttled `receipt-batch` PROGRESS stream (counts only -
 * transient and lossy by design) as the batch's parses settle, and one
 * terminal `receipt-batch` COMPLETE that makes every connected client
 * refetch the list once. This is what stops a 156-receipt backfill from
 * fanning out ~312 entity events to every budget member.
 *
 * Throttle state is in-process and keyed by (budgetId, batchId). The SSE
 * connection layer is incident-hardened and untouched; this is publish-only
 * (events go through the repository's publishEvent -> Redis -> all
 * instances). Per-instance throttling is intentional: progress is lossy, so
 * a few extra progress events from a second instance are harmless, and
 * COMPLETE is emitted by exactly the instance that handles the client's
 * single finalize call (exactly-once by construction, no distributed state).
 */

import type { ReceiptBatchCounts } from '@my-eb-app/shared/schemas/budget-tracker';

/** Minimum gap between progress emits for one batch ("one event per few
 * seconds", plan 7.5). The first emit for a batch always fires. */
export const RECEIPT_BATCH_PROGRESS_THROTTLE_MS = 2000;

/**
 * The slice of ReceiptRepository the coordinator needs. Injected so the
 * throttle/complete logic is unit-testable without a DB or Redis.
 */
export interface BatchEventPublisher {
  countBatchStatuses(
    pgUserId: string,
    budgetId: string,
    batchId: string,
  ): Promise<ReceiptBatchCounts>;
  publishBatchEvent(
    operation: 'progress' | 'complete',
    pgUserId: string,
    budgetId: string,
    batchId: string,
    counts: ReceiptBatchCounts,
  ): Promise<void>;
}

interface BatchState {
  lastProgressMs: number;
  completed: boolean;
}

// One entry per backfill batch seen this process. Backfill is a rare
// onboarding action, so this never grows meaningfully; processes restart
// on deploy. resetBatchCoordinatorState() clears it for tests.
const batchState = new Map<string, BatchState>();

function key(budgetId: string, batchId: string): string {
  return `${budgetId}:${batchId}`;
}

/**
 * Emit a throttled progress event for a batch. Called after each batch
 * receipt reaches a (terminal or held) state. Returns true if it actually
 * published (i.e. the throttle window had elapsed or this was the first
 * emit). A completed batch never emits further progress.
 */
export async function recordBatchProgress(
  publisher: BatchEventPublisher,
  pgUserId: string,
  budgetId: string,
  batchId: string,
  opts: { force?: boolean; now?: number } = {},
): Promise<boolean> {
  const now = opts.now ?? Date.now();
  const k = key(budgetId, batchId);
  const state = batchState.get(k);
  if (state?.completed) return false;
  if (
    !opts.force &&
    state &&
    now - state.lastProgressMs < RECEIPT_BATCH_PROGRESS_THROTTLE_MS
  ) {
    return false;
  }

  // Claim the throttle slot SYNCHRONOUSLY before the awaits, so concurrent
  // emits in the same window do not all pass the throttle and publish a burst.
  batchState.set(k, {
    lastProgressMs: now,
    completed: state?.completed ?? false,
  });
  const counts = await publisher.countBatchStatuses(
    pgUserId,
    budgetId,
    batchId,
  );
  await publisher.publishBatchEvent(
    'progress',
    pgUserId,
    budgetId,
    batchId,
    counts,
  );
  return true;
}

/**
 * Emit the terminal complete event for a batch, exactly once. Called by the
 * client-triggered finalize endpoint when its upload+parse run is done.
 * Idempotent: a repeated call (double-tap) is a no-op that still returns the
 * current counts. Returns the final counts.
 */
export async function emitBatchComplete(
  publisher: BatchEventPublisher,
  pgUserId: string,
  budgetId: string,
  batchId: string,
  opts: { now?: number } = {},
): Promise<{ counts: ReceiptBatchCounts; emitted: boolean }> {
  const now = opts.now ?? Date.now();
  const k = key(budgetId, batchId);
  // Claim completion SYNCHRONOUSLY (before any await) so two interleaved
  // finalize calls cannot both pass the check and double-publish the terminal
  // event; the second caller sees completed and no-ops.
  if (batchState.get(k)?.completed) {
    const counts = await publisher.countBatchStatuses(
      pgUserId,
      budgetId,
      batchId,
    );
    return { counts, emitted: false };
  }
  batchState.set(k, { lastProgressMs: now, completed: true });
  const counts = await publisher.countBatchStatuses(
    pgUserId,
    budgetId,
    batchId,
  );
  await publisher.publishBatchEvent(
    'complete',
    pgUserId,
    budgetId,
    batchId,
    counts,
  );
  return { counts, emitted: true };
}

/** Test hook: clear all in-process batch throttle/complete state. */
export function resetBatchCoordinatorState(): void {
  batchState.clear();
}
