/**
 * MutationConfirmationTracker Unit Tests
 *
 * Tests for SSE confirmation tracking, reconnection handling,
 * and edge cases like rapid mutations and timeouts.
 *
 * Note: Uses vi.hoisted() to ensure mocks are created before module imports.
 */

import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';

// Use vi.hoisted to create mocks that are available before module imports
const {
  mockIsConnected,
  mockConnect,
  mockDisconnect,
  mockSubscribe,
  mockBudgetId,
  capturedHandlers,
} = vi.hoisted(() => {
  const handlers = new Map<string, Array<(event: unknown) => void>>();
  const mockSubscribeFn = vi.fn(
    (eventType: string, handler: (event: unknown) => void) => {
      const list = handlers.get(eventType) || [];
      list.push(handler);
      handlers.set(eventType, list);
    },
  );
  return {
    mockIsConnected: vi.fn().mockReturnValue(true),
    mockConnect: vi.fn(),
    mockDisconnect: vi.fn(),
    mockSubscribe: mockSubscribeFn,
    mockBudgetId: vi.fn().mockReturnValue('budget-123'),
    capturedHandlers: handlers,
  };
});

// Helper to get captured SSE handler — fires ALL handlers for the event type
function getHandler(eventType: string): ((event: unknown) => void) | undefined {
  const list = capturedHandlers.get(eventType);
  if (!list || list.length === 0) return undefined;
  return (event: unknown) => {
    for (const h of list) h(event);
  };
}

// Mock Firebase modules to prevent initialization errors
vi.mock('firebase/app', () => ({
  initializeApp: vi.fn(() => ({})),
}));

vi.mock('firebase/auth', () => ({
  getAuth: vi.fn(() => ({})),
  GoogleAuthProvider: vi.fn().mockImplementation(() => ({
    setCustomParameters: vi.fn(),
  })),
  connectAuthEmulator: vi.fn(),
}));

vi.mock('firebase/storage', () => ({
  getStorage: vi.fn(() => ({})),
}));

// Mock DataSyncSSEService
vi.mock('../DataSyncSSEService', () => ({
  dataSyncSSE: {
    subscribe: mockSubscribe,
    isConnected: mockIsConnected,
    connect: mockConnect,
    disconnect: mockDisconnect,
  },
}));

// Mock EntityStateStore (used by initializeMutationConfirmationTracker)
vi.mock('../api/EntityStateStore', () => ({
  EntityStateStore: {
    getInstance: () => ({
      get budgetId() {
        return mockBudgetId();
      },
    }),
  },
}));

// Import the tracker AFTER mocks are set up
import {
  mutationConfirmationTracker,
  initializeMutationConfirmationTracker,
} from './MutationConfirmationTracker';

// Helper to reset tracker state
function resetTrackerState(): void {
  // Cancel all pending mutations
  const tracker = mutationConfirmationTracker as unknown as {
    pendingMutations: Map<string, { timeoutId: ReturnType<typeof setTimeout> }>;
    lastReconnectionTime: number;
    reconnectionScheduled: boolean;
  };

  for (const [corrId] of tracker.pendingMutations) {
    mutationConfirmationTracker.cancelTracking(corrId);
  }
  tracker.lastReconnectionTime = 0;
  tracker.reconnectionScheduled = false;
}

