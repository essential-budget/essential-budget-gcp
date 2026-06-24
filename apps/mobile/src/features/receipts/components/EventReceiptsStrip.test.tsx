/**
 * Unit tests: EventReceiptsStrip double-tap guard (receipt plan 1, 7.2/7.4).
 * `uploading` flips true only after the camera returns, so a synchronous
 * in-flight ref must drop a second tap during the camera-open window;
 * otherwise one intent launches two captures/uploads.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, fireEvent, waitFor, act } from '@testing-library/react';

const {
  mockCaptureFromCamera,
  mockUpload,
  mockListForAttachment,
  mockRequest,
  mockReceiptsChanged,
} = vi.hoisted(() => {
  // Minimal Subject stand-in: the strip subscribes to receipt SSE to stay live
  // (parse completions clear the wait overlay). `emit` pushes to subscribers.
  const subscribers = new Set<(v: string | null) => void>();
  return {
    mockCaptureFromCamera: vi.fn(),
    mockUpload: vi.fn(),
    mockListForAttachment: vi.fn(),
    mockRequest: vi.fn(),
    mockReceiptsChanged: {
      subscribe: (fn: (v: string | null) => void) => {
        subscribers.add(fn);
        return { unsubscribe: () => subscribers.delete(fn) };
      },
      emit: (v: string | null) => subscribers.forEach((fn) => fn(v)),
    },
  };
});

vi.mock('@/core/hooks/useApiRequest', () => ({
  useApiRequest: () => ({ request: mockRequest }),
}));
vi.mock('@/features/budget-tracker/hooks/useBudgetPermission', () => ({
  useBudgetPermission: () => ({ isReadOnly: false }),
}));
vi.mock('../hooks/useReceiptCapture', () => ({
  useReceiptCapture: () => ({ captureFromCamera: mockCaptureFromCamera }),
}));
vi.mock('../services/ReceiptApiService', () => ({
  receiptApiService: {
    listForAttachment: mockListForAttachment,
    upload: mockUpload,
    receiptsChanged$: mockReceiptsChanged,
  },
}));
vi.mock('./ItemizeReceiptDialog', () => ({
  formatCents: (cents?: number) => `$${((cents ?? 0) / 100).toFixed(2)}`,
}));
vi.mock('./ReceiptReviewModal', () => ({ default: () => null }));
vi.mock('@/core/components/Icon', () => ({
  Icon: () => null,
}));

import EventReceiptsStrip from './EventReceiptsStrip';

beforeEach(() => {
  mockCaptureFromCamera.mockReset();
  mockUpload.mockReset().mockResolvedValue({ receipt: { id: 'r-1' } });
  mockListForAttachment.mockReset().mockResolvedValue([]);
  // request() just invokes the supplied fn so upload() actually runs once.
  mockRequest
    .mockReset()
    .mockImplementation(async (fn: (opts: unknown) => Promise<unknown>) => {
      await fn({});
      return { ok: true };
    });
});

describe('EventReceiptsStrip double-tap guard', () => {
  it('runs only one capture/upload for two rapid taps', async () => {
    // Hold the camera open: resolve only after both taps have happened.
    let resolveCamera: (v: unknown) => void = () => {};
    mockCaptureFromCamera.mockImplementation(
      () => new Promise((r) => (resolveCamera = r)),
    );

    const { findByTestId } = render(
      <EventReceiptsStrip budgetId="b-1" schId="s-1" pos={0} />,
    );

    // Wait for the empty list to resolve so the scan button renders.
    const scanButton = await findByTestId('scan-for-event');

    // Two rapid taps while the camera is "open".
    fireEvent.click(scanButton);
    fireEvent.click(scanButton);

    // Only the first tap opened the camera.
    expect(mockCaptureFromCamera).toHaveBeenCalledTimes(1);

    // Resolve the camera with one image; the single in-flight scan uploads once.
    await act(async () => {
      resolveCamera([{ base64: 'x', mimeType: 'image/jpeg' }]);
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(mockUpload).toHaveBeenCalledTimes(1);
    });
  });
});

describe('EventReceiptsStrip AI wait state', () => {
  it('reports busy while a parse is pending, then clears when the receipt is read', async () => {
    const onBusyChange = vi.fn();
    // A pending receipt is attached: the host modal should block + show the pig.
    mockListForAttachment.mockResolvedValue([{ id: 'r-1', pst: 'P' }]);

    render(
      <EventReceiptsStrip
        budgetId="b-1"
        schId="s-1"
        pos={0}
        onBusyChange={onBusyChange}
      />,
    );

    await waitFor(() => {
      expect(onBusyChange).toHaveBeenLastCalledWith(true);
    });

    // Parse completes; the live refresh (receipt SSE) now sees pst 'C'.
    mockListForAttachment.mockResolvedValue([
      { id: 'r-1', pst: 'C', mer: 'Store', tot: 1000 },
    ]);
    await act(async () => {
      mockReceiptsChanged.emit('b-1');
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(onBusyChange).toHaveBeenLastCalledWith(false);
    });
  });
});
