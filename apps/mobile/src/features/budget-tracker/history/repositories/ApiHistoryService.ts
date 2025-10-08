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
  ItemEventStatus,
} from '@my-eb-app/shared/types/budget-tracker';
import { Observable } from 'rxjs';
import { ApiService } from '@/services/api/ApiService';

export class ApiHistoryService implements HistoryService {
  private apiService: ApiService;

  constructor() {
    this.apiService = ApiService.getInstance();
  }

  public get history$(): Observable<HistoryItem[] | null> {
    return this.apiService.history$;
  }

  public get selectedHistoryItem$(): Observable<HistoryItem | null> {
    return this.apiService.selectedHistoryItem$;
  }

  setBudgetId(userId: string, budgetId: string | null): void {
    if (budgetId) {
      this.loadHistory({
        limit: 10,
        status: [ItemEventStatus.Resolved, ItemEventStatus.Deleted],
      });
    }
  }

  async loadHistory(options?: HistoryOptions): Promise<void> {
    await this.apiService.loadHistory({
      status: options?.status as string | string[] | undefined,
      searchText: options?.searchText,
      limit: options?.limit,
    });
  }

  async getHistoryItemsWithCursor(
    searchText: string | null,
    _startAfterDoc: PaginationCursor | null,
    pageLimit: number,
    statusFilter?: ItemEventStatus[],
  ): Promise<HistoryDataSourceResult> {
    await this.loadHistory({
      searchText: searchText || undefined,
      status: statusFilter,
      limit: pageLimit,
    });

    const items = await new Promise<HistoryItem[]>((resolve) => {
      let sub: ReturnType<typeof this.history$.subscribe>;
      sub = this.history$.subscribe((history) => {
        resolve(history || []);
        sub.unsubscribe();
      });
    });

    return {
      items,
      hasMoreRows: items.length >= pageLimit,
      cursor: null,
    };
  }

  async createHistoryItem(item: HistoryItem): Promise<void> {
    const createHistoryEntry = {
      itemEvent: {
        id: '', // Not used by backend
        pos: item.pos,
        dueOn: item.due,
        amt: item.amt,
        schedule: item.bgtAmt ? { amt: item.bgtAmt } : undefined,
        item: {
          id: item.itmId,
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
    await this.loadHistory({ ...options, searchText });
    return new Promise((resolve) => {
      let sub: ReturnType<typeof this.history$.subscribe>;
      sub = this.history$.subscribe((history) => {
        resolve(history);
        sub.unsubscribe();
      });
    });
  }

  async getByItemId(itemId: string): Promise<HistoryItem[]> {
    return this.apiService.getHistoryByItemId(itemId);
  }

  async getCountByItemId(itemId: string): Promise<number> {
    const items = await this.getByItemId(itemId);
    return items.length;
  }

  async selectHistoryItem(historyItemId: string): Promise<void> {
    const items = await new Promise<HistoryItem[]>((resolve) => {
      let sub: ReturnType<typeof this.history$.subscribe>;
      sub = this.history$.subscribe((history) => {
        resolve(history || []);
        sub.unsubscribe();
      });
    });
    const item = items.find((h) => h.id === historyItemId);
    this.apiService.selectHistoryItem(item ?? null);
  }

  async deleteHistoryItem(historyItemId: string): Promise<void> {
    await this.apiService.deleteHistoryEntry(historyItemId);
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

  dispose(): void {
    // ApiService is a singleton, don't dispose it
  }
}