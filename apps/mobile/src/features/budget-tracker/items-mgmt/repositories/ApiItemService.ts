/**
 * ApiItemService - API-based implementation of ItemService
 *
 * Replaces FirestoreItemRepository with API calls to the backend.
 * Uses the unified ApiService for all HTTP operations and SSE subscriptions.
 */

import { ItemService } from './ItemService';
import { Item } from '@my-eb-app/shared/types/budget-tracker';
import { ApiService } from '@/services/api/ApiService';
import { Observable, firstValueFrom } from 'rxjs';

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
    this.apiService.setUserId(userId);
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

  async saveItem(item: Item, batch?: any, select?: boolean): Promise<void> {
    if (!item.id) {
      // Create new item
      const created = await this.apiService.createItem(item);
      if (select) {
        this.apiService.selectItem(created);
      }
    } else {
      // Update existing item
      await this.apiService.updateItem(item.id, item);
      if (select) {
        const items = await firstValueFrom(this.items$);
        const updated = items?.find((i) => i.id === item.id) || item;
        this.apiService.selectItem(updated);
      }
    }
  }

  selectItem(itemId: string | null): void {
    if (itemId) {
      firstValueFrom(this.items$).then((items) => {
        const item = items?.find((i) => i.id === itemId) || null;
        this.apiService.selectItem(item);
      });
    } else {
      this.apiService.selectItem(null);
    }
  }

  async reorder(itemId: string, newPosition: number): Promise<void> {
    // Get items in current sort order
    const allItems = await firstValueFrom(this.items$);
    if (!allItems) return;

    const sortedItems = [...allItems].sort((a, b) => a.sort - b.sort);
    const draggedItem = sortedItems.find((i) => i.id === itemId);

    if (!draggedItem) return;

    const oldPosition = sortedItems.findIndex((i) => i.id === itemId);
    if (oldPosition === newPosition) return;

    // Remove item from current position
    sortedItems.splice(oldPosition, 1);
    // Insert at new position
    sortedItems.splice(newPosition, 0, draggedItem);

    // Determine which items need sort updates
    const itemsToUpdate: Array<{ id: string; sort: number }> = [];

    // Start with the first affected item
    const startIndex = Math.min(oldPosition, newPosition);
    let currentSort =
      startIndex === 0 ? 1 : sortedItems[startIndex - 1].sort + 1;

    // Update sort values until we find an item that already has the correct sort
    for (let i = startIndex; i < sortedItems.length; i++) {
      const item = sortedItems[i];

      if (item.sort === currentSort) {
        // Found an item with the expected sort value, we can stop here
        break;
      }

      // This item needs to be updated
      itemsToUpdate.push({ id: item.id, sort: currentSort });
      currentSort++;
    }

    // Update all affected items in parallel
    await Promise.all(
      itemsToUpdate.map((update) =>
        this.apiService.updateItem(update.id, { sort: update.sort })
      )
    );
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
    this.apiService.selectedItem$
      .subscribe((i) => (current = i))
      .unsubscribe();
    return current;
  }

  // ============= REPOSITORY INTERFACE METHODS =============

  generateId(): string {
    const timestamp = Date.now().toString(36);
    const randomStr = Math.random().toString(36).substring(2, 9);
    return `${timestamp}_${randomStr}`;
  }

  async getAll(): Promise<Item[]> {
    await this.loadItems();
    return this.getItems();
  }

  async getById(id: string): Promise<Item | null> {
    const items = await this.getAll();
    return items.find((i) => i.id === id) || null;
  }

  async create(item: Item, batch?: any): Promise<void> {
    await this.apiService.createItem(item);
  }

  async update(item: Partial<Item> & { id: string }, batch?: any): Promise<void> {
    await this.apiService.updateItem(item.id, item);
  }

  async delete(id: string, batch?: any): Promise<void> {
    await this.apiService.deleteItem(id);
  }

  // ============= CLEANUP =============

  dispose(): void {
    // ApiService is a singleton, don't dispose it here
  }
}