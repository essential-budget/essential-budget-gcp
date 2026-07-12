/**
 * Wiring test for initializeSSESync: the 'flow-event' wire subscription
 * (FLOW_EVENT_CHANGE_SSE_TYPE, renamed in slice 5.2) must dispatch into
 * handleFlowEventChangeUpdate, and the full subscription set must carry every
 * current wire string (and none of the retired 'item'/'item-event' ones). A
 * missed subscription silently drops events, so this is asserted, not
 * assumed.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

const { subscribeMock, fakeStore } = vi.hoisted(() => ({
  subscribeMock: vi.fn(
    (_pattern: string, _handler: (e: unknown) => void) => () => {},
  ),
  fakeStore: { budgetId: 'budget-1' },
}));

vi.mock('../../DataSyncSSEService', () => ({
  dataSyncSSE: { subscribe: subscribeMock },
}));
vi.mock('../EntityStateStore', () => ({
  EntityStateStore: { getInstance: () => fakeStore },
}));
vi.mock('./SSESystemSync', () => ({
  handleReconnection: vi.fn(),
  handleHeartbeat: vi.fn(),
  handleHeartbeatStale: vi.fn(),
  handlePendingEventsFailed: vi.fn(),
  handleAiQuotaUpdate: vi.fn(),
  handleIconGenerationProgress: vi.fn(),
  handleUserDisabled: vi.fn(),
}));
vi.mock('./SSEEntitySync', () => ({
  handleBudgetUpdate: vi.fn(),
  handleAccountUpdate: vi.fn(),
  handleCategoryUpdate: vi.fn(),
  handleFlowUpdate: vi.fn(),
  handleFlowEventChangeUpdate: vi.fn(),
  handleHistoryUpdate: vi.fn(),
}));
vi.mock('./SSEBatchSync', () => ({
  handleBulkUpdate: vi.fn(),
  handleCompositeUpdate: vi.fn(),
}));
vi.mock('../../sse/MutationConfirmationTracker', () => ({
  initializeMutationConfirmationTracker: vi.fn(),
}));

import { initializeSSESync, _resetForTesting } from './index';
import { handleFlowEventChangeUpdate, handleFlowUpdate } from './SSEEntitySync';
import { initializeMutationConfirmationTracker } from '../../sse/MutationConfirmationTracker';

beforeEach(() => {
  _resetForTesting();
  subscribeMock.mockClear();
  vi.mocked(handleFlowEventChangeUpdate).mockClear();
  vi.mocked(initializeMutationConfirmationTracker).mockClear();
});

function handlerFor(pattern: string): (e: unknown) => void {
  const call = subscribeMock.mock.calls.find((c) => c[0] === pattern);
  expect(call, `no subscription for '${pattern}'`).toBeDefined();
  return call![1];
}

describe('initializeSSESync wiring', () => {
  it("dispatches 'flow-event' (wire string) to handleFlowEventChangeUpdate", () => {
    initializeSSESync();

    const event = {
      eventType: 'flow-event',
      operation: 'updated',
      budgetId: 'budget-1',
    };
    handlerFor('flow-event')(event);

    expect(handleFlowEventChangeUpdate).toHaveBeenCalledWith(fakeStore, event);
    expect(handleFlowUpdate).not.toHaveBeenCalled();
  });

  it('keeps the full subscription set and initializes confirmation tracking once', () => {
    initializeSSESync();
    initializeSSESync(); // idempotent

    const patterns = subscribeMock.mock.calls.map((c) => c[0]);
    // The retired wire strings must be GONE: a stale 'item'/'item-event'
    // subscription would silently listen on events the backend never sends.
    expect(patterns).not.toContain('item');
    expect(patterns).not.toContain('item-event');
    for (const expected of [
      'budget',
      'account',
      'category',
      'flow',
      'flow-event',
      'history',
      'bulk',
      'composite',
    ]) {
      expect(patterns).toContain(expected);
    }
    expect(initializeMutationConfirmationTracker).toHaveBeenCalledTimes(1);
  });
});
