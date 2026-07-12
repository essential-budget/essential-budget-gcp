/**
 * SSE Handler Wiring — connects dataSyncSSE events to handler functions.
 *
 * Call initializeSSESync() BEFORE dataSyncSSE.connect().
 * If SSE connects before handlers are subscribed, events are silently dropped.
 */

import { dataSyncSSE } from '../../DataSyncSSEService';
import { EntityStateStore } from '../EntityStateStore';
import {
  handleReconnection,
  handleHeartbeat,
  handleHeartbeatStale,
  handlePendingEventsFailed,
  handleAiQuotaUpdate,
  handleIconGenerationProgress,
  handleUserDisabled,
} from './SSESystemSync';
import {
  handleBudgetUpdate,
  handleAccountUpdate,
  handleCategoryUpdate,
  handleFlowUpdate,
  handleFlowEventChangeUpdate,
  handleHistoryUpdate,
} from './SSEEntitySync';
import { handleBulkUpdate, handleCompositeUpdate } from './SSEBatchSync';
import { initializeMutationConfirmationTracker } from '../../sse/MutationConfirmationTracker';
import { FLOW_EVENT_CHANGE_SSE_TYPE } from '../../sse/EventTypes';

let initialized = false;

/** @internal Reset initialization state for testing. */
export function _resetForTesting(): void {
  initialized = false;
}

/**
 * Wire SSE events to state handlers.
 * Called once during app initialization (from AppContext.tsx).
 * Must be called BEFORE dataSyncSSE.connect().
 */
export function initializeSSESync(): void {
  if (initialized) return;
  initialized = true;

  const store = EntityStateStore.getInstance();

  // System events
  dataSyncSSE.subscribe('system.connected', () => handleReconnection(store));
  dataSyncSSE.subscribe('system.heartbeat', () => handleHeartbeat(store));
  dataSyncSSE.subscribe('system.heartbeatStale', () =>
    handleHeartbeatStale(store),
  );
  dataSyncSSE.subscribe('system.pendingEventsFailed', () =>
    handlePendingEventsFailed(store),
  );
  // Ban enforcement: server publishes user:disabled then force-closes the
  // stream (Phase 2 of the performance/auth change); old clients without
  // this subscription ignore the event safely.
  dataSyncSSE.subscribe('user:disabled', () => handleUserDisabled());

  // Entity CRUD events
  dataSyncSSE.subscribe('budget', (e) => handleBudgetUpdate(store, e));
  dataSyncSSE.subscribe('account', (e) => handleAccountUpdate(store, e));
  dataSyncSSE.subscribe('category', (e) => handleCategoryUpdate(store, e));
  dataSyncSSE.subscribe('flow', (e) => handleFlowUpdate(store, e));
  // 'flow-event' is the wire string for Flow Event Change events
  // (FLOW_EVENT_CHANGE_SSE_TYPE); it must match the backend constant.
  dataSyncSSE.subscribe(FLOW_EVENT_CHANGE_SSE_TYPE, (e) =>
    handleFlowEventChangeUpdate(store, e),
  );
  dataSyncSSE.subscribe('history', (e) => handleHistoryUpdate(store, e));

  // Batch events
  dataSyncSSE.subscribe('bulk', (e) => handleBulkUpdate(store, e));
  dataSyncSSE.subscribe('composite', (e) => handleCompositeUpdate(store, e));

  // Misc events
  dataSyncSSE.subscribe('ai-quota', (e) => handleAiQuotaUpdate(store, e));
  dataSyncSSE.subscribe('icon-generation-progress', (e) =>
    handleIconGenerationProgress(store, e),
  );

  // Mutation confirmation tracking
  initializeMutationConfirmationTracker();
}
