export interface HeartbeatMonitorCallbacks {
  onStale: () => void;
  isConnected: () => boolean;
}

/**
 * Monitors SSE heartbeats and detects stale connections.
 * Only triggers when heartbeats STOP being received after having been received.
 */
export class HeartbeatMonitor {
  private lastHeartbeatTime: number = 0;
  private stalenessTimer: ReturnType<typeof setInterval> | null = null;
  private callbacks: HeartbeatMonitorCallbacks | null = null;

  private readonly stalenessThresholdMs: number;
  private readonly checkIntervalMs: number;

  constructor(config?: {
    stalenessThresholdMs?: number;
    checkIntervalMs?: number;
  }) {
    this.stalenessThresholdMs = config?.stalenessThresholdMs ?? 60_000;
    this.checkIntervalMs = config?.checkIntervalMs ?? 30_000;
  }

  start(callbacks: HeartbeatMonitorCallbacks): void {
    this.stop();
    this.callbacks = callbacks;
    this.stalenessTimer = setInterval(
      () => this.checkStaleness(),
      this.checkIntervalMs,
    );
  }

  stop(): void {
    if (this.stalenessTimer) {
      clearInterval(this.stalenessTimer);
      this.stalenessTimer = null;
    }
    this.lastHeartbeatTime = 0;
    this.callbacks = null;
  }

  onHeartbeatReceived(): void {
    this.lastHeartbeatTime = Date.now();
  }

  private checkStaleness(): void {
    if (!this.callbacks) return;

    if (this.lastHeartbeatTime > 0 && this.callbacks.isConnected()) {
      const timeSinceLastHeartbeat = Date.now() - this.lastHeartbeatTime;
      if (timeSinceLastHeartbeat > this.stalenessThresholdMs) {
        this.callbacks.onStale();
      }
    }
  }
}
