/**
 * MutationConfirmationTracker — thin wrapper around the library class.
 *
 * Injects app-specific callbacks (SSE connection state, budget scope,
 * reconnection). SSE event wiring is done by initializeMutationConfirmationTracker().
 */

import { MutationConfirmationTracker, type SSEEvent } from '@eb-app/sse-client';
import { dataSyncSSE } from '../DataSyncSSEService';
import { EntityStateStore } from '../api/EntityStateStore';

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

  // Wire SSE events to confirmation matching. These are the budget-scoped
  // entity events whose echo confirms a mutation's `awaitSSEConfirmation` (the
  // fast half-dead-stream detector, D15 / shopping-list-recipes plan 11.1). The
  // shopping-list / list-item / recipe / product-mapping types MUST be here:
  // their hooks all mutate with `awaitSSEConfirmation: true`, so leaving them
  // off meant every such mutation's confirmation timed out at 2s and tore down
  // a healthy SSE stream to reconnect (a spurious reconnect on every list /
  // recipe edit). Mirrors how the backend already emits these correlated events.
  const budgetEntityTypes = [
    'budget',
    'account',
    'category',
    'item',
    'item-event',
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
