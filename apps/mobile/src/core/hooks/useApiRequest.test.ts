/**
 * useApiRequest Hook Unit Tests - Phase 5: Optimistic Updates
 *
 * Tests for version conflict handling, optimistic update rollback,
 * and SSE confirmation integration.
 */

import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { VersionConflictError } from '@eb-app/sse-client';

// Use vi.hoisted to create mocks that are available before module imports
const {
  mockGuardOffline,
  mockPresentSuccess,
  mockPresentApiError,
  mockPresentVersionConflict,
  mockTrackMutation,
  mockCancelTracking,
  mockRollbackOptimistic,
} = vi.hoisted(() => ({
  mockGuardOffline: vi.fn().mockReturnValue(false),
  mockPresentSuccess: vi.fn(),
  mockPresentApiError: vi.fn(),
  mockPresentVersionConflict: vi.fn(),
  mockTrackMutation: vi.fn(),
  mockCancelTracking: vi.fn(),
  mockRollbackOptimistic: vi.fn(),
}));

vi.mock('./useAppToast', () => ({
  useAppToast: () => ({
    guardOffline: mockGuardOffline,
    presentSuccess: mockPresentSuccess,
    presentApiError: mockPresentApiError,
    presentVersionConflict: mockPresentVersionConflict,
  }),
}));

vi.mock('@/services/sse/MutationConfirmationTracker', () => ({
  mutationConfirmationTracker: {
    trackMutation: mockTrackMutation,
    cancelTracking: mockCancelTracking,
  },
}));

vi.mock('@/services/api/EntityStateStore', () => ({
  EntityStateStore: {
    getInstance: () => ({
      rollbackOptimistic: mockRollbackOptimistic,
    }),
  },
}));

// Mock ApiErrorHandler
vi.mock('@/services/api/ApiErrorHandler', () => ({
  ApiErrorHandler: class {
    sanitize(error: unknown) {
      if (error instanceof Error) {
        return { message: error.message, code: 'ERROR' };
      }
      return { message: 'Unknown error', code: 'ERROR' };
    }
  },
}));

// Import after mocks
import {
  useApiRequest,
  type ApiResult,
  type ApiCallOptions,
} from './useApiRequest';
import {
  isOwnAction,
  _resetOwnActionsForTesting,
} from '@/services/sse/ownActionCorrelations';

describe('useApiRequest - Version Conflict Handling', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('request()', () => {
    it('should call onVersionConflict when VersionConflictError is thrown', async () => {
      const { result } = renderHook(() => useApiRequest());
      const onVersionConflict = vi.fn();

      const versionConflictError = new VersionConflictError(
        'Version conflict',
        5,
        { id: 'item-1', name: 'Server Version', ver: 5 },
      );

      await act(async () => {
        await result.current.request(
          async () => {
            throw versionConflictError;
          },
          {
            context: 'update item',
            onVersionConflict,
          },
        );
      });

      expect(onVersionConflict).toHaveBeenCalledWith(5, {
        id: 'item-1',
        name: 'Server Version',
        ver: 5,
      });
    });

    it('should suppress error toast when onVersionConflict handler is provided', async () => {
      const { result } = renderHook(() => useApiRequest());

      await act(async () => {
        await result.current.request(
          async () => {
            throw new VersionConflictError('Conflict', 3, {});
          },
          {
            context: 'update item',
            onVersionConflict: vi.fn(),
            showErrorToast: true,
          },
        );
      });

      // Version conflict toast should NOT be shown when custom handler exists
      expect(mockPresentVersionConflict).not.toHaveBeenCalled();
      expect(mockPresentApiError).not.toHaveBeenCalled();
    });

    it('should show version conflict toast when no handler provided', async () => {
      const { result } = renderHook(() => useApiRequest());

      await act(async () => {
        await result.current.request(
          async () => {
            throw new VersionConflictError('Conflict', 3, {});
          },
          {
            context: 'update item',
            showErrorToast: true,
          },
        );
      });

      expect(mockPresentVersionConflict).toHaveBeenCalledTimes(1);
    });

    it('should return VERSION_CONFLICT error code', async () => {
      const { result } = renderHook(() => useApiRequest());

      let apiResult: ApiResult<unknown>;

      await act(async () => {
        apiResult = await result.current.request(
          async () => {
            throw new VersionConflictError('Conflict', 3, { id: 'test' });
          },
          { context: 'test' },
        );
      });

      expect(apiResult!.ok).toBe(false);
      expect(apiResult!.error?.code).toBe('VERSION_CONFLICT');
    });

    it('should call onError with VERSION_CONFLICT code', async () => {
      const { result } = renderHook(() => useApiRequest());
      const onError = vi.fn();

      await act(async () => {
        await result.current.request(
          async () => {
            throw new VersionConflictError('Conflict', 3, {});
          },
          {
            context: 'test',
            onError,
          },
        );
      });

      expect(onError).toHaveBeenCalledWith(
        expect.objectContaining({ code: 'VERSION_CONFLICT' }),
        false,
      );
    });
  });

  describe('requestOrThrow()', () => {
    it('should re-throw VersionConflictError after calling handler', async () => {
      const { result } = renderHook(() => useApiRequest());
      const onVersionConflict = vi.fn();

      const versionConflictError = new VersionConflictError(
        'Version conflict',
        5,
        { id: 'item-1' },
      );

      await act(async () => {
        await expect(
          result.current.requestOrThrow(
            async () => {
              throw versionConflictError;
            },
            {
              context: 'update item',
              onVersionConflict,
            },
          ),
        ).rejects.toThrow(versionConflictError);
      });

      expect(onVersionConflict).toHaveBeenCalledWith(5, { id: 'item-1' });
    });
  });
});

