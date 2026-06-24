/**
 * shareRecap tests (Plan 2, Phase 2.0c): the hybrid share path. Native uses
 * @capacitor/share over a cache file; web uses the Web Share API; both fall back
 * to saveFile when sharing is unavailable or errors; a user cancellation is
 * reported as 'cancelled' (no fallback download).
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const { mockIsNative, mockShare, mockWriteFile, mockSaveFile } = vi.hoisted(
  () => ({
    mockIsNative: vi.fn(),
    mockShare: vi.fn(),
    mockWriteFile: vi.fn(),
    mockSaveFile: vi.fn(),
  }),
);

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: mockIsNative },
}));
vi.mock('@capacitor/share', () => ({ Share: { share: mockShare } }));
vi.mock('@capacitor/filesystem', () => ({
  Filesystem: { writeFile: mockWriteFile },
  Directory: { Cache: 'CACHE' },
}));
vi.mock('@/utils/fileSaver', () => ({ saveFile: mockSaveFile }));

import { shareRecapImage } from './shareRecap';

const blob = new Blob(['recap'], { type: 'image/png' });
const params = { fileName: 'r.png', title: 'My Recap', text: 'caption' };

function setNavigatorShare(
  share: ((data?: unknown) => Promise<void>) | undefined,
  canShare?: (data?: unknown) => boolean,
) {
  Object.defineProperty(navigator, 'share', {
    value: share,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(navigator, 'canShare', {
    value: canShare,
    configurable: true,
    writable: true,
  });
}

beforeEach(() => {
  mockIsNative.mockReset();
  mockShare.mockReset();
  mockWriteFile.mockReset().mockResolvedValue({ uri: 'file:///cache/r.png' });
  mockSaveFile.mockReset().mockResolvedValue(undefined);
});

afterEach(() => {
  setNavigatorShare(undefined, undefined);
});

describe('shareRecapImage - native', () => {
  beforeEach(() => mockIsNative.mockReturnValue(true));

  it('writes to the cache and shares the file URI', async () => {
    mockShare.mockResolvedValue(undefined);
    const outcome = await shareRecapImage(blob, params);
    expect(outcome).toBe('shared');
    expect(mockWriteFile).toHaveBeenCalled();
    expect(mockShare).toHaveBeenCalledWith(
      expect.objectContaining({ files: ['file:///cache/r.png'] }),
    );
    expect(mockSaveFile).not.toHaveBeenCalled();
  });

  it('reports cancellation without a download fallback', async () => {
    mockShare.mockRejectedValue(new Error('Share canceled'));
    const outcome = await shareRecapImage(blob, params);
    expect(outcome).toBe('cancelled');
    expect(mockSaveFile).not.toHaveBeenCalled();
  });

  it('falls back to a download on a real share error', async () => {
    mockShare.mockRejectedValue(new Error('boom'));
    const outcome = await shareRecapImage(blob, params);
    expect(outcome).toBe('saved');
    expect(mockSaveFile).toHaveBeenCalled();
  });
});

describe('shareRecapImage - web', () => {
  beforeEach(() => mockIsNative.mockReturnValue(false));

  it('uses the Web Share API when available', async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    setNavigatorShare(share, () => true);
    const outcome = await shareRecapImage(blob, params);
    expect(outcome).toBe('shared');
    expect(share).toHaveBeenCalled();
    expect(mockSaveFile).not.toHaveBeenCalled();
  });

  it('falls back to a download when Web Share is unavailable', async () => {
    setNavigatorShare(undefined, undefined);
    const outcome = await shareRecapImage(blob, params);
    expect(outcome).toBe('saved');
    expect(mockSaveFile).toHaveBeenCalled();
  });

  it('reports cancellation (AbortError) without a download', async () => {
    const share = vi
      .fn()
      .mockRejectedValue(new DOMException('cancelled', 'AbortError'));
    setNavigatorShare(share, () => true);
    const outcome = await shareRecapImage(blob, params);
    expect(outcome).toBe('cancelled');
    expect(mockSaveFile).not.toHaveBeenCalled();
  });

  it('falls back to a download when Web Share fails for a real reason', async () => {
    const share = vi.fn().mockRejectedValue(new Error('NotAllowed'));
    setNavigatorShare(share, () => true);
    const outcome = await shareRecapImage(blob, params);
    expect(outcome).toBe('saved');
    expect(mockSaveFile).toHaveBeenCalled();
  });
});
