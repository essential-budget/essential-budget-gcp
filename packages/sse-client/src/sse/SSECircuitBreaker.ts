export type CircuitState = 'closed' | 'open' | 'half-open';

export interface CircuitBreakerConfig {
  /** Number of failures before opening circuit (default: 3) */
  failureThreshold?: number;
  /** Cooldown period in ms before half-open (default: 300000 = 5 min) */
  cooldownMs?: number;
  /** Called when circuit state changes */
  onStateChange?: (state: CircuitState) => void;
}

/**
 * Circuit breaker for SSE connections.
 * Prevents continuous connection attempts when SSE is persistently failing.
 */
export class SSECircuitBreaker {
  private state: CircuitState = 'closed';
  private failureCount: number = 0;
  private lastFailureTime: number = 0;
  private readonly failureThreshold: number;
  private readonly cooldownMs: number;
  private readonly onStateChange?: (state: CircuitState) => void;

  constructor(config?: CircuitBreakerConfig) {
    this.failureThreshold = config?.failureThreshold ?? 3;
    this.cooldownMs = config?.cooldownMs ?? 5 * 60 * 1000;
    this.onStateChange = config?.onStateChange;
  }

  canAttemptConnection(): boolean {
    if (this.state === 'closed') return true;

    if (this.state === 'open') {
      if (Date.now() - this.lastFailureTime >= this.cooldownMs) {
        this.setState('half-open');
        return true;
      }
      return false;
    }

    // half-open: allow one attempt
    return true;
  }

  onSuccess(): void {
    this.failureCount = 0;
    this.setState('closed');
  }

  onFailure(): void {
    this.failureCount++;
    this.lastFailureTime = Date.now();

    if (this.state === 'half-open') {
      this.setState('open');
    } else if (this.failureCount >= this.failureThreshold) {
      this.setState('open');
    }
  }

  getState(): CircuitState {
    return this.state;
  }

  getTimeUntilHalfOpen(): number {
    if (this.state !== 'open') return 0;
    return Math.max(0, this.cooldownMs - (Date.now() - this.lastFailureTime));
  }

  reset(): void {
    this.failureCount = 0;
    this.lastFailureTime = 0;
    this.setState('closed');
  }

  private setState(newState: CircuitState): void {
    if (this.state !== newState) {
      this.state = newState;
      this.onStateChange?.(newState);
    }
  }
}