describe('MutationConfirmationTracker - Mutation Tracking', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    capturedHandlers.clear();
    resetTrackerState();
    initializeMutationConfirmationTracker();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('trackMutation', () => {
    it('should track mutation when SSE is connected and budget is selected', () => {
      mockIsConnected.mockReturnValue(true);
      mockBudgetId.mockReturnValue('budget-123');

      mutationConfirmationTracker.trackMutation('corr-1', 2000, true);
      mutationConfirmationTracker.armTimeout('corr-1');

      expect(mutationConfirmationTracker.pendingCount).toBe(1);
    });

    it('should NOT track when SSE is disconnected', () => {
      mockIsConnected.mockReturnValue(false);

      mutationConfirmationTracker.trackMutation('corr-1', 2000, true);
      mutationConfirmationTracker.armTimeout('corr-1');

      expect(mutationConfirmationTracker.pendingCount).toBe(0);
    });

    it('should request a reconnection when tracking while disconnected', () => {
      // A mutation succeeded over HTTP while SSE is down: the tracker cannot
      // arm a confirmation timeout, so it must trigger the same reconnection
      // a timeout would have. Silently returning here used to disable the
      // safety net exactly when SSE was broken.
      mockIsConnected.mockReturnValue(false);

      mutationConfirmationTracker.trackMutation('corr-1', 2000, true);
      mutationConfirmationTracker.armTimeout('corr-1');

      expect(mockDisconnect).toHaveBeenCalledWith('error');
      vi.advanceTimersByTime(100);
      expect(mockConnect).toHaveBeenCalledTimes(1);
    });

    it('should not storm reconnections for rapid mutations while disconnected', () => {
      mockIsConnected.mockReturnValue(false);

      for (let i = 0; i < 5; i++) {
        mutationConfirmationTracker.trackMutation(`corr-${i}`, 2000, true);
        mutationConfirmationTracker.armTimeout(`corr-${i}`);
      }

      // Cooldown (5s) limits this to a single reconnection request
      expect(mockDisconnect).toHaveBeenCalledTimes(1);
    });

    it('should allow another disconnected-reconnect after the cooldown expires', () => {
      mockIsConnected.mockReturnValue(false);

      mutationConfirmationTracker.trackMutation('corr-1', 2000, true);
      mutationConfirmationTracker.armTimeout('corr-1');
      expect(mockDisconnect).toHaveBeenCalledTimes(1);

      vi.advanceTimersByTime(5001);
      mutationConfirmationTracker.trackMutation('corr-2', 2000, true);
      mutationConfirmationTracker.armTimeout('corr-2');
      expect(mockDisconnect).toHaveBeenCalledTimes(2);
    });

    it('should NOT track when no budget selected and requiresBudget is true', () => {
      mockIsConnected.mockReturnValue(true);
      mockBudgetId.mockReturnValue(null);

      mutationConfirmationTracker.trackMutation('corr-1', 2000, true);
      mutationConfirmationTracker.armTimeout('corr-1');

      expect(mutationConfirmationTracker.pendingCount).toBe(0);
    });

    it('should track when no budget selected but requiresBudget is false', () => {
      mockIsConnected.mockReturnValue(true);
      mockBudgetId.mockReturnValue(null);

      mutationConfirmationTracker.trackMutation('corr-1', 2000, false);
      mutationConfirmationTracker.armTimeout('corr-1');

      expect(mutationConfirmationTracker.pendingCount).toBe(1);
    });

    it('should track multiple mutations', () => {
      mockIsConnected.mockReturnValue(true);
      mockBudgetId.mockReturnValue('budget-123');

      mutationConfirmationTracker.trackMutation('corr-1', 2000, true);
      mutationConfirmationTracker.armTimeout('corr-1');
      mutationConfirmationTracker.trackMutation('corr-2', 2000, true);
      mutationConfirmationTracker.armTimeout('corr-2');
      mutationConfirmationTracker.trackMutation('corr-3', 2000, true);
      mutationConfirmationTracker.armTimeout('corr-3');

      expect(mutationConfirmationTracker.pendingCount).toBe(3);
    });
  });

  describe('cancelTracking', () => {
    it('should cancel a pending mutation', () => {
      mockIsConnected.mockReturnValue(true);
      mockBudgetId.mockReturnValue('budget-123');

      mutationConfirmationTracker.trackMutation('corr-1', 2000, true);
      mutationConfirmationTracker.armTimeout('corr-1');
      expect(mutationConfirmationTracker.pendingCount).toBe(1);

      mutationConfirmationTracker.cancelTracking('corr-1');
      expect(mutationConfirmationTracker.pendingCount).toBe(0);
    });

    it('should not throw when cancelling non-existent mutation', () => {
      expect(() => {
        mutationConfirmationTracker.cancelTracking('non-existent');
      }).not.toThrow();
    });
  });
});

