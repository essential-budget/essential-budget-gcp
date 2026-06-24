/**
 * Unit tests: receipt-batch.coordinator (Plan 3 excessive SSE tier).
 *
 * Pure throttle/complete logic with an injected publisher and an explicit
 * clock - no DB, no Redis. Asserts the section 7.5 guarantees: progress is
 * throttled ("one event per few seconds") and complete fires exactly once.
 */

import { describe, it, expect, beforeEach } from 'bun:test';
import {
  recordBatchProgress,
  emitBatchComplete,
  resetBatchCoordinatorState,
  RECEIPT_BATCH_PROGRESS_THROTTLE_MS,
  type BatchEventPublisher,
} from '../receipt-batch.coordinator';
import type { ReceiptBatchCounts } from '@my-eb-app/shared/schemas/budget-tracker';

const COUNTS: ReceiptBatchCounts = {
  total: 10,
  parsed: 4,
  failed: 1,
  held: 2,
  duplicates: 3,
  pending: 3,
};

interface Emitted {
  operation: 'progress' | 'complete';
  batchId: string;
  counts: ReceiptBatchCounts;
}

function fakePublisher(counts: ReceiptBatchCounts = COUNTS): {
  publisher: BatchEventPublisher;
  emitted: Emitted[];
} {
  const emitted: Emitted[] = [];
  const publisher: BatchEventPublisher = {
    async countBatchStatuses() {
      return counts;
    },
    async publishBatchEvent(operation, _u, _b, batchId, c) {
      emitted.push({ operation, batchId, counts: c });
    },
  };
  return { publisher, emitted };
}

const U = 'user-1';
const B = 'budget-1';
const BATCH = 'batch-1';

beforeEach(() => resetBatchCoordinatorState());

describe('recordBatchProgress throttling', () => {
  it('always emits the first progress event for a batch', async () => {
    const { publisher, emitted } = fakePublisher();
    const did = await recordBatchProgress(publisher, U, B, BATCH, {
      now: 1000,
    });
    expect(did).toBe(true);
    expect(emitted).toHaveLength(1);
    expect(emitted[0].operation).toBe('progress');
    expect(emitted[0].counts).toEqual(COUNTS);
  });

  it('suppresses a second emit inside the throttle window', async () => {
    const { publisher, emitted } = fakePublisher();
    await recordBatchProgress(publisher, U, B, BATCH, { now: 1000 });
    const did = await recordBatchProgress(publisher, U, B, BATCH, {
      now: 1000 + RECEIPT_BATCH_PROGRESS_THROTTLE_MS - 1,
    });
    expect(did).toBe(false);
    expect(emitted).toHaveLength(1);
  });

  it('emits again once the throttle window elapses', async () => {
    const { publisher, emitted } = fakePublisher();
    await recordBatchProgress(publisher, U, B, BATCH, { now: 1000 });
    const did = await recordBatchProgress(publisher, U, B, BATCH, {
      now: 1000 + RECEIPT_BATCH_PROGRESS_THROTTLE_MS,
    });
    expect(did).toBe(true);
    expect(emitted).toHaveLength(2);
  });

  it('force bypasses the throttle', async () => {
    const { publisher, emitted } = fakePublisher();
    await recordBatchProgress(publisher, U, B, BATCH, { now: 1000 });
    const did = await recordBatchProgress(publisher, U, B, BATCH, {
      now: 1001,
      force: true,
    });
    expect(did).toBe(true);
    expect(emitted).toHaveLength(2);
  });

  it('throttles per (budget, batch): distinct batches do not share a window', async () => {
    const { publisher, emitted } = fakePublisher();
    await recordBatchProgress(publisher, U, B, 'batch-a', { now: 1000 });
    const did = await recordBatchProgress(publisher, U, B, 'batch-b', {
      now: 1000,
    });
    expect(did).toBe(true);
    expect(emitted.map((e) => e.batchId)).toEqual(['batch-a', 'batch-b']);
  });
});

describe('emitBatchComplete', () => {
  it('emits exactly one complete event and returns counts', async () => {
    const { publisher, emitted } = fakePublisher();
    const result = await emitBatchComplete(publisher, U, B, BATCH);
    expect(result.emitted).toBe(true);
    expect(result.counts).toEqual(COUNTS);
    expect(emitted).toHaveLength(1);
    expect(emitted[0].operation).toBe('complete');
  });

  it('is idempotent: a repeated call does not re-emit but still returns counts', async () => {
    const { publisher, emitted } = fakePublisher();
    await emitBatchComplete(publisher, U, B, BATCH);
    const second = await emitBatchComplete(publisher, U, B, BATCH);
    expect(second.emitted).toBe(false);
    expect(second.counts).toEqual(COUNTS);
    expect(emitted.filter((e) => e.operation === 'complete')).toHaveLength(1);
  });

  it('two interleaved finalize calls publish complete only once (concurrency)', async () => {
    const { publisher, emitted } = fakePublisher();
    // Both dispatched before either resolves: the synchronous completion claim
    // must stop the second caller from also publishing the terminal event.
    const [a, b] = await Promise.all([
      emitBatchComplete(publisher, U, B, BATCH),
      emitBatchComplete(publisher, U, B, BATCH),
    ]);
    expect(emitted.filter((e) => e.operation === 'complete')).toHaveLength(1);
    expect([a.emitted, b.emitted].filter(Boolean)).toHaveLength(1);
  });

  it('a completed batch stops emitting further progress', async () => {
    const { publisher, emitted } = fakePublisher();
    await emitBatchComplete(publisher, U, B, BATCH);
    const did = await recordBatchProgress(publisher, U, B, BATCH, {
      now: 999999,
      force: true,
    });
    expect(did).toBe(false);
    expect(emitted.filter((e) => e.operation === 'progress')).toHaveLength(0);
  });
});
