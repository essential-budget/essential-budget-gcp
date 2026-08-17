import React from 'react';
import { it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  render,
  screen,
  fireEvent,
  waitFor,
  act,
} from '@testing-library/react';

const {
  mockCaptureStill,
  mockBlobToBase64,
  mockFocusAt,
  mockGetUserMedia,
  mockCropBlob,
  mockInitialCropRect,
  mockSelectBarcodeDecoder,
  mockDecode,
  mockApiRequest,
  mockPreparePackagePhoto,
} = vi.hoisted(() => ({
  mockCaptureStill: vi.fn(),
  mockBlobToBase64: vi.fn(),
  mockFocusAt: vi.fn(),
  mockGetUserMedia: vi.fn(),
  mockCropBlob: vi.fn(),
  mockInitialCropRect: vi.fn(),
  mockSelectBarcodeDecoder: vi.fn(),
  mockDecode: vi.fn(),
  mockApiRequest: vi.fn(),
  mockPreparePackagePhoto: vi.fn(),
}));

// The downscale a front-of-package photograph takes before upload. Mocked so
// the WIRING is assertable: the util has its own tests, but nothing else
// catches its call being dropped, and dropping it 400s the barcode write on
// any phone with a good camera.
vi.mock('../utils/encodeJpeg', () => ({
  preparePackagePhoto: mockPreparePackagePhoto,
}));
vi.mock('../utils/cameraCapture', () => ({
  captureStill: mockCaptureStill,
  blobToBase64: mockBlobToBase64,
  focusAt: mockFocusAt,
  enableContinuousFocus: vi.fn(),
}));
// Keep the real crop geometry (isFullCrop / FULL_CROP); only stub the
// canvas-backed cropBlob, which jsdom cannot run.
vi.mock('../utils/cropImage', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../utils/cropImage')>()),
  cropBlob: mockCropBlob,
}));
// The auto-detection itself is covered by receiptAutoCrop.test.ts; here it is
// stubbed so the tests control which box the cropper opens with (jsdom has no
// canvas, so the real path would always fall back to the full frame).
vi.mock('../utils/receiptAutoCrop', () => ({
  initialCropRect: mockInitialCropRect,
}));
// Expose the rect the cropper is opened with so tests can assert the
// auto-detected box is what gets rendered.
vi.mock('./ReceiptCropOverlay', () => ({
  default: ({ testId, rect }: any) => (
    <div data-testid={testId} data-rect={JSON.stringify(rect)} />
  ),
}));
vi.mock('@/core/components/ZoomableImage', () => ({
  default: ({ src, testId }: any) => <img data-testid={testId} src={src} />,
}));
vi.mock('@ionic/react', () => ({
  IonButton: ({ children, onClick, disabled, ...p }: any) => (
    <button
      data-testid={p['data-testid']}
      disabled={disabled}
      onClick={onClick}
    >
      {children}
    </button>
  ),
  IonIcon: () => <span />,
  IonSpinner: () => <span data-testid="spinner" />,
  // The photo-first flow's confirm panel (C.2) renders these; plain elements
  // so its fields can be typed into from jsdom.
  IonList: ({ children }: any) => <div>{children}</div>,
  IonItem: ({ children }: any) => <div>{children}</div>,
  IonLabel: ({ children }: any) => <div>{children}</div>,
  IonNote: ({ children, ...p }: any) => (
    <span data-testid={p['data-testid']}>{children}</span>
  ),
  IonInput: (p: any) => (
    <input
      aria-label={p['aria-label']}
      data-testid={p['data-testid']}
      value={p.value ?? ''}
      onChange={(e) => p.onIonInput?.({ detail: { value: e.target.value } })}
    />
  ),
  IonSelect: ({ children, onIonChange, value, ...p }: any) => (
    <select
      aria-label={p['aria-label']}
      data-testid={p['data-testid']}
      value={value ?? ''}
      onChange={(e) => onIonChange?.({ detail: { value: e.target.value } })}
    >
      {children}
    </select>
  ),
  IonSelectOption: ({ children, value }: any) => (
    <option value={value}>{children}</option>
  ),
}));
vi.mock('ionicons/icons', () => ({
  closeOutline: 'close',
  cameraOutline: 'camera',
}));
// The decoder seam (B.1/B.2) is contract, not subject: mocking it here keeps
// the 1MB WebAssembly binary out of the unit suite and lets a test say exactly
// what the camera "saw" on each frame.
vi.mock('../utils/decoder/selectBarcodeDecoder', () => ({
  selectBarcodeDecoder: mockSelectBarcodeDecoder,
}));
// The product-record client is REAL in the photo-first cases below; only the
// transport under it is stubbed, so a test states what the SERVER answered
// (the held read) rather than what the client concluded.
vi.mock('@/services/api/ApiClient', () => ({
  ApiClient: { getInstance: () => ({ request: mockApiRequest }) },
}));

