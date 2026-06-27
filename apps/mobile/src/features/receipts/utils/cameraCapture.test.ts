import { it, expect, vi, afterEach } from 'vitest';
import {
  captureStill,
  focusAt,
  blobToBase64,
  enableContinuousFocus,
} from './cameraCapture';

afterEach(() => {
  vi.restoreAllMocks();
  delete (globalThis as { ImageCapture?: unknown }).ImageCapture;
});

it('captureStill uses ImageCapture.takePhoto for a full-resolution still', async () => {
  const blob = new Blob(['photo'], { type: 'image/jpeg' });
  (globalThis as { ImageCapture?: unknown }).ImageCapture = class {
    takePhoto() {
      return Promise.resolve(blob);
    }
  };
  const out = await captureStill(
    {} as MediaStreamTrack,
    {
      videoWidth: 100,
      videoHeight: 100,
    } as HTMLVideoElement,
  );
  expect(out).toBe(blob);
});

it('captureStill falls back to a canvas frame when ImageCapture throws', async () => {
  (globalThis as { ImageCapture?: unknown }).ImageCapture = class {
    takePhoto() {
      return Promise.reject(new Error('not supported on this build'));
    }
  };
  const fakeBlob = new Blob(['frame'], { type: 'image/jpeg' });
  const ctx = { drawImage: vi.fn() };
  const canvas = {
    width: 0,
    height: 0,
    getContext: () => ctx,
    toBlob: (cb: (b: Blob | null) => void) => cb(fakeBlob),
  };
  const realCreate = document.createElement.bind(document);
  vi.spyOn(document, 'createElement').mockImplementation((tag: string) =>
    tag === 'canvas'
      ? (canvas as unknown as HTMLElement)
      : realCreate(tag as 'div'),
  );
  const out = await captureStill(
    {} as MediaStreamTrack,
    {
      videoWidth: 640,
      videoHeight: 480,
    } as HTMLVideoElement,
  );
  expect(out).toBe(fakeBlob);
  expect(ctx.drawImage).toHaveBeenCalled();
  expect(canvas.width).toBe(640);
});

it('focusAt applies a single-shot focus at the point when the device supports it', async () => {
  const applyConstraints = vi.fn().mockResolvedValue(undefined);
  const track = {
    getCapabilities: () => ({
      focusMode: ['continuous', 'single-shot'],
      pointsOfInterest: {},
    }),
    applyConstraints,
  } as unknown as MediaStreamTrack;
  expect(await focusAt(track, 0.4, 0.6)).toBe(true);
  expect(applyConstraints).toHaveBeenCalledWith({
    advanced: [
      { focusMode: 'single-shot', pointsOfInterest: [{ x: 0.4, y: 0.6 }] },
    ],
  });
});

it('focusAt returns false when the device exposes no focus control', async () => {
  const track = {
    getCapabilities: () => ({}),
    applyConstraints: vi.fn(),
  } as unknown as MediaStreamTrack;
  expect(await focusAt(track, 0.5, 0.5)).toBe(false);
});

it('enableContinuousFocus only applies when the capability exists', async () => {
  const applyConstraints = vi.fn().mockResolvedValue(undefined);
  await enableContinuousFocus({
    getCapabilities: () => ({}),
    applyConstraints,
  } as unknown as MediaStreamTrack);
  expect(applyConstraints).not.toHaveBeenCalled();
  await enableContinuousFocus({
    getCapabilities: () => ({ focusMode: ['continuous'] }),
    applyConstraints,
  } as unknown as MediaStreamTrack);
  expect(applyConstraints).toHaveBeenCalled();
});

it('blobToBase64 returns the base64 payload and mime type', async () => {
  const blob = new Blob([Uint8Array.from([1, 2, 3, 4])], { type: 'image/png' });
  const out = await blobToBase64(blob);
  expect(out.mimeType).toBe('image/png');
  expect(out.base64.length).toBeGreaterThan(0);
});
