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
}

export abstract class BaseRepository<T> extends EventEmitter {
  private externalEventEmitter?: EventEmitter;
  protected correlationId?: string;
  protected transactionClient?: postgres.TransactionSql;
  protected sqlClient: postgres.Sql | postgres.TransactionSql;

  constructor(options?: RepositoryOptions) {
    super();
    // Allow external event emitter for centralized event handling
    if (options?.eventEmitter) {
      this.externalEventEmitter = options.eventEmitter;
      this.setMaxListeners(100); // Increase listener limit for SSE connections
    }
    this.correlationId = options?.correlationId;
    this.transactionClient = options?.transactionClient;
    // Use transaction client if provided, otherwise use the default sql client
    this.sqlClient = options?.transactionClient || sql;
  }

  /**
   * Publish a data change event to Pub/Sub
   * This method should be called instead of emit() for events that need to be broadcast
   */
  protected async publishEvent(event: DataChangeEvent): Promise<void> {
    // Add correlation ID if available
    if (this.correlationId) {
      event.correlationId = this.correlationId;
    }

    // Emit locally immediately for backward compatibility
    this.emit(event.eventType, event);

    // Publish to Pub/Sub asynchronously (fire-and-forget)
    // Don't await - this runs in background and won't block the response
    pubsubService.publishEvent(event).catch((error) => {
      console.error('Failed to publish event to Pub/Sub:', error);
    });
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
    limit?: number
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
  protected async callProcedure<TResult = unknown, TParams = Record<string, unknown>>(
    procedureName: string,
    params: TParams,
    isFunction = false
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
    const result = await this.sqlClient.unsafe(query, values as Array<string | number | boolean | Date | null>);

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
    params: Array<string | number | boolean | Date | null> = []
  ): Promise<R> {
    const paramPlaceholders = params.map((_, i) => `$${i + 1}`).join(', ');
    const query = `SELECT ${functionName}(${paramPlaceholders})`;

    const result = await this.sqlClient.unsafe(query, params);
    return result[0][functionName] as R;
  }

  /**
   * Check if user has access to a resource
   */
  protected async checkAccess(
    userId: string,
    budgetId: string,
    permission: 'view' | 'edit' | 'admin' = 'view'
  ): Promise<boolean> {
    return this.callFunction<boolean>(
      'fn_user_can_access_budget',
      [userId, budgetId, permission]
    );
  }

  /**
   * Execute multiple operations in a transaction
   * This method properly manages PostgreSQL client for the transaction
   */
  protected async executeInTransaction<R>(
    callback: (txClient: postgres.TransactionSql) => Promise<R>
  ): Promise<R> {
    // If we're already in a transaction, use the existing client
    if (this.transactionClient) {
      return callback(this.transactionClient);
    }

    // Otherwise, start a new transaction
    return transaction(async (txClient) => {
      // Create a new instance of this repository with the transaction client
      this.createTransactionalInstance(txClient);
      // Execute the callback with the transaction client
      return callback(txClient);
    });
  }

  /**
   * Create a new instance of this repository with a transaction client
   * This allows all repository methods to use the same transaction
   */
  protected createTransactionalInstance(txClient: postgres.TransactionSql): this {
    // Get the constructor of the current class
    const RepositoryClass = this.constructor as new (options: RepositoryOptions) => this;

    // Create a new instance with the transaction client
    return new RepositoryClass({
      eventEmitter: this.externalEventEmitter,
      correlationId: this.correlationId,
      transactionClient: txClient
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
    values: Array<string | number | boolean | Date | null> = []
  ): Promise<R[]> {
    return this.sqlClient.unsafe(query, values) as Promise<R[]>;
  }

  /**
   * Static method to execute operations in a transaction across multiple repositories
   * This is useful for complex operations that span multiple repositories
   */
  public static async withTransaction<R>(
    callback: (txClient: postgres.TransactionSql, options: RepositoryOptions) => Promise<R>,
    options?: Omit<RepositoryOptions, 'transactionClient'>
  ): Promise<R> {
    return transaction(async (txClient) => {
      const txOptions: RepositoryOptions = {
        ...options,
        transactionClient: txClient
      };
      return callback(txClient, txOptions);
    });
  }

  /**
   * Map fields from backend to frontend format
   */
  protected mapToFrontend<F>(
    data: unknown,
    entityType: keyof typeof mappers
  ): F {
    return mappers[entityType].toFrontend(data) as F;
  }

  /**
   * Map fields from frontend to backend format
   */
  protected mapToBackend<B>(
    data: unknown,
    entityType: keyof typeof mappers
  ): B {
    return mappers[entityType].toBackend(data) as B;
  }

  /**
   * Map array of results to frontend format
   */
  protected mapArrayToFrontend<F>(
    data: unknown[],
    entityType: keyof typeof mappers
  ): F[] {
    return data.map(item => this.mapToFrontend<F>(item, entityType));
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
   * Get next sort order for a collection
   */
  protected async getNextSortOrder(
    tableName: string,
    filterColumn: string,
    filterValue: string
  ): Promise<number> {
    return this.callFunction<number>(
      'fn_get_next_sort_order',
      [tableName, filterColumn, filterValue]
    );
  }

  /**
   * Generate entity hash for change detection
   */
  protected async generateEntityHash(data: unknown): Promise<string> {
    return this.callFunction<string>(
      'fn_generate_entity_hash',
      [JSON.stringify(data)]
    );
  }

  /**
   * Clean up resources
   */
  public dispose(): void {
    // Override in subclasses if needed
  }
}