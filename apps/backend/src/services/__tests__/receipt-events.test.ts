/**
 * Unit Tests: receipt SSE event creators (receipt plan 1 section 7.5).
 * Chunking boundary contract: 49/50/51 summaries → 1/1/2 events at
 * MAX_RECEIPT_IDS_PER_EVENT = 50.
 */

import { describe, it, expect } from 'bun:test';
import {
  createReceiptEvent,
  createReceiptBulkEvents,
  createReceiptBatchEvent,
  createReceiptSyncEvent,
} from '../../types/events';
import {
  MAX_RECEIPT_IDS_PER_EVENT,
  type ReceiptSummary,
  type ReceiptBatchCounts,
} from '@my-eb-app/shared/schemas/budget-tracker';

function makeSummary(i: number): ReceiptSummary {
  return {
    id: `r-${i}`,
    bgt: 'b-1',
    ver: 2,
    pst: 'C',
    lineCount: 0,
    review: false,
  };
}

describe('createReceiptEvent', () => {
  it.each([
    ['create', 'created'],
    ['update', 'updated'],
    ['delete', 'deleted'],
  ] as const)("action '%s' → operation '%s'", (action, operation) => {
    const event = createReceiptEvent(
      action,
      'firebase-uid-1',
      'b-1',
      'r-1',
      makeSummary(1),
      'corr-1',
      ['firebase-uid-1', 'firebase-uid-2'],
    );
    expect(event.eventType).toBe('receipt');
    expect(event.operation).toBe(operation);
    expect(event.entityId).toBe('r-1');
    expect(event.budgetId).toBe('b-1');
    expect(event.userId).toBe('firebase-uid-1');
    expect(event.sharedUserIds).toEqual(['firebase-uid-1', 'firebase-uid-2']);
    expect(event.correlationId).toBe('corr-1');
    expect(event.data.id).toBe('r-1');
    expect(event.data.ver).toBe(2);
  });
});

describe('createReceiptBulkEvents chunking', () => {
  function chunkCounts(n: number): number[] {
    return createReceiptBulkEvents(
      'firebase-uid-1',
      'b-1',
      Array.from({ length: n }, (_, i) => makeSummary(i)),
    ).map((e) => e.data.length);
  }

  it('0 summaries → no events', () => {
    expect(chunkCounts(0)).toEqual([]);
  });
  it('1 summary → one event', () => {
    expect(chunkCounts(1)).toEqual([1]);
  });
  it('49 → 1 event', () => {
    expect(chunkCounts(49)).toEqual([49]);
  });
  it('50 (exactly MAX_RECEIPT_IDS_PER_EVENT) → 1 event', () => {
    expect(chunkCounts(MAX_RECEIPT_IDS_PER_EVENT)).toEqual([50]);
  });
  it('51 → 2 events (50 + 1)', () => {
    expect(chunkCounts(51)).toEqual([50, 1]);
  });
  it('120-receipt detach → 3 chunked events (plan example)', () => {
    expect(chunkCounts(120)).toEqual([50, 50, 20]);
  });

  it('every chunk is a receipt-bulk updated event with routing intact', () => {
    const events = createReceiptBulkEvents(
      'firebase-uid-1',
      'b-1',
      Array.from({ length: 51 }, (_, i) => makeSummary(i)),
      'corr-9',
      ['u1', 'u2'],
    );
    for (const event of events) {
      expect(event.eventType).toBe('receipt-bulk');
      expect(event.operation).toBe('updated');
      expect(event.budgetId).toBe('b-1');
      expect(event.userId).toBe('firebase-uid-1');
      expect(event.sharedUserIds).toEqual(['u1', 'u2']);
      expect(event.correlationId).toBe('corr-9');
    }
    // No id lost or duplicated across chunks
    const ids = events.flatMap((e) => e.data.map((s) => s.id));
    expect(new Set(ids).size).toBe(51);
  });
});

describe('createReceiptBatchEvent (excessive tier)', () => {
  const counts: ReceiptBatchCounts = {
    total: 156,
    parsed: 118,
    failed: 2,
    held: 8,
    duplicates: 8,
    pending: 28,
  };

  it.each(['progress', 'complete'] as const)(
    "operation '%s' carries counts, no per-receipt rows, budget routing",
    (operation) => {
      const event = createReceiptBatchEvent(
        operation,
        'firebase-uid-1',
        'b-1',
        { batchId: 'batch-1', counts },
        'corr-1',
        ['u1', 'u2'],
      );
      expect(event.eventType).toBe('receipt-batch');
      expect(event.operation).toBe(operation);
      expect(event.budgetId).toBe('b-1');
      expect(event.userId).toBe('firebase-uid-1');
      expect(event.sharedUserIds).toEqual(['u1', 'u2']);
      expect(event.correlationId).toBe('corr-1');
      expect(event.data.batchId).toBe('batch-1');
      expect(event.data.counts).toEqual(counts);
      // Counts only - the whole point of the tier is no entity payload.
      expect(event.data).not.toHaveProperty('receipts');
    },
  );
});

describe('createReceiptSyncEvent (sync job, S4)', () => {
  it("operation 'progress' carries the phase and budget routing", () => {
    const event = createReceiptSyncEvent(
      'progress',
      'firebase-uid-1',
      'b-1',
      { phase: 'model' },
      'corr-1',
      ['u1', 'u2'],
    );
    expect(event.eventType).toBe('receipt-sync');
    expect(event.operation).toBe('progress');
    expect(event.budgetId).toBe('b-1');
    expect(event.userId).toBe('firebase-uid-1');
    expect(event.sharedUserIds).toEqual(['u1', 'u2']);
    expect(event.correlationId).toBe('corr-1');
    expect(event.data).toEqual({ phase: 'model' });
  });

  it("operation 'complete' carries the terminal state (ready or failed)", () => {
    const ready = createReceiptSyncEvent('complete', 'firebase-uid-1', 'b-1', {
      state: 'ready',
      residueHash: 'hash-1',
    });
    expect(ready.operation).toBe('complete');
    expect(ready.data).toEqual({ state: 'ready', residueHash: 'hash-1' });

    const failed = createReceiptSyncEvent('complete', 'firebase-uid-1', 'b-1', {
      state: 'failed',
      error: 'Try again.',
      blocked: 'credits',
    });
    expect(failed.data.state).toBe('failed');
    expect(failed.data.blocked).toBe('credits');
  });
});
