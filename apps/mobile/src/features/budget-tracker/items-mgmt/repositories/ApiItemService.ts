/**
 * ApiItemService - API-based implementation of ItemService
 *
 * Uses the unified ApiService for all HTTP operations and SSE subscriptions.
 */

import { ItemService } from './ItemService';
import { Item } from '@my-eb-app/shared/types/budget-tracker';
import { ApiService } from '@/services/api/ApiService';
import { Observable, firstValueFrom } from 'rxjs';
import type { ApiCallOptions } from '@/core/hooks/useApiRequest';

export class ApiItemService implements ItemService {
  private apiService: ApiService;

  constructor() {
    this.apiService = ApiService.getInstance();
  }

  // ============= OBSERVABLES =============

  get items$(): Observable<Item[] | null> {
    return this.apiService.items$;
  }

  get selectedItem$(): Observable<Item | null> {
    return this.apiService.selectedItem$;
  }

  // ============= INITIALIZATION =============

  async setBudgetId(userId: string, budgetId: string | null): Promise<void> {
    // userId parameter is no longer needed - ApiService uses auth.currentUser
    if (budgetId) {
      await this.loadItems();
    }
  }

  async getItems(): Promise<Item[]> {
    const items = await firstValueFrom(this.items$);
    return items || [];
  }

  async getByAccountId(accountId: string): Promise<Item[]> {
    const items = await this.getItems();
    return items.filter((item) => item.act === accountId);
  }

  async getByCategoryId(categoryId: string): Promise<Item[]> {
    const items = await this.getItems();
    return items.filter((item) => item.cat === categoryId);
  }

  async loadItems(): Promise<void> {
    await this.apiService.loadItems();
  }

  // ============= CRUD OPERATIONS =============

  async saveItem(
    item: Item,
    batch?: any,
    select?: boolean,
    opts?: ApiCallOptions,
  ): Promise<void> {
    if (!item.id) {
      // Create new item
      const created = await this.apiService.createItem(item, opts);
      if (select) {
        this.apiService.selectItem(created);
      }
    } else {
      // Update existing item
      await this.apiService.updateItem(item.id, item, opts);
      if (select) {
        const items = await firstValueFrom(this.items$);
        const updated = items?.find((i) => i.id === item.id) || item;
        this.apiService.selectItem(updated);
      }
    }
  }

  async selectItem(itemId: string | null): Promise<void> {
    if (itemId) {
      const items = await firstValueFrom(this.items$);
      const item = items?.find((i) => i.id === itemId) || null;
      this.apiService.selectItem(item);
    } else {
      this.apiService.selectItem(null);
    }
  }

  async reorder(itemId: string, newPosition: number): Promise<void> {
    // Get items in current sort order
    const allItems = await firstValueFrom(this.items$);
    if (!allItems) return;

    // Convert sort to numbers (defensive - backend should return numbers but handle cached string data)
    const sortedItems = [...allItems]
      .map((item) => ({
        ...item,
        sort: typeof item.sort === 'string' ? Number(item.sort) : item.sort,
      }))
      .sort((a, b) => a.sort - b.sort);
    const draggedItem = sortedItems.find((i) => i.id === itemId);

    if (!draggedItem) return;

    const oldPosition = sortedItems.findIndex((i) => i.id === itemId);
    if (oldPosition === newPosition) return;

    // Remove item from current position to get the correct neighbors
    sortedItems.splice(oldPosition, 1);

    // Calculate new sort value based on neighbors at new position
    let newSort: number;

    if (newPosition === 0) {
      // Moving to first position
      newSort = sortedItems[0].sort / 2;
    } else if (newPosition >= sortedItems.length) {
      // Moving to last position
      newSort = sortedItems[sortedItems.length - 1].sort + 1;
    } else {
      // Moving between two items
      const prevItem = sortedItems[newPosition - 1];
      const nextItem = sortedItems[newPosition];
      newSort = (prevItem.sort + nextItem.sort) / 2;
    }

    // Update only the dragged item
    await this.apiService.updateItem(itemId, { sort: newSort });
  }

  async updateAccountReferences(
    oldAccountId: string,
    newAccountId?: string,
  ): Promise<void> {
    const items = await this.getItems();
    const itemsToUpdate = items.filter((item) => item.act === oldAccountId);

    for (const item of itemsToUpdate) {
      await this.apiService.updateItem(item.id, {
        act: newAccountId,
      });
    }
  }

  async updateCategoryReferences(
    oldCategoryId: string,
    newCategoryId?: string,
  ): Promise<void> {
    const items = await this.getItems();
    const itemsToUpdate = items.filter((item) => item.cat === oldCategoryId);

    for (const item of itemsToUpdate) {
      await this.apiService.updateItem(item.id, {
        cat: newCategoryId,
      });
    }
  }

  getSelectedItem(): Item | null {
    let current: Item | null = null;
    this.apiService.selectedItem$.subscribe((i) => (current = i)).unsubscribe();
    return current;
  }

  // ============= REPOSITORY INTERFACE METHODS =============

  generateId(): string {
    const timestamp = Date.now().toString(36);
    const randomStr = Math.random().toString(36).substring(2, 9);
    return `${timestamp}_${randomStr}`;
  }

  async getAll(): Promise<Item[]> {
    return this.getItems();
  }

  async getById(id: string): Promise<Item | null> {
    const items = await firstValueFrom(this.items$);
    if (!items) return null;
    return items.find((i) => i.id === id) || null;
  }

  async create(item: Item): Promise<void> {
    await this.apiService.createItem(item);
  }

  async update(item: Partial<Item> & { id: string }): Promise<void> {
    await this.apiService.updateItem(item.id, item);
  }

  async delete(id: string, opts?: ApiCallOptions): Promise<void> {
    await this.apiService.deleteItem(id, opts);
  }

  // ============= CLEANUP =============

  dispose(): void {
    // ApiService is a singleton, don't dispose it here
  }
}
