// coverage-ignore-file: interface/type declarations only, no runtime code.
import {
  HistoryItem,
  FlowEventStatus,
} from '@my-eb-app/shared/types/budget-tracker';
import { Observable } from 'rxjs';
import type { ApiCallOptions } from '@/core/hooks/useApiRequest';

/**
 * Generic cursor type for pagination
 */
export type PaginationCursor = unknown;

export interface HistoryDataSourceResult {
  items: HistoryItem[];
  hasMoreRows: boolean;
  cursor: PaginationCursor | null;
}

/**
 * Options for history queries
 */
export interface HistoryOptions {
  /**
   * Filter by status
   */
  status?: FlowEventStatus[];

  /**
   * Search text to filter by
   */
  searchText?: string;

  /**
   * Maximum number of results to return
   */
  limit?: number;

  /**
   * Last document from previous query (for pagination)
   */
  lastDoc?: PaginationCursor | null;

  /**
   * Field to sort by
   */
  sortField?: string;

  /**
   * Sort direction ('asc'/'desc')
   */
  sortDirection?: 'asc' | 'desc';
}

/**
 * Service interface for history items
 */
export interface HistoryService {
  /**
   * Observable for history items
   */
  history$: Observable<HistoryItem[] | null>;

  /**
   * Observable for the selected history item
   */
  selectedHistoryItem$: Observable<HistoryItem | null>;

  /**
   * Sets the budget ID for the repository
   */
  setBudgetId(userId: string, budgetId: string | null): void;

  /**
   * Loads history items
   */
  loadHistory(options?: HistoryOptions): Promise<void>;

  /**
   * Gets a page of history items for infinite scrolling
   */
  getHistoryItemsWithCursor(
    searchText: string | null,
    startAfterDoc: PaginationCursor | null,
    pageLimit: number,
    statusFilter?: FlowEventStatus[],
  ): Promise<HistoryDataSourceResult>;

  /**
   * Creates a new history item
   * @param opts API call options (correlation ID for SSE tracking)
   */
  createHistoryItem(item: HistoryItem, opts?: ApiCallOptions): Promise<void>;

  /**
   * Searches history items
   */
  search(
    searchText: string,
    options?: HistoryOptions,
  ): Promise<HistoryItem[] | null>;

  /**
   * Gets history items for a specific item
   */
  getByFlowId(flowId: string): Promise<HistoryItem[]>;

  /**
   * Gets count of history records for an item
   */
  getCountByFlowId(flowId: string): Promise<number>;

  /**
   * Selects a history item
   */
  selectHistoryItem(historyItemId: string): Promise<void>;

  /**
   * Deletes a history item
   * @param opts API call options (correlation ID for SSE tracking)
   */
  deleteHistoryItem(
    historyItemId: string,
    opts?: ApiCallOptions,
  ): Promise<void>;

  /**
   * Gets the last document for pagination
   */
  getLastDocument(): PaginationCursor | null;

  /**
   * Gets resolved history items within a date range
   * Used by charts to show actual amounts for resolved transactions
   * @param startDate - Start of date range (inclusive)
   * @param endDate - End of date range (exclusive)
   * @returns Promise of history items within the date range
   */
  getResolvedItemsForDateRange(
    startDate: Date,
    endDate: Date,
  ): Promise<HistoryItem[]>;

  /**
   * Gets resolved history items for a calendar year
   * Used by the resolved history cache for year-based caching
   * Filters by created_at (resolution timestamp) to determine year
   * @param year - Calendar year (e.g., 2025)
   * @returns Promise of history items resolved in that year
   */
  getResolvedItemsForYear(year: number): Promise<HistoryItem[]>;

  /**
   * Gets a single history item by ID with full details
   * Used by HistoryViewModal to fetch complete data for display and undo
   * @param historyId - The history item ID
   * @returns Promise of the history item or null if not found
   */
  getById(historyId: string): Promise<HistoryItem | null>;

  /**
   * Gets the date range of history items for the current budget.
   * Returns the earliest and latest pay_on_date (effective date) for resolved items.
   * Used for chart navigation to determine how far back the user can navigate.
   */
  getHistoryDateRange(): Promise<{
    earliestDate: Date | null;
    latestDate: Date | null;
  }>;

  /**
   * Disposes of resources
   */
  dispose(): void;
}
