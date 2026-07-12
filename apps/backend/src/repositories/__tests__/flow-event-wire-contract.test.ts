/**
 * Wire-contract locks for the Flow SSE event helpers (types/events.ts):
 * event-type strings ('flow' / 'flow-event' since slice 5.2), factory
 * emissions, guard narrowing, and the composite entity-key map. The
 * FlowEventChange envelope's `flowId` field and the payload's stable `itemId`
 * wire key are pinned here too.
 */

import { describe, it, expect } from 'bun:test';
import {
  FlowEventChangeRepository,
  createFlowEventChangeRepository,
} from '../flow-event-change.repository';
import {
  FLOW_EVENT_CHANGE_SSE_TYPE,
  createFlowEventChangeEvent,
  createRepositoryFlowEventChangeEvent,
  isFlowEventChangeEvent,
  createFlowChangeEvent,
  createFlowEvent,
  isFlowChangeEvent,
  createCompositeEvent,
} from '../../types/events';
import type { FlowEventChange } from '@my-eb-app/shared/types/budget-tracker';

const BUDGET = '22222222-2222-4222-8222-222222222222';
const ITEM = '33333333-3333-4333-8333-333333333333';
const CHANGE = '44444444-4444-4444-8444-444444444444';

const data = {
  id: CHANGE,
  budgetId: BUDGET,
  itemId: ITEM,
  schId: '55555555-5555-4555-8555-555555555555',
  pos: 2,
  upd: '2026-07-01T12:00:00.000Z',
} as FlowEventChange;

describe('flow event change repository factory', () => {
  it('constructs the repository class', () => {
    expect(createFlowEventChangeRepository()).toBeInstanceOf(
      FlowEventChangeRepository,
    );
  });
});

describe('flow event change SSE helpers emit the flow-event wire contract', () => {
  it('pins the wire event-type string', () => {
    expect(FLOW_EVENT_CHANGE_SSE_TYPE).toBe('flow-event');
  });

  it('createFlowEventChangeEvent emits eventType flow-event with itemId', () => {
    const ev = createFlowEventChangeEvent(
      'updated',
      CHANGE,
      BUDGET,
      ITEM,
      data,
      'fb-uid',
      ['fb-other'],
      'cid-1',
    );

    expect(ev.eventType).toBe('flow-event');
    expect(ev.operation).toBe('updated');
    expect(ev.entityId).toBe(CHANGE);
    expect(ev.budgetId).toBe(BUDGET);
    expect(ev.flowId).toBe(ITEM);
    expect(ev.data).toBe(data);
    expect(ev.userId).toBe('fb-uid');
    expect(ev.sharedUserIds).toEqual(['fb-other']);
    expect(ev.correlationId).toBe('cid-1');
  });

  it('createRepositoryFlowEventChangeEvent emits without a userId', () => {
    const ev = createRepositoryFlowEventChangeEvent(
      'deleted',
      CHANGE,
      BUDGET,
      ITEM,
      data,
      'cid-2',
    );

    expect(ev.eventType).toBe('flow-event');
    expect(ev.operation).toBe('deleted');
    expect(ev.userId).toBeUndefined();
    expect(ev.correlationId).toBe('cid-2');
  });

  it('the guard narrows on the wire string and rejects others', () => {
    const ev = createFlowEventChangeEvent(
      'updated',
      CHANGE,
      BUDGET,
      ITEM,
      data,
    );
    expect(isFlowEventChangeEvent(ev)).toBeTrue();

    const flowEv = createFlowChangeEvent(
      'updated',
      ITEM,
      BUDGET,
      {} as never,
      'fb-uid',
    );
    expect(isFlowEventChangeEvent(flowEv)).toBeFalse();
  });
});

describe('parent Flow SSE wire contract (slice 5.2 rename)', () => {
  it('createFlowChangeEvent/createFlowEvent emit eventType flow and the guard narrows on it', () => {
    const ev = createFlowChangeEvent(
      'updated',
      ITEM,
      BUDGET,
      {} as never,
      'fb-uid',
    );
    expect(ev.eventType).toBe('flow');
    expect(isFlowChangeEvent(ev)).toBeTrue();

    const created = createFlowEvent(
      'create',
      'fb-uid',
      BUDGET,
      ITEM,
      {} as never,
      'cid-9',
    );
    expect(created.eventType).toBe('flow');
    expect(created.operation).toBe('created');
    expect(created.entityId).toBe(ITEM);
    expect(created.correlationId).toBe('cid-9');

    const changeEv = createFlowEventChangeEvent(
      'updated',
      CHANGE,
      BUDGET,
      ITEM,
      data,
    );
    expect(isFlowChangeEvent(changeEv)).toBeFalse();
  });

  it('createCompositeEvent maps flow/flow-event entity arrays onto flows/flowEvents keys (unknown types default to flows)', () => {
    const composite = createCompositeEvent(
      'deleted',
      [
        { entityType: 'flow', entityId: ITEM },
        { entityType: 'flow-event', entityId: CHANGE },
        { entityType: 'history', entityId: 'h-1' },
        { entityType: 'mystery', entityId: 'x-1' },
      ],
      BUDGET,
      'fb-uid',
      'cid-10',
    );

    expect(composite.eventType).toBe('composite');
    expect(composite.affectedEntities.flows).toEqual([ITEM, 'x-1']);
    expect(composite.affectedEntities.flowEvents).toEqual([CHANGE]);
    expect(composite.affectedEntities.history).toEqual(['h-1']);
  });

  it('coerces the internal flowResolved/flowDeleted labels: wire operation stays valid, only context.action reflects them', () => {
    const resolved = createCompositeEvent('flowResolved', [], BUDGET, 'fb-uid');
    expect(resolved.operation).toBe('updated');
    expect(resolved.context.action).toBe('resolve-event');

    const deleted = createCompositeEvent('flowDeleted', [], BUDGET, 'fb-uid');
    expect(deleted.operation).toBe('updated');
    expect(deleted.context.action).toBe('delete-event');

    const undone = createCompositeEvent('historyUndone', [], BUDGET, 'fb-uid');
    expect(undone.operation).toBe('updated');
    expect(undone.context.action).toBe('batch-resolve');
  });
});