describe('useApiRequest - Optimistic Update Rollback', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('request()', () => {
    it('should rollback optimistic update on API error', async () => {
      const { result } = renderHook(() => useApiRequest());

      await act(async () => {
        await result.current.request(
          async () => {
            throw new Error('API error');
          },
          {
            context: 'create item',
            optimistic: true,
          },
        );
      });

      // rollbackOptimistic should be called with the generated correlationId
      expect(mockRollbackOptimistic).toHaveBeenCalledTimes(1);
      expect(mockRollbackOptimistic).toHaveBeenCalledWith(
        expect.stringMatching(/^\d+-[a-z0-9]+$/), // correlationId format
      );
    });

    it('should rollback optimistic update on version conflict', async () => {
      const { result } = renderHook(() => useApiRequest());

      await act(async () => {
        await result.current.request(
          async () => {
            throw new VersionConflictError('Conflict', 3, {});
          },
          {
            context: 'update item',
            optimistic: true,
          },
        );
      });

      expect(mockRollbackOptimistic).toHaveBeenCalledTimes(1);
    });

    it('should NOT rollback when optimistic is false', async () => {
      const { result } = renderHook(() => useApiRequest());

      await act(async () => {
        await result.current.request(
          async () => {
            throw new Error('API error');
          },
          {
            context: 'create item',
            optimistic: false,
          },
        );
      });

      expect(mockRollbackOptimistic).not.toHaveBeenCalled();
    });

    it('should NOT rollback on success', async () => {
      const { result } = renderHook(() => useApiRequest());

      await act(async () => {
        await result.current.request(async () => ({ id: 'new-item' }), {
          context: 'create item',
          optimistic: true,
        });
      });

      expect(mockRollbackOptimistic).not.toHaveBeenCalled();
    });

    it('should pass correlationId and optimistic flag to API function', async () => {
      const { result } = renderHook(() => useApiRequest());
      const apiFn = vi.fn().mockResolvedValue({ id: 'new-item' });

      await act(async () => {
        await result.current.request(apiFn, {
          context: 'create item',
          optimistic: true,
        });
      });

      expect(apiFn).toHaveBeenCalledWith(
        expect.objectContaining({
          correlationId: expect.stringMatching(/^\d+-[a-z0-9]+$/),
          optimistic: true,
        }),
      );
    });
  });

  describe('requestOrThrow()', () => {
    it('should rollback optimistic update on error before throwing', async () => {
      const { result } = renderHook(() => useApiRequest());

      await act(async () => {
        await expect(
          result.current.requestOrThrow(
            async () => {
              throw new Error('API error');
            },
            {
              context: 'create item',
              optimistic: true,
            },
          ),
        ).rejects.toThrow('API error');
      });

      expect(mockRollbackOptimistic).toHaveBeenCalledTimes(1);
    });
  });
});

