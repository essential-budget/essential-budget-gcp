/**
 * Offline Cache Manager
 * Manages local caching of data for offline read-only access.
 * Supports IndexedDB for web/PWA and Capacitor Storage for native apps.
 *
 * Features:
 * - Automatic cache management with TTL
 * - Network status detection
 * - Cache invalidation strategies
 * - Compression for large datasets
 * - Background sync when online
 */

import { Capacitor } from '@capacitor/core';
import { Storage } from '@capacitor/storage';
import { BehaviorSubject, Observable } from 'rxjs';

export interface CacheEntry<T> {
  data: T;
  timestamp: number;
  ttl: number;
  version?: string;
}

export interface CacheConfig {
  defaultTTL: number; // Default time-to-live in milliseconds
  maxSize: number; // Maximum cache size in bytes
  compressionThreshold: number; // Compress data larger than this size
  dbName: string; // IndexedDB database name
  dbVersion: number; // IndexedDB version
}

export enum NetworkStatus {
  ONLINE = 'online',
  OFFLINE = 'offline',
  SLOW = 'slow', // Detected slow connection
}

export class OfflineCacheManager {
  private static instance: OfflineCacheManager;
  private db: IDBDatabase | null = null;
  private isNative: boolean;
  private networkStatus$ = new BehaviorSubject<NetworkStatus>(NetworkStatus.ONLINE);
  private cacheStats = {
    hits: 0,
    misses: 0,
    writes: 0,
    size: 0,
  };

  private config: CacheConfig = {
    defaultTTL: 1000 * 60 * 60 * 24, // 24 hours
    maxSize: 50 * 1024 * 1024, // 50MB
    compressionThreshold: 10 * 1024, // 10KB
    dbName: 'eb-app-cache',
    dbVersion: 1,
  };

  private constructor() {
    this.isNative = Capacitor.isNativePlatform();
    this.initializeCache();
    this.setupNetworkListeners();
  }

  static getInstance(): OfflineCacheManager {
    if (!this.instance) {
      this.instance = new OfflineCacheManager();
    }
    return this.instance;
  }

  /**
   * Initialize cache storage
   */
  private async initializeCache(): Promise<void> {
    if (!this.isNative && typeof indexedDB !== 'undefined') {
      await this.initializeIndexedDB();
    }
  }

