/**
 * Logger utility for backend services
 *
 * Provides structured logging with different log levels
 * and automatic correlation ID inclusion when available.
 */

export enum LogLevel {
  DEBUG = 0,
  INFO = 1,
  WARN = 2,
  ERROR = 3
}

class Logger {
  private level: LogLevel;

  constructor() {
    // Set log level based on environment
    const envLevel = process.env.LOG_LEVEL?.toUpperCase();
    this.level = LogLevel[envLevel as keyof typeof LogLevel] || LogLevel.INFO;
  }

  private shouldLog(level: LogLevel): boolean {
    return level >= this.level;
  }

  private formatMessage(
    level: string,
    message: string,
    data?: Record<string, unknown>
  ): string {
    const timestamp = new Date().toISOString();
    const logData = {
      timestamp,
      level,
      message,
      ...data
    };

    if (process.env.NODE_ENV === 'production') {
      // In production, use structured JSON logging for better parsing
      return JSON.stringify(logData);
    } else {
      // In development, use readable format
      let output = `[${timestamp}] ${level}: ${message}`;
      if (data && Object.keys(data).length > 0) {
        output += ` | ${JSON.stringify(data, null, 2)}`;
      }
      return output;
    }
  }

  debug(message: string, data?: Record<string, unknown>): void {
    if (this.shouldLog(LogLevel.DEBUG)) {
      console.debug(this.formatMessage('DEBUG', message, data));
    }
  }

  info(message: string, data?: Record<string, unknown>): void {
    if (this.shouldLog(LogLevel.INFO)) {
      console.info(this.formatMessage('INFO', message, data));
    }
  }

  warn(message: string, data?: Record<string, unknown>): void {
    if (this.shouldLog(LogLevel.WARN)) {
      console.warn(this.formatMessage('WARN', message, data));
    }
  }

  error(message: string, data?: Record<string, unknown>): void {
    if (this.shouldLog(LogLevel.ERROR)) {
      console.error(this.formatMessage('ERROR', message, data));
    }
  }

  /**
   * Log with correlation ID from context
   */
  logWithContext(
    level: keyof typeof LogLevel,
    message: string,
    correlationId?: string,
    data?: Record<string, unknown>
  ): void {
    const enhancedData = {
      ...data,
      ...(correlationId && { correlationId })
    };

    switch (level) {
      case 'DEBUG':
        this.debug(message, enhancedData);
        break;
      case 'INFO':
        this.info(message, enhancedData);
        break;
      case 'WARN':
        this.warn(message, enhancedData);
        break;
      case 'ERROR':
        this.error(message, enhancedData);
        break;
    }
  }

  /**
   * Create a child logger with default context
   */
  child(context: Record<string, unknown>): {
    debug: (message: string, data?: Record<string, unknown>) => void;
    info: (message: string, data?: Record<string, unknown>) => void;
    warn: (message: string, data?: Record<string, unknown>) => void;
    error: (message: string, data?: Record<string, unknown>) => void;
  } {
    return {
      debug: (message: string, data?: Record<string, unknown>) =>
        this.debug(message, { ...context, ...data }),
      info: (message: string, data?: Record<string, unknown>) =>
        this.info(message, { ...context, ...data }),
      warn: (message: string, data?: Record<string, unknown>) =>
        this.warn(message, { ...context, ...data }),
      error: (message: string, data?: Record<string, unknown>) =>
        this.error(message, { ...context, ...data })
    };
  }
}

// Export a singleton instance
export const logger = new Logger();