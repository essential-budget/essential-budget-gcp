/**
 * Cache Utility
 *
 * Provides localStorage-based caching with TTL support.
 * Single Responsibility: Cache management
 */

interface CacheEntry<T> {
  data: T;
  timestamp: number;
  ttl: number; // Time to live in milliseconds
}

/**
 * Set item in cache with TTL
 */
export function setCacheItem<T>(key: string, data: T, ttlMs: number): void {
  try {
    const entry: CacheEntry<T> = {
      data,
      timestamp: Date.now(),
      ttl: ttlMs
    };
    localStorage.setItem(key, JSON.stringify(entry));
  } catch (error) {
    console.error(`[Cache] Failed to set cache item: ${key}`, error);
  }
}

/**
 * Get item from cache if not expired
 * Returns null if not found or expired
 */
export function getCacheItem<T>(key: string): T | null {
  try {
    const item = localStorage.getItem(key);
    if (!item) return null;

    const entry: CacheEntry<T> = JSON.parse(item);
    const now = Date.now();
    const age = now - entry.timestamp;

    // Check if expired
    if (age > entry.ttl) {
      // Remove expired entry
      localStorage.removeItem(key);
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
export function clearCacheItem(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch (error) {
    console.error(`[Cache] Failed to clear cache item: ${key}`, error);
  }
}

/**
 * Clear all cache items matching a prefix
 */
export function clearCachePrefix(prefix: string): void {
  try {
    const keys = Object.keys(localStorage);
    for (const key of keys) {
      if (key.startsWith(prefix)) {
        localStorage.removeItem(key);
      }
    }
  } catch (error) {
    console.error(`[Cache] Failed to clear cache prefix: ${prefix}`, error);
  }
}

/**
 * Check if cache item exists and is valid
 */
export function hasCacheItem(key: string): boolean {
  return getCacheItem(key) !== null;
}