describe('useApiRequest - SSE Confirmation Tracking', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('request()', () => {
    it('should track mutation for SSE confirmation on success', async () => {
      const { result } = renderHook(() => useApiRequest());

      await act(async () => {
        await result.current.request(async () => ({ id: 'new-item' }), {
          context: 'create item',
          awaitSSEConfirmation: true,
          sseConfirmationTimeoutMs: 3000,
          sseRequiresBudget: true,
        });
      });

      expect(mockTrackMutation).toHaveBeenCalledWith(
        expect.stringMatching(/^\d+-[a-z0-9]+$/), // correlationId
        3000, // timeout
        true, // requiresBudget
      );
    });

    it('should NOT track mutation when awaitSSEConfirmation is false', async () => {
      const { result } = renderHook(() => useApiRequest());

      await act(async () => {
        await result.current.request(async () => ({ id: 'new-item' }), {
          context: 'create item',
          awaitSSEConfirmation: false,
        });
      });

      expect(mockTrackMutation).not.toHaveBeenCalled();
    });

    it('should cancel tracking on API error', async () => {
      const { result } = renderHook(() => useApiRequest());

      await act(async () => {
        await result.current.request(
          async () => {
            throw new Error('API error');
          },
          {
            context: 'create item',
            awaitSSEConfirmation: true,
          },
        );
      });

      // Tracking is registered before the call (to prevent SSE race)
      expect(mockTrackMutation).toHaveBeenCalled();
      // But cancelled on error
      expect(mockCancelTracking).toHaveBeenCalled();
    });

    it('should use sseRequiresBudget: false for themes/icons', async () => {
      const { result } = renderHook(() => useApiRequest());

      await act(async () => {
        await result.current.request(async () => ({ id: 'new-theme' }), {
          context: 'create theme',
          awaitSSEConfirmation: true,
          sseRequiresBudget: false,
        });
      });

      expect(mockTrackMutation).toHaveBeenCalledWith(
        expect.any(String),
        2000, // default timeout
        false, // requiresBudget
      );
    });
  });
});

describe('useApiRequest - Offline Handling', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('should return OFFLINE error and skip API call when offline', async () => {
    mockGuardOffline.mockReturnValue(true);
    const { result } = renderHook(() => useApiRequest());
    const apiFn = vi.fn();

    let apiResult: ApiResult<unknown>;

    await act(async () => {
      apiResult = await result.current.request(apiFn, {
        context: 'create item',
        checkOffline: true,
      });
    });

    expect(apiFn).not.toHaveBeenCalled();
    expect(apiResult!.ok).toBe(false);
    // Type guard to access offline property
    if (!apiResult!.ok) {
      expect(apiResult!.offline).toBe(true);
    }
    expect(apiResult!.error?.code).toBe('OFFLINE');
  });

  it('should call onSettled even when offline', async () => {
    mockGuardOffline.mockReturnValue(true);
    const { result } = renderHook(() => useApiRequest());
    const onSettled = vi.fn();

    await act(async () => {
      await result.current.request(async () => ({}), {
        context: 'test',
        checkOffline: true,
        onSettled,
      });
    });

    expect(onSettled).toHaveBeenCalledTimes(1);
  });

  it('should NOT rollback optimistic when offline (optimistic never applied)', async () => {
    mockGuardOffline.mockReturnValue(true);
    const { result } = renderHook(() => useApiRequest());

    await act(async () => {
      await result.current.request(async () => ({}), {
        context: 'test',
        checkOffline: true,
        optimistic: true,
      });
    });

    // No rollback because offline check happens before API call
    expect(mockRollbackOptimistic).not.toHaveBeenCalled();
  });
});

