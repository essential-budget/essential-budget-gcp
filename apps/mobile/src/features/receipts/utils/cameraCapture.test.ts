import { it, expect, vi, afterEach } from 'vitest';
import {
  captureStill,
  focusAt,
  blobToBase64,
  enableContinuousFocus,
} from './cameraCapture';

afterEach(() => {
  vi.restoreAllMocks();
});

it('captureStill draws the live preview frame at its native resolution (WYSIWYG)', async () => {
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
  const out = await captureStill({
    videoWidth: 1920,
    videoHeight: 1080,
  } as HTMLVideoElement);
  expect(out).toBe(fakeBlob);
  expect(ctx.drawImage).toHaveBeenCalled();
  // Full native frame, not a fixed 1280x720 fallback.
  expect(canvas.width).toBe(1920);
  expect(canvas.height).toBe(1080);
});

it('captureStill throws when the video has no frame yet', async () => {
  await expect(
    captureStill({ videoWidth: 0, videoHeight: 0 } as HTMLVideoElement),
  ).rejects.toThrow();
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
