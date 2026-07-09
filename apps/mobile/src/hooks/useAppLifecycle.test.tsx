import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const {
  mockRefreshCurrentBudget,
  mockRefreshStartupLanes,
  mockUseApp,
  mockIsNative,
  mockIsConnected,
  mockIsOpenOrConnecting,
  mockHasPendingReconnect,
  mockConnect,
  mockDisconnect,
  mockWaitForConnection,
  mockCanAttemptConnection,
  mockCanRefetch,
  mockMarkRefetched,
} = vi.hoisted(() => ({
  mockRefreshCurrentBudget: vi.fn(),
  mockRefreshStartupLanes: vi.fn(),
  mockUseApp: vi.fn(),
  mockIsNative: vi.fn(),
  mockIsConnected: vi.fn(),
  mockIsOpenOrConnecting: vi.fn(),
  mockHasPendingReconnect: vi.fn(),
  mockConnect: vi.fn(),
  mockDisconnect: vi.fn(),
  mockWaitForConnection: vi.fn(),
  mockCanAttemptConnection: vi.fn(),
  mockCanRefetch: vi.fn(),
  mockMarkRefetched: vi.fn(),
}));

vi.mock('@/core/features/app/contexts/AppContext', () => ({
  useApp: mockUseApp,
}));

vi.mock('@capacitor/app', () => ({
  App: {
    addListener: vi.fn(async () => ({ remove: vi.fn() })),
  },
}));

vi.mock('@/core/features/platform/services/PlatformService', () => ({
  PlatformService: {
    isNative: mockIsNative,
  },
}));

vi.mock('@/services/DataSyncSSEService', () => ({
  dataSyncSSE: {
    isConnected: mockIsConnected,
    isOpenOrConnecting: mockIsOpenOrConnecting,
    hasPendingReconnect: mockHasPendingReconnect,
    connect: mockConnect,
    disconnect: mockDisconnect,
    waitForConnection: mockWaitForConnection,
  },
}));

vi.mock('@/utils/retryWithBackoff', () => ({
  retryWithBackoff: vi.fn(async (operation: () => Promise<boolean>) =>
    operation(),
  ),
}));

vi.mock('@/services/sse/SSECircuitBreaker', () => ({
  sseCircuitBreaker: {
    canAttemptConnection: mockCanAttemptConnection,
    onSuccess: vi.fn(),
    onFailure: vi.fn(),
  },
}));

vi.mock('@/services/sse/RefetchRateLimiter', () => ({
  refetchRateLimiter: {
    canRefetch: mockCanRefetch,
    markRefetched: mockMarkRefetched,
  },
}));

import { useAppLifecycle } from './useAppLifecycle';

function setDocumentHidden(hidden: boolean) {
  Object.defineProperty(document, 'hidden', {
    configurable: true,
    value: hidden,
  });
}

async function fireVisibilityChange(hidden: boolean) {
  setDocumentHidden(hidden);
  await act(async () => {
    document.dispatchEvent(new Event('visibilitychange'));
    await Promise.resolve();
  });
}

describe('useAppLifecycle', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockIsNative.mockReturnValue(false);
    mockIsConnected.mockReturnValue(true);
    mockIsOpenOrConnecting.mockReturnValue(true);
    mockHasPendingReconnect.mockReturnValue(false);
    mockWaitForConnection.mockResolvedValue(true);
    mockCanAttemptConnection.mockReturnValue(true);
    mockCanRefetch.mockReturnValue(true);
    mockRefreshCurrentBudget.mockResolvedValue(undefined);
    mockRefreshStartupLanes.mockResolvedValue(undefined);
    mockUseApp.mockReturnValue({
      budgetTrackerService: {
        refreshCurrentBudget: mockRefreshCurrentBudget,
      },
      isPostgresUserReady: true,
      refreshStartupLanes: mockRefreshStartupLanes,
    });
    setDocumentHidden(false);
  });

  afterEach(() => {
    setDocumentHidden(false);
  });

  it('refreshes startup lanes and the current budget on resume', async () => {
    const { unmount } = renderHook(() => useAppLifecycle());

    await fireVisibilityChange(true);
    await fireVisibilityChange(false);

    expect(mockRefreshStartupLanes).toHaveBeenCalledTimes(1);
    expect(mockRefreshCurrentBudget).toHaveBeenCalledTimes(1);

    unmount();
  });

  it('does not refresh authenticated lanes before PostgreSQL user readiness', async () => {
    mockUseApp.mockReturnValue({
      budgetTrackerService: {
        refreshCurrentBudget: mockRefreshCurrentBudget,
      },
      isPostgresUserReady: false,
      refreshStartupLanes: mockRefreshStartupLanes,
    });

    const { unmount } = renderHook(() => useAppLifecycle());

    await fireVisibilityChange(true);
    await fireVisibilityChange(false);

    expect(mockRefreshStartupLanes).not.toHaveBeenCalled();
    expect(mockRefreshCurrentBudget).not.toHaveBeenCalled();
    expect(mockConnect).not.toHaveBeenCalled();

    unmount();
  });

  it('does not open another SSE stream while a connection is already opening', async () => {
    mockIsConnected.mockReturnValue(false);
    mockIsOpenOrConnecting.mockReturnValue(true);

    const { unmount } = renderHook(() => useAppLifecycle());

    await fireVisibilityChange(true);
    await fireVisibilityChange(false);

    expect(mockConnect).not.toHaveBeenCalled();
    expect(mockWaitForConnection).not.toHaveBeenCalled();
    expect(mockRefreshStartupLanes).toHaveBeenCalledTimes(1);
    expect(mockRefreshCurrentBudget).toHaveBeenCalledTimes(1);

    unmount();
  });

  it('opens SSE on resume when the stream is fully disconnected', async () => {
    mockIsConnected.mockReturnValue(false);
    mockIsOpenOrConnecting.mockReturnValue(false);

    const { unmount } = renderHook(() => useAppLifecycle());

    await fireVisibilityChange(true);
    await fireVisibilityChange(false);

    expect(mockConnect).toHaveBeenCalledTimes(1);
    expect(mockWaitForConnection).toHaveBeenCalledTimes(1);
    expect(mockRefreshStartupLanes).toHaveBeenCalledTimes(1);
    expect(mockRefreshCurrentBudget).toHaveBeenCalledTimes(1);

    unmount();
  });
});
