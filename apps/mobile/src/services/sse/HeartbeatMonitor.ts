export interface HeartbeatMonitorCallbacks {
  onStale: () => void;
  isConnected: () => boolean;
}

/**
 * Monitors SSE heartbeats and detects stale connections.
 * Backend sends heartbeats every 30 seconds, so missing 2 consecutive
 * heartbeats (60s) indicates a dead connection.
 *
 * This is NOT an aggressive refetch - it ONLY triggers when heartbeats
 * STOP being received after having been received.
 */
export class HeartbeatMonitor {
  private lastHeartbeatTime: number = 0;
  private stalenessTimer: ReturnType<typeof setInterval> | null = null;
  private callbacks: HeartbeatMonitorCallbacks | null = null;

  private readonly STALENESS_THRESHOLD_MS = 60 * 1000; // 60s = 2 missed heartbeats
  private readonly CHECK_INTERVAL_MS = 30 * 1000; // Check every 30s

  /**
   * Start monitoring for heartbeat staleness.
   * @param callbacks Callbacks for staleness detection and connection state
   */
  start(callbacks: HeartbeatMonitorCallbacks): void {
    this.stop();
    this.callbacks = callbacks;
    this.stalenessTimer = setInterval(() => this.checkStaleness(), this.CHECK_INTERVAL_MS);
  }

  /**
   * Stop monitoring.
   */
  stop(): void {
    if (this.stalenessTimer) {
      clearInterval(this.stalenessTimer);
      this.stalenessTimer = null;
    }
    this.lastHeartbeatTime = 0;
    this.callbacks = null;
  }

  /**
   * Call when a heartbeat is received.
   */
  onHeartbeatReceived(): void {
    this.lastHeartbeatTime = Date.now();
  }

  private checkStaleness(): void {
    if (!this.callbacks) return;

    // Only check if we've received at least one heartbeat and are connected
    // If lastHeartbeatTime is 0, heartbeats were never received (separate issue)
    if (this.lastHeartbeatTime > 0 && this.callbacks.isConnected()) {
      const timeSinceLastHeartbeat = Date.now() - this.lastHeartbeatTime;
      if (timeSinceLastHeartbeat > this.STALENESS_THRESHOLD_MS) {
        console.info(
          '[SSE] Heartbeat stale (no heartbeat for 60s), connection likely dead. Reconnecting...',
        );
        this.callbacks.onStale();
      }
    }
  }
}
