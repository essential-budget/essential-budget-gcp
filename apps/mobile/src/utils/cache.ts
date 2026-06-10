/**
 * Cache Utility
 *
 * Provides Capacitor Preferences-based caching with TTL support.
 * Single Responsibility: Cache management
 */

import { StorageUtils } from '@/core/utils/StorageUtils';

interface CacheEntry<T> {
  data: T;
  timestamp: number;
  ttl: number; // Time to live in milliseconds
}

/**
 * Set item in cache with TTL
 */
export async function setCacheItem<T>(
  key: string,
  data: T,
  ttlMs: number,
): Promise<void> {
  try {
    const entry: CacheEntry<T> = {
      data,
      timestamp: Date.now(),
      ttl: ttlMs,
    };
    await StorageUtils.set(key, JSON.stringify(entry));
  } catch (error) {
    console.error(`[Cache] Failed to set cache item: ${key}`, error);
  }
}

/**
 * Get item from cache if not expired
 * Returns null if not found or expired
 */
export async function getCacheItem<T>(key: string): Promise<T | null> {
  try {
    const item = await StorageUtils.get(key);
    if (!item) return null;

    const entry: CacheEntry<T> = JSON.parse(item);
    const now = Date.now();
    const age = now - entry.timestamp;

    // Check if expired
    if (age > entry.ttl) {
      // Remove expired entry
      await StorageUtils.remove(key);
      return null;
    }

    return entry.data;
  } catch (error) {
    console.error(`[Cache] Failed to get cache item: ${key}`, error);
    return null;
  }
}

/**
 * Clear specific cache item
 */
export async function clearCacheItem(key: string): Promise<void> {
  try {
    await StorageUtils.remove(key);
  } catch (error) {
    console.error(`[Cache] Failed to clear cache item: ${key}`, error);
  }
}

/**
 * Clear all cache items matching a prefix
 */
export async function clearCachePrefix(prefix: string): Promise<void> {
  try {
    const keys = await StorageUtils.keys();
    for (const key of keys) {
      if (key.startsWith(prefix)) {
        await StorageUtils.remove(key);
      }
    }
  } catch (error) {
    console.error(`[Cache] Failed to clear cache prefix: ${prefix}`, error);
  }
}

/**
 * Check if cache item exists and is valid
 */
export async function hasCacheItem(key: string): Promise<boolean> {
  const item = await getCacheItem(key);
  return item !== null;
}
