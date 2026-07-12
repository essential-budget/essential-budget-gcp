/**
 * ApiHistoryService - API-based implementation of HistoryService
 */

import {
  HistoryService,
  HistoryOptions,
  HistoryDataSourceResult,
  PaginationCursor,
} from './HistoryService';
import {
  HistoryItem,
  FlowEventStatus,
} from '@my-eb-app/shared/types/budget-tracker';
import { Observable, of } from 'rxjs';
import { ApiService } from '@/services/api/ApiService';
import type { ApiCallOptions } from '@/core/hooks/useApiRequest';

export class ApiHistoryService implements HistoryService {
  private apiService: ApiService;

  constructor() {
    this.apiService = ApiService.getInstance();
  }

  public get history$(): Observable<HistoryItem[] | null> {
    // History data is no longer maintained in-memory
    // AG-Grid uses server-side datasource via getHistoryItemsWithCursor
    return of(null);
  }

  public get selectedHistoryItem$(): Observable<HistoryItem | null> {
    return this.apiService.selectedHistoryItem$;
  }

  setBudgetId(_userId: string, _budgetId: string | null): void {
    // History data is fetched on-demand by AG-Grid, no need to pre-load
  }

  async loadHistory(_options?: HistoryOptions): Promise<void> {
    // History data is fetched on-demand by AG-Grid, no need to pre-load
  }

  async getHistoryItemsWithCursor(
    searchText: string | null,
    startAfterDoc: PaginationCursor | null,
    pageLimit: number,
    statusFilter?: FlowEventStatus[],
  ): Promise<HistoryDataSourceResult> {
    try {
      // The cursor is the numeric offset (HistoryPage passes the count of
      // already-loaded rows). It used to be silently discarded, which made
      // every load-more refetch page 1: history beyond the first page was
      // unreachable in the UI.
      const offset =
        typeof startAfterDoc === 'number' && startAfterDoc > 0
          ? startAfterDoc
          : undefined;
      const items = await this.apiService.getHistory({
        status: statusFilter,
        searchText: searchText || undefined,
        limit: pageLimit,
        offset,
      });

      return {
        items: items || [],
        hasMoreRows: (items || []).length >= pageLimit,
        cursor: null,
      };
    } catch (error) {
      console.error('Error fetching history items:', error);
      return { items: [], hasMoreRows: false, cursor: null };
    }
  }

  async createHistoryItem(item: HistoryItem): Promise<void> {
    const createHistoryEntry = {
      // Wire key: renamed `flowEvent` -> `flowEvent` in slice 5.1. The nested
      // `item` sub-object is the shared FlowEvent type's `item` field
      // (recorded wire boundary, not renamed).
      flowEvent: {
        id: '', // Not used by backend
        schId: item.schId || '', // Schedule ID (required for schedule-level positions)
        pos: item.pos,
        dueOn: item.due,
        amt: item.amt,
        schedule: item.bgtAmt ? { amt: item.bgtAmt } : undefined,
        item: {
          id: item.flowId || '',
          nm: item.nm,
          des: item.des,
          act: item.actId,
          cat: item.catId,
        },
        change: item.chg,
      },
      status: item.sts as 'R' | 'D', // Only resolved or deleted can be created
    };

    await this.apiService.createHistoryEntry(createHistoryEntry);
  }

  async search(
    searchText: string,
    options?: HistoryOptions,
  ): Promise<HistoryItem[] | null> {
    const items = await this.apiService.getHistory({
      status: options?.status,
      searchText,
      limit: options?.limit,
    });
    return items;
  }

  async getByFlowId(flowId: string): Promise<HistoryItem[]> {
    return this.apiService.getHistoryByFlowId(flowId);
  }

  async getCountByFlowId(flowId: string): Promise<number> {
    const items = await this.getByFlowId(flowId);
    return items.length;
  }

  async selectHistoryItem(historyItemId: string): Promise<void> {
    // Fetch current history from API
    const items = await this.apiService.getHistory({ limit: 1000 });
    const item = items.find((h: HistoryItem) => h.id === historyItemId);
    this.apiService.selectHistoryItem(item ?? null);
  }

  async deleteHistoryItem(
    historyItemId: string,
    opts?: ApiCallOptions,
  ): Promise<void> {
    await this.apiService.deleteHistoryEntry(historyItemId, opts);
  }

  getLastDocument(): PaginationCursor | null {
    // API-based pagination doesn't use cursors
    // This method exists for interface compatibility
    return null;
  }

  async getResolvedItemsForDateRange(
    startDate: Date,
    endDate: Date,
  ): Promise<HistoryItem[]> {
    return this.apiService.getResolvedHistoryForDateRange(startDate, endDate);
  }

  async getResolvedItemsForYear(year: number): Promise<HistoryItem[]> {
    return this.apiService.getResolvedHistoryForYear(year);
  }

  async getById(historyId: string): Promise<HistoryItem | null> {
    return this.apiService.getHistoryById(historyId);
  }

  async getHistoryDateRange(): Promise<{
    earliestDate: Date | null;
    latestDate: Date | null;
  }> {
    return this.apiService.getHistoryDateRange();
  }

  dispose(): void {
    // ApiService is a singleton, don't dispose it
  }
}
