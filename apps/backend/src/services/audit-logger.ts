/**
 * Audit Logger Service
 *
 * Non-blocking event logging for analytics tracking.
 * All operations are fire-and-forget to avoid adding latency to requests.
 *
 * Logs events to:
 * 1. Redis minute-bucket counters (real-time stats)
 * 2. Redis HyperLogLog (MAU/MAB unique counts)
 * 3. Redis audit buffer (batch insert to PostgreSQL)
 */

import {
  statsRedisService,
  type AuditEvent,
  type CounterMetric,
} from './stats-redis';

// Action types that can be logged
export type AuditAction =
  | 'user_login'
  | 'user_signup'
  | 'account_deleted'
  | 'account_disabled'
  | 'account_enabled'
  | 'budget_created'
  | 'budget_deleted'
  | 'budget_accessed';

// Parameters for logging an audit event
export interface LogEventParams {
  userId: string;
  action: AuditAction;
  resourceId?: string;
  ipAddress?: string;
  userAgent?: string;
  correlationId?: string;
  metadata?: Record<string, unknown>;
}

/**
 * Audit Logger - static class for fire-and-forget event logging
 */
export class AuditLogger {
  /**
   * Log an audit event (fire-and-forget, non-blocking)
   *
   * @param params Event parameters
   *
   * @example
   * // Log user login
   * AuditLogger.log({
   *   userId: pgUserId,
   *   action: 'user_login',
   *   ipAddress: c.req.header('x-forwarded-for')?.split(',')[0]?.trim(),
   *   userAgent: c.req.header('user-agent'),
   * });
   *
   * @example
   * // Log budget access
   * AuditLogger.log({
   *   userId: pgUserId,
   *   action: 'budget_accessed',
   *   resourceId: budgetId,
   * });
   */
  public static log(params: LogEventParams): void {
    // Fire and forget - don't await
    AuditLogger.logAsync(params).catch((err) => {
      console.error('AuditLogger error:', err);
    });
  }

  /**
   * Internal async implementation
   */
  private static async logAsync(params: LogEventParams): Promise<void> {
    const {
      userId,
      action,
      resourceId,
      ipAddress,
      userAgent,
      correlationId,
      metadata,
    } = params;

    // 1. Increment Redis minute-bucket counter
    await statsRedisService.incrementCounter(action as CounterMetric);

    // 2. Add to HyperLogLog for unique counts
    if (action === 'user_login' || action === 'user_signup') {
      // Track MAU (Monthly Active Users)
      await statsRedisService.addToUniqueSet('mau', userId);
    }

    if (action === 'budget_accessed' && resourceId) {
      // Track MAB (Monthly Active Budgets)
      await statsRedisService.addToUniqueSet('mab', resourceId);
    }

    // 3. Buffer event for batch insert to PostgreSQL
    const event: AuditEvent = {
      id: crypto.randomUUID(),
      userId,
      action,
      resource: AuditLogger.getResourceFromAction(action),
      resourceId: resourceId ?? undefined,
      ipAddress: ipAddress ?? undefined,
      userAgent: userAgent ?? undefined,
      correlationId: correlationId ?? undefined,
      metadata: metadata ?? undefined,
      createdAt: new Date().toISOString(),
    };

    await statsRedisService.bufferAuditEvent(event);
  }

  /**
   * Get resource type from action
   */
  private static getResourceFromAction(action: AuditAction): string {
    switch (action) {
      case 'user_login':
      case 'user_signup':
      case 'account_deleted':
      case 'account_disabled':
      case 'account_enabled':
        return 'user';
      case 'budget_created':
      case 'budget_deleted':
      case 'budget_accessed':
        return 'budget';
      default:
        return 'unknown';
    }
  }

  /**
   * Log a user login event
   * Convenience method with proper typing
   */
  public static logLogin(params: {
    userId: string;
    ipAddress?: string;
    userAgent?: string;
    correlationId?: string;
  }): void {
    AuditLogger.log({
      ...params,
      action: 'user_login',
    });
  }

  /**
   * Log a user signup event
   * Convenience method with proper typing
   */
  public static logSignup(params: {
    userId: string;
    ipAddress?: string;
    userAgent?: string;
    correlationId?: string;
  }): void {
    AuditLogger.log({
      ...params,
      action: 'user_signup',
    });
  }

  /**
   * Log a budget access event
   * Convenience method with proper typing
   */
  public static logBudgetAccess(params: {
    userId: string;
    budgetId: string;
    correlationId?: string;
  }): void {
    AuditLogger.log({
      userId: params.userId,
      action: 'budget_accessed',
      resourceId: params.budgetId,
      correlationId: params.correlationId,
    });
  }

  /**
   * Log a budget created event
   * Convenience method with proper typing
   */
  public static logBudgetCreated(params: {
    userId: string;
    budgetId: string;
    correlationId?: string;
  }): void {
    AuditLogger.log({
      userId: params.userId,
      action: 'budget_created',
      resourceId: params.budgetId,
      correlationId: params.correlationId,
    });
  }

  /**
   * Log an account deleted event
   * Convenience method with proper typing
   */
  public static logAccountDeleted(params: {
    userId: string;
    ipAddress?: string;
    userAgent?: string;
    correlationId?: string;
    metadata?: Record<string, unknown>;
  }): void {
    AuditLogger.log({
      ...params,
      action: 'account_deleted',
    });
  }

  /**
   * Log an account disabled (banned) event
   * Convenience method with proper typing
   */
  public static logAccountDisabled(params: {
    userId: string;
    correlationId?: string;
    metadata?: Record<string, unknown>;
  }): void {
    AuditLogger.log({
      ...params,
      action: 'account_disabled',
    });
  }

  /**
   * Log an account re-enabled event
   * Convenience method with proper typing
   */
  public static logAccountEnabled(params: {
    userId: string;
    correlationId?: string;
    metadata?: Record<string, unknown>;
  }): void {
    AuditLogger.log({
      ...params,
      action: 'account_enabled',
    });
  }

  /**
   * Log a budget deleted event
   * Convenience method with proper typing
   */
  public static logBudgetDeleted(params: {
    userId: string;
    budgetId: string;
    correlationId?: string;
  }): void {
    AuditLogger.log({
      userId: params.userId,
      action: 'budget_deleted',
      resourceId: params.budgetId,
      correlationId: params.correlationId,
    });
  }
}
