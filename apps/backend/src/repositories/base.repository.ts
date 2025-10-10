import { sql, transaction } from '../db/config';
import { EventEmitter } from 'events';
import { mappers } from '../utils/field-mappers';
import { pubsubService } from '../services/pubsub';
import type { QueryConditions } from '../types/repository-types';
import type { DataChangeEvent } from '../types/events';
import type postgres from 'postgres';

export interface RepositoryOptions {
  eventEmitter?: EventEmitter;
  correlationId?: string;
  transactionClient?: postgres.TransactionSql;
  eventQueue?: DataChangeEvent[];
  suppressEvents?: boolean;
  firebaseUid?: string; // Firebase UID for SSE event routing
}

export abstract class BaseRepository<T> extends EventEmitter {
  private externalEventEmitter?: EventEmitter;
  protected correlationId?: string;
  protected transactionClient?: postgres.TransactionSql;
  protected sqlClient: postgres.Sql | postgres.TransactionSql;
  private eventQueue?: DataChangeEvent[];
  private suppressEvents: boolean;
  protected firebaseUid?: string; // Firebase UID for SSE event routing

  constructor(options?: RepositoryOptions) {
    super();
    // Allow external event emitter for centralized event handling
    if (options?.eventEmitter) {
      this.externalEventEmitter = options.eventEmitter;
      this.setMaxListeners(100); // Increase listener limit for SSE connections
    }
    this.correlationId = options?.correlationId;
    this.transactionClient = options?.transactionClient;
    this.eventQueue = options?.eventQueue;
    this.suppressEvents = options?.suppressEvents ?? false;
    this.firebaseUid = options?.firebaseUid;
    // Use transaction client if provided, otherwise use the default sql client
    this.sqlClient = options?.transactionClient || sql;
  }

  /**
   * Publish a data change event to Pub/Sub
   * This method should be called instead of emit() for events that need to be broadcast
   * If in a transaction, events are queued and published after commit
   * If suppressEvents is true, events are not published (useful for bulk operations)
   */
  protected async publishEvent(event: DataChangeEvent): Promise<void> {
    // Skip event publishing if suppressed
    if (this.suppressEvents) {
      // console.log('!!! [BACKEND] Event publishing suppressed:', event.eventType, event.operation);
      return;
    }

    // Add correlation ID if available
    if (this.correlationId) {
      event.correlationId = this.correlationId;
    }

    // console.log('!!! [BACKEND] publishEvent called:', event.eventType, event.operation);

    // If we're in a transaction, queue the event for later
    if (this.eventQueue) {
      // console.log('!!! [BACKEND] Event queued for post-transaction publish:', event.eventType);
      this.eventQueue.push(event);
      return;
    }

    // Otherwise publish to Pub/Sub (with local SSE fallback)
    // Don't await - this runs in background and won't block the response
    (async () => {
      try {
        await pubsubService.publishEvent(event);
        console.log(
          // '!!! [BACKEND] Event published to Pub/Sub successfully:',
          event.eventType,
        );
      } catch (error) {
        console.warn(
          // '!!! [BACKEND] Pub/Sub unavailable, using local SSE fallback for:',
          event.eventType,
          error,
        );
        // Fallback: Send directly to local SSE manager
        const { sseManager } = await import('../services/sse-manager');
        const { v4: uuidv4 } = await import('uuid');
        await sseManager.handleDataChangeEvent({
          event,
          metadata: {
            eventId: uuidv4(),
            source: 'api',
            version: '1.0.0',
          },
        });
      }
    })();
  }

  /**
   * Flush queued events after transaction commits
   */
  private async flushQueuedEvents(
    eventQueue: DataChangeEvent[],
  ): Promise<void> {
    if (eventQueue.length === 0) return;

    // console.log(
    //   `!!! [BACKEND] Flushing ${eventQueue.length} queued events after transaction commit`,
    // );

    // Try to publish to Pub/Sub (for distribution across instances)
    // If Pub/Sub fails, fallback to local SSE manager
    const { sseManager } = await import('../services/sse-manager');

    const publishPromises = eventQueue.map(async (event) => {
      try {
        await pubsubService.publishEvent(event);
        // console.log(
        //   '!!! [BACKEND] Queued event published to Pub/Sub successfully:',
        //   event.eventType,
        // );
      } catch {
        // console.warn(
        //   '!!! [BACKEND] Pub/Sub unavailable, using local SSE fallback for:',
        //   event.eventType,
        //   error,
        // );
        // Fallback: Send directly to local SSE manager
        const { v4: uuidv4 } = await import('uuid');
        await sseManager.handleDataChangeEvent({
          event,
          metadata: {
            eventId: uuidv4(),
            source: 'api',
            version: '1.0.0',
          },
        });
      }
    });

    await Promise.allSettled(publishPromises);
  }

  /**
   * Set correlation ID for tracing
   */
  public setCorrelationId(correlationId: string): void {
    this.correlationId = correlationId;
  }

