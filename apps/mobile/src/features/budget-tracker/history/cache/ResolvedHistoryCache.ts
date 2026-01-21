/**
 * ResolvedHistoryCache - Cache for resolved history items organized by calendar year.
 *
 * Design principles:
 * - Cache is either EMPTY or FULLY SYNCED (never stale)
 * - SSE events during fetch are buffered and applied after fetch completes
 * - Budget context tracked to prevent cross-budget data contamination
 * - Thread-safe operations via fetch coordination
 * - Clear separation from business logic
 */

import { HistoryItem } from '@my-eb-app/shared/types/budget-tracker';
import { getYearFromCreatedAt } from '../../reports/utils/yearRangeUtils';

/**
 * Result of a fetch operation
 */
export interface FetchResult {
  success: boolean;
  items: HistoryItem[];
  error?: Error;
}

/**
 * Callback type for fetching history data by year
 */
export type HistoryYearFetcher = (year: number) => Promise<HistoryItem[]>;

/**
 * Cache for resolved history items organized by calendar year.
 *
 * @example
 * const cache = new ResolvedHistoryCache(historyFetcher);
 * cache.setBudgetContext('budget-123');
 * const result = await cache.ensureYearsCached([2025, 2026]);
 * if (result.success) {
 *   const items = cache.getItemsForYears([2025, 2026]);
 * }
 */
export class ResolvedHistoryCache {
  // === CACHE STATE ===

  /** Current budget ID - used to detect budget switches during fetch */
  private currentBudgetId: string | null = null;

  /** Cached history items by calendar year */
  private readonly cache: Map<number, HistoryItem[]> = new Map();

  /** Years currently being fetched (prevents duplicate requests) */
  private readonly fetchingYears: Set<number> = new Set();

  /**
   * Promises for in-flight fetches (allows waiting for existing fetch).
   * Key: year, Value: Promise that resolves when fetch completes
   */
  private readonly fetchPromises: Map<number, Promise<FetchResult>> = new Map();

  /**
   * Buffer for SSE events that arrive during an in-flight fetch.
   * Applied after fetch completes to ensure no events are lost.
   */
  private readonly pendingAdditions: Map<number, HistoryItem[]> = new Map();
  private readonly pendingRemovals: Map<number, Set<string>> = new Map();

  /** Callback to fetch history from API */
  private readonly fetcher: HistoryYearFetcher;

  constructor(fetcher: HistoryYearFetcher) {
    this.fetcher = fetcher;
  }

  // === BUDGET CONTEXT MANAGEMENT ===

  /**
   * Set the current budget context.
   * If budget changes, cache is automatically cleared to prevent cross-budget contamination.
   * Must be called before any cache operations.
   */
  public setBudgetContext(budgetId: string): void {
    if (this.currentBudgetId !== budgetId) {
      if (this.currentBudgetId !== null) {
        console.log('[HistoryCache] Budget changed, clearing cache');
      }
      this.clear();
      this.currentBudgetId = budgetId;
    }
  }

  /**
   * Clear budget context (e.g., on logout).
   * Also clears all cached data.
   */
  public clearBudgetContext(): void {
    this.clear();
    this.currentBudgetId = null;
  }

  /**
   * Get current budget ID (for debugging/testing).
   */
  public getCurrentBudgetId(): string | null {
    return this.currentBudgetId;
  }

  // === PUBLIC QUERY METHODS ===

  /**
   * Check if a year's history is cached.
   */
  public isYearCached(year: number): boolean {
    return this.cache.has(year);
  }

  /**
   * Check if a year is currently being fetched.
   */
  public isYearFetching(year: number): boolean {
    return this.fetchingYears.has(year);
  }

  /**
   * Check if all specified years are cached.
   */
  public areYearsCached(years: number[]): boolean {
    return years.every((year) => this.cache.has(year));
  }

  /**
   * Get cached items for a single year.
   * Returns empty array if year is not cached.
   */
  public getItemsForYear(year: number): HistoryItem[] {
    return this.cache.get(year) ?? [];
  }

  /**
   * Get cached items for multiple years, combined into a single array.
   * Only includes items from years that are actually cached.
   */
  public getItemsForYears(years: number[]): HistoryItem[] {
    const items: HistoryItem[] = [];
    for (const year of years) {
      const yearItems = this.cache.get(year);
      if (yearItems) {
        items.push(...yearItems);
      }
    }
    return items;
  }