import ReceiptCameraModal from './ReceiptCameraModal';

/** The box the stubbed detection "finds": a real inset, so using the photo
 * as-is must run the crop. */
const DETECTED_RECT = { x: 0.2, y: 0.1, w: 0.6, h: 0.8 };

/** The track of the stream getUserMedia last handed out, so a test can ask
 * whether the camera was ever stopped. */
let currentTrack: { stop: ReturnType<typeof vi.fn> };

function fakeStream() {
  const track = {
    stop: vi.fn(),
    getCapabilities: () => ({}),
    applyConstraints: vi.fn(),
  };
  currentTrack = track;
  return {
    getTracks: () => [track],
    getVideoTracks: () => [track],
  } as unknown as MediaStream;
}

/** Two DIFFERENT trade items. Two reads of the SAME one is not two scans. */
const BARCODE_A = {
  gtin: '00012345000065',
  format: 'ean_13' as const,
  rawValue: '0012345000065',
};
const BARCODE_B = {
  gtin: '00087654000037',
  format: 'upc_a' as const,
  rawValue: '087654000037',
};

// jsdom has no camera, so the per-frame read is stubbed at its DOM boundary:
// a video with real dimensions and a 2d context that yields a frame. What the
// frame CONTAINS is irrelevant here - the decoder is mocked, and what is under
// test is the session around it.
const fakeFrame = {
  data: new Uint8ClampedArray(4),
  width: 1,
  height: 1,
} as unknown as ImageData;
const fakeCtx = {
  drawImage: vi.fn(),
  getImageData: vi.fn(() => fakeFrame),
};
const realGetContext = Object.getOwnPropertyDescriptor(
  HTMLCanvasElement.prototype,
  'getContext',
);
const realVideoWidth = Object.getOwnPropertyDescriptor(
  HTMLVideoElement.prototype,
  'videoWidth',
);
const realVideoHeight = Object.getOwnPropertyDescriptor(
  HTMLVideoElement.prototype,
  'videoHeight',
);

/** The downscaled photograph's bytes: distinct from the raw capture's, and
 * long enough for the shared photograph schema (its floor is 100 chars). */
const PREPARED_BASE64 = 'SMALLER'.repeat(20);

/** What the read route answers in these tests: a held read with facts. */
const HELD_READ = {
  readId: '4d1a2f7c-6d0e-4b0e-9a1a-2f6f1e0c9b11',
  facts: { nm: 'Coke Zero', sizeQuantity: 12, sizeUnit: 'floz', packCount: 12 },
  expiresAt: '2026-08-16T12:00:00.000Z',
};

const SCAN = { budgetId: 'budget-1' };

function renderScanSession(
  onScanResult = vi.fn(),
  scan: { budgetId: string; expectedGtin?: string } = SCAN,
) {
  render(
    <ReceiptCameraModal
      isOpen
      mode="scan"
      scan={scan}
      onResult={vi.fn()}
      onScanResult={onScanResult}
    />,
  );
  return onScanResult;
}

/**
 * The same session, but re-renderable, so a test can close it the way the
 * provider does: `isOpen` goes false and the modal STAYS MOUNTED, rendering
 * null. Nothing unmounts, which is exactly why a timer it started can outlive
 * it.
 */
function renderClosableScanSession() {
  const onScanResult = vi.fn();
  const view = (isOpen: boolean) => (
    <ReceiptCameraModal
      isOpen={isOpen}
      mode="scan"
      scan={SCAN}
      onResult={vi.fn()}
      onScanResult={onScanResult}
    />
  );
  const { rerender } = render(view(true));
  return { onScanResult, close: () => rerender(view(false)) };
}

async function click(testId: string) {
  await act(async () => {
    fireEvent.click(screen.getByTestId(testId));
  });
}