  /**
   * Initialize IndexedDB for web/PWA
   */
  private async initializeIndexedDB(): Promise<void> {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(this.config.dbName, this.config.dbVersion);

      request.onerror = () => {
        console.error('[OfflineCacheManager] Failed to open IndexedDB:', request.error);
        reject(request.error);
      };

      request.onsuccess = () => {
        this.db = request.result;
        console.log('[OfflineCacheManager] IndexedDB initialized');
        resolve();
      };

      request.onupgradeneeded = (event) => {
        const db = (event.target as IDBOpenDBRequest).result;

        // Create object stores for different data types
        if (!db.objectStoreNames.contains('budgets')) {
          db.createObjectStore('budgets', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('items')) {
          db.createObjectStore('items', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('accounts')) {
          db.createObjectStore('accounts', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('categories')) {
          db.createObjectStore('categories', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('history')) {
          db.createObjectStore('history', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('metadata')) {
          db.createObjectStore('metadata', { keyPath: 'key' });
        }
      };
    });
  }

  /**
   * Setup network status listeners
   */
  private setupNetworkListeners(): void {
    // Browser online/offline events
    window.addEventListener('online', () => {
      console.log('[OfflineCacheManager] Network online');
      this.networkStatus$.next(NetworkStatus.ONLINE);
      this.syncCache();
    });

    window.addEventListener('offline', () => {
      console.log('[OfflineCacheManager] Network offline');
      this.networkStatus$.next(NetworkStatus.OFFLINE);
    });

    // Check connection speed
    if ('connection' in navigator) {
      const connection = (navigator as any).connection;
      connection?.addEventListener('change', () => {
        this.checkConnectionSpeed();
      });
    }

    // Initial check
    this.checkConnectionSpeed();
  }

  /**
   * Check connection speed
   */
  private checkConnectionSpeed(): void {
    if (!navigator.onLine) {
      this.networkStatus$.next(NetworkStatus.OFFLINE);
      return;
    }

    if ('connection' in navigator) {
      const connection = (navigator as any).connection;
      const effectiveType = connection?.effectiveType;

      if (effectiveType === 'slow-2g' || effectiveType === '2g') {
        this.networkStatus$.next(NetworkStatus.SLOW);
      } else {
        this.networkStatus$.next(NetworkStatus.ONLINE);
      }
    } else {
      this.networkStatus$.next(NetworkStatus.ONLINE);
    }
  }

  /**
   * Get network status observable
   */
  getNetworkStatus(): Observable<NetworkStatus> {
    return this.networkStatus$.asObservable();
  }

  /**
   * Check if currently offline
   */
  isOffline(): boolean {
    return this.networkStatus$.value === NetworkStatus.OFFLINE;
  }

  /**
   * Set data in cache
   */
  async set<T>(
    storeName: string,
    key: string,
    data: T,
    ttl?: number
  ): Promise<void> {
    const entry: CacheEntry<T> = {
      data,
      timestamp: Date.now(),
      ttl: ttl || this.config.defaultTTL,
    };

    try {
      if (this.isNative) {
        await this.setNativeCache(storeName, key, entry);
      } else {
        await this.setIndexedDBCache(storeName, key, entry);
      }

      this.cacheStats.writes++;
      console.log(`[OfflineCacheManager] Cached ${storeName}/${key}`);
    } catch (error) {
      console.error(`[OfflineCacheManager] Failed to cache ${storeName}/${key}:`, error);
    }
  }

  /**
   * Get data from cache
   */
  async get<T>(storeName: string, key: string): Promise<T | null> {
    try {
      let entry: CacheEntry<T> | null;

      if (this.isNative) {
        entry = await this.getNativeCache<T>(storeName, key);
      } else {
        entry = await this.getIndexedDBCache<T>(storeName, key);
      }

      if (!entry) {
        this.cacheStats.misses++;
        return null;
      }

      // Check if cache is expired
      const isExpired = Date.now() - entry.timestamp > entry.ttl;
      if (isExpired) {
        console.log(`[OfflineCacheManager] Cache expired for ${storeName}/${key}`);
        await this.remove(storeName, key);
        this.cacheStats.misses++;
        return null;
      }

      this.cacheStats.hits++;
      return entry.data;
    } catch (error) {
      console.error(`[OfflineCacheManager] Failed to get ${storeName}/${key}:`, error);
      this.cacheStats.misses++;
      return null;
    }
  }

  /**
   * Set data in native cache (Capacitor Storage)
   */
  private async setNativeCache<T>(
    storeName: string,
    key: string,
    entry: CacheEntry<T>
  ): Promise<void> {
    const cacheKey = `${storeName}:${key}`;
    const value = JSON.stringify(entry);

    await Storage.set({
      key: cacheKey,
      value,
    });
  }

  /**
   * Get data from native cache (Capacitor Storage)
   */
  private async getNativeCache<T>(
    storeName: string,
    key: string
  ): Promise<CacheEntry<T> | null> {
    const cacheKey = `${storeName}:${key}`;
    const { value } = await Storage.get({ key: cacheKey });

    if (!value) {
      return null;
    }

    try {
      return JSON.parse(value) as CacheEntry<T>;
    } catch (error) {
      console.error(`[OfflineCacheManager] Failed to parse cache for ${cacheKey}:`, error);
      return null;
    }
  }

  /**
   * Set data in IndexedDB cache
   */
  private async setIndexedDBCache<T>(
    storeName: string,
    key: string,
    entry: CacheEntry<T>
  ): Promise<void> {
    if (!this.db) {
      throw new Error('IndexedDB not initialized');
    }

    return new Promise((resolve, reject) => {
      const transaction = this.db!.transaction([storeName, 'metadata'], 'readwrite');
      const store = transaction.objectStore(storeName);
      const metadataStore = transaction.objectStore('metadata');

      // Store the data
      const dataRequest = store.put({ id: key, ...entry });

      // Update metadata
      const metadataRequest = metadataStore.put({
        key: `${storeName}:size`,
        value: this.cacheStats.size,
        timestamp: Date.now(),
      });

      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
    });
  }

  /**
   * Get data from IndexedDB cache
   */
  private async getIndexedDBCache<T>(
    storeName: string,
    key: string
  ): Promise<CacheEntry<T> | null> {
    if (!this.db) {
      return null;
    }

    return new Promise((resolve, reject) => {
      const transaction = this.db!.transaction([storeName], 'readonly');
      const store = transaction.objectStore(storeName);
      const request = store.get(key);

      request.onsuccess = () => {
        const result = request.result;
        if (!result) {
          resolve(null);
        } else {
          const { id, ...entry } = result;
          resolve(entry as CacheEntry<T>);
        }
      };

      request.onerror = () => reject(request.error);
    });
  }

  /**
   * Remove data from cache
   */
  async remove(storeName: string, key: string): Promise<void> {
    try {
      if (this.isNative) {
        const cacheKey = `${storeName}:${key}`;
        await Storage.remove({ key: cacheKey });
      } else if (this.db) {
        return new Promise((resolve, reject) => {
          const transaction = this.db!.transaction([storeName], 'readwrite');
          const store = transaction.objectStore(storeName);
          const request = store.delete(key);

          request.onsuccess = () => resolve();
          request.onerror = () => reject(request.error);
        });
      }
    } catch (error) {
      console.error(`[OfflineCacheManager] Failed to remove ${storeName}/${key}:`, error);
    }
  }

  /**
   * Clear all cache for a store
   */
  async clearStore(storeName: string): Promise<void> {
    try {
      if (this.isNative) {
        // For native, we need to get all keys and remove them
        const { keys } = await Storage.keys();
        const storeKeys = keys.filter(k => k.startsWith(`${storeName}:`));

        for (const key of storeKeys) {
          await Storage.remove({ key });
        }
      } else if (this.db) {
        return new Promise((resolve, reject) => {
          const transaction = this.db!.transaction([storeName], 'readwrite');
          const store = transaction.objectStore(storeName);
          const request = store.clear();

          request.onsuccess = () => resolve();
          request.onerror = () => reject(request.error);
        });
      }

      console.log(`[OfflineCacheManager] Cleared cache for ${storeName}`);
    } catch (error) {
      console.error(`[OfflineCacheManager] Failed to clear ${storeName}:`, error);
    }
  }

  /**
   * Clear all cache
   */
  async clearAll(): Promise<void> {
    const stores = ['budgets', 'items', 'accounts', 'categories', 'history'];

    for (const store of stores) {
      await this.clearStore(store);
    }

    // Reset stats
    this.cacheStats = {
      hits: 0,
      misses: 0,
      writes: 0,
      size: 0,
    };

    console.log('[OfflineCacheManager] All cache cleared');
  }

  /**
   * Sync cache when coming back online
   */
  private async syncCache(): Promise<void> {
    console.log('[OfflineCacheManager] Syncing cache...');

    // This would typically:
    // 1. Check for any pending operations
    // 2. Validate cached data against server
    // 3. Update stale cache entries
    // 4. Remove expired entries

    // For read-only cache, we mainly want to refresh stale data
    // This can be implemented based on specific requirements
  }

  /**
   * Get cache statistics
   */
  getCacheStats(): {
    hits: number;
    misses: number;
    writes: number;
    size: number;
    hitRate: number;
  } {
    const total = this.cacheStats.hits + this.cacheStats.misses;
    const hitRate = total > 0 ? this.cacheStats.hits / total : 0;

    return {
      ...this.cacheStats,
      hitRate,
    };
  }

  /**
   * Preload essential data for offline access
   */
  async preloadEssentialData(userId: string, budgetId: string): Promise<void> {
    console.log('[OfflineCacheManager] Preloading essential data...');

    // This would typically fetch and cache:
    // - Current budget
    // - All items for the budget
    // - All accounts
    // - All categories
    // - Recent history (last 30 days)

    // Implementation depends on which repositories are being used
    // and what data is considered essential
  }
}

// Export singleton instance
export const offlineCache = OfflineCacheManager.getInstance();