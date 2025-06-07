/**
 * ErrorRepository interface defines operations for error tracking and management.
 * Provides functionality for:
 * - Error logging and persistence
 * - Operation retry tracking
 * - Resolution status management
 * - Error querying and filtering
 *
 * @remarks
 * Designed to work with real-time error monitoring and supports:
 * - Contextual error information
 * - Stack trace preservation
 * - Retry attempt tracking
 * - Resolution status updates
 */

import { Timestamp } from 'firebase/firestore';
import { Repository } from './base/Repository';

/**
 * Structure for storing error information and context
 */
export interface ErrorRecord {
  /** Unique identifier for the error record */
  id: string;
  /** ID of the user who encountered the error */
  userId: string;
  /** When the error occurred */
  timestamp: Timestamp;
  /** Error details */
  error: {
    /** Error type/name */
    code: string;
    /** Error message */
    message: string;
    /** Optional stack trace */
    stack?: string;
  };
  /** Operation context when error occurred */
  context: {
    /** Name of the operation that failed */
    operation: string;
    /** Type of entity being operated on */
    entity: string;
    /** Optional additional context data */
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    data?: any;
  };
  /** Number of retry attempts made */
  retryCount: number;
}

export interface ErrorRepository extends Repository<ErrorRecord> {
  /**
   * Sets the current user ID for error tracking
   * Must be called before using other repository methods
   * @param userId The ID of the user to track errors for
   */
  setUserId(userId: string | null): void;

  /**
   * Logs a new error with context
   * @param error The error that occurred
   * @param context Additional context about the operation
   */
  logError(
    error: Error,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    context: { operation: string; entity: string; data?: any },
  ): Promise<void>;

  /**
   * Marks an error for retry and increments retry count
   * @param errorId ID of the error to retry
   */
  retryOperation(errorId: string): Promise<void>;
}
