/**
 * Receipt parse scheduling (Plan 3 section 6: parse-queue prioritization).
 *
 * Interactive scans (a single "I just got home" capture) must never wait
 * behind a 156-receipt backfill, and backfill must not stampede the AI
 * provider. So:
 *
 *   - Interactive jobs (no uploadBatchId) run IMMEDIATELY, unbounded. They
 *     are user-initiated and rare; latency matters.
 *   - Backfill jobs (uploadBatchId set) run through a bounded in-process
 *     queue at BACKFILL_PARSE_CONCURRENCY, smoothing AI spend and leaving
 *     headroom for interactive scans.
 *
 * In-process and per-instance by design (matches the SSE batch coordinator):
 * a user's backfill mostly lands on one or two Cloud Run instances, the
 * concurrency cap is a smoothing knob not a hard global limit, and the
 * stuck-parse reaper backstops anything a crash strands. The parse runner is
 * injectable so the priority behavior is unit-testable without real parses.
 */

import { BACKFILL_PARSE_CONCURRENCY } from '@my-eb-app/shared/schemas/budget-tracker';
import { runReceiptParse, type ReceiptParseJob } from './receipt-parse.service';

type ParseRunner = (job: ReceiptParseJob) => Promise<void>;

let runner: ParseRunner = runReceiptParse;
let activeBackfill = 0;
const backfillQueue: ReceiptParseJob[] = [];

function pumpBackfill(): void {
  while (
    activeBackfill < BACKFILL_PARSE_CONCURRENCY &&
    backfillQueue.length > 0
  ) {
    const job = backfillQueue.shift()!;
    activeBackfill++;
    void Promise.resolve(runner(job))
      .catch(() => {
        // runReceiptParse never throws (it always lands the row in C/F);
        // this catch only guards an injected/test runner.
      })
      .finally(() => {
        activeBackfill--;
        pumpBackfill();
      });
  }
}

/**
 * Schedule a parse. Interactive jobs run now; backfill jobs queue at bounded
 * concurrency. Fire-and-forget (like the old `void runReceiptParse`): the
 * D8 row already exists and the reaper covers a crash before completion.
 */
export function enqueueReceiptParse(job: ReceiptParseJob): void {
  if (!job.uploadBatchId) {
    void Promise.resolve(runner(job)).catch(() => {});
    return;
  }
  backfillQueue.push(job);
  pumpBackfill();
}

/** @internal test seam: swap the runner and observe scheduling. */
export function _setParseRunnerForTesting(r: ParseRunner): void {
  runner = r;
}
export function _resetParseQueueForTesting(): void {
  runner = runReceiptParse;
  activeBackfill = 0;
  backfillQueue.length = 0;
}
/** @internal test introspection. */
export function _queueDepthForTesting(): {
  active: number;
  queued: number;
} {
  return { active: activeBackfill, queued: backfillQueue.length };
}
