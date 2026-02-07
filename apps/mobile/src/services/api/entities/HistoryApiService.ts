/**
 * HistoryApiService - Handles all history-related API operations
 *
 * Responsibilities:
 * - History retrieval and querying
 * - History entry creation and deletion
 * - Undo operations (restore item events from history)
 * - AG-Grid refresh management
 */

import { ApiClient } from '../ApiClient';
import { EntityStateStore } from '../EntityStateStore';
import { MutationPipeline } from '@eb-app/sse-client';
import type {
  HistoryItem,
  ItemEventStatus,
} from '@my-eb-app/shared/types/budget-tracker';
import type { CreateHistoryEntry } from '@my-eb-app/shared/schemas';
import { DateUtils } from '@my-eb-app/shared';
import type { ApiCallOptions } from '@/core/hooks/useApiRequest';

/**
 * Transforms API response to properly typed HistoryItem with Date objects
 * instead of ISO date strings for date fields (dt, due, pd)
 */
function transformHistoryItem(item: Record<string, unknown>): HistoryItem {
  return {
    ...item,
    dt: item.dt ? new Date(item.dt as string) : new Date(),
    due: item.due ? new Date(item.due as string) : new Date(),
    pd: item.pd ? new Date(item.pd as string) : undefined,
  } as HistoryItem;
}

/**
 * Service for history API operations
 */
export class HistoryApiService {
  private static instance: HistoryApiService;

  private apiClient = ApiClient.getInstance();
  private stateManager = EntityStateStore.getInstance();
  private mutationPipeline = new MutationPipeline();

  private constructor() {}

  static getInstance(): HistoryApiService {
    if (!HistoryApiService.instance) {
      HistoryApiService.instance = new HistoryApiService();
    }
    return HistoryApiService.instance;
  }

  async getHistoryByItemId(itemId: string): Promise<HistoryItem[]> {
    if (!this.stateManager.budgetId) return [];

    try {
      const items = await this.apiClient.request<Record<string, unknown>[]>(
        'GET',
        `/api/budgets/${this.stateManager.budgetId}/history/item/${itemId}`,
      );
      return items.map(transformHistoryItem);
    } catch (error) {
      console.error('Failed to load history by item:', error);
      return [];
    }
  }

  async getHistory(options?: {
    status?: ItemEventStatus[];
    searchText?: string;
    limit?: number;
  }): Promise<HistoryItem[]> {
    if (!this.stateManager.budgetId) return [];

    try {
      const params = new URLSearchParams();
      if (options?.status && options.status.length > 0) {
        options.status.forEach((s) => params.append('status', s));
      }
      if (options?.searchText) {
        params.append('searchText', options.searchText);
      }
      if (options?.limit) {
        params.append('limit', options.limit.toString());
      }

      const queryString = params.toString();
      const items = await this.apiClient.request<Record<string, unknown>[]>(
        'GET',
        `/api/budgets/${this.stateManager.budgetId}/history${queryString ? `?${queryString}` : ''}`,
      );
      return items.map(transformHistoryItem);
    } catch (error) {
      console.error('Failed to load history:', error);
      return [];
    }
  }

  async getHistoryStatus(): Promise<{
    count: number;
    limit: number | null;
    isPremium: boolean;
    showWarning: boolean;
    warningDismissed: boolean;
  } | null> {
    if (!this.stateManager.budgetId) return null;

    try {
      return await this.apiClient.request<{
        count: number;
        limit: number | null;
        isPremium: boolean;
        showWarning: boolean;
        warningDismissed: boolean;
      }>('GET', `/api/budgets/${this.stateManager.budgetId}/history/status`);
    } catch (error) {
      console.error('Failed to load history status:', error);
      return null;
    }
  }

  async getResolvedHistoryForDateRange(startDate: Date, endDate: Date): Promise<HistoryItem[]> {
    if (!this.stateManager.budgetId) return [];

    try {
      // Send dates as YYYY-MM-DD strings in local timezone
      // The due_date column is a DATE type representing a calendar date, not a moment in time
      const params = new URLSearchParams({
        startDate: DateUtils.toDateOnlyString(startDate),
        endDate: DateUtils.toDateOnlyString(endDate),
      });

      const items = await this.apiClient.request<Record<string, unknown>[]>(
        'GET',
        `/api/budgets/${this.stateManager.budgetId}/history/chart?${params.toString()}`,
      );
      return items.map(transformHistoryItem);
    } catch (error) {
      console.error('Failed to load chart history:', error);
      return [];
    }
  }

  /**
   * Get resolved history items for a calendar year
   * Used by the resolved history cache for year-based caching
   * Filters by created_at (resolution timestamp) on the backend
   * @param year - Calendar year (e.g., 2025)
   */
  async getResolvedHistoryForYear(year: number): Promise<HistoryItem[]> {
    if (!this.stateManager.budgetId) return [];

    try {
      const items = await this.apiClient.request<Record<string, unknown>[]>(
        'GET',
        `/api/budgets/${this.stateManager.budgetId}/history/year/${year}`,
      );
      return items.map(transformHistoryItem);
    } catch (error) {
      console.error('Failed to load year history:', error);
      return [];
    }
  }

