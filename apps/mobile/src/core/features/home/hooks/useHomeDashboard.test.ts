import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import type { HomeDashboardResponse } from '@my-eb-app/shared/schemas/budget-tracker';

const { mockGetDashboard, mockHydrateThemes, mockHydrateIconSets } = vi.hoisted(
  () => ({
    mockGetDashboard: vi.fn(),
    mockHydrateThemes: vi.fn(),
    mockHydrateIconSets: vi.fn(),
  }),
);

vi.mock('../services/HomeApiService', () => ({
  homeApiService: { getDashboard: mockGetDashboard },
}));

vi.mock('@/services/api/entities/ThemeApiService', () => ({
  ThemeApiService: {
    getInstance: () => ({ hydrateThemes: mockHydrateThemes }),
  },
}));

vi.mock('@/services/api/entities/IconSetApiService', () => ({
  IconSetApiService: {
    getInstance: () => ({ hydrateIconSets: mockHydrateIconSets }),
  },
}));

import { useHomeDashboard } from './useHomeDashboard';

const DASHBOARD: HomeDashboardResponse = {
  recentReceipts: [
    {
      id: 'receipt-1',
      budgetId: 'budget-1',
      budgetName: 'Home',
      label: 'Shop',
    },
  ],
  recentShoppingLists: [],
  recentRecipes: [],
  themes: [],
  iconSets: [],
};

beforeEach(() => {
  mockGetDashboard.mockReset().mockResolvedValue(DASHBOARD);
  mockHydrateThemes.mockReset();
  mockHydrateIconSets.mockReset();
});

describe('useHomeDashboard', () => {
  it('waits for backend-user readiness, then loads every card once', async () => {
    const { result, rerender } = renderHook(
      ({ ready }) => useHomeDashboard(ready),
      { initialProps: { ready: false } },
    );

    expect(result.current).toBeNull();
    expect(mockGetDashboard).not.toHaveBeenCalled();

    rerender({ ready: true });

    await waitFor(() => expect(result.current).toBe(DASHBOARD));
    expect(mockGetDashboard).toHaveBeenCalledTimes(1);
    expect(mockGetDashboard).toHaveBeenCalledWith(10);
    expect(mockHydrateThemes).toHaveBeenCalledWith(DASHBOARD.themes);
    expect(mockHydrateIconSets).toHaveBeenCalledWith(DASHBOARD.iconSets);
  });

  it('settles every card to an empty state when the request fails', async () => {
    mockGetDashboard.mockRejectedValueOnce(new Error('network'));

    const { result } = renderHook(() => useHomeDashboard(true));

    await waitFor(() => expect(result.current).not.toBeNull());
    expect(result.current).toEqual({
      recentReceipts: [],
      recentShoppingLists: [],
      recentRecipes: [],
      themes: [],
      iconSets: [],
    });
  });

  it('does not apply a late response after readiness is lost', async () => {
    let resolveRequest: (value: HomeDashboardResponse) => void = () => {};
    mockGetDashboard.mockReturnValueOnce(
      new Promise<HomeDashboardResponse>((resolve) => {
        resolveRequest = resolve;
      }),
    );

    const { result, rerender } = renderHook(
      ({ ready }) => useHomeDashboard(ready),
      { initialProps: { ready: true } },
    );
    rerender({ ready: false });
    resolveRequest(DASHBOARD);

    await waitFor(() => expect(result.current).toBeNull());
  });
});
