import { sql, transaction } from '../db/config';
import { EventEmitter } from 'events';
import { randomUUID } from 'crypto';
import { mappers } from '../utils/field-mappers';
import { redisService } from '../services/redis';
import type { QueryConditions } from '../types/repository-types';
import type { DataChangeEvent } from '../types/events';
import type postgres from 'postgres';
import type { BudgetPermission } from '@my-eb-app/shared';
import { ACCESS_TYPE } from '@my-eb-app/shared';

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
  protected eventQueue?: DataChangeEvent[];
  private suppressEvents: boolean;
  protected firebaseUid?: string; // Firebase UID for SSE event routing
  // Per-request cache (repository instances are per-request): budget
  // access_type + SSE recipients, one DB round-trip per budget per request.
  private budgetAccessInfoCache = new Map<
    string,
    { accessType: number | null; firebaseUids: string[] }
  >();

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
   * Publish a data change event to Redis
   * This method should be called instead of emit() for events that need to be broadcast
   * If in a transaction, events are queued and published after commit
   * If suppressEvents is true, events are not published (useful for bulk operations)
   */
  protected async publishEvent(event: DataChangeEvent): Promise<void> {
    // Skip event publishing if suppressed
    if (this.suppressEvents) {
      return;
    }

    // Add correlation ID if available
    if (this.correlationId) {
      event.correlationId = this.correlationId;
    }

    // Generate unique event ID for acknowledgment system
    const eventId = randomUUID();

    // Check if this is a public budget (skip pending storage for scalability)
    const budgetId =
      'budgetId' in event
        ? (event as { budgetId?: string }).budgetId
        : undefined;
    // Publish sites call getBudgetUserIds for recipients first, which caches
    // access_type for this request; the per-event SELECT (which also ran
    // inside open transactions, extending lock windows) only happens on a
    // cache miss (B-M3/S-M1).
    const cachedInfo = budgetId
      ? this.budgetAccessInfoCache.get(budgetId)
      : undefined;
    const skipPendingStorage = cachedInfo
      ? cachedInfo.accessType === ACCESS_TYPE.PUBLIC
      : await this.isPublicBudget(budgetId);

    // Add metadata for event acknowledgment system
    const eventWithMetadata = {
      ...event,
      metadata: {
        eventId,
        source: 'api' as const,
        version: '1.0',
        skipPendingStorage,
      },
    };

    // If we're in a transaction, queue the event for later
    if (this.eventQueue) {
      this.eventQueue.push(eventWithMetadata);
      return;
    }

    // Publish to Redis (broadcasts to all instances)
    // Don't await - this runs in background and won't block the response
    (async () => {
      try {
        await redisService.publish('data-changes', eventWithMetadata);
        console.log('Event published to Redis:', event.eventType);
      } catch (error) {
        console.error('Failed to publish to Redis:', error);
      }
    })();
  }

  /**
   * Check if a budget is public (used to skip pending event storage for scalability)
   */
  private async isPublicBudget(budgetId?: string): Promise<boolean> {
    if (!budgetId) return false;

    try {
      // row-security-ignore: Only checks access_type for SSE optimization, not returning user data.
      // Public budgets (access_type=3) are accessible to everyone by definition.
      const [budget] = await this.sqlClient`
        SELECT access_type FROM budgets WHERE id = ${budgetId}::uuid
      `;
      return budget?.access_type === 3; // ACCESS_TYPE.PUBLIC (1=PRIVATE, 2=SHARED, 3=PUBLIC)
    } catch (error) {
      // On error, default to storing pending events (safer)
      console.error(
        '[SSE] Failed to check budget type, defaulting to private:',
        error,
      );
      return false;
    }
  }

  /**
   * Flush queued events after transaction commits
   */
  private async flushQueuedEvents(
    eventQueue: DataChangeEvent[],
  ): Promise<void> {
    if (eventQueue.length === 0) return;

    // Publish all queued events to Redis
    const publishPromises = eventQueue.map(async (event) => {
      try {
        await redisService.publish('data-changes', event);
        console.info('[SSE] Queued event published to Redis:', event.eventType);
      } catch (error) {
        console.error('Failed to publish queued event:', error);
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
   * Validate SQL identifier (table name, column name, etc.)
   * Prevents SQL injection by ensuring identifiers only contain safe characters
   *
   * SECURITY: PostgreSQL doesn't support parameterized identifiers, so we use strict validation
   */
  private validateIdentifier(identifier: string, identifierType: string): void {
    // Allow only alphanumeric characters, underscores, and dots (for schema.table)
    // This matches PostgreSQL's unquoted identifier rules
    if (
      !/^[a-zA-Z_][a-zA-Z0-9_]*(\.[a-zA-Z_][a-zA-Z0-9_]*)*$/.test(identifier)
    ) {
      throw new Error(
        `Invalid ${identifierType}: "${identifier}". Must contain only letters, numbers, and underscores.`,
      );
    }
  }

  /**
   * Execute a SELECT query using a view and return mapped results
   *
   * SECURITY: View names and column names are validated to prevent SQL injection
   * since PostgreSQL doesn't support parameterized identifiers
   */
  protected async queryView<R = T>(
    viewName: string,
    conditions: QueryConditions = {},
    orderBy?: string,
    limit?: number,
  ): Promise<R[]> {
    // Validate view name to prevent SQL injection
    this.validateIdentifier(viewName, 'view name');

    // sql-injection-ignore: viewName validated above; building query with validated identifiers and $1, $2 placeholders below
    let query = `SELECT * FROM ${viewName}`;

    const whereClauses: string[] = [];
    const values: Array<string | number | boolean | Date | null> = [];
    let paramIndex = 1;

    // Build WHERE clause
    for (const [key, value] of Object.entries(conditions)) {
      if (value !== undefined) {
        // Validate column name to prevent SQL injection
        this.validateIdentifier(key, 'column name');
        whereClauses.push(`${key} = $${paramIndex}`);
        values.push(value);
        paramIndex++;
      }
    }

    if (whereClauses.length > 0) {
      query += ` WHERE ${whereClauses.join(' AND ')}`;
    }

    if (orderBy) {
      // Validate ORDER BY column to prevent SQL injection
      // Support "column" or "column ASC/DESC"
      const orderByParts = orderBy.trim().split(/\s+/);
      this.validateIdentifier(orderByParts[0], 'ORDER BY column');
      if (orderByParts.length > 1) {
        const direction = orderByParts[1].toUpperCase();
        if (direction !== 'ASC' && direction !== 'DESC') {
          throw new Error(
            `Invalid ORDER BY direction: "${orderByParts[1]}". Must be ASC or DESC.`,
          );
        }
      }
      // sql-injection-ignore: orderBy validated above with validateIdentifier() and direction whitelist (ASC/DESC only)
      query += ` ORDER BY ${orderBy}`;
    }

    if (limit !== undefined) {
      // LIMIT can be parameterized
      query += ` LIMIT $${paramIndex}`;
      values.push(limit);
    }

    // sql-injection-ignore: Query uses $1, $2 placeholders built dynamically above; values properly parameterized
    const results = await this.sqlClient.unsafe(query, values);
    return results as unknown as R[];
  }

  /**
   * Execute a stored procedure (using CALL for procedures, SELECT for functions)
   *
   * SECURITY: Procedure/function names are validated to prevent SQL injection
   * since PostgreSQL doesn't support parameterized identifiers
   */
  protected async callProcedure<
    TResult = unknown,
    TParams = Record<string, unknown>,
  >(
    procedureName: string,
    params: TParams,
    isFunction = false,
  ): Promise<TResult> {
    // Validate procedure/function name to prevent SQL injection
    this.validateIdentifier(
      procedureName,
      isFunction ? 'function name' : 'procedure name',
    );

    const paramRecord = params as Record<string, unknown>;
    const paramNames = Object.keys(paramRecord);

    // Build parameter list in order expected by the procedure
    const paramPlaceholders = paramNames.map((_, i) => `$${i + 1}`).join(', ');

    // Use CALL for procedures (no return value), SELECT for functions (with return value)
    const query = isFunction
      ? `SELECT * FROM ${procedureName}(${paramPlaceholders})` /* sql-injection-ignore: procedureName validated above */
      : `CALL ${procedureName}(${paramPlaceholders})`; /* sql-injection-ignore: procedureName validated above */

    const values = Object.values(paramRecord);
    // sql-injection-ignore: procedureName validated above; query uses $1, $2 placeholders; values properly parameterized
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
   * Execute a stored procedure that returns a SCALAR value.
   *
   * SCALAR ONLY. This builds `SELECT fn(...)`, which calls the function in the
   * select list. For a function declared `RETURNS TABLE`, that yields a single
   * composite column rather than the named columns, so destructuring the
   * result gives `undefined` for every field, with no error raised anywhere.
   * Four callers had this defect (`fn_theme_usage`, `fn_icon_set_usage`,
   * `fn_get_theme_version`, `fn_get_theme_list_version`); the usage pair
   * silently disabled the "in use" delete warnings for themes and icon sets.
   *
   * For a `RETURNS TABLE` function, query it directly instead:
   *   this.sqlClient`SELECT * FROM fn_name(${a}, ${b})`
   *
   * SECURITY: Function names are validated to prevent SQL injection
   * since PostgreSQL doesn't support parameterized identifiers
   */
  protected async callFunction<R>(
    functionName: string,
    params: Array<string | number | boolean | Date | null> = [],
  ): Promise<R> {
    // Validate function name to prevent SQL injection
    this.validateIdentifier(functionName, 'function name');

    const paramPlaceholders = params.map((_, i) => `$${i + 1}`).join(', ');
    // sql-injection-ignore: functionName validated above; paramPlaceholders are $1, $2, etc. (safe)
    const query = `SELECT ${functionName}(${paramPlaceholders})`;

    // sql-injection-ignore: functionName validated above; query uses $1, $2 placeholders; params properly parameterized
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
    permission: BudgetPermission = 'view',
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
   * @param permission - Required permission level (BudgetPermission)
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
    permission: BudgetPermission,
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
   * Rethrow a Postgres unique-constraint violation (error code 23505) as a
   * user-facing Error with the given message; rethrow everything else
   * unchanged. For deliberate check-and-retry handling of 23505 (e.g. the
   * signup race in user.repository), handle the error inline instead.
   */
  protected rethrowUniqueViolation(error: unknown, message: string): never {
    if (
      error &&
      typeof error === 'object' &&
      'code' in error &&
      error.code === '23505'
    ) {
      throw new Error(message);
    }
    throw error;
  }

  /**
   * Get list of Firebase UIDs for ALL users who should receive SSE events for a budget.
   * - For private/shared budgets: returns budget_access users (owners + shared users)
   * - For public budgets: returns budget_access users (owner) + public_budget_users (subscribers)
   * Defense-in-depth: Verifies caller has access before revealing shared users list
   * @param pgUserId - PostgreSQL user ID to verify caller access
   * @param budgetId - Budget ID to get users for
   */
  protected async getBudgetUserIds(
    pgUserId: string,
    budgetId: string,
  ): Promise<string[]> {
    return (await this.getBudgetAccessInfo(pgUserId, budgetId)).firebaseUids;
  }

  /**
   * Resolve a budget's access_type and SSE recipient list in ONE query,
   * cached per repository instance (instances are per-request, so the cache
   * lives exactly one request). Previously this was 2-3 round-trips per
   * published event, repeated per event, plus a separate access_type query
   * in publishEvent (S-M1/B-M3).
   */
  protected async getBudgetAccessInfo(
    pgUserId: string,
    budgetId: string,
  ): Promise<{ accessType: number | null; firebaseUids: string[] }> {
    const cached = this.budgetAccessInfoCache.get(budgetId);
    if (cached) {
      return cached;
    }

    // Caller-access check, access_type, and recipient list in one statement.
    // budget_row enforces RLS (caller must have direct or public-subscriber
    // access); recipients are empty when that check fails. Public budgets
    // additionally include subscribers from public_budget_users.
    // row-security-ignore: Caller access verified by the budget_row CTE in the same statement
    const rows = await this.sqlClient<
      Array<{ access_type: number; firebase_uid: string }>
    >`
      WITH budget_row AS (
        SELECT b.access_type FROM budgets b
        WHERE b.id = ${budgetId}::uuid
          AND (
            EXISTS (
              SELECT 1 FROM budget_access ba
              WHERE ba.budget_id = b.id
                AND ba.shared_with_user_id = ${pgUserId}::uuid
                AND ba.accepted_at IS NOT NULL
            )
            OR EXISTS (
              SELECT 1 FROM public_budget_users pbu
              WHERE pbu.budget_id = b.id
                AND pbu.user_id = ${pgUserId}::uuid
            )
          )
      )
      SELECT br.access_type, u.firebase_uid
      FROM budget_row br
      CROSS JOIN LATERAL (
        SELECT DISTINCT u.firebase_uid
        FROM budget_access ba
        INNER JOIN users u ON u.id = ba.shared_with_user_id
        WHERE ba.budget_id = ${budgetId}::uuid
          AND ba.shared_with_user_id IS NOT NULL
          AND ba.accepted_at IS NOT NULL
          AND (ba.expires_at IS NULL OR ba.expires_at > NOW())

        UNION

        SELECT DISTINCT u.firebase_uid
        FROM public_budget_users pbu
        INNER JOIN users u ON u.id = pbu.user_id
        WHERE pbu.budget_id = ${budgetId}::uuid
          AND br.access_type = ${ACCESS_TYPE.PUBLIC}
      ) u
    `;

    const info =
      rows.length === 0
        ? // No access (or budget gone): same empty result the old code
          // returned. Not cached so a permission grant inside this request
          // is not masked.
          { accessType: null, firebaseUids: [] }
        : {
            accessType: rows[0].access_type,
            firebaseUids: rows.map((r) => r.firebase_uid),
          };

    if (rows.length > 0) {
      this.budgetAccessInfoCache.set(budgetId, info);
    }
    return info;
  }

  /**
   * Execute operations in a transaction context (like C# TransactionScope)
   *
   * Inside the callback, this.sqlClient is automatically transactional.
   * Child repos MUST pass both transactionClient AND eventQueue to share the context.
   * Missing eventQueue causes SSE events to fire before commit (phantom data on rollback).
   *
   * @example
   * await this.executeInTransaction(async () => {
   *   await this.sqlClient`INSERT INTO ...`;
   *   await this.sqlClient`UPDATE ...`;
   * });
   */
  protected async executeInTransaction<R>(
    callback: () => Promise<R>,
  ): Promise<R> {
    // Already in transaction - just run callback
    if (this.transactionClient) {
      return callback();
    }

    const eventQueue: DataChangeEvent[] = [];
    const originalSqlClient = this.sqlClient;
    const originalEventQueue = this.eventQueue;

    let result: R;
    try {
      result = await transaction(async (txClient) => {
        // Bind transaction context - this.sqlClient becomes transactional
        this.transactionClient = txClient;
        this.sqlClient = txClient;
        this.eventQueue = eventQueue;
        return callback();
      });
    } finally {
      // Restore original state
      this.transactionClient = undefined;
      this.sqlClient = originalSqlClient;
      this.eventQueue = originalEventQueue;
    }

    await this.flushQueuedEvents(eventQueue);
    return result;
  }

  /**
   * Name the user this transaction writes for, so row triggers can record who
   * made a change (today: `accounts.last_modified_by`, migration 154, read back
   * when an account save hits a version conflict).
   *
   * The setting is TRANSACTION-local (`set_config(..., true)`): it ends with the
   * transaction, so a pooled connection can never carry one user's id into a
   * later system write. That is also why this refuses to run outside a
   * transaction: on the shared pool the setting would land on whichever
   * connection ran it and be gone before the UPDATE, silently attributing
   * nothing. Call it inside `executeInTransaction` before the UPDATE.
   *
   * @param pgUserId - PostgreSQL user ID of the acting user (never a Firebase UID)
   */
  protected async setTransactionActor(pgUserId: string): Promise<void> {
    if (!this.transactionClient) {
      throw new Error(
        'setTransactionActor must run inside a transaction: the actor setting is transaction-local.',
      );
    }
    await this.transactionClient`
      SELECT set_config('app.actor_user_id', ${pgUserId}, true)
    `;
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
    // sql-injection-ignore: Caller responsible for query construction with $1, $2 placeholders; values properly parameterized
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
      const publishPromises = eventQueue.map(async (event) => {
        try {
          await redisService.publish('data-changes', event);
        } catch (error) {
          console.error('Failed to publish queued event:', error);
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
   * Format a date for binding INSIDE a Postgres array parameter (e.g.
   * `${dates}::date[]`).
   *
   * The `postgres` (porsager) client cannot serialize a JavaScript `Date[]`
   * into a `::date[]` array: it binds the array as a single scalar timestamptz,
   * which Postgres then refuses to cast to `date[]` (SQLSTATE 42846,
   * "cannot cast type timestamp with time zone to date[]") and the whole
   * statement throws. Scalar date binds (`${oneDate}`) are unaffected; only
   * arrays hit this. So every date placed inside an array param MUST be a
   * string, not a Date.
   *
   * Returns the UTC calendar date as `YYYY-MM-DD`. The pool runs with
   * `timezone: 'UTC'`, so the UTC date is the stored date-only value and this
   * matches both the app's noon-UTC convention and the pre-array scalar bind.
   */
  protected toDateArrayParam(
    date: Date | string | null | undefined,
  ): string | null {
    if (!date) return null;
    const d = typeof date === 'string' ? new Date(date) : date;
    return d.toISOString().slice(0, 10);
  }

  /**
   * Clean up resources
   */
  public dispose(): void {
    // Override in subclasses if needed
  }
}
