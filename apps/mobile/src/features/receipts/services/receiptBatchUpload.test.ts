/**
 * Unit tests: receiptBatchUpload orchestration (Plan 3 phase B-1).
 *
 * Pure over injected deps - no crypto, network, or real timers. Covers the
 * dedup layers (0 within-selection, 1 precheck), bounded-concurrency upload,
 * exponential-backoff retry of transient failures, terminal-on-4xx, and the
 * single complete signal.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

const { mockUploadToBatch } = vi.hoisted(() => ({
  mockUploadToBatch: vi.fn(),
}));

vi.mock('./ReceiptApiService', () => ({
  receiptApiService: { uploadToBatch: mockUploadToBatch },
}));

import {
  runBatchUpload,
  defaultBatchUploadDeps,
  sha256OfBase64,
  BATCH_UPLOAD_CONCURRENCY,
  BATCH_RETRY_BACKOFF_MS,
  type BatchUploadDeps,
  type BatchUploadFile,
  type BatchUploadError,
} from './receiptBatchUpload';

function files(...bodies: string[]): BatchUploadFile[] {
  return bodies.map((b) => ({ base64: b, mimeType: 'image/jpeg' }));
}

/** Deps where hash == the file's base64 (so equal bodies dedupe), precheck
 * returns a fixed known set, and uploadOne always succeeds. Overridable. */
function makeDeps(overrides: Partial<BatchUploadDeps> = {}): {
  deps: BatchUploadDeps;
  uploaded: string[];
  completed: string[];
} {
  const uploaded: string[] = [];
  const completed: string[] = [];
  const deps: BatchUploadDeps = {
    hash: async (b) => b,
    precheck: async () => [],
    uploadOne: async (file) => {
      uploaded.push(file.base64);
    },
    complete: async (batchId) => {
      completed.push(batchId);
    },
    genBatchId: () => 'batch-fixed',
    sleep: async () => {},
    ...overrides,
  };
  return { deps, uploaded, completed };
}

describe('runBatchUpload dedup layers', () => {
  it('layer 0: skips byte-identical files within the selection', async () => {
    const { deps, uploaded } = makeDeps();
    const result = await runBatchUpload(files('a', 'a', 'b'), deps);
    expect(result.skippedDuplicateInSelection).toBe(1);
    expect(uploaded.sort()).toEqual(['a', 'b']);
    expect(result.uploaded).toBe(2);
    expect(result.selected).toBe(3);
  });

  it('layer 1: skips files the precheck reports as already uploaded', async () => {
    const { deps, uploaded } = makeDeps({
      precheck: async (shas) => shas.filter((s) => s === 'known'),
    });
    const result = await runBatchUpload(files('known', 'fresh'), deps);
    expect(result.skippedAlreadyUploaded).toBe(1);
    expect(uploaded).toEqual(['fresh']);
  });

  it('chunks precheck at the shared max-hashes constant', async () => {
    const calls: number[] = [];
    const { deps } = makeDeps({
      precheck: async (shas) => {
        calls.push(shas.length);
        return [];
      },
    });
    // 401 unique files -> two precheck calls (400 + 1).
    const bodies = Array.from({ length: 401 }, (_, i) => `f${i}`);
    await runBatchUpload(files(...bodies), deps);
    expect(calls).toEqual([400, 1]);
  });
});

describe('runBatchUpload upload + retry', () => {
  it('uploads all fresh files and signals complete exactly once', async () => {
    const { deps, uploaded, completed } = makeDeps();
    const result = await runBatchUpload(files('a', 'b', 'c'), deps);
    expect(uploaded.sort()).toEqual(['a', 'b', 'c']);
    expect(completed).toEqual(['batch-fixed']);
    expect(result.batchId).toBe('batch-fixed');
    expect(result.phase).toBe('done');
    expect(result.failed).toBe(0);
  });

  it('retries a transient failure with backoff, then succeeds', async () => {
    const sleeps: number[] = [];
    let attempts = 0;
    const { deps } = makeDeps({
      uploadOne: async () => {
        attempts++;
        if (attempts < 3) {
          const e = new Error('network') as BatchUploadError;
          e.retryable = true;
          throw e;
        }
      },
      sleep: async (ms) => {
        sleeps.push(ms);
      },
    });
    const result = await runBatchUpload(files('a'), deps);
    expect(attempts).toBe(3);
    expect(sleeps).toEqual([
      BATCH_RETRY_BACKOFF_MS[0],
      BATCH_RETRY_BACKOFF_MS[1],
    ]);
    expect(result.uploaded).toBe(1);
    expect(result.failed).toBe(0);
  });

  it('does NOT retry a non-retryable (4xx) failure', async () => {
    let attempts = 0;
    const { deps } = makeDeps({
      uploadOne: async () => {
        attempts++;
        const e = new Error('Monthly scan limit reached') as BatchUploadError;
        e.retryable = false;
        throw e;
      },
    });
    const result = await runBatchUpload(files('a'), deps);
    expect(attempts).toBe(1);
    expect(result.failed).toBe(1);
    expect(result.uploaded).toBe(0);
    expect(result.failures[0].reason).toContain('scan limit');
  });

  it('exhausts retries on a persistent transient failure and records it', async () => {
    const { deps } = makeDeps({
      uploadOne: async () => {
        const e = new Error('5xx') as BatchUploadError;
        e.retryable = true;
        throw e;
      },
    });
    const result = await runBatchUpload(files('a'), deps);
    expect(result.failed).toBe(1);
    expect(result.failures).toEqual([{ index: 0, reason: '5xx' }]);
  });

  it('never exceeds the concurrency cap', async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    const { deps } = makeDeps({
      uploadOne: async () => {
        inFlight++;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise((r) => setTimeout(r, 1));
        inFlight--;
      },
    });
    const bodies = Array.from({ length: 12 }, (_, i) => `f${i}`);
    await runBatchUpload(files(...bodies), deps);
    expect(maxInFlight).toBeLessThanOrEqual(BATCH_UPLOAD_CONCURRENCY);
  });

  it('swallows a complete() failure (client view is authoritative)', async () => {
    const { deps } = makeDeps({
      complete: async () => {
        throw new Error('complete blew up');
      },
    });
    const result = await runBatchUpload(files('a'), deps);
    expect(result.phase).toBe('done');
    expect(result.uploaded).toBe(1);
  });

  it('reports progress through the callback', async () => {
    const phases: string[] = [];
    const { deps } = makeDeps();
    await runBatchUpload(files('a', 'b'), deps, (p) => phases.push(p.phase));
    expect(phases[0]).toBe('hashing');
    expect(phases).toContain('uploading');
    expect(phases[phases.length - 1]).toBe('done');
  });
});