/** Barcode only: straight to the decoder, the way the old session started. */
async function barcodeOnly() {
  await screen.findByTestId('camera-scan-barcode-only');
  await waitFor(() =>
    expect(
      (screen.getByTestId('camera-scan-barcode-only') as HTMLButtonElement)
        .disabled,
    ).toBe(false),
  );
  await click('camera-scan-barcode-only');
}

const scanCountText = () =>
  screen.getByTestId('camera-scan-count').textContent ?? '';

beforeEach(() => {
  mockCaptureStill.mockReset().mockResolvedValue(new Blob(['x']));
  mockBlobToBase64
    .mockReset()
    .mockResolvedValue({ base64: 'AAAA', mimeType: 'image/jpeg' });
  mockPreparePackagePhoto
    .mockReset()
    .mockResolvedValue({ base64: PREPARED_BASE64, mimeType: 'image/jpeg' });
  mockFocusAt.mockReset().mockResolvedValue(true);
  mockGetUserMedia.mockReset().mockResolvedValue(fakeStream());
  mockCropBlob.mockReset().mockResolvedValue(new Blob(['cropped']));
  mockInitialCropRect.mockReset().mockReturnValue(DETECTED_RECT);
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: { getUserMedia: mockGetUserMedia },
  });
  mockDecode.mockReset().mockResolvedValue([]);
  mockApiRequest.mockReset().mockResolvedValue(HELD_READ);
  mockSelectBarcodeDecoder
    .mockReset()
    .mockResolvedValue({ implementation: 'wasm', decode: mockDecode });
  // jsdom: object URLs + media playback aren't implemented.
  global.URL.createObjectURL = vi.fn(() => 'blob:fake');
  global.URL.revokeObjectURL = vi.fn();
  HTMLMediaElement.prototype.play = vi.fn().mockResolvedValue(undefined);
  fakeCtx.drawImage.mockClear();
  fakeCtx.getImageData.mockClear();
  Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
    value: () => fakeCtx,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(HTMLVideoElement.prototype, 'videoWidth', {
    value: 1920,
    configurable: true,
  });
  Object.defineProperty(HTMLVideoElement.prototype, 'videoHeight', {
    value: 1080,
    configurable: true,
  });
});

afterEach(() => {
  if (realGetContext) {
    Object.defineProperty(
      HTMLCanvasElement.prototype,
      'getContext',
      realGetContext,
    );
  }
  if (realVideoWidth) {
    Object.defineProperty(
      HTMLVideoElement.prototype,
      'videoWidth',
      realVideoWidth,
    );
  }
  if (realVideoHeight) {
    Object.defineProperty(
      HTMLVideoElement.prototype,
      'videoHeight',
      realVideoHeight,
    );
  }
});

async function findReadyShutter(): Promise<HTMLButtonElement> {
  await waitFor(() => {
    const shutter = screen.getByTestId('camera-shutter') as HTMLButtonElement;
    expect(shutter.disabled).toBe(false);
  });
  return screen.getByTestId('camera-shutter') as HTMLButtonElement;
}

/** Press the shutter and wait for the cropper (the phase every capture lands
 * in). The async captureStill -> setState -> re-render hop can exceed findBy's
 * default 1s timeout under the full-suite/coverage parallel load, so wait
 * generously (the component is correct; this only stops a timing flake). */
async function captureToCropper() {
  const shutter = await findReadyShutter();
  await act(async () => {
    fireEvent.click(shutter);
  });
  await screen.findByTestId('camera-crop', undefined, { timeout: 8000 });
}

it('opens the stream and reaches the live preview with a shutter', async () => {
  render(<ReceiptCameraModal isOpen onResult={vi.fn()} />);
  await waitFor(() => expect(mockGetUserMedia).toHaveBeenCalled());
  expect(await findReadyShutter()).toBeTruthy();
});

it('capture opens the cropper directly with the auto-detected box', async () => {
  render(<ReceiptCameraModal isOpen onResult={vi.fn()} />);
  await captureToCropper();
  // No review step in between: the cropper IS the post-capture phase.
  expect(screen.queryByTestId('camera-review')).toBeNull();
  expect(mockInitialCropRect).toHaveBeenCalledTimes(1);
  expect(
    JSON.parse(
      screen.getByTestId('camera-crop-overlay').getAttribute('data-rect')!,
    ),
  ).toEqual(DETECTED_RECT);
  // Test-level timeout must exceed the 8s findBy in captureToCropper, or the
  // test dies at vitest's 5s default before the generous wait can resolve.
}, 15000);

