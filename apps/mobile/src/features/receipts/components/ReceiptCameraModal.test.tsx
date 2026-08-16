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
// The product-record client is REAL in the R11 case below; only the transport
// under it is stubbed, so the test states what the SERVER answered rather than
// what the client concluded.
vi.mock('@/services/api/ApiClient', () => ({
  ApiClient: { getInstance: () => ({ request: mockApiRequest }) },
}));

import ReceiptCameraModal from './ReceiptCameraModal';
import { productRecordService } from '../services/productRecord.service';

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

function renderScanSession(
  onScanResult = vi.fn(),
  needsFrontPhoto?: (gtin: string) => Promise<boolean>,
) {
  render(
    <ReceiptCameraModal
      isOpen
      mode="scan"
      onResult={vi.fn()}
      onScanResult={onScanResult}
      needsFrontPhoto={needsFrontPhoto}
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
function renderClosableScanSession(
  needsFrontPhoto?: (gtin: string) => Promise<boolean>,
) {
  const onScanResult = vi.fn();
  const view = (isOpen: boolean) => (
    <ReceiptCameraModal
      isOpen={isOpen}
      mode="scan"
      onResult={vi.fn()}
      onScanResult={onScanResult}
      needsFrontPhoto={needsFrontPhoto}
    />
  );
  const { rerender } = render(view(true));
  return { onScanResult, close: () => rerender(view(false)) };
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
    .mockResolvedValue({ base64: 'SMALLER', mimeType: 'image/jpeg' });
  mockFocusAt.mockReset().mockResolvedValue(true);
  mockGetUserMedia.mockReset().mockResolvedValue(fakeStream());
  mockCropBlob.mockReset().mockResolvedValue(new Blob(['cropped']));
  mockInitialCropRect.mockReset().mockReturnValue(DETECTED_RECT);
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: { getUserMedia: mockGetUserMedia },
  });
  mockDecode.mockReset().mockResolvedValue([]);
  mockApiRequest.mockReset().mockResolvedValue({ photographed: true });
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
// Scan mode: the session (barcode identity B.3, R9)
// ---------------------------------------------------------------------------

it('holds ONE stream open across two consecutive scans, and only Done ends it (R9)', async () => {
  // Two different packages presented one after the other.
  mockDecode.mockResolvedValueOnce([BARCODE_A]).mockResolvedValue([BARCODE_B]);
  const onScanResult = renderScanSession();

  await screen.findByTestId('camera-scan-done');
  const video = document.querySelector('video');
  expect(video).toBeTruthy();

  await waitFor(() => expect(scanCountText()).toBe('Scanned 1 item'), {
    timeout: 8000,
  });
  // The first read must not have cost the camera.
  expect(currentTrack.stop).not.toHaveBeenCalled();

  await waitFor(() => expect(scanCountText()).toBe('Scanned 2 items'), {
    timeout: 8000,
  });

  // THE REQUIREMENT: one getUserMedia for the whole session, no track ever
  // stopped between the scans, and the SAME <video> element throughout (the
  // review/crop phases unmount it, so a session that detoured through one
  // would fail here even if it re-used the stream).
  expect(mockGetUserMedia).toHaveBeenCalledTimes(1);
  expect(currentTrack.stop).not.toHaveBeenCalled();
  expect(document.querySelector('video')).toBe(video);
  expect(screen.getByTestId('camera-preview')).toBeTruthy();

  // Done is the one thing that closes it, and it hands back both reads in the
  // order they were scanned. Pressing it must not ALSO reach the preview's
  // tap-to-focus underneath, which would refocus the lens on the way out.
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

it('reports one package once however many frames it appears in', async () => {
  mockDecode.mockResolvedValue([BARCODE_A]);
  renderScanSession();

  await waitFor(() => expect(scanCountText()).toBe('Scanned 1 item'), {
    timeout: 8000,
  });
  // Several more frames of the same box on the counter.
  await waitFor(() => expect(mockDecode.mock.calls.length).toBeGreaterThan(3), {
    timeout: 8000,
  });
  expect(scanCountText()).toBe('Scanned 1 item');
  expect(currentTrack.stop).not.toHaveBeenCalled();
}, 25000);

it('a decode that fails costs one frame, not the session', async () => {
  mockDecode
    .mockRejectedValueOnce(new Error('detect failed'))
    .mockResolvedValue([BARCODE_A]);
  renderScanSession();

  await waitFor(() => expect(scanCountText()).toBe('Scanned 1 item'), {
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
  expect(await screen.findByTestId('camera-scan-done')).toBeTruthy();
  expect(screen.queryByTestId('camera-scan-retry')).toBeNull();
  expect(mockGetUserMedia).toHaveBeenCalledTimes(1);
}, 25000);

it('the pill reads Cancel until something is scanned, and hands back nothing', async () => {
  const onScanResult = renderScanSession();
  const done = await screen.findByTestId('camera-scan-done');
  expect(done.textContent).toContain('Cancel');
  expect(scanCountText()).toBe('No items scanned yet');
  await act(async () => {
    fireEvent.click(done);
  });
  expect(onScanResult).toHaveBeenCalledWith([]);
  expect(currentTrack.stop).toHaveBeenCalledTimes(1);
});

it('Close cancels the scan session with nothing scanned', async () => {
  const onScanResult = renderScanSession();
  await screen.findByTestId('camera-scan-done');
  await act(async () => {
    fireEvent.click(screen.getByTestId('camera-close'));
  });
  expect(onScanResult).toHaveBeenCalledWith([]);
  expect(currentTrack.stop).toHaveBeenCalledTimes(1);
});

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
  // a stream that has not produced one yet). That read throws, and the session
  // must simply take the next frame.
  fakeCtx.drawImage.mockImplementationOnce(() => {
    throw new Error('video not ready');
  });
  mockDecode.mockResolvedValue([BARCODE_A]);
  renderScanSession();

  await waitFor(() => expect(scanCountText()).toBe('Scanned 1 item'), {
    timeout: 8000,
  });
  // The unreadable frame never reached the decoder, and never ended anything.
  expect(mockDecode.mock.calls.length).toBeLessThan(
    fakeCtx.drawImage.mock.calls.length,
  );
  expect(currentTrack.stop).not.toHaveBeenCalled();
}, 25000);

// ---------------------------------------------------------------------------
// The session's timers do not outlive it (D.8)
// ---------------------------------------------------------------------------

it('clears the decode tick when the session closes, rather than ticking on forever', async () => {
  // The provider holds ONE modal for the life of the app and closes it by
  // flipping `isOpen`; the component renders null and stays mounted, with its
  // phase, mode and decoder status exactly where the session left them. A
  // decode effect that watched only those would never tear down, and its 300ms
  // interval would go on firing against a <video> that is no longer on screen.
  const setSpy = vi.spyOn(window, 'setInterval');
  const clearSpy = vi.spyOn(window, 'clearInterval');
  try {
    mockDecode.mockResolvedValue([]);
    const { close } = renderClosableScanSession();
    await screen.findByTestId('camera-scan-done');
    await waitFor(() => expect(mockDecode).toHaveBeenCalled(), {
      timeout: 8000,
    });

    await act(async () => {
      close();
    });

    // Counted AFTER the close, so a tick that is torn down and immediately
    // rebuilt is caught too: once the session is closed, NO interval this
    // component started may still be live.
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
// New versus known product (barcode identity C.5, R11)
// ---------------------------------------------------------------------------

it('asks a NEW product for the front of the package, and the still rides out with its barcode (R11)', async () => {
  mockDecode.mockResolvedValue([BARCODE_A]);
  const needsFrontPhoto = vi.fn().mockResolvedValue(true);
  const onScanResult = renderScanSession(vi.fn(), needsFrontPhoto);

  // The ask is about the barcode that was just read, and it arrives before
  // anything is shown: the user is told which package only because they are
  // holding it.
  const shutter = await screen.findByTestId('camera-scan-photo');
  expect(needsFrontPhoto).toHaveBeenCalledWith(BARCODE_A.gtin);
  expect(screen.getByTestId('camera-hint').textContent).toContain(
    'Turn the package around',
  );

  // The camera the user is holding does not blink: the same stream, the same
  // <video>, no second getUserMedia. A capture that detoured through the
  // review or crop phase would unmount the preview and fail here.
  const video = document.querySelector('video');
  await act(async () => {
    fireEvent.click(shutter);
  });
  expect(mockGetUserMedia).toHaveBeenCalledTimes(1);
  expect(currentTrack.stop).not.toHaveBeenCalled();
  expect(document.querySelector('video')).toBe(video);
  expect(mockCaptureStill).toHaveBeenCalledTimes(1);

  // Back to scanning, with the photograph attached to the barcode it belongs
  // to and to no other.
  const done = await screen.findByTestId('camera-scan-done');
  await act(async () => {
    fireEvent.click(done);
  });
  // DOWNSCALED ON THE WAY OUT, and it is the prepared bytes that ride with the
  // barcode, never the raw capture. The capture is a whole frame off a stream
  // asked for at 4096px at quality 0.95; the route that receives it caps the
  // photograph at 1_900_000 base64 characters AND carries the barcode facts in
  // the same request, so a raw capture does not just fail to upload - it takes
  // the scan down with it.
  expect(mockPreparePackagePhoto).toHaveBeenCalledWith({
    base64: 'AAAA',
    mimeType: 'image/jpeg',
  });
  expect(onScanResult).toHaveBeenCalledWith([
    { ...BARCODE_A, photo: { base64: 'SMALLER', mimeType: 'image/jpeg' } },
  ]);
}, 25000);

it('leaves a KNOWN product decode only: no flip, no second capture (R11)', async () => {
  mockDecode.mockResolvedValue([BARCODE_A]);
  const needsFrontPhoto = vi.fn().mockResolvedValue(false);
  const onScanResult = renderScanSession(vi.fn(), needsFrontPhoto);

  await waitFor(() => expect(scanCountText()).toBe('Scanned 1 item'), {
    timeout: 8000,
  });
  expect(needsFrontPhoto).toHaveBeenCalledWith(BARCODE_A.gtin);

  // Nothing was asked and nothing was captured. The prompt is the whole of
  // what R11 removes, so its ABSENCE is the assertion.
  expect(screen.queryByTestId('camera-scan-photo')).toBeNull();
  expect(screen.queryByTestId('camera-scan-photo-chip')).toBeNull();
  expect(mockCaptureStill).not.toHaveBeenCalled();

  const done = screen.getByTestId('camera-scan-done');
  await act(async () => {
    fireEvent.click(done);
  });
  expect(onScanResult).toHaveBeenCalledWith([BARCODE_A]);
}, 25000);

it('does not ask a SECOND HOUSEHOLD MEMBER for a photo of a barcode their shared budget already holds (R11)', async () => {
  // The requirement's own test, driven through the REAL product-record client.
  // The server answers `photographed: true` here because the BUDGET's record
  // row carries the photograph - somebody else in the household took it, and
  // this member has no record row of their own yet. Whose row answered is
  // resolved in SQL, the person's before the budget's, and proved against a
  // real Postgres in C.2's integration suite; what this test proves is that a
  // scanner told "already there" asks for nothing.
  mockApiRequest.mockResolvedValue({ photographed: true });
  mockDecode.mockResolvedValue([BARCODE_A]);
  const onScanResult = renderScanSession(
    vi.fn(),
    async (gtin) =>
      !(await productRecordService.isFrontOfPackagePhotographed(
        'budget-1',
        gtin,
      )),
  );

  await waitFor(() => expect(scanCountText()).toBe('Scanned 1 item'), {
    timeout: 8000,
  });

  // The question was asked of the server, keyed on the barcode and the budget
  // being scanned in - which is what makes the budget's row eligible to answer.
  expect(mockApiRequest).toHaveBeenCalledWith(
    'GET',
    `/api/budgets/budget-1/receipts/product-records/${BARCODE_A.gtin}`,
    undefined,
    { correlationId: undefined },
  );
  expect(screen.queryByTestId('camera-scan-photo')).toBeNull();
  expect(mockCaptureStill).not.toHaveBeenCalled();

  const done = screen.getByTestId('camera-scan-done');
  await act(async () => {
    fireEvent.click(done);
  });
  expect(onScanResult).toHaveBeenCalledWith([BARCODE_A]);
}, 25000);

it('lets the user skip the photo without losing the scan (B8)', async () => {
  mockDecode.mockResolvedValue([BARCODE_A]);
  const onScanResult = renderScanSession(vi.fn(), async () => true);

  const skip = await screen.findByTestId('camera-scan-photo-skip');
  await act(async () => {
    fireEvent.click(skip);
  });

  // A photograph is the price of contributing, never a condition of using:
  // the trade item is still recorded, with no photograph on it.
  await waitFor(() => expect(scanCountText()).toBe('Scanned 1 item'), {
    timeout: 8000,
  });
  expect(mockCaptureStill).not.toHaveBeenCalled();
  const done = screen.getByTestId('camera-scan-done');
  await act(async () => {
    fireEvent.click(done);
  });
  expect(onScanResult).toHaveBeenCalledWith([BARCODE_A]);
}, 25000);

it('does not decode while the package is being turned around', async () => {
  // The frames arriving during a flip are of the wrong side of the box, and a
  // second package decoded mid-ask would file a photograph against a barcode
  // it is not a picture of.
  mockDecode.mockResolvedValueOnce([BARCODE_A]).mockResolvedValue([BARCODE_B]);
  renderScanSession(vi.fn(), async () => true);

  await screen.findByTestId('camera-scan-photo');
  const decodesAtAsk = mockDecode.mock.calls.length;
  await new Promise((r) => setTimeout(r, 1200));

  expect(mockDecode.mock.calls.length).toBe(decodesAtAsk);
  // Still the same ask, and BARCODE_B was never read: the session is paused,
  // not merely quiet.
  expect(screen.getByTestId('camera-scan-photo')).toBeTruthy();
}, 25000);

it('drops a pending ask when the session closes under it', async () => {
  mockDecode.mockResolvedValue([BARCODE_A]);
  const onScanResult = renderScanSession(vi.fn(), async () => true);

  await screen.findByTestId('camera-scan-photo');
  await act(async () => {
    fireEvent.click(screen.getByTestId('camera-close'));
  });

  // An ask left pending would hang the read that awaits it, holding the decode
  // guard forever on a session nobody is looking at.
  expect(onScanResult).toHaveBeenCalledWith([]);
  expect(currentTrack.stop).toHaveBeenCalled();
}, 25000);

it('keeps a read whose new-product lookup was still in flight when Done was pressed (B8, D.8)', async () => {
  // The lookup is a server round trip, and Done is on screen for the whole of
  // it. A barcode kept only AFTER it answered would be handed back nowhere -
  // and it is already in the session's seen set, so the same package held up
  // again would not be read a second time either. B8's rule decides it: the
  // photograph is the price of contributing, never a condition of using, so
  // what the session RESOLVED is the barcode and it is kept on the spot.
  mockDecode.mockResolvedValue([BARCODE_A]);
  let answerLookup: (needed: boolean) => void = () => {};
  const needsFrontPhoto = vi.fn(
    () =>
      new Promise<boolean>((resolve) => {
        answerLookup = resolve;
      }),
  );
  const onScanResult = renderScanSession(vi.fn(), needsFrontPhoto);

  // On the counter before the lookup has answered.
  await waitFor(() => expect(scanCountText()).toBe('Scanned 1 item'), {
    timeout: 8000,
  });
  expect(needsFrontPhoto).toHaveBeenCalledWith(BARCODE_A.gtin);

  const done = screen.getByTestId('camera-scan-done');
  await act(async () => {
    fireEvent.click(done);
  });
  expect(onScanResult).toHaveBeenCalledWith([BARCODE_A]);

  // And the answer arriving afterwards asks nothing: an ask raised on a session
  // the user has left renders on a closed camera and waits on a promise nobody
  // can settle.
  await act(async () => {
    answerLookup(true);
    await Promise.resolve();
  });
  expect(screen.queryByTestId('camera-scan-photo')).toBeNull();
  expect(mockCaptureStill).not.toHaveBeenCalled();
}, 25000);

it('treats a failed front capture as a decline rather than trapping the user', async () => {
  mockDecode.mockResolvedValue([BARCODE_A]);
  mockCaptureStill.mockRejectedValue(new Error('capture failed'));
  const onScanResult = renderScanSession(vi.fn(), async () => true);

  const shutter = await screen.findByTestId('camera-scan-photo');
  await act(async () => {
    fireEvent.click(shutter);
  });

  // The trade item is still recorded; only its photograph is missing, which is
  // the same state a decline leaves (B8).
  await waitFor(() => expect(scanCountText()).toBe('Scanned 1 item'), {
    timeout: 8000,
  });
  const done = screen.getByTestId('camera-scan-done');
  await act(async () => {
    fireEvent.click(done);
  });
  expect(onScanResult).toHaveBeenCalledWith([BARCODE_A]);
}, 25000);

it('does not refocus the lens when the front-photo controls are pressed', async () => {
  // Both controls sit on top of the tap-to-focus preview. A press that reached
  // it would refocus the lens at the moment of the capture.
  mockDecode.mockResolvedValue([BARCODE_A]);
  renderScanSession(vi.fn(), async () => true);

  const shutter = await screen.findByTestId('camera-scan-photo');
  await act(async () => {
    fireEvent.pointerDown(shutter);
    fireEvent.pointerDown(screen.getByTestId('camera-scan-photo-skip'));
  });

  expect(mockFocusAt).not.toHaveBeenCalled();
}, 25000);
