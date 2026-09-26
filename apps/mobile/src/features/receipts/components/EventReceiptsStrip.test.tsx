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
  mockCheckQuality,
  mockPresent,
} = vi.hoisted(() => {
  // Minimal Subject stand-in: the strip subscribes to receipt SSE to stay live
  // (parse completions clear the wait overlay). `emit` pushes to subscribers.
  const subscribers = new Set<(v: string | null) => void>();
  return {
    mockCaptureFromCamera: vi.fn(),
    mockUpload: vi.fn(),
    mockListForAttachment: vi.fn(),
    mockRequest: vi.fn(),
    mockCheckQuality: vi.fn(),
    mockPresent: vi.fn(),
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
vi.mock('@/core/hooks/useAppToast', () => ({
  useAppToast: () => ({ present: mockPresent }),
}));
// The gate's own suite covers the heuristics; here only the wiring matters.
vi.mock('../utils/receiptQualityGate', () => ({
  checkReceiptImageQuality: mockCheckQuality,
  receiptQualityRejectionMessage: (issues: string[]) => `QMSG:${issues[0]}`,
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
vi.mock('../utils/receiptMoney', () => ({
  formatCents: (cents?: number) => `$${((cents ?? 0) / 100).toFixed(2)}`,
}));
// Renders only the slot, which is what the layout contract below checks.
vi.mock('@/core/components/Icon', () => ({
  Icon: ({ slot }: { slot?: string }) => (
    <span data-testid="strip-icon" data-slot={slot} />
  ),
}));

import EventReceiptsStrip from './EventReceiptsStrip';

beforeEach(() => {
  mockCaptureFromCamera.mockReset();
  mockUpload.mockReset().mockResolvedValue({ receipt: { id: 'r-1' } });
  mockListForAttachment.mockReset().mockResolvedValue([]);
  mockPresent.mockReset();
  // Default: the photo passes the quality pre-check.
  mockCheckQuality.mockReset().mockResolvedValue(null);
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
      <EventReceiptsStrip
        budgetId="b-1"
        schId="s-1"
        pos={0}
        onOpenReceipt={vi.fn()}
      />,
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
        onOpenReceipt={vi.fn()}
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

describe('EventReceiptsStrip open-receipt intent', () => {
  it('raises onOpenReceipt with the receipt id + the event target when a row is tapped (slice 8)', async () => {
    const onOpenReceipt = vi.fn();
    mockListForAttachment.mockResolvedValue([
      { id: 'rc-7', mer: 'Store', tot: 1500, pst: 'C' },
    ]);

    const { findByTestId } = render(
      <EventReceiptsStrip
        budgetId="b-1"
        schId="s-1"
        pos={0}
        onOpenReceipt={onOpenReceipt}
      />,
    );

    const row = await findByTestId('event-receipt-row');
    fireEvent.click(row);

    // The strip does NOT open a modal itself - it hands the open intent to the
    // host, which dismisses then navigates to the detail page. In the live
    // event context it carries the event so the page pre-targets it (D5).
    expect(onOpenReceipt).toHaveBeenCalledWith('rc-7', {
      schId: 's-1',
      pos: 0,
    });
  });

  it('carries NO event target when opened from a History attachment (resolved event)', async () => {
    const onOpenReceipt = vi.fn();
    mockListForAttachment.mockResolvedValue([
      { id: 'rc-7', mer: 'Store', tot: 1500, pst: 'C' },
    ]);

    const { findByTestId } = render(
      <EventReceiptsStrip
        budgetId="b-1"
        schId="s-1"
        pos={0}
        histId="h-1"
        onOpenReceipt={onOpenReceipt}
      />,
    );

    const row = await findByTestId('event-receipt-row');
    fireEvent.click(row);

    // histId present -> History context: a resolved event the confirm can't
    // post toward, so no pre-target rides the open.
    expect(onOpenReceipt).toHaveBeenCalledWith('rc-7', undefined);
  });
});

describe('EventReceiptsStrip scan auto-opens the pre-targeted detail page (slice 8 / D5)', () => {
  const flush = () => new Promise((r) => setTimeout(r, 0));

  it('opens the just-scanned receipt with the event target once its parse settles', async () => {
    const onOpenReceipt = vi.fn();
    let attached: Array<Record<string, unknown>> = [];
    mockListForAttachment.mockImplementation(async () => attached);
    mockUpload.mockResolvedValue({ receipt: { id: 'r-9' } });
    // request() runs the upload and surfaces its response as data (like the real
    // hook), so the strip can read the new receipt id.
    mockRequest.mockImplementation(
      async (fn: (opts: unknown) => Promise<unknown>) => {
        const data = await fn({});
        return { ok: true, data };
      },
    );
    mockCaptureFromCamera.mockResolvedValue([
      { base64: 'x', mimeType: 'image/jpeg' },
    ]);

    const { findByTestId } = render(
      <EventReceiptsStrip
        budgetId="b-1"
        schId="s-1"
        pos={0}
        onOpenReceipt={onOpenReceipt}
      />,
    );

    const scanButton = await findByTestId('scan-for-event');

    // Scan: the upload resolves to r-9 and the reload shows it still parsing.
    attached = [{ id: 'r-9', pst: 'P' }];
    await act(async () => {
      fireEvent.click(scanButton);
      await flush();
    });
    // Still reading -> the page must NOT open on an empty receipt yet.
    expect(onOpenReceipt).not.toHaveBeenCalled();

    // Parse completes; the SSE-driven refresh sees the read receipt.
    attached = [{ id: 'r-9', pst: 'C', mer: 'Store', tot: 1000 }];
    await act(async () => {
      mockReceiptsChanged.emit('b-1');
      await flush();
    });

    await waitFor(() =>
      expect(onOpenReceipt).toHaveBeenCalledWith('r-9', {
        schId: 's-1',
        pos: 0,
      }),
    );
    // Fires exactly once (the pending id is cleared on open).
    expect(onOpenReceipt).toHaveBeenCalledTimes(1);
  });

  it('does NOT auto-open after a History scan (no live event to target)', async () => {
    const onOpenReceipt = vi.fn();
    let attached: Array<Record<string, unknown>> = [];
    mockListForAttachment.mockImplementation(async () => attached);
    mockUpload.mockResolvedValue({ receipt: { id: 'r-9' } });
    mockRequest.mockImplementation(
      async (fn: (opts: unknown) => Promise<unknown>) => {
        const data = await fn({});
        return { ok: true, data };
      },
    );
    mockCaptureFromCamera.mockResolvedValue([
      { base64: 'x', mimeType: 'image/jpeg' },
    ]);

    const { findByTestId } = render(
      <EventReceiptsStrip
        budgetId="b-1"
        schId="s-1"
        pos={0}
        histId="h-1"
        onOpenReceipt={onOpenReceipt}
      />,
    );

    const scanButton = await findByTestId('scan-for-event');
    attached = [{ id: 'r-9', pst: 'P' }];
    await act(async () => {
      fireEvent.click(scanButton);
      await flush();
    });
    attached = [{ id: 'r-9', pst: 'C', mer: 'Store', tot: 1000 }];
    await act(async () => {
      mockReceiptsChanged.emit('b-1');
      await flush();
    });

    expect(onOpenReceipt).not.toHaveBeenCalled();
  });
});

describe('EventReceiptsStrip photo-quality pre-check (v2 pricing P2, D4)', () => {
  it('a rejected photo shows retake guidance and never uploads', async () => {
    mockCaptureFromCamera.mockResolvedValue([
      { base64: 'x', mimeType: 'image/jpeg' },
    ]);
    mockCheckQuality.mockResolvedValue('cut-off');

    const { findByTestId } = render(
      <EventReceiptsStrip
        budgetId="b-1"
        schId="s-1"
        pos={0}
        onOpenReceipt={vi.fn()}
      />,
    );
    const scanButton = await findByTestId('scan-for-event');
    await act(async () => {
      fireEvent.click(scanButton);
      await Promise.resolve();
    });

    await waitFor(() =>
      expect(mockPresent).toHaveBeenCalledWith(
        expect.objectContaining({ message: 'QMSG:cut-off' }),
      ),
    );
    // No upload: the scan/attempt is not spent on an unreadable photo. The
    // full check (including cut-off) applies to a single event scan.
    expect(mockUpload).not.toHaveBeenCalled();
    expect(mockCheckQuality).toHaveBeenCalledWith(
      { base64: 'x', mimeType: 'image/jpeg' },
      true,
    );
  });

  it('a passing photo uploads normally with no toast', async () => {
    mockCaptureFromCamera.mockResolvedValue([
      { base64: 'x', mimeType: 'image/jpeg' },
    ]);

    const { findByTestId } = render(
      <EventReceiptsStrip
        budgetId="b-1"
        schId="s-1"
        pos={0}
        onOpenReceipt={vi.fn()}
      />,
    );
    const scanButton = await findByTestId('scan-for-event');
    await act(async () => {
      fireEvent.click(scanButton);
      await Promise.resolve();
    });

    await waitFor(() => expect(mockUpload).toHaveBeenCalledTimes(1));
    expect(mockPresent).not.toHaveBeenCalled();
  });
});

/**
 * R001: the scan control is a field row of its host modal's list, not a
 * small clear button floating under it. As an ion-item it takes the item
 * padding (so its icon starts on the labels' edge) and the item type scale
 * (so its text follows the app font size); the rendered geometry is pinned
 * by receipt-scan-control-layout.spec.ts.
 */
describe('EventReceiptsStrip scan control layout (R001)', () => {
  it('renders the scan control as a list item with a start icon and a label', async () => {
    const { findByTestId, getByTestId, container } = render(
      <EventReceiptsStrip
        budgetId="b-1"
        schId="s-1"
        pos={0}
        onOpenReceipt={vi.fn()}
      />,
    );

    const scan = await findByTestId('scan-for-event');
    expect(scan.tagName).toBe('ION-ITEM');
    expect(scan).toHaveProperty('disabled', false);
    expect(scan.textContent).toBe('Scan receipt');
    expect(scan.querySelector('ion-label')?.textContent).toBe('Scan receipt');
    expect(
      scan
        .querySelector('[data-testid="strip-icon"]')
        ?.getAttribute('data-slot'),
    ).toBe('start');
    // No small clear button anywhere in the strip.
    expect(container.querySelector('ion-button')).toBeNull();
    // The rows sit in an item group, not a bare wrapper div, so the host
    // list's item rules still reach them.
    const strip = getByTestId('event-receipts-strip');
    expect(strip.tagName).toBe('ION-ITEM-GROUP');
    expect(strip.contains(scan)).toBe(true);
  });

  it('keeps receipt rows and the scan control in the same group', async () => {
    mockListForAttachment.mockResolvedValue([
      { id: 'r-1', pst: 'C', mer: 'Store', tot: 1000 },
    ]);
    const { findByTestId, getByTestId } = render(
      <EventReceiptsStrip
        budgetId="b-1"
        schId="s-1"
        pos={0}
        onOpenReceipt={vi.fn()}
      />,
    );

    const row = await findByTestId('event-receipt-row');
    const strip = getByTestId('event-receipts-strip');
    expect(strip.contains(row)).toBe(true);
    // The receipt row precedes the scan control.
    expect(strip.lastElementChild).toBe(getByTestId('scan-for-event'));
  });

  it('disables the scan control while a receipt is being read', async () => {
    mockListForAttachment.mockResolvedValue([{ id: 'r-1', pst: 'P' }]);
    const { findByTestId } = render(
      <EventReceiptsStrip
        budgetId="b-1"
        schId="s-1"
        pos={0}
        onOpenReceipt={vi.fn()}
      />,
    );

    const scan = await findByTestId('scan-for-event');
    await waitFor(() => expect(scan).toHaveProperty('disabled', true));
  });
});
