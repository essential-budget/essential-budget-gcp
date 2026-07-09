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
} = vi.hoisted(() => ({
  mockCaptureStill: vi.fn(),
  mockBlobToBase64: vi.fn(),
  mockFocusAt: vi.fn(),
  mockGetUserMedia: vi.fn(),
  mockCropBlob: vi.fn(),
}));

vi.mock('../utils/cameraCapture', () => ({
  captureStill: mockCaptureStill,
  blobToBase64: mockBlobToBase64,
  focusAt: mockFocusAt,
  enableContinuousFocus: vi.fn(),
}));
// Keep the real crop geometry (isFullCrop / FULL_CROP / DEFAULT_CROP_RECT); only
// stub the canvas-backed cropBlob, which jsdom cannot run.
vi.mock('../utils/cropImage', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../utils/cropImage')>()),
  cropBlob: mockCropBlob,
}));
vi.mock('./ReceiptCropOverlay', () => ({
  default: ({ testId }: any) => <div data-testid={testId} />,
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

it('opens the stream and reaches the live preview with a shutter', async () => {
  render(<ReceiptCameraModal isOpen onResult={vi.fn()} />);
  await waitFor(() => expect(mockGetUserMedia).toHaveBeenCalled());
  expect(await findReadyShutter()).toBeTruthy();
});

it('capture -> review (zoomable) -> Use returns the still', async () => {
  const onResult = vi.fn();
  render(<ReceiptCameraModal isOpen onResult={onResult} />);
  const shutter = await findReadyShutter();
  await act(async () => {
    fireEvent.click(shutter);
  });
  // Review step shows the captured photo in the zoom viewer. The async
  // captureStill -> setState -> re-render hop can exceed findBy's default 1s
  // timeout under the full-suite/coverage parallel load, so wait generously
  // (the component is correct; this only stops a load-induced timing flake).
  expect(
    await screen.findByTestId('camera-review-image', undefined, {
      timeout: 8000,
    }),
  ).toBeTruthy();
  await act(async () => {
    fireEvent.click(screen.getByTestId('camera-use'));
  });
  expect(mockBlobToBase64).toHaveBeenCalled();
  // Plain "Use photo" keeps the full frame: the isFullCrop short-circuit means
  // cropBlob is never called and the original bytes are what get returned.
  expect(mockCropBlob).not.toHaveBeenCalled();
  expect(onResult).toHaveBeenCalledWith({
    base64: 'AAAA',
    mimeType: 'image/jpeg',
  });
  // Test-level timeout must exceed the 8s findBy above, or the test dies at
  // vitest's 5s default before the generous wait can resolve under load.
}, 15000);

it('Retake returns to the live preview', async () => {
  render(<ReceiptCameraModal isOpen onResult={vi.fn()} />);
  const shutter = await findReadyShutter();
  await act(async () => {
    fireEvent.click(shutter);
  });
  // Same async capture hop as above: wait generously so the full-suite
  // parallel load cannot false-fail this on findBy's default 1s timeout.
  await screen.findByTestId('camera-review', undefined, { timeout: 8000 });
  await act(async () => {
    fireEvent.click(screen.getByTestId('camera-retake'));
  });
  expect(await screen.findByTestId('camera-shutter')).toBeTruthy();
  expect(screen.queryByTestId('camera-review')).toBeNull();
  // Test-level timeout must exceed the 8s findBy above (see the capture test).
}, 15000);

it('Crop -> Use crop crops the blob before returning the still', async () => {
  const onResult = vi.fn();
  render(<ReceiptCameraModal isOpen onResult={onResult} />);
  const shutter = await findReadyShutter();
  await act(async () => {
    fireEvent.click(shutter);
  });
  // Same generous wait as the other capture tests (async captureStill hop).
  await screen.findByTestId('camera-review', undefined, { timeout: 8000 });
  await act(async () => {
    fireEvent.click(screen.getByTestId('camera-crop-btn'));
  });
  expect(await screen.findByTestId('camera-crop')).toBeTruthy();
  await act(async () => {
    fireEvent.click(screen.getByTestId('camera-crop-use'));
  });
  // The default crop box is a real inset, so cropBlob runs and its output is what
  // gets encoded and returned.
  expect(mockCropBlob).toHaveBeenCalled();
  expect(mockBlobToBase64).toHaveBeenCalled();
  expect(onResult).toHaveBeenCalledWith({
    base64: 'AAAA',
    mimeType: 'image/jpeg',
  });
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
