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
import { ApiStateManager } from '../ApiStateManager';
import { EnhancedApiMutationService } from '../EnhancedApiMutationService';
import type {
  HistoryItem,
  ItemEventStatus,
} from '@my-eb-app/shared/types/budget-tracker';
import type { CreateHistoryEntry } from '@my-eb-app/shared/schemas';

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
  private stateManager = ApiStateManager.getInstance();
  private enhancedMutationService = new EnhancedApiMutationService();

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
      const params = new URLSearchParams({
        startDate: startDate.toISOString(),
        endDate: endDate.toISOString(),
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

  async createHistoryEntry(entry: CreateHistoryEntry): Promise<string> {
    if (!this.stateManager.budgetId) throw new Error('No budget selected');

    const currentRefreshCount = this.stateManager.historyRefreshCount;

    return await this.enhancedMutationService.executeMutation(
      'history',
      `budget:${this.stateManager.budgetId}:history:create`,
      {
        operation: `create-history-entry`,

        optimisticUpdate: () => {
          console.log(`[OPTIMISTIC:create-history-entry] Triggering AG-Grid refresh`);
          this.stateManager.setHistoryRefreshCount(currentRefreshCount + 1);
          return undefined;
        },

        apiCall: async () => {
          console.log(`[API:create-history-entry] Calling backend`);
          const response = await this.apiClient.request<{ id: string }>(
            'POST',
            `/api/budgets/${this.stateManager.budgetId}/history`,
            entry,
          );
          console.log(`[API:create-history-entry] Success, ID: ${response.id}`);
          return response.id;
        },

        rollback: () => {
          console.log(`[ROLLBACK:create-history-entry] Rolling back AG-Grid refresh`);
          this.stateManager.setHistoryRefreshCount(currentRefreshCount);
        },
      },
    );
  }

  async deleteHistoryEntry(historyId: string): Promise<void> {
    if (!this.stateManager.budgetId) throw new Error('No budget selected');

    const currentRefreshCount = this.stateManager.historyRefreshCount;

    await this.enhancedMutationService.executeMutation(
      'history',
      `budget:${this.stateManager.budgetId}:history:${historyId}`,
      {
        operation: `delete-history-entry:${historyId}`,

        optimisticUpdate: () => {
          console.log(`[OPTIMISTIC:delete-history-entry] Triggering AG-Grid refresh`);
          this.stateManager.setHistoryRefreshCount(currentRefreshCount + 1);
          return undefined;
        },

        apiCall: async () => {
          console.log(`[API:delete-history-entry] Calling backend for history ${historyId}`);
          await this.apiClient.request(
            'DELETE',
            `/api/budgets/${this.stateManager.budgetId}/history/${historyId}`,
          );
          console.log(`[API:delete-history-entry] Success`);
        },

        rollback: () => {
          console.log(`[ROLLBACK:delete-history-entry] Rolling back AG-Grid refresh`);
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

    return await this.enhancedMutationService.executeMutation(
      'history',
      `budget:${this.stateManager.budgetId}:history:${historyId}:undo`,
      {
        operation: `undo-history-entry:${historyId}`,

        // No-op: HistoryPage manages its own optimistic updates
        optimisticUpdate: () => undefined,

        apiCall: async () => {
          console.log(`[API:undo-history-entry] Calling backend for history ${historyId}`);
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

          console.log(`[API:undo-history-entry] Success`);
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
}