  /**
   * Get list of cached years (for debugging/testing).
   */
  public getCachedYears(): number[] {
    return Array.from(this.cache.keys()).sort();
  }

  /**
   * Find cached items by their IDs.
   * Searches all cached years. Returns items that match the given IDs.
   * Used to get item details before removal (for clearing optimistic state).
   */
  public findItemsByIds(ids: string[]): HistoryItem[] {
    const idSet = new Set(ids);
    const found: HistoryItem[] = [];
    for (const items of this.cache.values()) {
      for (const item of items) {
        if (idSet.has(item.id)) {
          found.push(item);
        }
      }
    }
    return found;
  }

  // === PUBLIC FETCH METHODS ===

  /**
   * Ensure the specified years are cached.
   * Fetches any years that are not already cached or being fetched.
   * Waits for any in-flight fetches to complete.
   *
   * @returns Combined result of all fetch operations
   */
  public async ensureYearsCached(years: number[]): Promise<FetchResult> {
    const results: FetchResult[] = [];

    for (const year of years) {
      const result = await this.ensureYearCached(year);
      results.push(result);
    }

    // Combine results
    const allItems = results.flatMap((r) => r.items);
    const firstError = results.find((r) => r.error)?.error;
    const allSuccess = results.every((r) => r.success);

    return {
      success: allSuccess,
      items: allItems,
      error: firstError,
    };
  }

  /**
   * Ensure a single year is cached.
   * If already cached, returns immediately.
   * If fetch in progress, waits for it.
   * Otherwise, initiates a new fetch.
   */
  public async ensureYearCached(year: number): Promise<FetchResult> {
    // Already cached - return immediately
    if (this.cache.has(year)) {
      return {
        success: true,
        items: this.cache.get(year)!,
      };
    }

    // Fetch in progress - wait for it
    const existingPromise = this.fetchPromises.get(year);
    if (existingPromise) {
      return existingPromise;
    }

    // Initiate new fetch
    console.log(`[HistoryCache] Fetching year ${year}`);
    return this.fetchYear(year);
  }

  // === PUBLIC MUTATION METHODS (Called by SSE handlers) ===

  /**
   * Add items to the cache (called when items are resolved).
   * If the year is being fetched, buffers the items for later application.
   * If the year is not cached, ignores the items (will be fetched fresh on navigation).
   */
  public addItems(items: HistoryItem[]): void {
    for (const item of items) {
      const year = this.getYearFromItem(item);
      if (year === null) continue;

      if (this.fetchingYears.has(year)) {
        // Buffer for application after fetch completes
        this.bufferAddition(year, item);
      } else if (this.cache.has(year)) {
        // Add directly to cache
        this.addItemToYear(year, item);
      }
      // If not cached and not fetching, ignore (will fetch fresh on navigation)
    }
  }

  /**
   * Remove items from the cache by ID (called when items are undone).
   * Searches all cached years since we may not know which year the item was in.
   * If the year is being fetched, buffers the removal for later application.
   */
  public removeItems(ids: string[]): void {
    const idSet = new Set(ids);

    // Remove from all cached years
    for (const [year, items] of this.cache) {
      const filtered = items.filter((item) => !idSet.has(item.id));
      if (filtered.length !== items.length) {
        this.cache.set(year, filtered);
      }
    }

    // Buffer for any in-flight fetches
    for (const year of this.fetchingYears) {
      this.bufferRemovals(year, ids);
    }
  }

  /**
   * Remove items from the cache by item ID (itmId).
   * Called when an item is deleted - its history items should also be removed
   * since they're deleted via CASCADE in the database.
   */
  public removeItemsByItemId(itemId: string): void {
    let removedCount = 0;

    // Remove from all cached years
    for (const [year, items] of this.cache) {
      const filtered = items.filter((item) => item.itmId !== itemId);
      if (filtered.length !== items.length) {
        removedCount += items.length - filtered.length;
        this.cache.set(year, filtered);
      }
    }

    if (removedCount > 0) {
      console.log(`[HistoryCache] Removed ${removedCount} history items for deleted item ${itemId}`);
    }
  }

