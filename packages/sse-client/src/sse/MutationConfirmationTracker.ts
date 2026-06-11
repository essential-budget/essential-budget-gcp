/**
 * MutationConfirmationTracker - Tracks SSE confirmations for API mutations
 *
 * When a mutation API call succeeds, we expect an SSE event with the same
 * correlation ID to arrive within a timeout period. If no confirmation
 * arrives, this indicates the SSE connection may be broken, so we trigger
 * a reconnection.
 *
 * This is a generic version that accepts configurable entity types.
 */

import type { SSEEvent, MutationConfirmationConfig } from '../types.js';

interface PendingMutation {
  correlationId: string;
  timestamp: number;
  // null until armTimeout() runs (post-HTTP-response, C-H1)
  timeoutId: ReturnType<typeof setTimeout> | null;
  timeoutMs: number;
}

export interface MutationConfirmationCallbacks {
  /** Called when SSE is not connected */
  isConnected: () => boolean;
  /** Called to check if a scope is active */
  hasActiveScope: () => boolean;
  /** Called when reconnection is needed */
  reconnect: () => void;
}

export class MutationConfirmationTracker {
  private pendingMutations = new Map<string, PendingMutation>();
  private lastReconnectionTime = 0;
  private reconnectionScheduled = false;
  private callbacks: MutationConfirmationCallbacks | null = null;

  private readonly defaultTimeoutMs: number;
  private readonly reconnectionCooldownMs: number;

  constructor(config?: Partial<MutationConfirmationConfig>) {
    this.defaultTimeoutMs = config?.defaultTimeoutMs ?? 2000;
    this.reconnectionCooldownMs = config?.reconnectionCooldownMs ?? 5000;
  }

  /**
   * Initialize with callbacks. Must be called before tracking.
   */
  init(callbacks: MutationConfirmationCallbacks): void {
    this.callbacks = callbacks;
  }

  /**
   * Handle an incoming SSE event — check for correlation ID match.
   */
  handleEvent(event: SSEEvent): void {
    if (!event.correlationId) return;

    const pending = this.pendingMutations.get(event.correlationId);
    if (pending) {
      if (pending.timeoutId !== null) clearTimeout(pending.timeoutId);
      this.pendingMutations.delete(event.correlationId);
    }
  }

  /**
   * Handle SSE reconnection — clear all pending mutations since
   * reconnection triggers a full data refresh.
   */
  handleReconnection(): void {
    if (this.pendingMutations.size > 0) {
      for (const pending of this.pendingMutations.values()) {
        if (pending.timeoutId !== null) clearTimeout(pending.timeoutId);
      }
      this.pendingMutations.clear();
    }
    this.reconnectionScheduled = false;
  }

  /**
   * Register a mutation for SSE confirmation.
   *
   * Registration happens BEFORE the API call (so an event that arrives
   * before the HTTP response still confirms), but the timeout does NOT
   * start here: the confirming event cannot exist until the backend
   * commits, so counting the HTTP round-trip against the window made every
   * request slower than the window a guaranteed false timeout, costing an
   * SSE teardown + reconnect + full bootstrap refetch (finding C-H1).
   * Call armTimeout() once the HTTP response resolves.
   *
   * @param correlationId - The correlation ID from the API request
   * @param timeoutMs - Timeout in milliseconds (default applied at arm time)
   * @param requiresScope - Whether to require an active scope (default: true)
   */
  trackMutation(
    correlationId: string,
    timeoutMs?: number,
    requiresScope = true,
  ): void {
    if (!this.callbacks) return;

    if (!this.callbacks.isConnected()) {
      // A mutation just succeeded over HTTP while SSE is down, so the
      // confirmation that keeps this client's view consistent can never
      // arrive. Returning silently here used to disable the safety net
      // exactly when it was needed; instead request the (cooldown-guarded)
      // reconnection that a confirmation timeout would have triggered.
      this.scheduleReconnection();
      return;
    }

    if (requiresScope && !this.callbacks.hasActiveScope()) return;

    // Clear any existing tracking for this correlationId
    const existing = this.pendingMutations.get(correlationId);
    if (existing && existing.timeoutId !== null) {
      clearTimeout(existing.timeoutId);
    }

    this.pendingMutations.set(correlationId, {
      correlationId,
      timestamp: Date.now(),
      timeoutId: null,
      timeoutMs: timeoutMs ?? this.defaultTimeoutMs,
    });
  }

  /**
   * Start the confirmation countdown for a registered mutation. Called
   * after the HTTP response resolves; a no-op if the confirming event
   * already arrived (entry deleted) or the entry was never registered
   * (offline/no-scope paths). Idempotent: re-arming restarts the window.
   */
  armTimeout(correlationId: string): void {
    const pending = this.pendingMutations.get(correlationId);
    if (!pending) return;

    if (pending.timeoutId !== null) {
      clearTimeout(pending.timeoutId);
    }
    pending.timeoutId = setTimeout(() => {
      this.handleTimeout(correlationId);
    }, pending.timeoutMs);
  }

  /**
   * Cancel tracking for a specific mutation (e.g., if the request failed).
   */
  cancelTracking(correlationId: string): void {
    const pending = this.pendingMutations.get(correlationId);
    if (pending) {
      if (pending.timeoutId !== null) clearTimeout(pending.timeoutId);
      this.pendingMutations.delete(correlationId);
    }
  }

  get pendingCount(): number {
    return this.pendingMutations.size;
  }

  private handleTimeout(correlationId: string): void {
    const pending = this.pendingMutations.get(correlationId);
    if (!pending) return;

    this.pendingMutations.delete(correlationId);
    this.scheduleReconnection();
  }

  private scheduleReconnection(): void {
    if (!this.callbacks) return;

    const now = Date.now();
    if (now - this.lastReconnectionTime < this.reconnectionCooldownMs) return;
    if (this.reconnectionScheduled) return;

    this.reconnectionScheduled = true;
    this.lastReconnectionTime = now;

    // Clear all remaining pending mutations
    for (const pending of this.pendingMutations.values()) {
      if (pending.timeoutId !== null) clearTimeout(pending.timeoutId);
    }
    this.pendingMutations.clear();

    this.callbacks.reconnect();
    // Reset flag after initiating reconnection — the cooldown check
    // prevents storms, this flag only prevents re-entrant calls.
    this.reconnectionScheduled = false;
  }
}