describe('MutationConfirmationTracker - SSE Event Confirmation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    capturedHandlers.clear();
    resetTrackerState();
    initializeMutationConfirmationTracker();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('should clear pending mutation when SSE event with matching correlationId arrives', () => {
    mockIsConnected.mockReturnValue(true);
    mockBudgetId.mockReturnValue('budget-123');

    mutationConfirmationTracker.trackMutation('corr-1', 5000, true);
    mutationConfirmationTracker.armTimeout('corr-1');
    expect(mutationConfirmationTracker.pendingCount).toBe(1);

    // Simulate SSE event with matching correlationId
    const itemHandler = getHandler('item');
    if (itemHandler) {
      itemHandler({ correlationId: 'corr-1', operation: 'created', data: {} });
    }

    expect(mutationConfirmationTracker.pendingCount).toBe(0);
  });

  it('should ignore SSE events without correlationId', () => {
    mockIsConnected.mockReturnValue(true);
    mockBudgetId.mockReturnValue('budget-123');

    mutationConfirmationTracker.trackMutation('corr-1', 5000, true);
    mutationConfirmationTracker.armTimeout('corr-1');

    const itemHandler = getHandler('item');
    if (itemHandler) {
      itemHandler({ operation: 'created', data: {} }); // No correlationId
    }

    expect(mutationConfirmationTracker.pendingCount).toBe(1);
  });

  it('should ignore SSE events with non-matching correlationId', () => {
    mockIsConnected.mockReturnValue(true);
    mockBudgetId.mockReturnValue('budget-123');

    mutationConfirmationTracker.trackMutation('corr-1', 5000, true);
    mutationConfirmationTracker.armTimeout('corr-1');

    const itemHandler = getHandler('item');
    if (itemHandler) {
      itemHandler({
        correlationId: 'other-corr',
        operation: 'created',
        data: {},
      });
    }

    expect(mutationConfirmationTracker.pendingCount).toBe(1);
  });

  it('should clear all pending mutations on SSE reconnection', () => {
    mockIsConnected.mockReturnValue(true);
    mockBudgetId.mockReturnValue('budget-123');

    mutationConfirmationTracker.trackMutation('corr-1', 5000, true);
    mutationConfirmationTracker.armTimeout('corr-1');
    mutationConfirmationTracker.trackMutation('corr-2', 5000, true);
    mutationConfirmationTracker.armTimeout('corr-2');
    mutationConfirmationTracker.trackMutation('corr-3', 5000, true);
    mutationConfirmationTracker.armTimeout('corr-3');
    expect(mutationConfirmationTracker.pendingCount).toBe(3);

    // Simulate SSE reconnection
    const reconnectHandler = getHandler('system.connected');
    if (reconnectHandler) {
      reconnectHandler({});
    }

    expect(mutationConfirmationTracker.pendingCount).toBe(0);
  });
});

describe('MutationConfirmationTracker - Timeout Handling', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    capturedHandlers.clear();
    resetTrackerState();
    initializeMutationConfirmationTracker();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('should trigger reconnection after timeout', () => {
    mockIsConnected.mockReturnValue(true);
    mockBudgetId.mockReturnValue('budget-123');

    mutationConfirmationTracker.trackMutation('corr-1', 2000, true);
    mutationConfirmationTracker.armTimeout('corr-1');

    // Advance time past timeout
    vi.advanceTimersByTime(2100);

    expect(mockDisconnect).toHaveBeenCalledWith('error');
    expect(mutationConfirmationTracker.pendingCount).toBe(0);
  });

  it('should clear pending mutation on timeout', () => {
    mockIsConnected.mockReturnValue(true);
    mockBudgetId.mockReturnValue('budget-123');

    mutationConfirmationTracker.trackMutation('corr-1', 2000, true);
    mutationConfirmationTracker.armTimeout('corr-1');
    expect(mutationConfirmationTracker.pendingCount).toBe(1);

    vi.advanceTimersByTime(2100);

    expect(mutationConfirmationTracker.pendingCount).toBe(0);
  });

  it('should respect custom timeout values', () => {
    mockIsConnected.mockReturnValue(true);
    mockBudgetId.mockReturnValue('budget-123');

    mutationConfirmationTracker.trackMutation('corr-1', 5000, true);
    mutationConfirmationTracker.armTimeout('corr-1');

    // Advance less than custom timeout
    vi.advanceTimersByTime(3000);
    expect(mutationConfirmationTracker.pendingCount).toBe(1);

    // Advance past custom timeout
    vi.advanceTimersByTime(3000);
    expect(mutationConfirmationTracker.pendingCount).toBe(0);
  });
});