it('Use photo crops to the auto-placed box before returning the still', async () => {
  const onResult = vi.fn();
  render(<ReceiptCameraModal isOpen onResult={onResult} />);
  await captureToCropper();
  await act(async () => {
    fireEvent.click(screen.getByTestId('camera-crop-use'));
  });
  // The detected box is a real inset, so cropBlob runs and its output is what
  // gets encoded and returned.
  expect(mockCropBlob).toHaveBeenCalled();
  expect(mockBlobToBase64).toHaveBeenCalled();
  expect(onResult).toHaveBeenCalledWith({
    base64: 'AAAA',
    mimeType: 'image/jpeg',
  });
}, 15000);

it('a failed detection opens at the full frame and uploads the original bytes', async () => {
  mockInitialCropRect.mockReturnValue({ x: 0, y: 0, w: 1, h: 1 });
  const onResult = vi.fn();
  render(<ReceiptCameraModal isOpen onResult={onResult} />);
  await captureToCropper();
  await act(async () => {
    fireEvent.click(screen.getByTestId('camera-crop-use'));
  });
  // A full-frame box is "no crop": the isFullCrop short-circuit skips cropBlob
  // and the original capture is what gets returned.
  expect(mockCropBlob).not.toHaveBeenCalled();
  expect(onResult).toHaveBeenCalledWith({
    base64: 'AAAA',
    mimeType: 'image/jpeg',
  });
}, 15000);

it('Check focus opens the zoom review and Back returns to the cropper with the same box', async () => {
  render(<ReceiptCameraModal isOpen onResult={vi.fn()} />);
  await captureToCropper();
  await act(async () => {
    fireEvent.click(screen.getByTestId('camera-focus-btn'));
  });
  expect(await screen.findByTestId('camera-review-image')).toBeTruthy();
  await act(async () => {
    fireEvent.click(screen.getByTestId('camera-review-back'));
  });
  expect(await screen.findByTestId('camera-crop')).toBeTruthy();
  expect(
    JSON.parse(
      screen.getByTestId('camera-crop-overlay').getAttribute('data-rect')!,
    ),
  ).toEqual(DETECTED_RECT);
}, 15000);

it('Use photo from the focus check applies the auto-placed box', async () => {
  const onResult = vi.fn();
  render(<ReceiptCameraModal isOpen onResult={onResult} />);
  await captureToCropper();
  await act(async () => {
    fireEvent.click(screen.getByTestId('camera-focus-btn'));
  });
  await screen.findByTestId('camera-review');
  await act(async () => {
    fireEvent.click(screen.getByTestId('camera-use'));
  });
  expect(mockCropBlob).toHaveBeenCalled();
  expect(onResult).toHaveBeenCalledWith({
    base64: 'AAAA',
    mimeType: 'image/jpeg',
  });
}, 15000);

it('Retake returns to the live preview', async () => {
  render(<ReceiptCameraModal isOpen onResult={vi.fn()} />);
  await captureToCropper();
  await act(async () => {
    fireEvent.click(screen.getByTestId('camera-retake'));
  });
  expect(await screen.findByTestId('camera-shutter')).toBeTruthy();
  expect(screen.queryByTestId('camera-crop')).toBeNull();
}, 15000);

it('sweep mode shows the segment counter and cancels with no segments', async () => {
  const onSweepResult = vi.fn();
  render(
    <ReceiptCameraModal
      isOpen
      mode="sweep"
      onResult={vi.fn()}
      onSweepResult={onSweepResult}
    />,
  );
  // camera-guide only renders once the live preview is up.
  await screen.findByTestId('camera-guide');
  expect(screen.getByTestId('camera-sweep-count').textContent).toContain(
    'Long receipt sweep',
  );
  const done = screen.getByTestId('camera-sweep-done');
  expect(done.textContent).toContain('Cancel');
  await act(async () => {
    fireEvent.click(done);
  });
  expect(onSweepResult).toHaveBeenCalledWith([]);
});

