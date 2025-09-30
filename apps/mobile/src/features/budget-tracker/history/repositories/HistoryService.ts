import {
  HistoryItem,
  ItemEventStatus,
} from '@my-eb-app/shared/types/budget-tracker';
import { Observable } from 'rxjs';
import { DocumentSnapshot, DocumentData } from 'firebase/firestore';

export interface HistoryDataSourceResult {
  items: HistoryItem[];
  hasMoreRows: boolean;
  cursor: DocumentSnapshot<DocumentData> | null;
}

/**
 * Options for history queries
 */
export interface HistoryOptions {
  /**
   * Filter by status
   */
  status?: ItemEventStatus[];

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
  lastDoc?: DocumentSnapshot<DocumentData> | null;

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
    startAfterDoc: DocumentSnapshot<DocumentData> | null,
    pageLimit: number,
    statusFilter?: ItemEventStatus[],
  ): Promise<HistoryDataSourceResult>;

  /**
   * Creates a new history item
   */
  createHistoryItem(item: HistoryItem): Promise<void>;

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
  getByItemId(itemId: string): Promise<HistoryItem[]>;

  /**
   * Gets count of history records for an item
   */
  getCountByItemId(itemId: string): Promise<number>;

  /**
   * Selects a history item
   */
  selectHistoryItem(historyItemId: string): Promise<void>;

  /**
   * Deletes a history item
   */
  deleteHistoryItem(historyItemId: string): Promise<void>;

  /**
   * Gets the last document for pagination
   */
  getLastDocument(): DocumentSnapshot<DocumentData> | null;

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
   * Disposes of resources
   */
  dispose(): void;
}
