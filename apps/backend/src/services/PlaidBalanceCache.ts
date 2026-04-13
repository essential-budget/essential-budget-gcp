/**
 * PlaidBalanceCache caches Plaid account balances in Redis.
 *
 * Reduces Plaid API calls by caching balance data with a 1-hour TTL.
 * Balances don't need real-time accuracy for most use cases.
 *
 * Redis Key Pattern: plaid:balance:{accountId}
 * TTL: 1 hour (3600 seconds)
 */
import { redisService } from './redis';

const TTL_SECONDS = 3600; // 1 hour

export interface CachedBalance {
  current: number; // In minor units (cents)
  available: number | null;
  limit: number | null;
  cachedAt: string; // ISO timestamp
}

export class PlaidBalanceCache {
  /**
   * Gets cached balance for an account
   * @returns Cached balance or null if not cached/expired
   */
  async getBalance(accountId: string): Promise<CachedBalance | null> {
    const redis = redisService.getPublisher();
    const key = this.getKey(accountId);

    try {
      const data = await redis.get(key);

      if (!data) {
        return null;
      }

      return JSON.parse(data) as CachedBalance;
    } catch (error) {
      console.error('[PlaidBalanceCache] Failed to get balance:', error);
      return null;
    }
  }

  /**
   * Gets cached balances for multiple accounts
   * @returns Map of accountId -> CachedBalance (missing entries = not cached)
   */
  async getBalances(accountIds: string[]): Promise<Map<string, CachedBalance>> {
    if (accountIds.length === 0) {
      return new Map();
    }

    const redis = redisService.getPublisher();
    const keys = accountIds.map((id) => this.getKey(id));
    const result = new Map<string, CachedBalance>();

    try {
      const values = await redis.mget(...keys);

      for (let i = 0; i < accountIds.length; i++) {
        const data = values[i];
        if (data) {
          try {
            result.set(accountIds[i], JSON.parse(data));
          } catch {
            // Skip invalid entries
          }
        }
      }
    } catch (error) {
      console.error('[PlaidBalanceCache] Failed to get balances:', error);
    }

    return result;
  }

  /**
   * Caches a balance
   */
  async setBalance(accountId: string, balance: CachedBalance): Promise<void> {
    const redis = redisService.getPublisher();
    const key = this.getKey(accountId);

    try {
      await redis.setex(key, TTL_SECONDS, JSON.stringify(balance));
    } catch (error) {
      console.error('[PlaidBalanceCache] Failed to set balance:', error);
    }
  }

  /**
   * Caches multiple balances
   */
  async setBalances(balances: Map<string, CachedBalance>): Promise<void> {
    if (balances.size === 0) {
      return;
    }

    const redis = redisService.getPublisher();

    try {
      const pipeline = redis.pipeline();

      for (const [accountId, balance] of balances) {
        const key = this.getKey(accountId);
        pipeline.setex(key, TTL_SECONDS, JSON.stringify(balance));
      }

      await pipeline.exec();
    } catch (error) {
      console.error('[PlaidBalanceCache] Failed to set balances:', error);
    }
  }

  /**
   * Invalidates cache for an account
   */
  async invalidate(accountId: string): Promise<void> {
    const redis = redisService.getPublisher();
    const key = this.getKey(accountId);

    try {
      await redis.del(key);
    } catch (error) {
      console.error('[PlaidBalanceCache] Failed to invalidate:', error);
    }
  }

  /**
   * Invalidates cache for multiple accounts
   */
  async invalidateAll(accountIds: string[]): Promise<void> {
    if (accountIds.length === 0) {
      return;
    }

    const redis = redisService.getPublisher();
    const keys = accountIds.map((id) => this.getKey(id));

    try {
      await redis.del(...keys);
    } catch (error) {
      console.error('[PlaidBalanceCache] Failed to invalidate all:', error);
    }
  }

  private getKey(accountId: string): string {
    return `plaid:balance:${accountId}`;
  }
}

let _balanceCache: PlaidBalanceCache | null = null;

/**
 * Get balance cache singleton
 */
export function getPlaidBalanceCache(): PlaidBalanceCache {
  if (!_balanceCache) {
    _balanceCache = new PlaidBalanceCache();
  }
  return _balanceCache;
}
