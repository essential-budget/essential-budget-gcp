/**
 * PlaidMetrics - Structured logging for Plaid integration monitoring
 *
 * Emits JSON logs that can be parsed by Cloud Logging/BigQuery for:
 * - API call performance tracking
 * - Connection event monitoring
 * - Rate limit alerting
 * - Error rate dashboards
 */

export type PlaidApiEndpoint =
  | '/link/token/create'
  | '/item/public_token/exchange'
  | '/transactions/sync'
  | '/accounts/balance/get'
  | '/accounts/get'
  | '/item/remove';

export type PlaidConnectionEvent =
  | 'connected'
  | 'disconnected'
  | 'reauth_required'
  | 'reauth_completed';

export type PlaidErrorCode =
  | 'ITEM_LOGIN_REQUIRED'
  | 'RATE_LIMIT_EXCEEDED'
  | 'INSTITUTION_DOWN'
  | 'INVALID_ACCESS_TOKEN'
  | 'UNKNOWN';

export const plaidMetrics = {
  /**
   * Track Plaid API call
   * Use for monitoring latency, success rates, and identifying slow endpoints
   */
  trackApiCall(
    endpoint: PlaidApiEndpoint,
    success: boolean,
    durationMs: number,
    errorCode?: PlaidErrorCode,
  ): void {
    const metric = {
      type: 'plaid_api_call',
      endpoint,
      success,
      durationMs,
      errorCode: errorCode ?? null,
      timestamp: Date.now(),
    };

    // Use console.log for structured JSON (picked up by Cloud Logging)
    console.log(JSON.stringify(metric));
  },

  /**
   * Track connection lifecycle events
   * Use for monitoring connection health and re-auth frequency
   */
  trackConnection(
    event: PlaidConnectionEvent,
    itemId: string,
    institutionName?: string,
  ): void {
    const metric = {
      type: 'plaid_connection_event',
      event,
      itemId,
      institutionName: institutionName ?? null,
      timestamp: Date.now(),
    };

    console.log(JSON.stringify(metric));
  },

  /**
   * Track rate limit events
   * Use for alerting when approaching Plaid's limits
   */
  trackRateLimit(
    endpoint: PlaidApiEndpoint,
    currentCount: number,
    limit: number,
  ): void {
    const metric = {
      type: 'plaid_rate_limit',
      endpoint,
      currentCount,
      limit,
      percentUsed: Math.round((currentCount / limit) * 100),
      timestamp: Date.now(),
    };

    console.log(JSON.stringify(metric));
  },

  /**
   * Track transaction sync events
   * Use for monitoring sync performance and data volume
   */
  trackTransactionSync(
    itemId: string,
    accountCount: number,
    newTransactions: number,
    modifiedTransactions: number,
    removedTransactions: number,
    durationMs: number,
  ): void {
    const metric = {
      type: 'plaid_transaction_sync',
      itemId,
      accountCount,
      newTransactions,
      modifiedTransactions,
      removedTransactions,
      totalProcessed:
        newTransactions + modifiedTransactions + removedTransactions,
      durationMs,
      timestamp: Date.now(),
    };

    console.log(JSON.stringify(metric));
  },

  /**
   * Track balance fetch events
   * Use for monitoring cache effectiveness and API usage
   */
  trackBalanceFetch(
    accountCount: number,
    fromCache: number,
    fromApi: number,
    durationMs: number,
  ): void {
    const metric = {
      type: 'plaid_balance_fetch',
      accountCount,
      fromCache,
      fromApi,
      cacheHitRate:
        accountCount > 0 ? Math.round((fromCache / accountCount) * 100) : 0,
      durationMs,
      timestamp: Date.now(),
    };

    console.log(JSON.stringify(metric));
  },

  /**
   * Track encryption operations
   * Use for security auditing (without logging sensitive data)
   */
  trackEncryption(
    operation: 'encrypt' | 'decrypt',
    success: boolean,
    durationMs: number,
  ): void {
    const metric = {
      type: 'plaid_encryption',
      operation,
      success,
      durationMs,
      timestamp: Date.now(),
    };

    console.log(JSON.stringify(metric));
  },
};
