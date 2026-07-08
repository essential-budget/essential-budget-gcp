import { describe, expect, it, vi } from 'vitest';
import {
  createErrorLane,
  createIdleLane,
  createLoadingLane,
  createReadyLane,
  isCurrentGeneration,
  markLaneStale,
  startLaneRefresh,
} from './StartupLoadState';

describe('StartupLoadState', () => {
  it('creates deterministic lane states for startup hydration', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-07-08T12:00:00Z'));

    expect(createIdleLane<string>(3)).toMatchObject({
      status: 'idle',
      generation: 3,
      updatedAt: Date.parse('2026-07-08T12:00:00Z'),
    });

    expect(createLoadingLane<string>(4)).toMatchObject({
      status: 'loading',
      generation: 4,
    });

    expect(createReadyLane(4, 'ready')).toMatchObject({
      status: 'ready',
      generation: 4,
      data: 'ready',
    });

    const errorLane = createErrorLane<string>(4, 'failed');
    expect(errorLane.status).toBe('error');
    expect(errorLane.error?.message).toBe('failed');

    vi.useRealTimers();
  });

  it('marks stale work by generation instead of trusting arrival order', () => {
    const lane = createLoadingLane<string>(1);
    const stale = markLaneStale(lane, 2);

    expect(stale.status).toBe('stale');
    expect(stale.generation).toBe(2);
    expect(isCurrentGeneration(2, 1)).toBe(false);
    expect(isCurrentGeneration(2, 2)).toBe(true);
  });

  it('preserves ready data as stale during a lane refresh', () => {
    const lane = createReadyLane(1, ['budget-1']);
    const refreshing = startLaneRefresh(lane, 2);

    expect(refreshing).toMatchObject({
      status: 'stale',
      generation: 2,
      data: ['budget-1'],
    });
  });

  it('starts empty lanes as loading during a lane refresh', () => {
    expect(startLaneRefresh(createIdleLane<string>(1), 2)).toMatchObject({
      status: 'loading',
      generation: 2,
    });

    expect(
      startLaneRefresh(createErrorLane<string>(1, 'failed'), 2),
    ).toMatchObject({
      status: 'loading',
      generation: 2,
    });
  });
});
