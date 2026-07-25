import React from 'react';
import { it, expect, vi, beforeEach } from 'vitest';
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
} = vi.hoisted(() => ({
  mockCaptureStill: vi.fn(),
  mockBlobToBase64: vi.fn(),
  mockFocusAt: vi.fn(),
  mockGetUserMedia: vi.fn(),
  mockCropBlob: vi.fn(),
  mockInitialCropRect: vi.fn(),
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

import ReceiptCameraModal from './ReceiptCameraModal';

/** The box the stubbed detection "finds": a real inset, so using the photo
 * as-is must run the crop. */
const DETECTED_RECT = { x: 0.2, y: 0.1, w: 0.6, h: 0.8 };

function fakeStream() {
  const track = {
    stop: vi.fn(),
    getCapabilities: () => ({}),
    applyConstraints: vi.fn(),
  };
  return {
    getTracks: () => [track],
    getVideoTracks: () => [track],
  } as unknown as MediaStream;
}

beforeEach(() => {
  mockCaptureStill.mockReset().mockResolvedValue(new Blob(['x']));
  mockBlobToBase64
    .mockReset()
    .mockResolvedValue({ base64: 'AAAA', mimeType: 'image/jpeg' });
  mockFocusAt.mockReset().mockResolvedValue(true);
  mockGetUserMedia.mockReset().mockResolvedValue(fakeStream());
  mockCropBlob.mockReset().mockResolvedValue(new Blob(['cropped']));
  mockInitialCropRect.mockReset().mockReturnValue(DETECTED_RECT);
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: { getUserMedia: mockGetUserMedia },
  });
  // jsdom: object URLs + media playback aren't implemented.
  global.URL.createObjectURL = vi.fn(() => 'blob:fake');
  global.URL.revokeObjectURL = vi.fn();
  HTMLMediaElement.prototype.play = vi.fn().mockResolvedValue(undefined);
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
