/**
 * API implementation of HistoryRepository.
 * Manages history items through REST API calls with the following features:
 * - Real-time updates via SSE (Server-Sent Events)
 * - Observable streams for history items and selection
 * - Pagination support for large datasets
 * - Search and filtering capabilities
 * - Date range queries for charts
 *
 * @remarks
 * Replaces Firestore implementation with API calls
 * Maintains same interface for seamless migration
 */

import { HistoryRepository, HistoryOptions } from './HistoryRepository';
import { HistoryItem, ItemEventStatus } from '@/features/budget-tracker/types';
import { BehaviorSubject, Observable, Subscription } from 'rxjs';
import { apiClient } from '@/core/services/ApiClient';
import { sseManager, ChangeEvent } from '@/core/services/SSEManager';
import { removeUndefined } from '@/core/utils/ObjectUtils';

// Define minimal types for compatibility without Firestore
export interface DocumentData {
  [field: string]: any;
}

export interface DocumentSnapshot<T = DocumentData> {
  id: string;
  data(): T | undefined;
  exists(): boolean;
  get(fieldPath: string): any;
}

export interface HistoryDataSourceResult {
  items: HistoryItem[];
  lastDoc: DocumentSnapshot<DocumentData> | null;
  hasMore: boolean;
}

// Mock DocumentSnapshot for API pagination
class ApiDocumentSnapshot implements DocumentSnapshot<DocumentData> {
  constructor(public readonly id: string, private readonly _data: any) {}

  get ref(): any {
    return { id: this.id };
  }

  data(): DocumentData | undefined {
    return this._data;
  }

  exists(): boolean {
    return !!this._data;
  }

  get(fieldPath: string): any {
    return this._data?.[fieldPath];
  }

  // These are required by the interface but not used in our implementation
  metadata: any = {};
}

export class ApiHistoryRepository implements HistoryRepository {
  private userId?: string;
  private budgetId?: string;
  private historySubject = new BehaviorSubject<HistoryItem[] | null>(null);
  private selectedHistoryItemSubject = new BehaviorSubject<HistoryItem | null>(null);
  private sseSubscription?: Subscription;
  private historyCache: Map<string, HistoryItem> = new Map();
  private lastDocument: ApiDocumentSnapshot | null = null;

  public readonly history$ = this.historySubject.asObservable();
  public readonly selectedHistoryItem$ = this.selectedHistoryItemSubject.asObservable();

  constructor() {}

  /**
   * Initialize repository state
   */
  private initialize(): void {
    this.historySubject.next(null);
    this.selectedHistoryItemSubject.next(null);
    this.historyCache.clear();
    this.lastDocument = null;
  }

  /**
   * Set budget context
   */
  setBudgetId(userId: string, budgetId: string | null): void {
    this.initialize();
    this.userId = userId;
    this.budgetId = budgetId || undefined;

    if (budgetId) {
      this.loadHistory().catch(console.error);
      this.subscribeToChanges();
    } else {
      this.unsubscribeFromChanges();
    }
  }

  /**
   * Load history items from API
   */
  async loadHistory(options?: HistoryOptions): Promise<void> {
    if (!this.userId || !this.budgetId) {
      throw new Error('User ID and Budget ID must be set');
    }

    console.log(`[ApiHistoryRepository] Loading history for budget ${this.budgetId}`);

    // Build query parameters
    const params = new URLSearchParams();
    if (options?.status && options.status.length > 0) {
      params.append('status', options.status.join(','));
    }
    if (options?.searchText) {
      params.append('search', options.searchText);
    }
    if (options?.limit) {
      params.append('limit', options.limit.toString());
    }
    if (options?.sortField) {
      params.append('sortBy', options.sortField);
      params.append('sortDir', options.sortDirection || 'desc');
    }

    const queryString = params.toString();
    const url = `/api/budgets/${this.budgetId}/history${queryString ? `?${queryString}` : ''}`;

    const response = await apiClient.get<HistoryItem[]>(url);

    if (response.error) {
      console.error('[ApiHistoryRepository] Failed to load history:', response.error);
      throw new Error(response.error);
    }

    if (response.data) {
      // Update cache
      this.historyCache.clear();
      response.data.forEach(item => {
        this.historyCache.set(item.id, item);
      });

      // Update observable
      this.historySubject.next(response.data);

      console.log(`[ApiHistoryRepository] Loaded ${response.data.length} history items`);

      // Update last document for pagination
      if (response.data.length > 0) {
        const lastItem = response.data[response.data.length - 1];
        this.lastDocument = new ApiDocumentSnapshot(lastItem.id, lastItem);
      }
    }
  }

  /**
   * Subscribe to SSE changes for real-time updates
   */
  private subscribeToChanges(): void {
    if (!this.budgetId) return;

    // Unsubscribe from previous subscription if any
    this.unsubscribeFromChanges();

    const budgetId = this.budgetId;

    // Subscribe to history change events for this budget
    this.sseSubscription = sseManager.getChangeEvents('history').subscribe(
      (event: ChangeEvent) => {
        if (event.budgetId === budgetId) {
          this.handleChangeEvent(event);
        }
      }
    );
  }

  /**
   * Unsubscribe from SSE changes
   */
  private unsubscribeFromChanges(): void {
    if (this.sseSubscription) {
      this.sseSubscription.unsubscribe();
      this.sseSubscription = undefined;
    }
  }

  /**
   * Handle change event from SSE
   */
  private async handleChangeEvent(event: ChangeEvent): Promise<void> {
    console.log('[ApiHistoryRepository] Handling change event:', event);

    // For history changes, reload the list
    await this.loadHistory();
  }

