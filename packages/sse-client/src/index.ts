// Types
export type {
  SSEEvent,
  SSEEventWithMetadata,
  AuthProvider,
  HttpClientConfig,
  RequestOptions,
  MutationOptions,
  PendingOptimistic,
  OptimisticConfirmHandler,
  SSEClientConfig,
  SSEEventHandler,
  SSETransportFn,
  MutationConfirmationConfig,
  FeedbackProvider,
  OfflineProvider,
  ApiCallOptions,
  UseApiRequestOptions,
  SanitizedError,
} from './types.js';

// Core
export { MutationPipeline } from './core/MutationPipeline.js';
export { MutationQueue } from './core/MutationQueue.js';
export { OptimisticUpdateTracker } from './core/OptimisticUpdateTracker.js';
export { OptimisticStateManager } from './core/OptimisticStateManager.js';
export { ApiErrorHandler } from './core/ApiErrorHandler.js';
export {
  VersionConflictError,
  isVersionConflictError,
} from './core/VersionConflictError.js';

// SSE
export { SSEClient } from './sse/SSEClient.js';
export type { ConnectionState } from './sse/SSEClient.js';
export { HeartbeatMonitor } from './sse/HeartbeatMonitor.js';
export type { HeartbeatMonitorCallbacks } from './sse/HeartbeatMonitor.js';
export { SSECircuitBreaker } from './sse/SSECircuitBreaker.js';
export type {
  CircuitState,
  CircuitBreakerConfig,
} from './sse/SSECircuitBreaker.js';
export { ConnectionReadyTracker } from './sse/ConnectionReadyTracker.js';
export { RefetchRateLimiter } from './sse/RefetchRateLimiter.js';
export { MutationConfirmationTracker } from './sse/MutationConfirmationTracker.js';
export type { MutationConfirmationCallbacks } from './sse/MutationConfirmationTracker.js';

// HTTP
export { HttpClient, SanitizedApiError } from './http/HttpClient.js';
export { generateCorrelationId } from './http/correlationId.js';
