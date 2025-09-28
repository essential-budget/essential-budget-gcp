/**
 * TraceLogger utility for structured logging with correlation IDs
 */
export class TraceLogger {
  private correlationId: string;
  private context: string;
  private enabled: boolean;

  constructor(correlationId: string, context: string) {
    this.correlationId = correlationId;
    this.context = context;
    this.enabled = process.env.ENABLE_TRACING === 'true';
  }

  /**
   * Create a new logger instance
   */
  static create(correlationId: string, context: string): TraceLogger {
    return new TraceLogger(correlationId, context);
  }

  /**
   * Log debug information
   */
  debug(message: string, data?: unknown): void {
    if (!this.enabled) return;
    console.log(this.format('DEBUG', message), data ? JSON.stringify(data) : '');
  }

  /**
   * Log informational messages
   */
  info(message: string, data?: unknown): void {
    if (!this.enabled) return;
    console.log(this.format('INFO', message), data ? JSON.stringify(data) : '');
  }

  /**
   * Log warnings
   */
  warn(message: string, data?: unknown): void {
    console.warn(this.format('WARN', message), data ? JSON.stringify(data) : '');
  }

  /**
   * Log errors
   */
  error(message: string, error?: unknown): void {
    console.error(this.format('ERROR', message), error);
  }

  /**
   * Log performance metrics
   */
  perf(operation: string, duration: number): void {
    if (!this.enabled) return;
    console.log(this.format('PERF', `${operation} completed in ${duration}ms`));
  }

  /**
   * Log database queries
   */
  query(sql: string, params?: unknown[], duration?: number): void {
    if (!this.enabled) return;
    const message = duration
      ? `SQL Query executed in ${duration}ms`
      : 'SQL Query executed';
    console.log(this.format('SQL', message), {
      sql: sql.substring(0, 200),
      params: params?.slice(0, 5),
    });
  }

  /**
   * Log event publishing
   */
  event(eventType: string, eventId: string, messageId?: string): void {
    if (!this.enabled) return;
    const message = messageId
      ? `Event ${eventType} published with message ID: ${messageId}`
      : `Event ${eventType} created`;
    console.log(this.format('EVENT', message), { eventId });
  }

  /**
   * Format log message with correlation ID and context
   */
  private format(level: string, message: string): string {
    return `[${this.correlationId}] [${level}] [${this.context}] ${message}`;
  }

  /**
   * Create a child logger with additional context
   */
  child(additionalContext: string): TraceLogger {
    return new TraceLogger(this.correlationId, `${this.context}.${additionalContext}`);
  }
}