  /**
   * Get history items with cursor for pagination
   */
  async getHistoryItemsWithCursor(
    searchText: string | null,
    startAfterDoc: DocumentSnapshot<DocumentData> | null,
    pageLimit: number,
    statusFilter?: ItemEventStatus[]
  ): Promise<HistoryDataSourceResult> {
    if (!this.budgetId) {
      return { items: [], lastDoc: null, hasMore: false };
    }

    // Build query parameters
    const params = new URLSearchParams();
    params.append('limit', (pageLimit + 1).toString()); // Get one extra to check if there's more

    if (searchText) {
      params.append('search', searchText);
    }

    if (statusFilter && statusFilter.length > 0) {
      params.append('status', statusFilter.join(','));
    }

    if (startAfterDoc) {
      params.append('cursor', startAfterDoc.id);
    }

    const url = `/api/budgets/${this.budgetId}/history?${params.toString()}`;
    const response = await apiClient.get<HistoryItem[]>(url);

    if (response.error) {
      console.error('[ApiHistoryRepository] Failed to get history items:', response.error);
      return { items: [], lastDoc: null, hasMore: false };
    }

    const items = response.data || [];
    const hasMore = items.length > pageLimit;

    // Remove the extra item if we got it
    if (hasMore) {
      items.pop();
    }

    // Create mock document snapshot for the last item
    const lastDoc = items.length > 0
      ? new ApiDocumentSnapshot(items[items.length - 1].id, items[items.length - 1])
      : null;

    return {
      items,
      lastDoc,
      hasMore
    };
  }

  /**
   * Create a new history item
   */
  async createHistoryItem(item: HistoryItem, batch?: any): Promise<void> {
    if (!this.budgetId) {
      throw new Error('Budget ID not set');
    }

    // batch parameter is ignored in API implementation

    const cleanItem = removeUndefined(item);
    const response = await apiClient.post(
      `/api/budgets/${this.budgetId}/history`,
      cleanItem
    );

    if (response.error) {
      console.error('[ApiHistoryRepository] Failed to create history item:', response.error);
      throw new Error(response.error);
    }

    // Reload history to get the new item
    await this.loadHistory();
  }

  /**
   * Search history items
   */
  async search(
    searchText: string,
    options?: HistoryOptions
  ): Promise<HistoryItem[] | null> {
    await this.loadHistory({ ...options, searchText });
    return this.historySubject.value;
  }

  /**
   * Get history items for a specific item
   */
  async getByItemId(itemId: string): Promise<HistoryItem[]> {
    if (!this.budgetId) {
      return [];
    }

    const response = await apiClient.get<HistoryItem[]>(
      `/api/budgets/${this.budgetId}/items/${itemId}/history`
    );

    if (response.error) {
      console.error(`[ApiHistoryRepository] Failed to get history for item ${itemId}:`, response.error);
      return [];
    }

    return response.data || [];
  }

  /**
   * Get count of history records for an item
   */
  async getCountByItemId(itemId: string): Promise<number> {
    const items = await this.getByItemId(itemId);
    return items.length;
  }

  /**
   * Select a history item
   */
  async selectHistoryItem(historyItemId: string): Promise<void> {
    if (!this.budgetId) {
      return;
    }

    // Try to get from cache first
    let item = this.historyCache.get(historyItemId);

    if (!item) {
      // Fetch from API if not in cache
      const response = await apiClient.get<HistoryItem>(
        `/api/budgets/${this.budgetId}/history/${historyItemId}`
      );

      if (response.data) {
        item = response.data;
        this.historyCache.set(historyItemId, item);
      }
    }

    this.selectedHistoryItemSubject.next(item || null);
  }

  /**
   * Delete a history item
   */
  async deleteHistoryItem(historyItemId: string, batch?: any): Promise<void> {
    if (!this.budgetId) {
      throw new Error('Budget ID not set');
    }

    // batch parameter is ignored in API implementation

    const response = await apiClient.delete(
      `/api/budgets/${this.budgetId}/history/${historyItemId}`
    );

    if (response.error) {
      console.error(`[ApiHistoryRepository] Failed to delete history item ${historyItemId}:`, response.error);
      throw new Error(response.error);
    }

    // Remove from cache
    this.historyCache.delete(historyItemId);

    // Reload history
    await this.loadHistory();

    // Clear selection if deleted
    if (this.selectedHistoryItemSubject.value?.id === historyItemId) {
      this.selectedHistoryItemSubject.next(null);
    }
  }

  /**
   * Get the last document for pagination
   */
  getLastDocument(): DocumentSnapshot<DocumentData> | null {
    return this.lastDocument;
  }

  /**
   * Get resolved history items within a date range
   */
  async getResolvedItemsForDateRange(
    startDate: Date,
    endDate: Date
  ): Promise<HistoryItem[]> {
    if (!this.budgetId) {
      return [];
    }

    const params = new URLSearchParams({
      startDate: startDate.toISOString(),
      endDate: endDate.toISOString(),
      status: 'resolved'
    });

    const response = await apiClient.get<HistoryItem[]>(
      `/api/budgets/${this.budgetId}/history?${params.toString()}`
    );

    if (response.error) {
      console.error('[ApiHistoryRepository] Failed to get resolved items for date range:', response.error);
      return [];
    }

    return response.data || [];
  }

  /**
   * Dispose of resources
   */
  dispose(): void {
    this.unsubscribeFromChanges();
    this.historySubject.complete();
    this.selectedHistoryItemSubject.complete();
    this.historyCache.clear();
  }
}