describe('MutationConfirmationTracker - Reconnection Cooldown', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    capturedHandlers.clear();
    resetTrackerState();
    initializeMutationConfirmationTracker();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('should not reconnect if within cooldown period', () => {
    mockIsConnected.mockReturnValue(true);
    mockBudgetId.mockReturnValue('budget-123');

    // First mutation times out - triggers reconnection
    mutationConfirmationTracker.trackMutation('corr-1', 1000, true);
    mutationConfirmationTracker.armTimeout('corr-1');
    vi.advanceTimersByTime(1100);
    expect(mockDisconnect).toHaveBeenCalledTimes(1);

    // Wait for reconnection to complete
    vi.advanceTimersByTime(200);
    mockDisconnect.mockClear();

    // Second mutation times out within cooldown (5 seconds)
    mutationConfirmationTracker.trackMutation('corr-2', 1000, true);
    mutationConfirmationTracker.armTimeout('corr-2');
    vi.advanceTimersByTime(1100);

    // Should NOT disconnect again (within cooldown)
    expect(mockDisconnect).not.toHaveBeenCalled();
  });

  it('should reconnect after cooldown period expires', () => {
    mockIsConnected.mockReturnValue(true);
    mockBudgetId.mockReturnValue('budget-123');

    // First timeout triggers reconnection
    mutationConfirmationTracker.trackMutation('corr-1', 1000, true);
    mutationConfirmationTracker.armTimeout('corr-1');
    vi.advanceTimersByTime(1100);
    expect(mockDisconnect).toHaveBeenCalledTimes(1);

    // Wait for reconnection and cooldown
    vi.advanceTimersByTime(200);
    mockDisconnect.mockClear();

    // Wait for cooldown to expire (5 seconds total from first reconnection)
    vi.advanceTimersByTime(6000);

    // Now another timeout should trigger reconnection
    mutationConfirmationTracker.trackMutation('corr-2', 1000, true);
    mutationConfirmationTracker.armTimeout('corr-2');
    vi.advanceTimersByTime(1100);

    expect(mockDisconnect).toHaveBeenCalledTimes(1);
  });
});

describe('MutationConfirmationTracker - Rapid Sequential Mutations', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    capturedHandlers.clear();
    resetTrackerState();
    initializeMutationConfirmationTracker();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('should handle many rapid mutations without reconnection storms', () => {
    mockIsConnected.mockReturnValue(true);
    mockBudgetId.mockReturnValue('budget-123');

    // Rapidly track 10 mutations
    for (let i = 0; i < 10; i++) {
      mutationConfirmationTracker.trackMutation(`corr-${i}`, 100, true);
      mutationConfirmationTracker.armTimeout(`corr-${i}`);
    }

    expect(mutationConfirmationTracker.pendingCount).toBe(10);

    // All timeout at roughly the same time
    vi.advanceTimersByTime(200);

    // Only ONE reconnection should happen (coalesced)
    expect(mockDisconnect).toHaveBeenCalledTimes(1);
    expect(mutationConfirmationTracker.pendingCount).toBe(0);
  });

  it('should confirm each mutation independently', () => {
    mockIsConnected.mockReturnValue(true);
    mockBudgetId.mockReturnValue('budget-123');

    const itemHandler = getHandler('item');

    // Track 5 mutations
    for (let i = 0; i < 5; i++) {
      mutationConfirmationTracker.trackMutation(`corr-${i}`, 5000, true);
      mutationConfirmationTracker.armTimeout(`corr-${i}`);
    }
    expect(mutationConfirmationTracker.pendingCount).toBe(5);

    // Confirm mutations in different order
    if (itemHandler) {
      itemHandler({ correlationId: 'corr-3', operation: 'created', data: {} });
      itemHandler({ correlationId: 'corr-0', operation: 'created', data: {} });
      itemHandler({ correlationId: 'corr-4', operation: 'created', data: {} });
    }

    expect(mutationConfirmationTracker.pendingCount).toBe(2);

    // Confirm remaining
    if (itemHandler) {
      itemHandler({ correlationId: 'corr-1', operation: 'created', data: {} });
      itemHandler({ correlationId: 'corr-2', operation: 'created', data: {} });
    }

    expect(mutationConfirmationTracker.pendingCount).toBe(0);
    expect(mockDisconnect).not.toHaveBeenCalled(); // No timeout triggered
  });
});

