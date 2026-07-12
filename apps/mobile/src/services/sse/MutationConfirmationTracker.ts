/**
 * MutationConfirmationTracker — thin wrapper around the library class.
 *
 * Injects app-specific callbacks (SSE connection state, budget scope,
 * reconnection). SSE event wiring is done by initializeMutationConfirmationTracker().
 */

import { MutationConfirmationTracker, type SSEEvent } from '@eb-app/sse-client';
import { dataSyncSSE } from '../DataSyncSSEService';
import { EntityStateStore } from '../api/EntityStateStore';
import { FLOW_EVENT_CHANGE_SSE_TYPE } from './EventTypes';

export { MutationConfirmationTracker };

export const mutationConfirmationTracker = new MutationConfirmationTracker();

/**
 * Initialize tracker with app-specific callbacks and wire SSE events.
 * Called from initializeSSESync() after SSE wiring is ready.
 */
export function initializeMutationConfirmationTracker(): void {
  const store = EntityStateStore.getInstance();

  mutationConfirmationTracker.init({
    isConnected: () => dataSyncSSE.isConnected(),
    hasActiveScope: () => !!store.budgetId,
    reconnect: () => {
      dataSyncSSE.disconnect('error');
      setTimeout(() => dataSyncSSE.connect(), 100);
    },
  });

  // Wire SSE events to confirmation matching: a mutation's echo clears its
  // pending confirmation entry so the entry does not sit until its timeout.
  // A missed echo no longer forces a reconnect - that false-positive teardown
  // (a spurious reconnect on every slow / un-subscribed echo) was removed; see
  // MutationConfirmationTracker.handleTimeout. Half-dead-stream detection is
  // owned by HeartbeatMonitor. These subscriptions are now confirmation
  // bookkeeping only, a candidate for removal in a follow-up.
  // Wire strings, not code names: 'flow' (budget parent) and
  // FLOW_EVENT_CHANGE_SSE_TYPE ('flow-event', the Flow Event Change echo) are
  // SSE contracts renamed in slice 5.2; the protected shopping/recipe entries
  // are NOT the budget parent. A missed entry here makes mutation
  // confirmations silently stop matching, so edit surgically.
  const budgetEntityTypes = [
    'budget',
    'account',
    'category',
    'flow',
    FLOW_EVENT_CHANGE_SSE_TYPE,
    'history',
    'bulk',
    'composite',
    'shopping-list',
    'shopping-list-item',
    'recipe',
    'product-mapping',
  ];
  for (const type of budgetEntityTypes) {
    dataSyncSSE.subscribe(type, (event) =>
      mutationConfirmationTracker.handleEvent(event as SSEEvent),
    );
  }
  for (const op of ['created', 'updated', 'deleted']) {
    dataSyncSSE.subscribe(`theme.${op}`, (event) =>
      mutationConfirmationTracker.handleEvent(event),
    );
    dataSyncSSE.subscribe(`icon-set.${op}`, (event) =>
      mutationConfirmationTracker.handleEvent(event),
    );
  }
  dataSyncSSE.subscribe('system.connected', () =>
    mutationConfirmationTracker.handleReconnection(),
  );
}
