export type StartupLaneStatus =
  | 'idle'
  | 'loading'
  | 'ready'
  | 'error'
  | 'stale';

export interface StartupLaneState<T> {
  status: StartupLaneStatus;
  generation: number;
  updatedAt: number;
  data?: T;
  error?: Error;
}

function now(): number {
  return Date.now();
}

export function createIdleLane<T>(generation = 0): StartupLaneState<T> {
  return {
    status: 'idle',
    generation,
    updatedAt: now(),
  };
}

export function createLoadingLane<T>(generation: number): StartupLaneState<T> {
  return {
    status: 'loading',
    generation,
    updatedAt: now(),
  };
}

export function createReadyLane<T>(
  generation: number,
  data: T,
): StartupLaneState<T> {
  return {
    status: 'ready',
    generation,
    updatedAt: now(),
    data,
  };
}

export function createErrorLane<T>(
  generation: number,
  error: unknown,
): StartupLaneState<T> {
  return {
    status: 'error',
    generation,
    updatedAt: now(),
    error: error instanceof Error ? error : new Error(String(error)),
  };
}

export function markLaneStale<T>(
  lane: StartupLaneState<T>,
  generation: number,
): StartupLaneState<T> {
  return {
    ...lane,
    status: 'stale',
    generation,
    updatedAt: now(),
  };
}

export function startLaneRefresh<T>(
  lane: StartupLaneState<T>,
  generation: number,
): StartupLaneState<T> {
  if (lane.status === 'ready' || lane.status === 'stale') {
    return markLaneStale(lane, generation);
  }

  return createLoadingLane(generation);
}

export function isCurrentGeneration(
  activeGeneration: number,
  candidateGeneration: number,
): boolean {
  return activeGeneration === candidateGeneration;
}