describe('MutationConfirmationTracker - Theme/IconSet Events', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    capturedHandlers.clear();
    resetTrackerState();
    initializeMutationConfirmationTracker();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('should track theme mutations without budget requirement', () => {
    mockIsConnected.mockReturnValue(true);
    mockBudgetId.mockReturnValue(null); // No budget selected

    mutationConfirmationTracker.trackMutation('theme-corr-1', 2000, false);
    mutationConfirmationTracker.armTimeout('theme-corr-1');

    expect(mutationConfirmationTracker.pendingCount).toBe(1);
  });

  it('should confirm theme mutation from theme.created event', () => {
    mockIsConnected.mockReturnValue(true);
    mockBudgetId.mockReturnValue(null);

    mutationConfirmationTracker.trackMutation('theme-corr-1', 2000, false);
    mutationConfirmationTracker.armTimeout('theme-corr-1');

    const themeHandler = getHandler('theme.created');
    if (themeHandler) {
      themeHandler({ correlationId: 'theme-corr-1', data: {} });
    }

    expect(mutationConfirmationTracker.pendingCount).toBe(0);
  });

  it('should confirm icon-set mutation from icon-set.deleted event', () => {
    mockIsConnected.mockReturnValue(true);
    mockBudgetId.mockReturnValue(null);

    mutationConfirmationTracker.trackMutation('icon-corr-1', 2000, false);
    mutationConfirmationTracker.armTimeout('icon-corr-1');

    const iconHandler = getHandler('icon-set.deleted');
    if (iconHandler) {
      iconHandler({ correlationId: 'icon-corr-1', data: {} });
    }

    expect(mutationConfirmationTracker.pendingCount).toBe(0);
  });
});

describe('MutationConfirmationTracker - Shopping List / Recipe Events', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    capturedHandlers.clear();
    resetTrackerState();
    initializeMutationConfirmationTracker();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  // Phase 7 / D15: every shopping-list, list-item, recipe and product-mapping
  // mutation hook passes `awaitSSEConfirmation: true`, so the tracker MUST be
  // subscribed to these event types or the confirmation always times out and
  // forces a spurious SSE reconnect. One case per type proves the subscription.
  const newEntityTypes = [
    'shopping-list',
    'shopping-list-item',
    'recipe',
    'product-mapping',
  ] as const;

  for (const eventType of newEntityTypes) {
    it(`subscribes to '${eventType}' so its echo confirms a mutation`, () => {
      mockIsConnected.mockReturnValue(true);
      mockBudgetId.mockReturnValue('budget-123');

      mutationConfirmationTracker.trackMutation(
        `corr-${eventType}`,
        5000,
        true,
      );
      mutationConfirmationTracker.armTimeout(`corr-${eventType}`);
      expect(mutationConfirmationTracker.pendingCount).toBe(1);

      const handler = getHandler(eventType);
      // A missing handler means the type is NOT subscribed: fail loudly rather
      // than silently skip (the bug this slice fixes was exactly a missing sub).
      expect(handler).toBeDefined();
      handler!({
        correlationId: `corr-${eventType}`,
        operation: 'updated',
        data: {},
      });

      // Confirmed by the echo: no pending mutation, so no timeout/reconnect.
      expect(mutationConfirmationTracker.pendingCount).toBe(0);
    });
  }

  it('does not confirm a shopping-list mutation from a non-matching correlationId', () => {
    mockIsConnected.mockReturnValue(true);
    mockBudgetId.mockReturnValue('budget-123');

    mutationConfirmationTracker.trackMutation('corr-keep', 5000, true);
    mutationConfirmationTracker.armTimeout('corr-keep');

    const handler = getHandler('shopping-list');
    expect(handler).toBeDefined();
    handler!({
      correlationId: 'someone-elses',
      operation: 'created',
      data: {},
    });

    expect(mutationConfirmationTracker.pendingCount).toBe(1);
  });

  it('confirms a recipe mutation before the timeout, so no reconnect fires', () => {
    mockIsConnected.mockReturnValue(true);
    mockBudgetId.mockReturnValue('budget-123');

    mutationConfirmationTracker.trackMutation('corr-recipe', 2000, true);
    mutationConfirmationTracker.armTimeout('corr-recipe');

    const handler = getHandler('recipe');
    expect(handler).toBeDefined();
    handler!({ correlationId: 'corr-recipe', operation: 'updated', data: {} });

    // Advancing past the old timeout must NOT tear down the stream: the echo
    // already cleared the pending mutation.
    vi.advanceTimersByTime(2100);
    expect(mockDisconnect).not.toHaveBeenCalled();
    expect(mutationConfirmationTracker.pendingCount).toBe(0);
  });
});