  async getHistoryById(historyId: string): Promise<HistoryItem | null> {
    if (!this.stateManager.budgetId) return null;

    try {
      const item = await this.apiClient.request<Record<string, unknown>>(
        'GET',
        `/api/budgets/${this.stateManager.budgetId}/history/${historyId}`,
      );
      return transformHistoryItem(item);
    } catch (error) {
      console.error('Failed to load history item:', error);
      return null;
    }
  }

  async createHistoryEntry(entry: CreateHistoryEntry, opts?: ApiCallOptions): Promise<string> {
    if (!this.stateManager.budgetId) throw new Error('No budget selected');

    const currentRefreshCount = this.stateManager.historyRefreshCount;

    return await this.mutationPipeline.executeMutation(
      'history',
      `budget:${this.stateManager.budgetId}:history:create`,
      {
        operation: `create-history-entry`,

        optimisticUpdate: () => {
          this.stateManager.setHistoryRefreshCount(currentRefreshCount + 1);
          return undefined;
        },

        apiCall: async () => {
          const response = await this.apiClient.request<{ id: string }>(
            'POST',
            `/api/budgets/${this.stateManager.budgetId}/history`,
            entry,
            { correlationId: opts?.correlationId },
          );
          return response.id;
        },

        rollback: () => {
          this.stateManager.setHistoryRefreshCount(currentRefreshCount);
        },
      },
    );
  }

  async deleteHistoryEntry(historyId: string, opts?: ApiCallOptions): Promise<void> {
    if (!this.stateManager.budgetId) throw new Error('No budget selected');

    const currentRefreshCount = this.stateManager.historyRefreshCount;

    await this.mutationPipeline.executeMutation(
      'history',
      `budget:${this.stateManager.budgetId}:history:${historyId}`,
      {
        operation: `delete-history-entry:${historyId}`,

        optimisticUpdate: () => {
          this.stateManager.setHistoryRefreshCount(currentRefreshCount + 1);
          return undefined;
        },

        apiCall: async () => {
          await this.apiClient.request(
            'DELETE',
            `/api/budgets/${this.stateManager.budgetId}/history/${historyId}`,
            undefined,
            { correlationId: opts?.correlationId },
          );
        },

        rollback: () => {
          this.stateManager.setHistoryRefreshCount(currentRefreshCount);
        },
      },
    );
  }

  /**
   * Undo a history entry (API call only).
   * Note: Caller is responsible for reloading items/changes after this completes.
   * ApiService.undoHistoryEntry() handles the orchestration.
   */
  async undoHistoryEntryApi(
    historyId: string,
    reverseBalance: boolean = true,
  ): Promise<{
    success: boolean;
    itemId: string;
    position: number;
    changeRestored: boolean;
  }> {
    if (!this.stateManager.budgetId) throw new Error('No budget selected');

    return await this.mutationPipeline.executeMutation(
      'history',
      `budget:${this.stateManager.budgetId}:history:${historyId}:undo`,
      {
        operation: `undo-history-entry:${historyId}`,

        // No-op: HistoryPage manages its own optimistic updates
        optimisticUpdate: () => undefined,

        apiCall: async () => {
          const result = await this.apiClient.request<{
            success: boolean;
            itemId: string;
            position: number;
            changeRestored: boolean;
          }>(
            'POST',
            `/api/budgets/${this.stateManager.budgetId}/history/${historyId}/undo`,
            { reverseBalance },
          );

          return result;
        },

        // No-op: HistoryPage handles rollback by reloading on error
        rollback: () => {},
      },
    );
  }

  selectHistoryItem(historyItem: HistoryItem | null): void {
    this.stateManager.setSelectedHistoryItem(historyItem);
  }

  /**
   * Get the date range of history items for the current budget.
   * Returns the earliest and latest pay_on_date (effective date) for resolved items.
   * Used for chart navigation to determine how far back the user can navigate.
   */
  async getHistoryDateRange(): Promise<{
    earliestDate: Date | null;
    latestDate: Date | null;
  }> {
    if (!this.stateManager.budgetId) {
      return { earliestDate: null, latestDate: null };
    }

    try {
      const result = await this.apiClient.request<{
        earliestDate: string | null;
        latestDate: string | null;
      }>(
        'GET',
        `/api/budgets/${this.stateManager.budgetId}/history/date-range`,
      );

      return {
        earliestDate: result.earliestDate ? new Date(result.earliestDate) : null,
        latestDate: result.latestDate ? new Date(result.latestDate) : null,
      };
    } catch (error) {
      console.error('Failed to load history date range:', error);
      return { earliestDate: null, latestDate: null };
    }
  }
}
