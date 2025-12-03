/**
 * Pino Logger with GCP Cloud Logging compatibility
 *
 * Provides structured JSON logging optimized for Google Cloud Run/Logging:
 * - Uses "severity" field (GCP standard) instead of "level"
 * - JSON output in production, pretty output in development
 * - Child loggers with correlation IDs for request tracing
 * - TraceLogger-compatible API (perf, query, event methods)
 */
import pino, { type Logger as PinoLogger } from 'pino';

const isProduction = process.env.NODE_ENV === 'production';
const tracingEnabled = process.env.ENABLE_TRACING === 'true';

/**
 * GCP severity levels mapping
 * https://cloud.google.com/logging/docs/reference/v2/rest/v2/LogEntry#LogSeverity
 */
const gcpSeverityMap: Record<string, string> = {
  trace: 'DEBUG',
  debug: 'DEBUG',
  info: 'INFO',
  warn: 'WARNING',
  error: 'ERROR',
  fatal: 'CRITICAL',
};

/**
 * Custom formatter for GCP Cloud Logging compatibility
 */
function formatForGCP(obj: Record<string, unknown>): Record<string, unknown> {
  const { level, ...rest } = obj;
  const levelNum = level as number;
  const levelLabel = pino.levels.labels[levelNum] || 'info';

  return {
    severity: gcpSeverityMap[levelLabel] || 'INFO',
    ...rest,
  };
}

/**
 * Create the base Pino logger with environment-appropriate configuration
 */
function createBasePinoLogger(): PinoLogger {
  if (isProduction) {
    // Production: JSON output with GCP severity formatting
    return pino({
      level: tracingEnabled ? 'debug' : 'info',
      formatters: {
        level: (label) => ({ severity: gcpSeverityMap[label] || 'INFO' }),
        log: formatForGCP,
      },
      messageKey: 'message',
      timestamp: () => `,"timestamp":"${new Date().toISOString()}"`,
    });
  } else {
    // Development: Use pino-pretty for readable output
    return pino({
      level: tracingEnabled ? 'debug' : 'info',
      transport: {
        target: 'pino-pretty',
        options: {
          colorize: true,
          translateTime: 'SYS:HH:MM:ss',
          ignore: 'pid,hostname',
        },
      },
    });
  }
}

/**
 * Root logger singleton
 */
export const rootLogger = createBasePinoLogger();

/**
 * TraceLogger - Pino-based logger with correlation ID support
 *
 * Provides the same API as the original TraceLogger class for backward compatibility.
 */
export class TraceLogger {
  private pinoLogger: PinoLogger;
  private correlationId: string;
  private context: string;

  constructor(correlationId: string, context: string, parentLogger?: PinoLogger) {
    this.correlationId = correlationId;
    this.context = context;
    this.pinoLogger = (parentLogger || rootLogger).child({
      correlationId,
      context,
    });
  }

  /**
   * Factory method for creating trace loggers
   */
  static create(correlationId: string, context: string): TraceLogger {
    return new TraceLogger(correlationId, context);
  }

  /**
   * Log debug information (only when tracing enabled)
   */
  debug(message: string, data?: unknown): void {
    if (!tracingEnabled) return;
    this.pinoLogger.debug(data as object, message);
  }

  /**
   * Log informational messages (only when tracing enabled)
   */
  info(message: string, data?: unknown): void {
    if (!tracingEnabled) return;
    this.pinoLogger.info(data as object, message);
  }

  /**
   * Log warnings (always)
   */
  warn(message: string, data?: unknown): void {
    this.pinoLogger.warn(data as object, message);
  }

  /**
   * Log errors (always)
   */
  error(message: string, error?: unknown): void {
    if (error instanceof Error) {
      this.pinoLogger.error({ err: error }, message);
    } else {
      this.pinoLogger.error({ error }, message);
    }
  }

  /**
   * Log performance metrics (only when tracing enabled)
   */
  perf(operation: string, duration: number): void {
    if (!tracingEnabled) return;
    this.pinoLogger.info({ operation, durationMs: duration }, `${operation} completed`);
  }

  /**
   * Log database queries (only when tracing enabled)
   */
  query(sql: string, params?: unknown[], duration?: number): void {
    if (!tracingEnabled) return;
    this.pinoLogger.debug(
      {
        sql: sql.substring(0, 200),
        params: params?.slice(0, 5),
        ...(duration !== undefined && { durationMs: duration }),
      },
      duration ? `SQL query (${duration}ms)` : 'SQL query',
    );
  }

  /**
   * Log event publishing (only when tracing enabled)
   */
  event(eventType: string, eventId: string, messageId?: string): void {
    if (!tracingEnabled) return;
    this.pinoLogger.info(
      { eventType, eventId, messageId },
      messageId ? `Event ${eventType} published` : `Event ${eventType} created`,
    );
  }

  /**
   * Create a child logger with additional context
   */
  child(additionalContext: string): TraceLogger {
    return new TraceLogger(
      this.correlationId,
      `${this.context}.${additionalContext}`,
      this.pinoLogger,
    );
  }
}

/**
 * Simple logger interface for general use (replaces old logger.ts)
 *
 * Provides a global logger with child logger support.
 */
export const logger = {
  debug(message: string, data?: Record<string, unknown>): void {
    if (!tracingEnabled) return;
    rootLogger.debug(data, message);
  },

  info(message: string, data?: Record<string, unknown>): void {
    rootLogger.info(data, message);
  },

  warn(message: string, data?: Record<string, unknown>): void {
    rootLogger.warn(data, message);
  },

  error(message: string, data?: Record<string, unknown>): void {
    rootLogger.error(data, message);
  },

  /**
   * Create a child logger with default context
   */
  child(context: Record<string, unknown>) {
    const childPino = rootLogger.child(context);
    return {
      debug: (msg: string, data?: Record<string, unknown>) => {
        if (!tracingEnabled) return;
        childPino.debug(data, msg);
      },
      info: (msg: string, data?: Record<string, unknown>) => childPino.info(data, msg),
      warn: (msg: string, data?: Record<string, unknown>) => childPino.warn(data, msg),
      error: (msg: string, data?: Record<string, unknown>) => childPino.error(data, msg),
    };
  },
};

/**
 * Create a trace logger for a request with correlation ID
 */
export function createTraceLogger(correlationId: string, context: string): TraceLogger {
  return TraceLogger.create(correlationId, context);
}
