/**
 * ApiItemChangeService - API-based implementation of ItemChangeService
 */

import { ItemChangeService } from './ItemChangeService';
import {
  ItemEventChange,
  GridItemEvent,
  PlannerHeaderType,
} from '@my-eb-app/shared/types/budget-tracker';
import { Observable } from 'rxjs';
import { ApiService } from '@/services/api/ApiService';

export class ApiItemChangeService implements ItemChangeService {
  private apiService: ApiService;

  constructor() {
    this.apiService = ApiService.getInstance();
  }

  public get changes$(): Observable<ItemEventChange[]> {
    return this.apiService.changes$;
  }

  async setBudgetId(userId: string, budgetId: string | null): Promise<void> {
    if (budgetId) {
      await this.apiService.loadChanges();
    }
  }

  generateChangeId(): string {
    const timestamp = Date.now().toString(36);
    const randomStr = Math.random().toString(36).substring(2, 9);
    return `${timestamp}_${randomStr}`;
  }

  async getItemEventChanges(): Promise<ItemEventChange[]> {
    // Get from ApiService observable
    return new Promise((resolve) => {
      const sub = this.apiService.changes$.subscribe((changes) => {
        resolve(changes);
        sub.unsubscribe();
      });
    });
  }

  async getByItemId(itemId: string): Promise<ItemEventChange[]> {
    return this.apiService.getChangesByItemId(itemId);
  }

  async getByPosition(
    itemId: string,
    position: number,
  ): Promise<ItemEventChange | null> {
    return this.apiService.getChangeByPosition(itemId, position);
  }

  async loadChanges(): Promise<void> {
    await this.apiService.loadChanges();
  }

  async saveChange(change: ItemEventChange): Promise<void> {
    await this.apiService.upsertChange(change);
  }

  async deleteChangesForItem(itemId: string): Promise<void> {
    const changes = await this.getByItemId(itemId);
    for (const change of changes) {
      await this.apiService.deleteChange(change.id);
    }
  }

  async deleteChangeForPosition(
    itemId: string,
    position: number,
  ): Promise<void> {
    await this.apiService.deleteChangeByPosition(itemId, position);
  }

  getChangeCount(itemId: string): number {
    // Synchronously get count from current observable value
    let count = 0;
    const sub = this.apiService.changes$.subscribe((changes) => {
      count = changes.filter((c) => c.itemId === itemId).length;
    });
    sub.unsubscribe();
    return count;
  }

  async reorderItemEvent(
    _eventId: string,
    _toIndex: number,
    _currentEvents: GridItemEvent[],
    _headerType: PlannerHeaderType | undefined,
  ): Promise<void> {
    // TODO: Implement when backend supports this operation
    console.warn('ApiItemChangeService.reorderItemEvent not yet implemented');
  }

  // ============= REPOSITORY INTERFACE METHODS =============

  generateId(): string {
    return this.generateChangeId();
  }

  async getAll(): Promise<ItemEventChange[]> {
    return this.getItemEventChanges();
  }

  async getById(id: string): Promise<ItemEventChange | null> {
    const changes = await this.getItemEventChanges();
    return changes.find((c) => c.id === id) || null;
  }

  async create(item: ItemEventChange): Promise<void> {
    await this.saveChange(item);
  }

  async update(
    item: Partial<ItemEventChange> & { id: string },
  ): Promise<void> {
    const existing = await this.getById(item.id);
    if (existing) {
      await this.saveChange({ ...existing, ...item });
    }
  }

  async delete(id: string): Promise<void> {
    await this.apiService.deleteChange(id);
  }

  dispose(): void {
    // ApiService is a singleton, don't dispose it
  }
}