describe('runBatchUpload all-duplicate guard', () => {
  it('completes cleanly (no NaN, total 0) when every file is a duplicate', async () => {
    // Both files already in the budget: precheck reports them all known.
    const { deps } = makeDeps({ precheck: async (shas) => shas });
    const progresses: Array<{ total: number; uploaded: number }> = [];
    const result = await runBatchUpload(files('a', 'b'), deps, (p) =>
      progresses.push({ total: p.total, uploaded: p.uploaded }),
    );
    expect(result.phase).toBe('done');
    expect(result.uploaded).toBe(0);
    expect(result.skippedAlreadyUploaded).toBe(2);
    // The uploaded/total ratio the UI divides must never be NaN.
    for (const p of progresses) {
      const ratio = p.total > 0 ? p.uploaded / p.total : 1;
      expect(Number.isNaN(ratio)).toBe(false);
    }
  });
});

describe('defaultBatchUploadDeps.uploadOne retry classification', () => {
  beforeEach(() => {
    mockUploadToBatch.mockReset();
  });

  function sanitized(code: string): Error & { code: string } {
    const error = new Error(`error: ${code}`) as Error & { code: string };
    error.code = code;
    return error;
  }

  it('marks a terminal 4xx-class code (RATE_LIMITED) NOT retryable', async () => {
    mockUploadToBatch.mockRejectedValueOnce(sanitized('RATE_LIMITED'));
    const deps = defaultBatchUploadDeps('b-1');
    const thrown = await deps
      .uploadOne({ base64: 'x', mimeType: 'image/jpeg' }, 'batch', 0)
      .then(() => null)
      .catch((e) => e as BatchUploadError);
    expect(thrown?.retryable).toBe(false);
  });

  it('marks BAD_REQUEST NOT retryable', async () => {
    mockUploadToBatch.mockRejectedValueOnce(sanitized('BAD_REQUEST'));
    const deps = defaultBatchUploadDeps('b-1');
    const thrown = await deps
      .uploadOne({ base64: 'x', mimeType: 'image/jpeg' }, 'batch', 0)
      .then(() => null)
      .catch((e) => e as BatchUploadError);
    expect(thrown?.retryable).toBe(false);
  });

  it('marks a transient code (TIMEOUT / 5xx-class) retryable', async () => {
    mockUploadToBatch.mockRejectedValueOnce(sanitized('TIMEOUT'));
    const deps = defaultBatchUploadDeps('b-1');
    const thrown = await deps
      .uploadOne({ base64: 'x', mimeType: 'image/jpeg' }, 'batch', 0)
      .then(() => null)
      .catch((e) => e as BatchUploadError);
    expect(thrown?.retryable).toBe(true);
  });
});

describe('sha256OfBase64', () => {
  it('hashes the decoded bytes (matches the server-side digest)', async () => {
    // base64("hello") -> sha256("hello")
    const hash = await sha256OfBase64(btoa('hello'));
    expect(hash).toBe(
      '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824',
    );
  });

  it('is stable for the same input', async () => {
    const a = await sha256OfBase64(btoa('receipt-bytes'));
    const b = await sha256OfBase64(btoa('receipt-bytes'));
    expect(a).toBe(b);
  });
});

// Guard the documented retry shape so a change is a conscious decision.
it('retries with 1s/4s/16s backoff', () => {
  expect(BATCH_RETRY_BACKOFF_MS).toEqual([1000, 4000, 16000]);
  expect(vi.isMockFunction(runBatchUpload)).toBe(false);
});
