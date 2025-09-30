/**
 * ApiHistoryService - API-based implementation of HistoryService
 */

import {
  HistoryService,
  HistoryOptions,
  HistoryDataSourceResult,
} from './HistoryService';
import {
  HistoryItem,
  ItemEventStatus,
} from '@my-eb-app/shared/types/budget-tracker';
import { Observable } from 'rxjs';
import { DocumentSnapshot, DocumentData } from 'firebase/firestore';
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
    _startAfterDoc: DocumentSnapshot<DocumentData> | null,
    pageLimit: number,
    statusFilter?: ItemEventStatus[],
  ): Promise<HistoryDataSourceResult> {
    // API uses offset-based pagination, not cursor-based
    // For now, return current loaded history
    const items = await new Promise<HistoryItem[]>((resolve) => {
      const sub = this.history$.subscribe((history) => {
        resolve(history || []);
        sub.unsubscribe();
      });
    });

    return {
      items: items.slice(0, pageLimit),
      hasMoreRows: items.length > pageLimit,
      cursor: null, // API doesn't use Firestore cursors
    };
  }

  async createHistoryItem(item: HistoryItem): Promise<void> {
    await this.apiService.createHistoryEntry(item);
  }

  async search(
    searchText: string,
    options?: HistoryOptions,
  ): Promise<HistoryItem[] | null> {
    await this.loadHistory({ ...options, searchText });
    return new Promise((resolve) => {
      const sub = this.history$.subscribe((history) => {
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
      const sub = this.history$.subscribe((history) => {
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

  getLastDocument(): DocumentSnapshot<DocumentData> | null {
    // API-based pagination doesn't use DocumentSnapshot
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