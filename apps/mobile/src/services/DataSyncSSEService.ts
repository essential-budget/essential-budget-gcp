/**
 * DataSyncSSEService - Thin wrapper around the library's SSEClient.
 *
 * Injects Firebase auth, app config, and event acknowledgment.
 * All connection management, heartbeat monitoring, circuit breaking,
 * reconnection with backoff, and message routing are handled by SSEClient.
 */

import {
  SSEClient,
  type SSETransportFn,
  type SSECircuitBreaker,
} from '@eb-app/sse-client';
import { fetchEventSource } from '@microsoft/fetch-event-source';
import { auth } from '@/core/config/firebase-config';
import { getApiBaseUrl } from '@/config/api';
import { eventAckService } from './EventAckService';
import { fetchWithAuth } from '@/services/api/fetchWithAuth';

// Re-export event types so existing importers don't change paths
export type {
  EventType,
  OperationType,
  DataChangeEvent,
  BudgetChangeEvent,
  AccountChangeEvent,
  CategoryChangeEvent,
  ItemChangeEvent,
  ItemEventChangeEvent,
  HistoryChangeEvent,
  BulkChangeEvent,
  CompositeChangeEvent,
  SubscriptionChangeEvent,
  AiQuotaChangeEvent,
  IconGenerationProgressEvent,
  AppUpdateChangeEvent,
  CreditBalanceChangeEvent,
  ThemeChangeEvent,
  IconSetChangeEvent,
  IconGenerationStep,
  SystemEvent,
} from './sse/EventTypes';

export {
  isBudgetChangeEvent,
  isAccountChangeEvent,
  isCategoryChangeEvent,
  isItemChangeEvent,
  isItemEventChangeEvent,
  isHistoryChangeEvent,
  isBulkChangeEvent,
  isCompositeChangeEvent,
  isSubscriptionChangeEvent,
  isAiQuotaChangeEvent,
  isIconGenerationProgressEvent,
  isAppUpdateChangeEvent,
  isCreditBalanceChangeEvent,
} from './sse/EventTypes';

const transport: SSETransportFn = (url, opts) =>
  fetchEventSource(url, {
    ...opts,
    openWhenHidden: true,
    onopen: async (response) => {
      await opts.onopen(response);
    },
  });

export class DataSyncSSEService {
  private client: SSEClient;

  constructor(baseUrl?: string) {
    const base = baseUrl || getApiBaseUrl();
    this.client = new SSEClient({
      url: () => `${base}/api/sse/stream`,
      auth: {
        getToken: async () => {
          const user = auth.currentUser;
          return user ? user.getIdToken() : null;
        },
      },
      transport,
      headers: {
        'X-Timezone': Intl.DateTimeFormat().resolvedOptions().timeZone,
      },
      onAcknowledge: (id) => eventAckService.queueAck(id),
      onFlushAcknowledgments: () => eventAckService.flush(),
      // Keep an idle-but-viewed stream from being falsely reaped by the
      // backend. Same Firebase-auth path as /ack; failures are inert (the
      // SSEClient swallows them and never reconnects/refetches on a ping).
      onLivenessPing: async (connectionId: string) => {
        await fetchWithAuth('/api/sse/ping', {
          method: 'POST',
          headers: { 'X-SSE-Connection-ID': connectionId },
        });
      },
    });
  }

  connect(): Promise<void> {
    return this.client.connect();
  }

  disconnect(reason?: string): void {
    this.client.disconnect(reason);
  }

  isConnected(): boolean {
    return this.client.isConnected;
  }

  isOpenOrConnecting(): boolean {
    const state = this.client.connectionState;
    return (
      state === 'connecting' ||
      state === 'connected' ||
      state === 'reconnecting-silent' ||
      state === 'reconnecting-notify' ||
      this.client.hasPendingReconnect
    );
  }

  hasPendingReconnect(): boolean {
    return this.client.hasPendingReconnect;
  }

  waitForConnection(timeoutMs?: number): Promise<boolean> {
    return this.client.waitForConnection(timeoutMs);
  }

  getConnectionId(): string | null {
    return this.client.getConnectionId();
  }

  subscribe(pattern: string, handler: (data: any) => void): () => void {
    return this.client.subscribe(pattern, handler as (data: unknown) => void);
  }

  clearListeners(): void {
    this.client.clearListeners();
  }

  getCircuitBreaker(): SSECircuitBreaker {
    return this.client.getCircuitBreaker();
  }
}

export const dataSyncSSE = new DataSyncSSEService();