describe('useApiRequest - Callback Safety', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGuardOffline.mockReturnValue(false);
  });

  it('should still return result even if onSuccess throws', async () => {
    const { result } = renderHook(() => useApiRequest());
    const consoleError = vi
      .spyOn(console, 'error')
      .mockImplementation(() => {});

    let apiResult: ApiResult<{ id: string }>;

    await act(async () => {
      apiResult = await result.current.request(
        async () => ({ id: 'new-item' }),
        {
          context: 'test',
          onSuccess: () => {
            throw new Error('Callback error');
          },
        },
      );
    });

    expect(apiResult!.ok).toBe(true);
    expect(apiResult!.data).toEqual({ id: 'new-item' });
    expect(consoleError).toHaveBeenCalledWith(
      'onSuccess callback threw:',
      expect.any(Error),
    );

    consoleError.mockRestore();
  });

  it('should still call onSettled even if onError throws', async () => {
    const { result } = renderHook(() => useApiRequest());
    const consoleError = vi
      .spyOn(console, 'error')
      .mockImplementation(() => {});
    const onSettled = vi.fn();

    await act(async () => {
      await result.current.request(
        async () => {
          throw new Error('API error');
        },
        {
          context: 'test',
          onError: () => {
            throw new Error('onError callback error');
          },
          onSettled,
        },
      );
    });

    expect(onSettled).toHaveBeenCalledTimes(1);
    expect(consoleError).toHaveBeenCalledWith(
      'onError callback threw:',
      expect.any(Error),
    );

    consoleError.mockRestore();
  });

  it('should catch and log onSettled errors', async () => {
    const { result } = renderHook(() => useApiRequest());
    const consoleError = vi
      .spyOn(console, 'error')
      .mockImplementation(() => {});

    await act(async () => {
      await result.current.request(async () => ({ id: 'test' }), {
        context: 'test',
        onSettled: () => {
          throw new Error('onSettled error');
        },
      });
    });

    expect(consoleError).toHaveBeenCalledWith(
      'onSettled callback threw:',
      expect.any(Error),
    );

    consoleError.mockRestore();
  });
});

describe('useApiRequest - Success Toast', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGuardOffline.mockReturnValue(false);
  });

  it('should show success toast with static message', async () => {
    const { result } = renderHook(() => useApiRequest());

    await act(async () => {
      await result.current.request(async () => ({}), {
        context: 'test',
        successMessage: 'Item created!',
      });
    });

    expect(mockPresentSuccess).toHaveBeenCalledWith('Item created!');
  });

  it('should show success toast with dynamic message', async () => {
    const { result } = renderHook(() => useApiRequest());

    await act(async () => {
      await result.current.request(async () => ({ count: 5 }), {
        context: 'test',
        successMessage: (data) => `Created ${data.count} items`,
      });
    });

    expect(mockPresentSuccess).toHaveBeenCalledWith('Created 5 items');
  });

  it('should NOT show success toast when successMessage is undefined', async () => {
    const { result } = renderHook(() => useApiRequest());

    await act(async () => {
      await result.current.request(async () => ({}), {
        context: 'test',
        // No successMessage
      });
    });

    expect(mockPresentSuccess).not.toHaveBeenCalled();
  });
});

describe('useApiRequest - Correlation ID Generation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGuardOffline.mockReturnValue(false);
  });

  it('should generate unique correlation IDs for each request', async () => {
    const { result } = renderHook(() => useApiRequest());
    const capturedIds: string[] = [];

    const apiFn = vi.fn().mockImplementation(async (opts: ApiCallOptions) => {
      if (opts.correlationId) {
        capturedIds.push(opts.correlationId);
      }
      return {};
    });

    await act(async () => {
      await result.current.request(apiFn, {
        context: 'test 1',
        awaitSSEConfirmation: true,
      });
      await result.current.request(apiFn, {
        context: 'test 2',
        awaitSSEConfirmation: true,
      });
      await result.current.request(apiFn, {
        context: 'test 3',
        awaitSSEConfirmation: true,
      });
    });

    // All correlation IDs should be unique
    const uniqueIds = new Set(capturedIds);
    expect(uniqueIds.size).toBe(3);
  });

  it('should NOT generate correlation ID when neither SSE nor optimistic is enabled', async () => {
    const { result } = renderHook(() => useApiRequest());
    const apiFn = vi.fn().mockResolvedValue({});

    await act(async () => {
      await result.current.request(apiFn, {
        context: 'test',
        awaitSSEConfirmation: false,
        optimistic: false,
      });
    });

    expect(apiFn).toHaveBeenCalledWith(
      expect.objectContaining({
        correlationId: undefined,
      }),
    );
  });
});

