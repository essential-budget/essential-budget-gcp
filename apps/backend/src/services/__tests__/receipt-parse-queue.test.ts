/**
 * Unit tests: receipt-parse-queue (Plan 3 section 6 prioritization).
 *
 * Injected runner + manual promise resolution so the scheduling is
 * deterministic with no real parses. Asserts the two guarantees: backfill
 * runs at bounded concurrency, and interactive scans never wait behind it.
 */

import { describe, it, expect, beforeEach, afterEach } from 'bun:test';
import {
  enqueueReceiptParse,
  _setParseRunnerForTesting,
  _resetParseQueueForTesting,
  _queueDepthForTesting,
} from '../receipt-parse-queue';
import { BACKFILL_PARSE_CONCURRENCY } from '@my-eb-app/shared/schemas/budget-tracker';
import type { ReceiptParseJob } from '../receipt-parse.service';

function job(receiptId: string, uploadBatchId?: string): ReceiptParseJob {
  return {
    receiptId,
    budgetId: 'b-1',
    pgUserId: 'u-1',
    firebaseUid: 'f-1',
    imagePath: `receipts/b-1/${receiptId}.jpg`,
    imageSha256: null,
    ...(uploadBatchId && { uploadBatchId }),
  };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

describe('receipt parse queue', () => {
  let started: string[];
  let resolvers: Map<string, () => void>;

  beforeEach(() => {
    started = [];
    resolvers = new Map();
    _setParseRunnerForTesting(
      (j) =>
        new Promise<void>((resolve) => {
          started.push(j.receiptId);
          resolvers.set(j.receiptId, resolve);
        }),
    );
  });
  afterEach(() => _resetParseQueueForTesting());

  it('runs backfill at bounded concurrency; the rest queue', async () => {
    ['a', 'b', 'c', 'd'].forEach((id) =>
      enqueueReceiptParse(job(id, 'batch-1')),
    );
    expect(started).toEqual(['a', 'b', 'c']); // BACKFILL_PARSE_CONCURRENCY = 3
    expect(BACKFILL_PARSE_CONCURRENCY).toBe(3);
    expect(_queueDepthForTesting()).toEqual({ active: 3, queued: 1 });

    // Finishing one lets the queued job start.
    resolvers.get('a')!();
    await flush();
    expect(started).toContain('d');
    expect(_queueDepthForTesting().active).toBe(3);
  });

  it('interactive scans bypass the queue even when backfill is saturated', async () => {
    ['a', 'b', 'c'].forEach((id) => enqueueReceiptParse(job(id, 'batch-1')));
    expect(_queueDepthForTesting()).toEqual({ active: 3, queued: 0 });

    // An interactive scan (no batch) must run immediately, not wait.
    enqueueReceiptParse(job('interactive'));
    expect(started).toContain('interactive');
    // ...and it never entered the bounded backfill queue.
    expect(_queueDepthForTesting().queued).toBe(0);
  });

  it('drains the whole backfill queue as jobs complete', async () => {
    const ids = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
    ids.forEach((id) => enqueueReceiptParse(job(id, 'batch-1')));
    // Resolve each running cohort, letting the queue pump the next, until
    // nothing is running or queued.
    for (let guard = 0; guard < 20; guard++) {
      const keys = [...resolvers.keys()];
      if (keys.length === 0 && _queueDepthForTesting().queued === 0) break;
      keys.forEach((id) => {
        resolvers.get(id)!();
        resolvers.delete(id);
      });
      await flush();
    }
    expect(started.sort()).toEqual([...ids].sort());
    expect(_queueDepthForTesting()).toEqual({ active: 0, queued: 0 });
  });
});
