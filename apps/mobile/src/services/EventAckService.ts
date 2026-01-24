import { fetchWithAuth } from '@/services/api/fetchWithAuth';

/**
 * EventAckService - Handles acknowledgment of SSE events
 *
 * Responsibilities:
 * - Track received event IDs
 * - Batch ACKs (1 second debounce)
 * - Send ACK requests to backend
 * - Flush on disconnect
 *
 * Events not ACKed will be replayed by the server on reconnection,
 * ensuring guaranteed delivery for shared budget updates.
 */
class EventAckService {
  private pendingAcks: string[] = [];
  private ackDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly ACK_DEBOUNCE_MS = 1000;

  /**
   * Queue an event ID for acknowledgment
   * Called by ApiStateManager after successful event processing
   */
  queueAck(eventId: string): void {
    this.pendingAcks.push(eventId);

    // If timer already running, let it complete (batching)
    if (this.ackDebounceTimer) return;

    this.ackDebounceTimer = setTimeout(() => {
      this.flush();
    }, this.ACK_DEBOUNCE_MS);
  }

  /**
   * Immediately send all pending ACKs
   * Called on SSE disconnect to ensure ACKs are sent before connection closes
   */
  async flush(): Promise<void> {
    if (this.ackDebounceTimer) {
      clearTimeout(this.ackDebounceTimer);
      this.ackDebounceTimer = null;
    }

    if (this.pendingAcks.length === 0) return;

    const eventIds = [...this.pendingAcks];
    this.pendingAcks = [];

    try {
      await fetchWithAuth('/api/sse/ack', {
        method: 'POST',
        body: JSON.stringify({ eventIds }),
      });
      console.info(`[EventAck] Acknowledged ${eventIds.length} events`);
    } catch (error) {
      // Non-critical - events will expire via 5-minute TTL in Redis
      // The worst case is replay of already-processed events on reconnect,
      // which is handled gracefully by the frontend state management
      console.warn('[EventAck] Failed to ACK events:', error);
    }
  }
}

export const eventAckService = new EventAckService();
