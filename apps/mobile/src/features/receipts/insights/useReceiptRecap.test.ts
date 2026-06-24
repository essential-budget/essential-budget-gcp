/**
 * useReceiptRecap tests (Plan 2, Phase 2.0c): fetches the right endpoint for the
 * period, only when enabled, and surfaces errors.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import type { ReceiptRecap } from '@my-eb-app/shared/schemas/budget-tracker';

const { mockGetYear, mockGetMonth } = vi.hoisted(() => ({
  mockGetYear: vi.fn(),
  mockGetMonth: vi.fn(),
}));

vi.mock('../services/ReceiptApiService', () => ({
  receiptApiService: {
    getRecapYear: mockGetYear,
    getRecapMonth: mockGetMonth,
  },
}));

import { useReceiptRecap } from './useReceiptRecap';

const RECAP = { tier: 'premium', state: 'ready' } as unknown as ReceiptRecap;

beforeEach(() => {
  mockGetYear.mockReset().mockResolvedValue(RECAP);
  mockGetMonth.mockReset().mockResolvedValue(RECAP);
});

describe('useReceiptRecap', () => {
  it('fetches the month endpoint when enabled', async () => {
    const { result } = renderHook(() =>
      useReceiptRecap('b1', 'month', '2025-05', true),
    );
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(mockGetMonth).toHaveBeenCalledWith('b1', '2025-05');
    expect(mockGetYear).not.toHaveBeenCalled();
    expect(result.current.data).toBe(RECAP);
  });

  it('fetches the year endpoint for a year recap', async () => {
    const { result } = renderHook(() =>
      useReceiptRecap('b1', 'year', '2025', true),
    );
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(mockGetYear).toHaveBeenCalledWith('b1', '2025');
  });

  it('does not fetch while disabled (deck closed)', async () => {
    renderHook(() => useReceiptRecap('b1', 'month', '2025-05', false));
    await new Promise((r) => setTimeout(r, 50));
    expect(mockGetMonth).not.toHaveBeenCalled();
  });

  it('surfaces an error', async () => {
    mockGetMonth.mockReset().mockRejectedValue(new Error('boom'));
    const { result } = renderHook(() =>
      useReceiptRecap('b1', 'month', '2025-05', true),
    );
    await waitFor(() => expect(result.current.error).toBe(true));
  });
});
