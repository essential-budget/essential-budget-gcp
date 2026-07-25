/**
 * useReceiptSharing tests (Plan 2 decisions 7/8/10): mount fetch of the
 * account-level sharing settings, the persisting setEnabled, and graceful
 * degradation (a failed fetch falls back to the not-shared / not-decided
 * default so the UI is never blocked and nothing is silently opted in).
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import type { ReceiptShareSettings } from '@my-eb-app/shared/schemas/budget-tracker';

const { mockGet, mockSet, mockSetArea } = vi.hoisted(() => ({
  mockGet: vi.fn(),
  mockSet: vi.fn(),
  mockSetArea: vi.fn(),
}));

vi.mock('../services/ReceiptApiService', () => ({
  receiptApiService: {
    getShareSettings: mockGet,
    setShareSettings: mockSet,
    setShareArea: mockSetArea,
  },
}));

import { useReceiptSharing } from './useReceiptSharing';

const EMPTY_AREA = { country: null, state: null, city: null, postal: null };
const NOT_DECIDED: ReceiptShareSettings = {
  enabled: false,
  decided: false,
  enabledAt: null,
  consentVersion: 1,
  area: { ...EMPTY_AREA },
};
const SHARING: ReceiptShareSettings = {
  enabled: true,
  decided: true,
  enabledAt: '2026-06-13T00:00:00.000Z',
  consentVersion: 1,
  area: { ...EMPTY_AREA },
};
const SHARING_WITH_AREA: ReceiptShareSettings = {
  ...SHARING,
  area: { country: 'US', state: null, city: null, postal: '95814' },
};

beforeEach(() => {
  mockGet.mockReset().mockResolvedValue(NOT_DECIDED);
  mockSet.mockReset().mockResolvedValue(SHARING);
  mockSetArea.mockReset().mockResolvedValue(SHARING_WITH_AREA);
});

describe('useReceiptSharing', () => {
  it('fetches the settings on mount', async () => {
    const { result } = renderHook(() => useReceiptSharing());
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(mockGet).toHaveBeenCalledTimes(1);
    expect(result.current.settings).toEqual(NOT_DECIDED);
  });

  it('persists a choice via setEnabled and reflects the saved settings', async () => {
    const { result } = renderHook(() => useReceiptSharing());
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    await act(async () => {
      await result.current.setEnabled(true);
    });
    expect(mockSet).toHaveBeenCalledWith(true);
    expect(result.current.settings).toEqual(SHARING);
  });

  it('persists the area via setArea and reflects the saved settings', async () => {
    const { result } = renderHook(() => useReceiptSharing());
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    await act(async () => {
      await result.current.setArea({
        country: 'US',
        state: null,
        city: null,
        postal: '95814',
      });
    });
    expect(mockSetArea).toHaveBeenCalledWith(
      expect.objectContaining({ postal: '95814' }),
    );
    expect(result.current.settings).toEqual(SHARING_WITH_AREA);
  });

  it('falls back to the not-shared / not-decided default when the fetch fails', async () => {
    mockGet.mockReset().mockRejectedValue(new Error('offline'));
    const { result } = renderHook(() => useReceiptSharing());
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    // Never silently opted in, and the dashboard/scan flow are never blocked.
    expect(result.current.settings).toEqual(NOT_DECIDED);
  });

  it('returns null from setEnabled when the write fails (caller decides)', async () => {
    const { result } = renderHook(() => useReceiptSharing());
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    mockSet.mockRejectedValueOnce(new Error('offline'));

    let saved: ReceiptShareSettings | null = SHARING;
    await act(async () => {
      saved = await result.current.setEnabled(true);
    });
    expect(saved).toBeNull();
  });
});