  /**
   * Execute a SELECT query using a view and return mapped results
   */
  protected async queryView<R = T>(
    viewName: string,
    conditions: QueryConditions = {},
    orderBy?: string,
    limit?: number,
  ): Promise<R[]> {
    let query = `SELECT * FROM ${viewName}`;

    const whereClauses: string[] = [];
    const values: Array<string | number | boolean | Date | null> = [];
    let paramIndex = 1;

    // Build WHERE clause
    for (const [key, value] of Object.entries(conditions)) {
      if (value !== undefined) {
        whereClauses.push(`${key} = $${paramIndex}`);
        values.push(value);
        paramIndex++;
      }
    }

    if (whereClauses.length > 0) {
      query += ` WHERE ${whereClauses.join(' AND ')}`;
    }

    if (orderBy) {
      query += ` ORDER BY ${orderBy}`;
    }

    if (limit) {
      query += ` LIMIT ${limit}`;
    }

    const results = await this.sqlClient.unsafe(query, values);
    return results as unknown as R[];
  }

  /**
   * Execute a stored procedure (using CALL for procedures, SELECT for functions)
   */
  protected async callProcedure<
    TResult = unknown,
    TParams = Record<string, unknown>,
  >(
    procedureName: string,
    params: TParams,
    isFunction = false,
  ): Promise<TResult> {
    const paramRecord = params as Record<string, unknown>;
    const paramNames = Object.keys(paramRecord);

    // Build parameter list in order expected by the procedure
    const paramPlaceholders = paramNames.map((_, i) => `$${i + 1}`).join(', ');

    // Use CALL for procedures (no return value), SELECT for functions (with return value)
    const query = isFunction
      ? `SELECT * FROM ${procedureName}(${paramPlaceholders})`
      : `CALL ${procedureName}(${paramPlaceholders})`;

    const values = Object.values(paramRecord);
    const result = await this.sqlClient.unsafe(
      query,
      values as Array<string | number | boolean | Date | null>,
    );

    // Emit event for real-time updates
    if (this.externalEventEmitter) {
      this.externalEventEmitter.emit(`${procedureName}:complete`, result);
    }

    return result as TResult;
  }

  /**
   * Execute a stored procedure that returns data
   */
  protected async callFunction<R>(
    functionName: string,
    params: Array<string | number | boolean | Date | null> = [],
  ): Promise<R> {
    const paramPlaceholders = params.map((_, i) => `$${i + 1}`).join(', ');
    const query = `SELECT ${functionName}(${paramPlaceholders})`;

    const result = await this.sqlClient.unsafe(query, params);
    return result[0][functionName] as R;
  }

  /**
   * Check if user has access to a resource
   * Layer 2: Repository-level security guard
   * Delegates to fn_user_can_access_budget() in database (same logic as Layer 1 middleware)
   */
  protected async checkAccess(
    userId: string,
    budgetId: string,
    permission: 'view' | 'edit' | 'owner' = 'view',
  ): Promise<boolean> {
    return this.callFunction<boolean>('fn_user_can_access_budget', [
      userId,
      budgetId,
      permission,
    ]);
  }

  /**
   * Execute operation with budget access check
   * Layer 2: Repository-level security guard
   *
   * Wraps repository operations in authorization logic.
   * Throws error if user lacks required permission.
   *
   * @param userId - PostgreSQL user ID (NOT Firebase UID)
   * @param budgetId - Budget UUID
   * @param permission - Required permission level ('view' | 'edit' | 'owner')
   * @param operation - Async function to execute if authorized
   * @returns Result of operation
   * @throws Error if access denied
   *
   * @example
   * ```typescript
   * // In account repository
   * async delete(userId: string, accountId: string): Promise<void> {
   *   const account = await this.findById(accountId);
   *   return this.executeWithBudgetAccess(
   *     userId,
   *     account.budget_id,
   *     'edit',
   *     async () => {
   *       await this.sqlClient`DELETE FROM accounts WHERE id = ${accountId}`;
   *     }
   *   );
   * }
   * ```
   */
  protected async executeWithBudgetAccess<R>(
    userId: string,
    budgetId: string,
    permission: 'view' | 'edit' | 'owner',
    operation: () => Promise<R>,
  ): Promise<R> {
    const hasAccess = await this.checkAccess(userId, budgetId, permission);

    if (!hasAccess) {
      throw new Error(
        `Access denied: User ${userId} lacks ${permission} permission for budget ${budgetId}`,
      );
    }

    return operation();
  }

  /**
   * Execute multiple operations in a transaction
   * This method properly manages PostgreSQL client for the transaction
   */
  protected async executeInTransaction<R>(
    callback: (txClient: postgres.TransactionSql) => Promise<R>,
  ): Promise<R> {
    // If we're already in a transaction, use the existing client
    if (this.transactionClient) {
      return callback(this.transactionClient);
    }

    // Create event queue for this transaction
    const eventQueue: DataChangeEvent[] = [];

    // Otherwise, start a new transaction
    const result = await transaction(async (txClient) => {
      // Create a new instance of this repository with the transaction client and event queue
      this.createTransactionalInstance(txClient, eventQueue);
      // Execute the callback with the transaction client
      return callback(txClient);
    });

    // Transaction committed successfully - now publish all queued events
    await this.flushQueuedEvents(eventQueue);

    return result;
  }

