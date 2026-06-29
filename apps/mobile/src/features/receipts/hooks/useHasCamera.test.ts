import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';

const { mockIsNative } = vi.hoisted(() => ({ mockIsNative: vi.fn() }));
vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: mockIsNative },
}));

import { useHasCamera } from './useHasCamera';

describe('useHasCamera', () => {
  const original = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices');

  beforeEach(() => {
    mockIsNative.mockReset();
  });

  afterEach(() => {
    if (original) {
      Object.defineProperty(navigator, 'mediaDevices', original);
    } else {
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        value: undefined,
      });
    }
  });

  function setMediaDevices(value: unknown) {
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value,
    });
  }

  it('reports a camera immediately on native, without probing devices', () => {
    mockIsNative.mockReturnValue(true);
    setMediaDevices({ enumerateDevices: vi.fn() });
    const { result } = renderHook(() => useHasCamera());
    expect(result.current).toBe(true);
    expect(navigator.mediaDevices.enumerateDevices).not.toHaveBeenCalled();
  });

  it('detects a webcam via enumerateDevices on the web', async () => {
    mockIsNative.mockReturnValue(false);
    setMediaDevices({
      enumerateDevices: vi
        .fn()
        .mockResolvedValue([{ kind: 'audioinput' }, { kind: 'videoinput' }]),
    });
    const { result } = renderHook(() => useHasCamera());
    expect(result.current).toBe(false); // until the async probe resolves
    await waitFor(() => expect(result.current).toBe(true));
  });

  it('stays false on the web when there is no video input', async () => {
    mockIsNative.mockReturnValue(false);
    const enumerateDevices = vi
      .fn()
      .mockResolvedValue([{ kind: 'audioinput' }]);
    setMediaDevices({ enumerateDevices });
    const { result } = renderHook(() => useHasCamera());
    await waitFor(() => expect(enumerateDevices).toHaveBeenCalled());
    expect(result.current).toBe(false);
  });

  it('stays false when the media devices API is unavailable', () => {
    mockIsNative.mockReturnValue(false);
    setMediaDevices(undefined);
    const { result } = renderHook(() => useHasCamera());
    expect(result.current).toBe(false);
  });
});