  /**
   * Clear the entire cache.
   * Called on budget switch and SSE reconnection.
   * Does NOT cancel in-flight fetches - they will complete but their results
   * will be discarded if the budget changed during the fetch.
   */
  public clear(): void {
    if (this.cache.size > 0) {
      console.log(`[HistoryCache] Clearing ${this.cache.size} cached years`);
    }
    this.cache.clear();
    this.pendingAdditions.clear();
    this.pendingRemovals.clear();
    // Note: fetchingYears and fetchPromises are NOT cleared
    // In-flight fetches will complete, but we track budget context to discard stale results
  }

  // === PRIVATE FETCH IMPLEMENTATION ===

  /**
   * Fetch a single year's history from the API.
   * Handles fetch coordination, buffering, and error recovery.
   */
  private async fetchYear(year: number): Promise<FetchResult> {
    // Mark as fetching and initialize buffers
    this.fetchingYears.add(year);
    this.pendingAdditions.set(year, []);
    this.pendingRemovals.set(year, new Set());

    // Create promise that others can wait on
    const fetchPromise = this.executeFetch(year);
    this.fetchPromises.set(year, fetchPromise);

    try {
      return await fetchPromise;
    } finally {
      // Cleanup
      this.fetchingYears.delete(year);
      this.fetchPromises.delete(year);
      this.pendingAdditions.delete(year);
      this.pendingRemovals.delete(year);
    }
  }

  /**
   * Execute the actual fetch operation.
   * Fetches history items where created_at (resolution timestamp) falls within the year.
   */
  private async executeFetch(year: number): Promise<FetchResult> {
    // Capture budget ID at start of fetch for race condition detection
    const budgetIdAtFetchStart = this.currentBudgetId;

    try {
      // Fetch from API using year-based endpoint
      let items = await this.fetcher(year);

      // === CRITICAL: Check if budget changed during fetch ===
      if (this.currentBudgetId !== budgetIdAtFetchStart) {
        console.warn(
          `[ResolvedHistoryCache] Budget changed during fetch for year ${year}. ` +
            `Was: ${budgetIdAtFetchStart}, Now: ${this.currentBudgetId}. Discarding results.`,
        );
        return {
          success: false,
          items: [],
          error: new Error('Budget changed during fetch'),
        };
      }

      // Apply any buffered additions (SSE events that arrived during fetch)
      const additions = this.pendingAdditions.get(year) ?? [];
      for (const addItem of additions) {
        if (!items.some((i) => i.id === addItem.id)) {
          items.push(addItem);
        }
      }

      // Apply any buffered removals (undo events that arrived during fetch)
      const removals = this.pendingRemovals.get(year) ?? new Set();
      if (removals.size > 0) {
        items = items.filter((item) => !removals.has(item.id));
      }

      // Store in cache
      this.cache.set(year, items);

      return {
        success: true,
        items,
      };
    } catch (error) {
      const err = error instanceof Error ? error : new Error(String(error));
      console.error(`[ResolvedHistoryCache] Failed to fetch year ${year}:`, err);

      return {
        success: false,
        items: [],
        error: err,
      };
    }
  }

  // === PRIVATE HELPER METHODS ===

  /**
   * Get the calendar year from a history item's created_at timestamp.
   * Delegates to shared utility for consistent timezone handling.
   */
  private getYearFromItem(item: HistoryItem): number | null {
    // Use created_at (resolution timestamp), not pd (paid date)
    // The shared utility handles UTC → local timezone conversion
    return getYearFromCreatedAt(item.cre);
  }

  /**
   * Add a single item to a year's cache.
   */
  private addItemToYear(year: number, item: HistoryItem): void {
    const items = this.cache.get(year);
    if (!items) return;

    // Avoid duplicates
    if (!items.some((existing) => existing.id === item.id)) {
      items.push(item);
    }
  }

  /**
   * Buffer an addition for a year being fetched.
   */
  private bufferAddition(year: number, item: HistoryItem): void {
    const buffer = this.pendingAdditions.get(year);
    if (buffer && !buffer.some((existing) => existing.id === item.id)) {
      buffer.push(item);
    }
  }

  /**
   * Buffer removals for a year being fetched.
   */
  private bufferRemovals(year: number, ids: string[]): void {
    const buffer = this.pendingRemovals.get(year);
    if (buffer) {
      for (const id of ids) {
        buffer.add(id);
      }
    }
  }
}