  /**
   * Create a new instance of this repository with a transaction client
   * This allows all repository methods to use the same transaction
   */
  protected createTransactionalInstance(
    txClient: postgres.TransactionSql,
    eventQueue?: DataChangeEvent[],
  ): this {
    // Get the constructor of the current class
    const RepositoryClass = this.constructor as new (
      options: RepositoryOptions,
    ) => this;

    // Create a new instance with the transaction client and event queue
    return new RepositoryClass({
      eventEmitter: this.externalEventEmitter,
      correlationId: this.correlationId,
      transactionClient: txClient,
      eventQueue,
      firebaseUid: this.firebaseUid,
    });
  }

  /**
   * Helper to check if we're in a transaction
   */
  protected isInTransaction(): boolean {
    return !!this.transactionClient;
  }

  /**
   * Execute a raw SQL query with proper client management
   */
  protected async executeQuery<R>(
    query: string,
    values: Array<string | number | boolean | Date | null> = [],
  ): Promise<R[]> {
    return this.sqlClient.unsafe(query, values) as Promise<R[]>;
  }

  /**
   * Static method to execute operations in a transaction across multiple repositories
   * This is useful for complex operations that span multiple repositories
   */
  public static async withTransaction<R>(
    callback: (
      txClient: postgres.TransactionSql,
      options: RepositoryOptions,
    ) => Promise<R>,
    options?: Omit<RepositoryOptions, 'transactionClient' | 'eventQueue'>,
  ): Promise<R> {
    // Create event queue for this transaction
    const eventQueue: DataChangeEvent[] = [];

    const result = await transaction(async (txClient) => {
      const txOptions: RepositoryOptions = {
        ...options,
        transactionClient: txClient,
        eventQueue,
      };
      return callback(txClient, txOptions);
    });

    // Transaction committed successfully - now publish all queued events
    if (eventQueue.length > 0) {
      // console.log(
      //   `!!! [BACKEND] Flushing ${eventQueue.length} queued events after transaction commit`,
      // );

      const { sseManager } = await import('../services/sse-manager');
      const { v4: uuidv4 } = await import('uuid');

      const publishPromises = eventQueue.map(async (event) => {
        try {
          await pubsubService.publishEvent(event);
          // console.log(
          //   '!!! [BACKEND] Queued event published to Pub/Sub successfully:',
          //   event.eventType,
          // );
        } catch {
          // console.warn(
          //   '!!! [BACKEND] Pub/Sub unavailable, using local SSE fallback for:',
          //   event.eventType,
          //   error,
          // );
          // Fallback: Send directly to local SSE manager
          await sseManager.handleDataChangeEvent({
            event,
            metadata: {
              eventId: uuidv4(),
              source: 'api',
              version: '1.0.0',
            },
          });
        }
      });

      await Promise.allSettled(publishPromises);
    }

    return result;
  }

  /**
   * Map fields from backend to frontend format
   */
  protected mapToFrontend<F>(
    data: unknown,
    entityType: keyof typeof mappers,
  ): F {
    return mappers[entityType].toFrontend(data) as F;
  }

  /**
   * Map fields from frontend to backend format
   */
  protected mapToBackend<B>(
    data: unknown,
    entityType: keyof typeof mappers,
  ): B {
    return mappers[entityType].toBackend(data) as B;
  }

  /**
   * Map array of results to frontend format
   */
  protected mapArrayToFrontend<F>(
    data: unknown[],
    entityType: keyof typeof mappers,
  ): F[] {
    return data.map((item) => this.mapToFrontend<F>(item, entityType));
  }

  /**
   * Emit an event for real-time updates (overrides EventEmitter.emit)
   */
  public emit(event: string | symbol, ...args: unknown[]): boolean {
    // Emit on both internal and external event emitters
    const internalResult = super.emit(event, ...args);
    if (this.externalEventEmitter && typeof event === 'string') {
      this.externalEventEmitter.emit(event, ...args);
    }
    return internalResult;
  }

  /**
   * Generate entity hash for change detection
   */
  protected async generateEntityHash(data: unknown): Promise<string> {
    return this.callFunction<string>('fn_generate_entity_hash', [
      JSON.stringify(data),
    ]);
  }

  /**
   * Normalize date to noon UTC for frontend compatibility
   * Frontend expects all dates at noon UTC for timezone-safe operations
   * PostgreSQL returns DATE fields at midnight UTC by default
   */
  protected normalizeDateToNoonUTC(
    date: Date | string | null | undefined,
  ): Date | null | undefined {
    if (!date) return date as null | undefined;

    const d = typeof date === 'string' ? new Date(date) : date;
    const normalized = new Date(
      Date.UTC(
        d.getUTCFullYear(),
        d.getUTCMonth(),
        d.getUTCDate(),
        12, // Set to noon UTC
        0,
        0,
        0,
      ),
    );
    return normalized;
  }

  /**
   * Clean up resources
   */
  public dispose(): void {
    // Override in subclasses if needed
  }
}
