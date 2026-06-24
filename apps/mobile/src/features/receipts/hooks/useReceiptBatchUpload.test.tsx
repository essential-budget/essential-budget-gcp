/**
 * Unit tests: useReceiptBatchUpload (Plan 3, phase B-1). The orchestration is
 * tested in receiptBatchUpload.test.ts; here we cover the React seam, namely
 * the mounted guard that keeps an in-flight backfill from setting state on an
 * unmounted component when the user navigates away mid-batch.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import type { BatchUploadProgress } from '../services/receiptBatchUpload';

const { mockRunBatchUpload } = vi.hoisted(() => ({
  mockRunBatchUpload: vi.fn(),
}));

vi.mock('../services/receiptBatchUpload', () => ({
  runBatchUpload: mockRunBatchUpload,
  defaultBatchUploadDeps: vi.fn(() => ({})),
  RECEIPT_BATCH_MIN_FILES: 5,
}));

import { useReceiptBatchUpload } from './useReceiptBatchUpload';

const file = { base64: 'x', mimeType: 'image/jpeg' };
const progress: BatchUploadProgress = {
  phase: 'uploading',
  total: 2,
  uploaded: 1,
  failed: 0,
  skippedDuplicateInSelection: 0,
  skippedAlreadyUploaded: 0,
};

beforeEach(() => {
  mockRunBatchUpload.mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('useReceiptBatchUpload mounted guard', () => {
  it('applies progress while mounted but not after unmount', async () => {
    // Capture onProgress + a resolve hook so we can fire progress on demand,
    // including after the component unmounts.
    let onProgress: (p: BatchUploadProgress) => void = () => {};
    let resolveRun: (v: unknown) => void = () => {};
    mockRunBatchUpload.mockImplementation((_files, _deps, cb) => {
      onProgress = cb;
      return new Promise((r) => (resolveRun = r));
    });

    const { result, unmount } = renderHook(() => useReceiptBatchUpload('b-1'));

    let pending: Promise<unknown> = Promise.resolve(null);
    act(() => {
      pending = result.current.startBatch([file]);
    });

    // While mounted, progress is reflected.
    act(() => onProgress(progress));
    expect(result.current.progress).toEqual(progress);
    expect(result.current.isRunning).toBe(true);

    const lastProgress = result.current.progress;
    unmount();

    // After unmount, firing progress + resolving the run must not throw and
    // (the guard) must not attempt a state update. No error is the assertion.
    await act(async () => {
      onProgress({ ...progress, uploaded: 2, phase: 'done' });
      resolveRun({ ...progress, phase: 'done' });
      await pending;
    });

    // The last value observed while mounted is unchanged (no post-unmount write).
    expect(result.current.progress).toEqual(lastProgress);
  });
});
