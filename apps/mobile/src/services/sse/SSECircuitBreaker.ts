import { dataSyncSSE } from '../DataSyncSSEService';
import { SSECircuitBreaker } from '@eb-app/sse-client';

export type { CircuitState } from '@eb-app/sse-client';
export { SSECircuitBreaker };

// Expose SSEClient's internal circuit breaker as the app singleton.
// This ensures useAppLifecycle.ts and SSEClient see the same circuit state.
export const sseCircuitBreaker = dataSyncSSE.getCircuitBreaker();