describe('useApiRequest - Regular Error Handling', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGuardOffline.mockReturnValue(false);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('should show error toast for regular (non-version-conflict) errors', async () => {
    const { result } = renderHook(() => useApiRequest());

    await act(async () => {
      await result.current.request(
        async () => {
          throw new Error('Network error');
        },
        { context: 'save item' },
      );
    });

    expect(mockPresentApiError).toHaveBeenCalledWith(
      expect.any(Error),
      'save item',
    );
  });

  it('should suppress error toast when showErrorToast is false', async () => {
    const { result } = renderHook(() => useApiRequest());

    await act(async () => {
      await result.current.request(
        async () => {
          throw new Error('Network error');
        },
        { context: 'save item', showErrorToast: false },
      );
    });

    expect(mockPresentApiError).not.toHaveBeenCalled();
  });

  it('requestOrThrow should show toast and throw original error', async () => {
    const { result } = renderHook(() => useApiRequest());
    const onError = vi.fn();
    const onSettled = vi.fn();

    await act(async () => {
      await expect(
        result.current.requestOrThrow(
          async () => {
            throw new Error('Save failed');
          },
          { context: 'save', onError, onSettled },
        ),
      ).rejects.toThrow('Save failed');
    });

    expect(mockPresentApiError).toHaveBeenCalledWith(expect.any(Error), 'save');
    expect(onError).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Save failed' }),
      false,
    );
    expect(onSettled).toHaveBeenCalledTimes(1);
  });

  it('should bypass offline check when checkOffline is false', async () => {
    mockGuardOffline.mockReturnValue(true); // Would block if checked
    const { result } = renderHook(() => useApiRequest());
    const apiFn = vi.fn().mockResolvedValue({ id: 'test' });

    await act(async () => {
      await result.current.request(apiFn, {
        context: 'test',
        checkOffline: false,
      });
    });

    // API function should still be called even though guardOffline returns true
    expect(apiFn).toHaveBeenCalled();
  });

  it('requestOrThrow should throw when offline', async () => {
    mockGuardOffline.mockReturnValue(true);
    const { result } = renderHook(() => useApiRequest());

    await act(async () => {
      await expect(
        result.current.requestOrThrow(async () => ({ id: 'test' }), {
          context: 'test',
          checkOffline: true,
        }),
      ).rejects.toThrow('You are offline');
    });
  });
});

describe('useApiRequest - Unmount Protection', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGuardOffline.mockReturnValue(false);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('should not show success toast after unmount', async () => {
    const { result, unmount } = renderHook(() => useApiRequest());

    // Capture the request function before unmount
    const requestFn = result.current.request;

    unmount();

    // Call request after unmount
    await act(async () => {
      await requestFn(async () => ({ id: 'test' }), {
        context: 'test',
        successMessage: 'Success!',
      });
    });

    expect(mockPresentSuccess).not.toHaveBeenCalled();
  });

  it('should not show error toast after unmount', async () => {
    const { result, unmount } = renderHook(() => useApiRequest());

    const requestFn = result.current.request;

    unmount();

    await act(async () => {
      await requestFn(
        async () => {
          throw new Error('Failed');
        },
        { context: 'test' },
      );
    });

    expect(mockPresentApiError).not.toHaveBeenCalled();
  });

  it('should still call onSuccess/onSettled callbacks after unmount', async () => {
    const { result, unmount } = renderHook(() => useApiRequest());
    const onSuccess = vi.fn();
    const onSettled = vi.fn();

    const requestFn = result.current.request;

    unmount();

    await act(async () => {
      await requestFn(async () => ({ id: 'test' }), {
        context: 'test',
        onSuccess,
        onSettled,
      });
    });

    // Callbacks fire regardless of mount state (for cleanup)
    expect(onSuccess).toHaveBeenCalled();
    expect(onSettled).toHaveBeenCalled();
  });
});

describe('useApiRequest - own-action correlation recording (D9)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    _resetOwnActionsForTesting();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('records the generated correlationId so the balance toast can recognize its own action', async () => {
    const { result } = renderHook(() => useApiRequest());
    let captured: string | undefined;

    await act(async () => {
      await result.current.request(
        (opts) => {
          captured = opts.correlationId;
          return Promise.resolve({ id: 'x' });
        },
        { context: 'confirm', optimistic: true },
      );
    });

    expect(captured).toBeDefined();
    expect(isOwnAction(captured)).toBe(true);
  });

  it('records nothing when no correlationId is minted', async () => {
    const { result } = renderHook(() => useApiRequest());
    let captured: string | undefined = 'sentinel';

    await act(async () => {
      await result.current.request(
        (opts) => {
          captured = opts.correlationId;
          return Promise.resolve({ id: 'x' });
        },
        { context: 'plain read' }, // no awaitSSEConfirmation / optimistic
      );
    });

    expect(captured).toBeUndefined();
    expect(isOwnAction('sentinel')).toBe(false);
  });
});
