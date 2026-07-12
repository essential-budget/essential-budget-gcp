/**
 * Locks the mobile SSE vocabulary after the Item -> Flow rename: the
 * Flow-named guards narrow on the renamed wire strings ('flow' /
 * 'flow-event', slice 5.2, in lockstep with the backend), and the retired
 * wire strings match nothing. (The deprecated Item-named aliases were
 * deleted in slice 7.1.)
 */

import { describe, it, expect } from 'vitest';
import {
  FLOW_EVENT_CHANGE_SSE_TYPE,
  isFlowEventChangeEvent,
  isFlowChangeEvent,
  type DataChangeEvent,
} from './EventTypes';

const changeEvent: DataChangeEvent = {
  eventType: 'flow-event',
  operation: 'updated',
  entityId: 'change-1',
  timestamp: '2026-07-10T12:00:00.000Z',
};

const flowEvent: DataChangeEvent = {
  eventType: 'flow',
  operation: 'updated',
  entityId: 'flow-1',
  timestamp: '2026-07-10T12:00:00.000Z',
};

describe('Flow event change SSE vocabulary (slice 5.2 wire rename)', () => {
  it('pins the wire string', () => {
    expect(FLOW_EVENT_CHANGE_SSE_TYPE).toBe('flow-event');
  });

  it('isFlowEventChangeEvent narrows on flow-event and rejects others', () => {
    expect(isFlowEventChangeEvent(changeEvent)).toBe(true);
    expect(isFlowEventChangeEvent(flowEvent)).toBe(false);
  });

  it('the flow guard narrows on flow', () => {
    expect(isFlowChangeEvent(flowEvent)).toBe(true);
    expect(isFlowChangeEvent(changeEvent)).toBe(false);
  });

  it('the retired wire strings no longer match any guard', () => {
    const legacyChange = {
      eventType: 'item-event',
      operation: 'updated',
      entityId: 'change-1',
      timestamp: '2026-07-10T12:00:00.000Z',
    } as unknown as DataChangeEvent;
    const legacyItem = {
      eventType: 'item',
      operation: 'updated',
      entityId: 'item-1',
      timestamp: '2026-07-10T12:00:00.000Z',
    } as unknown as DataChangeEvent;

    expect(isFlowEventChangeEvent(legacyChange)).toBe(false);
    expect(isFlowChangeEvent(legacyItem)).toBe(false);
  });
});
