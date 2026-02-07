/**
 * Tracks SSE connection readiness and provides await capability.
 */
export class ConnectionReadyTracker {
  private promise: Promise<void> | null = null;
  private resolve: (() => void) | null = null;

  /** Call when starting a new connection attempt. */
  onConnecting(): void {
    this.promise = new Promise((resolve) => {
      this.resolve = resolve;
    });
  }

  /** Call when connection is established (e.g., in onopen callback). */
  onReady(): void {
    if (this.resolve) {
      this.resolve();
      this.resolve = null;
    }
  }

  /** Call when connection is closed. */
  onDisconnected(): void {
    this.resolve = null;
    this.promise = null;
  }

  /**
   * Wait for connection to be ready with timeout.
   * @returns true if connected, false if timeout or no connection attempt
   */
  async waitForReady(
    isConnected: () => boolean,
    timeoutMs: number = 5000,
  ): Promise<boolean> {
    if (isConnected()) return true;
    if (!this.promise) return false;

    try {
      await Promise.race([
        this.promise,
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error('Connection timeout')), timeoutMs),
        ),
      ]);
      return true;
    } catch {
      return false;
    }
  }
}
