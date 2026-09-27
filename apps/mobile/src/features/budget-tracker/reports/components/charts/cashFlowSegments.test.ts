import { describe, it, expect } from 'vitest';
import {
  FlowEvent,
  FlowEventStatus,
} from '@my-eb-app/shared/types/budget-tracker';
import {
  buildAggregateStack,
  buildEventStack,
  isEventSegment,
  segmentEventId,
} from './cashFlowSegments';

function event(id: string, itemId: string, pos: number, extra = {}) {
  return {
    id,
    pos,
    sts: FlowEventStatus.Scheduled,
    item: { id: itemId },
    ...extra,
  } as unknown as FlowEvent;
}

describe('buildEventStack', () => {
  it('stacks each event bottom to top by its weight of the scaled total', () => {
    const stack = buildEventStack(
      [event('e1', 'i1', 1), event('e2', 'i2', 3)],
      [300, 1200],
      [0.25, 0.75],
      40,
    );

    expect(stack).toEqual([
      expect.objectContaining({
        kind: 'event',
        eventId: 'e1',
        stableKey: 'i1_1',
        amount: 300,
        yStart: 0,
        yEnd: 10,
      }),
      expect.objectContaining({
        kind: 'event',
        eventId: 'e2',
        stableKey: 'i2_3',
        amount: 1200,
        yStart: 10,
        yEnd: 40,
      }),
    ]);
    expect(stack[1].event.id).toBe('e2');
  });

  it('marks resolved and deleted events for their patterns', () => {
    const [resolved, deleted, plain] = buildEventStack(
      [
        event('r', 'i', 0, {
          fromHistory: true,
          sts: FlowEventStatus.Resolved,
        }),
        event('d', 'i', 1, { fromHistory: true, sts: FlowEventStatus.Deleted }),
        { id: 'p', sts: FlowEventStatus.Scheduled } as unknown as FlowEvent,
      ],
      [1, 1, 1],
      [0.3, 0.3, 0.4],
      10,
    );

    expect([resolved.fromHistory, resolved.isDeleted]).toEqual([true, false]);
    expect([deleted.fromHistory, deleted.isDeleted]).toEqual([true, true]);
    // An event with no item or position still gets a stable key.
    expect([plain.fromHistory, plain.stableKey]).toEqual([false, '_0']);
  });
});

describe('buildAggregateStack', () => {
  it('builds one block with the bar total and event count, and no event', () => {
    const [block] = buildAggregateStack('expense', 4, 1000, 31.6, 2);

    expect(block).toEqual({
      kind: 'aggregate',
      barType: 'expense',
      stableKey: 'expense-total-4',
      amount: 1000,
      yStart: 0,
      yEnd: 31.6,
      eventCount: 2,
    });
    expect(block).not.toHaveProperty('event');
    expect(block).not.toHaveProperty('eventId');
  });

  it('keys income and expense blocks apart', () => {
    expect(buildAggregateStack('income', 4, 1, 1, 1)[0].stableKey).toBe(
      'income-total-4',
    );
  });

  it('draws nothing for an empty bar', () => {
    expect(buildAggregateStack('income', 0, 0, 0, 0)).toEqual([]);
  });
});

describe('segmentEventId and isEventSegment', () => {
  const [eventSegment] = buildEventStack([event('e1', 'i1', 0)], [5], [1], 5);
  const [aggregate] = buildAggregateStack('income', 0, 5, 5, 3);

  it('gives an event segment its event id and an aggregate none', () => {
    expect(segmentEventId(eventSegment)).toBe('e1');
    expect(segmentEventId(aggregate)).toBeNull();
  });

  it('tells event segments from aggregates', () => {
    expect(isEventSegment(eventSegment)).toBe(true);
    expect(isEventSegment(aggregate)).toBe(false);
  });
});