describe('MutationConfirmationTracker - Edge Cases', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    capturedHandlers.clear();
    resetTrackerState();
    initializeMutationConfirmationTracker();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('should handle tracking same correlationId twice (overwrite)', () => {
    mockIsConnected.mockReturnValue(true);
    mockBudgetId.mockReturnValue('budget-123');

    mutationConfirmationTracker.trackMutation('corr-1', 2000, true);
    mutationConfirmationTracker.armTimeout('corr-1');
    mutationConfirmationTracker.trackMutation('corr-1', 3000, true);
    mutationConfirmationTracker.armTimeout('corr-1'); // Same ID, different timeout

    // Should only have 1 pending (overwritten)
    expect(mutationConfirmationTracker.pendingCount).toBe(1);
  });

  it('should clear old timeout when tracking same correlationId again', () => {
    mockIsConnected.mockReturnValue(true);
    mockBudgetId.mockReturnValue('budget-123');

    const clearTimeoutSpy = vi.spyOn(globalThis, 'clearTimeout');

    // Track first mutation with 2s timeout
    mutationConfirmationTracker.trackMutation('corr-dup', 2000, true);
    mutationConfirmationTracker.armTimeout('corr-dup');

    // Track same correlationId again — should clear old timeout
    mutationConfirmationTracker.trackMutation('corr-dup', 5000, true);
    mutationConfirmationTracker.armTimeout('corr-dup');

    // clearTimeout should have been called (for the old timeout)
    expect(clearTimeoutSpy).toHaveBeenCalled();

    // Only the new timeout (5s) should fire
    vi.advanceTimersByTime(2100);
    // At 2.1s, the old timeout would have fired — but it was cleared
    expect(mutationConfirmationTracker.pendingCount).toBe(1);

    // Advance to 5.1s — new timeout fires
    vi.advanceTimersByTime(3000);
    expect(mutationConfirmationTracker.pendingCount).toBe(0);

    clearTimeoutSpy.mockRestore();
  });

  it('should not break if SSE event arrives after cancel', () => {
    mockIsConnected.mockReturnValue(true);
    mockBudgetId.mockReturnValue('budget-123');

    mutationConfirmationTracker.trackMutation('corr-1', 2000, true);
    mutationConfirmationTracker.armTimeout('corr-1');
    mutationConfirmationTracker.cancelTracking('corr-1');

    // SSE event arrives after cancellation
    const itemHandler = getHandler('item');
    if (itemHandler) {
      itemHandler({ correlationId: 'corr-1', operation: 'created', data: {} });
    }

    // Should not throw, count should still be 0
    expect(mutationConfirmationTracker.pendingCount).toBe(0);
  });

  it('should reconnect and then call connect after small delay', () => {
    mockIsConnected.mockReturnValue(true);
    mockBudgetId.mockReturnValue('budget-123');

    mutationConfirmationTracker.trackMutation('corr-1', 100, true);
    mutationConfirmationTracker.armTimeout('corr-1');
    vi.advanceTimersByTime(150);

    expect(mockDisconnect).toHaveBeenCalledWith('error');

    // Advance past the 100ms reconnection delay
    vi.advanceTimersByTime(150);

    expect(mockConnect).toHaveBeenCalled();
  });
});
