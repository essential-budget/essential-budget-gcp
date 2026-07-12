import { describe, it, expect } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { BehaviorSubject, Subject } from 'rxjs';
import type { Flow } from '@my-eb-app/shared/types/budget-tracker';
import type { IBudgetTrackerService } from '@/features/budget-tracker/services/IBudgetTrackerService';
import { useFullFlows } from './useFullFlows';

const makeItem = (id: string): Flow => ({ id, nm: id }) as unknown as Flow;

const makeService = (flows$: unknown): IBudgetTrackerService =>
  ({ flows$ }) as unknown as IBudgetTrackerService;

describe('useFullFlows', () => {
  it('returns the latest snapshot emitted by flows$ and tracks updates', () => {
    const items$ = new BehaviorSubject<Flow[]>([makeItem('a')]);
    // Stable service reference, as real callers pass (a singleton from context).
    const service = makeService(items$);
    const { result } = renderHook(() => useFullFlows(service));

    // BehaviorSubject replays its current value on subscribe.
    expect(result.current).toEqual([makeItem('a')]);

    act(() => items$.next([makeItem('a'), makeItem('b')]));
    expect(result.current).toEqual([makeItem('a'), makeItem('b')]);
  });

  it('coerces a null emission to an empty array', () => {
    const items$ = new BehaviorSubject<Flow[] | null>([makeItem('a')]);
    const service = makeService(items$);
    const { result } = renderHook(() => useFullFlows(service));

    expect(result.current).toEqual([makeItem('a')]);

    act(() => items$.next(null));
    expect(result.current).toEqual([]);
  });

  it('unsubscribes from items$ on unmount', () => {
    const items$ = new Subject<Flow[]>();
    const service = makeService(items$);
    const { unmount } = renderHook(() => useFullFlows(service));

    expect(items$.observed).toBe(true);
    unmount();
    expect(items$.observed).toBe(false);
  });

  it('re-subscribes (and tears down the old subscription) when the service changes', () => {
    const first$ = new BehaviorSubject<Flow[]>([makeItem('a')]);
    const second$ = new BehaviorSubject<Flow[]>([makeItem('z')]);
    const { result, rerender } = renderHook(({ svc }) => useFullFlows(svc), {
      initialProps: { svc: makeService(first$) },
    });

    expect(result.current).toEqual([makeItem('a')]);

    rerender({ svc: makeService(second$) });
    expect(result.current).toEqual([makeItem('z')]);
    expect(first$.observed).toBe(false);
    expect(second$.observed).toBe(true);
  });
});
