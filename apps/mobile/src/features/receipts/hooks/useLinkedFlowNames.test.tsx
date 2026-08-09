/**
 * useLinkedFlowNames: schedule id -> flow name, so a linked receipt can say
 * what it is linked TO.
 *
 * The receipt payload carries only `(schId, pos)`, and the budget's flows are
 * already hydrated app-wide, so this must read the shared store and add NO
 * request. A miss has to stay quiet (flows may not have hydrated, and a receipt
 * can outlive its flow), which is what lets the badge fall back to "Linked".
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, act } from '@testing-library/react';

// A plain fake observable: vi.hoisted runs BEFORE imports, so it cannot
// construct an rxjs BehaviorSubject. The hook only needs subscribe/unsubscribe.
const { flows$, emitFlows, storeState, subscriberCount } = vi.hoisted(() => {
  const subscribers: Array<(value: unknown) => void> = [];
  return {
    storeState: { current: null as unknown },
    flows$: {
      subscribe: (fn: (value: unknown) => void) => {
        subscribers.push(fn);
        return {
          unsubscribe: () => {
            const i = subscribers.indexOf(fn);
            if (i >= 0) subscribers.splice(i, 1);
          },
        };
      },
    },
    emitFlows: (value: unknown) => {
      for (const fn of [...subscribers]) fn(value);
    },
    subscriberCount: () => subscribers.length,
  };
});

vi.mock('@/services/api/EntityStateStore', () => ({
  EntityStateStore: {
    getInstance: () => ({
      get currentFlows() {
        return storeState.current;
      },
      flows$,
    }),
  },
}));

import { useLinkedFlowNames } from './useLinkedFlowNames';

const Probe: React.FC<{ scheduleId: string }> = ({ scheduleId }) => {
  const names = useLinkedFlowNames();
  return <span data-testid="name">{names.get(scheduleId) ?? '(none)'}</span>;
};

const flow = (id: string, nm: string, scheduleIds: string[]) => ({
  id,
  nm,
  sch: scheduleIds.map((sid) => ({ id: sid })),
});

beforeEach(() => {
  storeState.current = null;
});

describe('useLinkedFlowNames', () => {
  it('names the flow that owns the schedule', () => {
    storeState.current = [
      flow('f-1', 'Groceries', ['s-1', 's-2']),
      flow('f-2', 'Fuel', ['s-3']),
    ];
    render(<Probe scheduleId="s-2" />);
    expect(screen.getByTestId('name').textContent).toBe('Groceries');
  });

  it('resolves a different schedule to its own flow', () => {
    storeState.current = [
      flow('f-1', 'Groceries', ['s-1']),
      flow('f-2', 'Fuel', ['s-3']),
    ];
    render(<Probe scheduleId="s-3" />);
    expect(screen.getByTestId('name').textContent).toBe('Fuel');
  });

  it('misses quietly when the schedule belongs to no loaded flow', () => {
    storeState.current = [flow('f-1', 'Groceries', ['s-1'])];
    render(<Probe scheduleId="s-99" />);
    expect(screen.getByTestId('name').textContent).toBe('(none)');
  });

  it('survives an unhydrated store (null flows), then fills in on emit', () => {
    storeState.current = null;
    render(<Probe scheduleId="s-1" />);
    expect(screen.getByTestId('name').textContent).toBe('(none)');

    act(() => {
      emitFlows([flow('f-1', 'Groceries', ['s-1'])]);
    });
    expect(screen.getByTestId('name').textContent).toBe('Groceries');
  });

  it('unsubscribes on unmount (no leak per mounted surface)', () => {
    storeState.current = [];
    const { unmount } = render(<Probe scheduleId="s-1" />);
    expect(subscriberCount()).toBe(1);
    unmount();
    expect(subscriberCount()).toBe(0);
  });

  it('tolerates a flow with no schedules', () => {
    storeState.current = [
      { id: 'f-1', nm: 'Groceries' },
      flow('f-2', 'Fuel', ['s-3']),
    ];
    render(<Probe scheduleId="s-3" />);
    expect(screen.getByTestId('name').textContent).toBe('Fuel');
  });
});