it('single mode has no framing guide and keeps the shutter enabled', async () => {
  render(<ReceiptCameraModal isOpen onResult={vi.fn()} />);
  // Wait until the live preview is up (shutter present and enabled).
  await waitFor(() => {
    const shutter = screen.getByTestId('camera-shutter') as HTMLButtonElement;
    expect(shutter.disabled).toBe(false);
  });
  // The yellow framing square is sweep-only now; single capture is unassisted
  // and framing never gates the shutter.
  expect(screen.queryByTestId('camera-guide')).toBeNull();
});

it('Close cancels with a null result', async () => {
  const onResult = vi.fn();
  render(<ReceiptCameraModal isOpen onResult={onResult} />);
  await screen.findByTestId('camera-shutter');
  fireEvent.click(screen.getByTestId('camera-close'));
  expect(onResult).toHaveBeenCalledWith(null);
});

it('shows an error when the camera cannot be opened', async () => {
  mockGetUserMedia.mockRejectedValue(new Error('denied'));
  render(<ReceiptCameraModal isOpen onResult={vi.fn()} />);
  expect(await screen.findByTestId('camera-error')).toBeTruthy();
});

// ---------------------------------------------------------------------------
// Scan mode: the session (barcode identity B.3, R9; photo-first capture C.2)
// ---------------------------------------------------------------------------

it('holds ONE stream open across two packages, and only Done ends it (R9)', async () => {
  // Two different packages presented one after the other, Barcode only.
  mockDecode.mockResolvedValueOnce([BARCODE_A]).mockResolvedValue([BARCODE_B]);
  const onScanResult = renderScanSession();

  await barcodeOnly();
  const video = document.querySelector('video');
  expect(video).toBeTruthy();

  await waitFor(() => expect(scanCountText()).toBe('1 package captured'), {
    timeout: 8000,
  });
  // The first package must not have cost the camera.
  expect(currentTrack.stop).not.toHaveBeenCalled();

  await click('camera-scan-next-package');
  await barcodeOnly();
  await waitFor(() => expect(scanCountText()).toBe('2 packages captured'), {
    timeout: 8000,
  });

  // THE REQUIREMENT: one getUserMedia for the whole session, no track ever
  // stopped between the packages, and the SAME <video> element throughout
  // (the review/crop phases unmount it, so a session that detoured through
  // one would fail here even if it re-used the stream).
  expect(mockGetUserMedia).toHaveBeenCalledTimes(1);
  expect(currentTrack.stop).not.toHaveBeenCalled();
  expect(document.querySelector('video')).toBe(video);
  expect(screen.getByTestId('camera-preview')).toBeTruthy();

  // Done is what closes it, and it hands back both packages in the order they
  // were captured. Pressing it must not ALSO reach the preview's tap-to-focus
  // underneath, which would refocus the lens on the way out.
  const done = screen.getByTestId('camera-scan-done');
  await act(async () => {
    fireEvent.pointerDown(done);
  });
  expect(mockFocusAt).not.toHaveBeenCalled();
  await act(async () => {
    fireEvent.click(done);
  });
  expect(currentTrack.stop).toHaveBeenCalledTimes(1);
  expect(onScanResult).toHaveBeenCalledWith([BARCODE_A, BARCODE_B]);
}, 25000);

it('a decode that fails costs one frame, not the session', async () => {
  mockDecode
    .mockRejectedValueOnce(new Error('detect failed'))
    .mockResolvedValue([BARCODE_A]);
  renderScanSession();
  await barcodeOnly();

  await waitFor(() => expect(scanCountText()).toBe('1 package captured'), {
    timeout: 8000,
  });
  expect(currentTrack.stop).not.toHaveBeenCalled();
}, 25000);

it('offers a retry when the decoder cannot load, and recovers on it', async () => {
  mockSelectBarcodeDecoder
    .mockReset()
    .mockRejectedValueOnce(new Error('chunk load failed'))
    .mockResolvedValue({ implementation: 'wasm', decode: mockDecode });
  renderScanSession();
  await barcodeOnly();

  const retry = await screen.findByTestId('camera-scan-retry');
  expect(screen.getByTestId('camera-hint').textContent).toContain(
    'could not load',
  );
  // A failed load never closes the camera, so the retry costs no permission
  // prompt.
  expect(currentTrack.stop).not.toHaveBeenCalled();

  await act(async () => {
    fireEvent.pointerDown(retry);
  });
  expect(mockFocusAt).not.toHaveBeenCalled();
  await act(async () => {
    fireEvent.click(retry);
  });
  await waitFor(() =>
    expect(screen.getByTestId('camera-hint').textContent).toBe(
      'Now scan the barcode.',
    ),
  );
  expect(screen.queryByTestId('camera-scan-retry')).toBeNull();
  expect(mockGetUserMedia).toHaveBeenCalledTimes(1);
}, 25000);

