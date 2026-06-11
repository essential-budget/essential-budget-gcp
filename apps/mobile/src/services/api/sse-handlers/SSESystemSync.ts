/**
 * SSESystemSync - System-level SSE event handlers.
 *
 * Pure functions. No entity knowledge. Receives EntityStateStore
 * as parameter for state mutations.
 */

import type { IconGenerationProgressEvent } from '../../DataSyncSSEService';
import { eventAckService } from '../../EventAckService';
import { refetchRateLimiter } from '../../sse/RefetchRateLimiter';
import type { EntityStateStore } from '../EntityStateStore';

/**
 * Acknowledge an SSE event by queueing its eventId.
 * Shared by system and entity handlers.
 */
export function acknowledgeEvent(event: unknown): void {
  const eventId = (event as { metadata?: { eventId?: string } })?.metadata
    ?.eventId;
  if (eventId) {
    eventAckService.queueAck(eventId);
  }
}

export function handleReconnection(store: EntityStateStore): void {
  store.emitSSEReconnected();

  const currentBudget = store.currentSelectedBudget;
  if (!currentBudget) {
    return;
  }

  store.emitBudgetRefreshRequired();
}

export function handleHeartbeat(store: EntityStateStore): void {
  const now = Date.now();
  const timeSinceLastHeartbeat =
    store.lastHeartbeatTime > 0
      ? Math.round((now - store.lastHeartbeatTime) / 1000)
      : 0;

  // Per-heartbeat logging only in dev (C-L2): one console serialization
  // every 30s per tab in production bought nothing.
  if (import.meta.env.DEV) {
    console.info(
      `[SSE] Heartbeat received${timeSinceLastHeartbeat > 0 ? ` (${timeSinceLastHeartbeat}s since last)` : ''}`,
    );
  }

  store.lastHeartbeatTime = now;
}

export function handleHeartbeatStale(store: EntityStateStore): void {
  console.warn('[ApiState] Heartbeat stale, triggering background refresh');

  // Reset timestamps so the next reconnection knows data may be stale.
  // Do NOT clear entity data (accounts, categories, items, changes) here —
  // that causes the "no data" bug on Android PWA resume where frozen timers
  // fire staleness detection before visibilitychange restores the UI.
  // Budget switching still clears data safely via BudgetApiService.selectBudget().
  store.lastEventTimestamp = 0;
  store.lastHeartbeatTime = 0;
}

export function handlePendingEventsFailed(store: EntityStateStore): void {
  console.warn('[ApiState] Server failed to retrieve pending events');

  if (refetchRateLimiter.canRefetch()) {
    console.warn(
      '[ApiState] Triggering rate-limited refetch after pending events failure',
    );
    store.refetchCurrentBudget();
    refetchRateLimiter.markRefetched();
  } else {
    console.warn('[ApiState] Refetch rate-limited, skipping');
  }
}

/**
 * Account disabled (banned) server-side: the backend force-closes our SSE
 * streams right after sending this event, and every subsequent API request
 * returns 403 ACCOUNT_DISABLED. Sign out immediately so the user lands on
 * the login screen instead of a dead session.
 */
export function handleUserDisabled(): void {
  console.warn('[ApiState] Account disabled by server; signing out');
  // Lazy import: a static AuthService import would pull Firebase into the
  // sse-handlers module graph (boot path) for an event that fires at most
  // once per banned account.
  void import('@/core/features/user-account/services/AuthService')
    .then(({ AuthService }) => AuthService.logout())
    .catch((error) => {
      console.error('[ApiState] Sign-out after user:disabled failed:', error);
    });
}

export function handleAiQuotaUpdate(
  store: EntityStateStore,
  event: {
    data: {
      percentUsed: number;
      usedCents: number;
      limitCents: number;
      remainingCents: number;
    };
    metadata?: { eventId?: string };
  },
): void {
  store.emitAiQuotaRefresh();
  acknowledgeEvent(event);
}

export function handleIconGenerationProgress(
  store: EntityStateStore,
  event: IconGenerationProgressEvent & { metadata?: { eventId?: string } },
): void {
  store.emitIconGenerationProgress(event);
  acknowledgeEvent(event);
}
