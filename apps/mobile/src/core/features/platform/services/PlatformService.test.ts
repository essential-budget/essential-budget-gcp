import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const { mockGetPlatform, mockIsNative } = vi.hoisted(() => ({
  mockGetPlatform: vi.fn(),
  mockIsNative: vi.fn(),
}));

vi.mock('@capacitor/core', () => ({
  Capacitor: {
    getPlatform: mockGetPlatform,
    isNativePlatform: mockIsNative,
  },
}));

import { PlatformService } from './PlatformService';

describe('PlatformService.getPlatform (support modal A2, S4)', () => {
  let warn: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    mockGetPlatform.mockReset();
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    warn.mockRestore();
  });

  it.each(['web', 'ios', 'android'] as const)(
    'passes %s through unchanged, without a warning',
    (platform) => {
      mockGetPlatform.mockReturnValue(platform);
      expect(PlatformService.getPlatform()).toBe(platform);
      expect(warn).not.toHaveBeenCalled();
    },
  );

  it('reports web for a platform the capsule does not name, and says so', () => {
    mockGetPlatform.mockReturnValue('electron');
    expect(PlatformService.getPlatform()).toBe('web');
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('Unknown Capacitor platform "electron"'),
    );
  });

  it('reports web for an empty platform string rather than throwing', () => {
    mockGetPlatform.mockReturnValue('');
    expect(PlatformService.getPlatform()).toBe('web');
    expect(warn).toHaveBeenCalledTimes(1);
  });
});

describe('PlatformService native/web', () => {
  it('isNative and isWeb are complements of Capacitor.isNativePlatform', () => {
    mockIsNative.mockReturnValue(true);
    expect(PlatformService.isNative()).toBe(true);
    expect(PlatformService.isWeb()).toBe(false);
    mockIsNative.mockReturnValue(false);
    expect(PlatformService.isNative()).toBe(false);
    expect(PlatformService.isWeb()).toBe(true);
  });

  it('does not offer Apple sign-in yet', () => {
    expect(PlatformService.supportsAppleSignIn()).toBe(false);
  });
});