it('the pill reads Cancel until something is captured, and hands back nothing', async () => {
  const onScanResult = renderScanSession();
  const done = await screen.findByTestId('camera-scan-done');
  expect(done.textContent).toContain('Cancel');
  expect(scanCountText()).toBe('No packages yet');
  await act(async () => {
    fireEvent.click(done);
  });
  expect(onScanResult).toHaveBeenCalledWith([]);
  expect(currentTrack.stop).toHaveBeenCalledTimes(1);
});

it('Close cancels the scan session with nothing captured', async () => {
  const onScanResult = renderScanSession();
  await screen.findByTestId('camera-scan-done');
  await act(async () => {
    fireEvent.click(screen.getByTestId('camera-close'));
  });
  expect(onScanResult).toHaveBeenCalledWith([]);
  expect(currentTrack.stop).toHaveBeenCalledTimes(1);
});

it('Close hands back the packages already completed, dropping only the one in progress', async () => {
  // A completed package is a photograph, a confirmation and a barcode read;
  // the X is the one button a person reaches for to leave, and it must not
  // throw those away. The one in progress (here: a shutter pressed, nothing
  // scanned) is dropped.
  mockDecode.mockResolvedValue([BARCODE_A]);
  const onScanResult = renderScanSession();
  await barcodeOnly();
  await waitFor(() => expect(scanCountText()).toBe('1 package captured'), {
    timeout: 8000,
  });
  await click('camera-scan-next-package');
  await click('camera-scan-shutter');
  await screen.findByTestId('camera-scan-still');

  await click('camera-close');
  expect(onScanResult).toHaveBeenCalledWith([BARCODE_A]);
  expect(currentTrack.stop).toHaveBeenCalledTimes(1);
}, 25000);

it('a photo capture never loads a barcode decoder (R8)', async () => {
  render(<ReceiptCameraModal isOpen onResult={vi.fn()} />);
  await findReadyShutter();
  // The WebAssembly chunk is 1MB. A user taking a photo of a receipt must
  // never pay for it, so selection is not even reached outside scan mode.
  expect(mockSelectBarcodeDecoder).not.toHaveBeenCalled();
  expect(screen.queryByTestId('camera-scan-count')).toBeNull();
});

it('a frame the canvas cannot read costs nothing', async () => {
  // The video element is not always drawable (a frame arriving mid-teardown,
  // a stream that has not produced one yet). That read throws, and the
  // session must simply take the next frame.
  fakeCtx.drawImage.mockImplementationOnce(() => {
    throw new Error('video not ready');
  });
  mockDecode.mockResolvedValue([BARCODE_A]);
  renderScanSession();
  await barcodeOnly();

  await waitFor(() => expect(scanCountText()).toBe('1 package captured'), {
    timeout: 8000,
  });
  // The unreadable frame never reached the decoder, and never ended anything.
  expect(mockDecode.mock.calls.length).toBeLessThan(
    fakeCtx.drawImage.mock.calls.length,
  );
  expect(currentTrack.stop).not.toHaveBeenCalled();
}, 25000);

it('the decoder is handed the wide analysis frame, not the sweep gate’s tiny one', async () => {
  // At 160px a UPC-A's 95 modules are sub-pixel and nothing decodes; the
  // frame the flow asks for through `decodeFrame` is read at up to 1280px.
  mockDecode.mockResolvedValue([]);
  renderScanSession();
  await barcodeOnly();
  await waitFor(() => expect(mockDecode).toHaveBeenCalled(), { timeout: 8000 });
  const canvas = fakeCtx.drawImage.mock.calls[0][0] as HTMLVideoElement;
  expect(canvas).toBeInstanceOf(HTMLVideoElement);
  const [, , , w] = fakeCtx.drawImage.mock.calls[0];
  expect(w).toBe(1280);
}, 25000);

// ---------------------------------------------------------------------------
// The session's timers do not outlive it (D.8)
// ---------------------------------------------------------------------------

