/**
 * shareInvite tests (Plan 2.5, decision 6): the "build your area" plain invite
 * share. Native uses @capacitor/share; web uses the Web Share API; with no
 * share sheet it copies the invite to the clipboard; a user cancellation is
 * reported as 'cancelled'.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const { mockIsNative, mockShare } = vi.hoisted(() => ({
  mockIsNative: vi.fn(),
  mockShare: vi.fn(),
}));

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: mockIsNative },
}));
vi.mock('@capacitor/share', () => ({ Share: { share: mockShare } }));

import { shareInvite } from './shareInvite';

const params = { title: 'Build prices', text: 'Help build prices for Boise.' };

function setNavigator(opts: {
  share?: ((data?: unknown) => Promise<void>) | undefined;
  writeText?: (text: string) => Promise<void>;
}) {
  Object.defineProperty(navigator, 'share', {
    value: opts.share,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(navigator, 'clipboard', {
    value: opts.writeText ? { writeText: opts.writeText } : undefined,
    configurable: true,
    writable: true,
  });
}

beforeEach(() => {
  mockIsNative.mockReset();
  mockShare.mockReset();
});

afterEach(() => {
  setNavigator({ share: undefined, writeText: undefined });
});

describe('shareInvite', () => {
  it('native: shares via @capacitor/share', async () => {
    mockIsNative.mockReturnValue(true);
    mockShare.mockResolvedValue(undefined);
    expect(await shareInvite(params)).toBe('shared');
    expect(mockShare).toHaveBeenCalled();
  });

  it('web: shares via the Web Share API', async () => {
    mockIsNative.mockReturnValue(false);
    const share = vi.fn().mockResolvedValue(undefined);
    setNavigator({ share });
    expect(await shareInvite(params)).toBe('shared');
    expect(share).toHaveBeenCalled();
  });

  it('no share sheet: copies the invite to the clipboard', async () => {
    mockIsNative.mockReturnValue(false);
    const writeText = vi.fn().mockResolvedValue(undefined);
    setNavigator({ share: undefined, writeText });
    expect(await shareInvite(params)).toBe('copied');
    expect(writeText).toHaveBeenCalled();
  });

  it('reports a user cancellation', async () => {
    mockIsNative.mockReturnValue(false);
    const share = vi
      .fn()
      .mockRejectedValue(new DOMException('cancelled', 'AbortError'));
    setNavigator({ share });
    expect(await shareInvite(params)).toBe('cancelled');
  });

  it('falls back to the clipboard when the share sheet throws a real error', async () => {
    mockIsNative.mockReturnValue(false);
    // The sheet exists but fails for a non-cancel reason: must not be dropped.
    const share = vi.fn().mockRejectedValue(new Error('share failed'));
    const writeText = vi.fn().mockResolvedValue(undefined);
    setNavigator({ share, writeText });
    expect(await shareInvite(params)).toBe('copied');
    expect(writeText).toHaveBeenCalled();
  });
});
