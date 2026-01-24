export type CircuitState = 'closed' | 'open' | 'half-open';

export interface CircuitBreakerCallbacks {
  onStateChange?: (state: CircuitState) => void;
}

/**
 * Circuit breaker for SSE connections.
 * Prevents continuous connection attempts when SSE is persistently failing.
 *
 * States:
 * - closed: Normal operation, connections allowed
 * - open: Too many failures, connections blocked for cooldown period
 * - half-open: Cooldown expired, allowing one test connection
 */
export class SSECircuitBreaker {
  private state: CircuitState = 'closed';
  private failureCount: number = 0;
  private lastFailureTime: number = 0;
  private callbacks: CircuitBreakerCallbacks = {};

  private readonly FAILURE_THRESHOLD = 3; // Open circuit after 3 consecutive failures
  private readonly COOLDOWN_MS = 5 * 60 * 1000; // 5 minutes before half-open

  constructor(callbacks?: CircuitBreakerCallbacks) {
    if (callbacks) {
      this.callbacks = callbacks;
    }
  }

  /**
   * Check if connection attempt is allowed
   */
  canAttemptConnection(): boolean {
    if (this.state === 'closed') {
      return true;
    }

    if (this.state === 'open') {
      // Check if cooldown has expired
      if (Date.now() - this.lastFailureTime >= this.COOLDOWN_MS) {
        this.setState('half-open');
        return true;
      }
      console.info(
        `[SSE] Circuit breaker: connection blocked - circuit open for ${Math.round((this.COOLDOWN_MS - (Date.now() - this.lastFailureTime)) / 1000)}s more`,
      );
      return false;
    }

    // half-open: allow one attempt
    return true;
  }

  /**
   * Record a successful connection
   */
  onSuccess(): void {
    this.failureCount = 0;
    this.setState('closed');
  }

  /**
   * Record a failed connection attempt
   */
  onFailure(): void {
    this.failureCount++;
    this.lastFailureTime = Date.now();

    if (this.state === 'half-open') {
      // Failed during test, reopen circuit
      this.setState('open');
    } else if (this.failureCount >= this.FAILURE_THRESHOLD) {
      this.setState('open');
    }
  }

  /**
   * Get current circuit state
   */
  getState(): CircuitState {
    return this.state;
  }

  /**
   * Get time until circuit might close (for UI display)
   */
  getTimeUntilHalfOpen(): number {
    if (this.state !== 'open') return 0;
    return Math.max(0, this.COOLDOWN_MS - (Date.now() - this.lastFailureTime));
  }

  /**
   * Reset the circuit breaker (e.g., on user logout or manual retry)
   */
  reset(): void {
    this.failureCount = 0;
    this.lastFailureTime = 0;
    this.setState('closed');
  }

  private setState(newState: CircuitState): void {
    if (this.state !== newState) {
      console.info(`[SSE] Circuit breaker state: ${this.state} -> ${newState}`);
      this.state = newState;
      this.callbacks.onStateChange?.(newState);
    }
  }
}

export const sseCircuitBreaker = new SSECircuitBreaker();