it('clears the decode tick when the session closes, rather than ticking on forever', async () => {
  // The provider holds ONE modal for the life of the app and closes it by
  // flipping `isOpen`; the component renders null and stays mounted. The
  // flow, and the tick that is its effect, unmount with the close; once the
  // session is closed NO interval this camera started may still be live.
  const setSpy = vi.spyOn(window, 'setInterval');
  const clearSpy = vi.spyOn(window, 'clearInterval');
  try {
    mockDecode.mockResolvedValue([]);
    const { close } = renderClosableScanSession();
    await barcodeOnly();
    await waitFor(() => expect(mockDecode).toHaveBeenCalled(), {
      timeout: 8000,
    });

    await act(async () => {
      close();
    });

    // Counted AFTER the close, so a tick that is torn down and immediately
    // rebuilt is caught too.
    const started = setSpy.mock.results.map((r) => r.value as number);
    const cleared = clearSpy.mock.calls.map((c) => c[0]);
    expect(started.length).toBeGreaterThan(0);
    expect(started.filter((id) => !cleared.includes(id))).toEqual([]);
  } finally {
    setSpy.mockRestore();
    clearSpy.mockRestore();
  }
}, 25000);

// ---------------------------------------------------------------------------
// The photo-first pass through the REAL camera plumbing (C.2; P8, P11)
// ---------------------------------------------------------------------------

it('photographs the front, reads it, confirms, then scans, on ONE stream and the SAME <video> (P8, P11)', async () => {
  mockDecode.mockResolvedValue([BARCODE_A]);
  const onScanResult = renderScanSession();

  const shutter = await screen.findByTestId('camera-scan-shutter');
  await waitFor(() =>
    expect((shutter as HTMLButtonElement).disabled).toBe(false),
  );
  expect(screen.getByTestId('camera-hint').textContent).toBe(
    'Photograph the front of the package.',
  );
  const video = document.querySelector('video');
  expect(video).toBeTruthy();

  // Step 1: the still is taken off the live preview and DOWNSCALED on the way
  // out; the camera does not blink.
  await click('camera-scan-shutter');
  expect(mockCaptureStill).toHaveBeenCalledTimes(1);
  expect(mockPreparePackagePhoto).toHaveBeenCalledWith({
    base64: 'AAAA',
    mimeType: 'image/jpeg',
  });
  await screen.findByTestId('camera-scan-still');
  expect(document.querySelector('video')).toBe(video);
  expect(currentTrack.stop).not.toHaveBeenCalled();
  // No frame decoded on the way: the tick does not exist yet.
  expect(mockDecode).not.toHaveBeenCalled();

  // Step 2: Use photo sends the PREPARED bytes to the read route for THIS
  // budget, and the confirm panel is prefilled with what came back.
  await click('camera-scan-use-photo');
  await waitFor(() =>
    expect(mockApiRequest).toHaveBeenCalledWith(
      'POST',
      '/api/budgets/budget-1/receipts/package-reads',
      { photoData: { base64: PREPARED_BASE64, mimeType: 'image/jpeg' } },
      { correlationId: undefined },
    ),
  );
  const name = (await screen.findByTestId(
    'camera-scan-name',
  )) as HTMLInputElement;
  expect(name.value).toBe('Coke Zero');
  expect(document.querySelector('video')).toBe(video);
  expect(mockDecode).not.toHaveBeenCalled();

  // Step 3: Next, and only now is a frame decoded; the barcode saves.
  await click('camera-scan-next');
  await waitFor(() => expect(scanCountText()).toBe('1 package captured'), {
    timeout: 8000,
  });
  expect(document.querySelector('video')).toBe(video);
  expect(mockGetUserMedia).toHaveBeenCalledTimes(1);
  expect(currentTrack.stop).not.toHaveBeenCalled();

  await click('camera-scan-done');
  // THE HAND-OFF: the barcode with the capture, the prepared photograph and
  // the held read's id on it, and no provenance anywhere.
  expect(onScanResult).toHaveBeenCalledWith([
    {
      ...BARCODE_A,
      capture: {
        photoData: { base64: PREPARED_BASE64, mimeType: 'image/jpeg' },
        readId: HELD_READ.readId,
        nm: 'Coke Zero',
        sizeQuantity: 12,
        sizeUnit: 'floz',
        packCount: 12,
      },
    },
  ]);
  expect(JSON.stringify(onScanResult.mock.calls[0][0])).not.toContain('Src');
}, 25000);

it('a failed read keeps the photograph and Continue without details hands off a capture with no read id', async () => {
  mockApiRequest.mockRejectedValue(new Error('offline'));
  mockDecode.mockResolvedValue([BARCODE_A]);
  const onScanResult = renderScanSession();

  const shutter = await screen.findByTestId('camera-scan-shutter');
  await waitFor(() =>
    expect((shutter as HTMLButtonElement).disabled).toBe(false),
  );
  await click('camera-scan-shutter');
  await click('camera-scan-use-photo');
  const cont = await screen.findByTestId('camera-scan-continue');
  expect(screen.getByTestId('camera-hint').textContent).toBe(
    'The package could not be read.',
  );
  await act(async () => {
    fireEvent.click(cont);
  });
  await click('camera-scan-next');
  await waitFor(() => expect(scanCountText()).toBe('1 package captured'), {
    timeout: 8000,
  });
  await click('camera-scan-done');
  expect(onScanResult).toHaveBeenCalledWith([
    {
      ...BARCODE_A,
      capture: {
        photoData: { base64: PREPARED_BASE64, mimeType: 'image/jpeg' },
      },
    },
  ]);
}, 25000);

it('a session opened for one product (Scan again) saves after the confirm panel: no barcode step, the stream stopped once, the row’s key handed up (P14 as amended)', async () => {
  // The canvas would show ANOTHER product's barcode; it never matters, because
  // a Scan again session decodes nothing: Save hands the row's own key up.
  mockDecode.mockResolvedValue([BARCODE_B]);
  const onScanResult = renderScanSession(vi.fn(), {
    budgetId: 'budget-1',
    expectedGtin: BARCODE_A.gtin,
  });
  const shutter = await screen.findByTestId('camera-scan-shutter');
  await waitFor(() =>
    expect((shutter as HTMLButtonElement).disabled).toBe(false),
  );
  expect(screen.queryByTestId('camera-scan-barcode-only')).toBeNull();
  expect(screen.queryByTestId('camera-scan-count')).toBeNull();
  await click('camera-scan-shutter');
  await click('camera-scan-use-photo');
  const next = await screen.findByTestId('camera-scan-next');
  expect(next.textContent).toBe('Save');
  await click('camera-scan-next');
  // The session ended in that tap: the stream stopped, the packages handed
  // back carry the ROW's barcode with the capture, and nothing was decoded.
  expect(onScanResult).toHaveBeenCalledWith([
    {
      gtin: BARCODE_A.gtin,
      capture: {
        photoData: { base64: PREPARED_BASE64, mimeType: 'image/jpeg' },
        readId: HELD_READ.readId,
        nm: 'Coke Zero',
        sizeQuantity: 12,
        sizeUnit: 'floz',
        packCount: 12,
      },
    },
  ]);
  expect(currentTrack.stop).toHaveBeenCalled();
  expect(mockDecode).not.toHaveBeenCalled();
}, 25000);

it('a failed front capture stays on the shutter rather than trapping the user', async () => {
  mockCaptureStill.mockRejectedValue(new Error('capture failed'));
  renderScanSession();
  const shutter = await screen.findByTestId('camera-scan-shutter');
  await waitFor(() =>
    expect((shutter as HTMLButtonElement).disabled).toBe(false),
  );
  await click('camera-scan-shutter');
  expect(screen.queryByTestId('camera-scan-still')).toBeNull();
  expect(screen.getByTestId('camera-scan-shutter')).toBeTruthy();
  expect(mockApiRequest).not.toHaveBeenCalled();
});

it('does not refocus the lens when the flow’s controls are pressed', async () => {
  // The controls sit on top of the tap-to-focus preview. A press that reached
  // it would refocus the lens at the moment of the capture.
  renderScanSession();
  const shutter = await screen.findByTestId('camera-scan-shutter');
  await act(async () => {
    fireEvent.pointerDown(shutter);
    fireEvent.pointerDown(screen.getByTestId('camera-scan-barcode-only'));
    fireEvent.pointerDown(screen.getByTestId('camera-scan-done'));
  });
  expect(mockFocusAt).not.toHaveBeenCalled();
});
