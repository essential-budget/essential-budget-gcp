/**
 * API implementation of ItemRepository.
 * Manages items through REST API calls with the following features:
 * - Real-time updates via SSE (Server-Sent Events)
 * - Observable streams for items and selection
 * - Account and category relationship management
 * - Schedule management
 * - Sort order handling
 * - Batch operations support
 *
 * @remarks
 * Replaces Firestore implementation with API calls
 * Maintains same interface for seamless migration
 */

import { ItemRepository } from './ItemRepository';
import { Item } from '@/features/budget-tracker/types';
import { BehaviorSubject, Observable, Subscription } from 'rxjs';
import { apiClient } from '@/core/services/ApiClient';
import { sseManager, ChangeEvent } from '@/core/services/SSEManager';
import { removeUndefined } from '@/core/utils/ObjectUtils';

export class ApiItemRepository implements ItemRepository {
  private userId?: string;
  private budgetId?: string;
  private itemsSubject = new BehaviorSubject<Item[] | null>(null);
  private selectedItemSubject = new BehaviorSubject<Item | null>(null);
  private sseSubscription?: Subscription;
  private itemsCache: Map<string, Item> = new Map();

  public readonly items$ = this.itemsSubject.asObservable();
  public readonly selectedItem$ = this.selectedItemSubject.asObservable();

  constructor() {}

  /**
   * Initialize repository state
   */
  private initialize(): void {
    this.itemsSubject.next(null);
    this.selectedItemSubject.next(null);
    this.itemsCache.clear();
  }

  /**
   * Set budget context and load items
   */
  async setBudgetId(userId: string, budgetId: string | null): Promise<void> {
    this.initialize();
    this.userId = userId;
    this.budgetId = budgetId || undefined;

    if (budgetId) {
      await this.loadItems().catch(console.error);
      this.subscribeToChanges();
    } else {
      this.unsubscribeFromChanges();
    }
  }

  /**
   * Load items from API
   */
  async loadItems(): Promise<void> {
    if (!this.userId || !this.budgetId) {
      throw new Error('User ID and Budget ID must be set');
    }

    console.log(`[ApiItemRepository] Loading items for budget ${this.budgetId}`);

    const response = await apiClient.get<Item[]>(`/api/budgets/${this.budgetId}/items`);

    if (response.error) {
      console.error('[ApiItemRepository] Failed to load items:', response.error);
      throw new Error(response.error);
    }

    if (response.data) {
      // Sort items by sort order
      const sortedItems = response.data.sort((a, b) => (a.s || 0) - (b.s || 0));

      // Update cache
      this.itemsCache.clear();
      sortedItems.forEach(item => {
        this.itemsCache.set(item.id, item);
      });

      // Update observable
      this.itemsSubject.next(sortedItems);

      console.log(`[ApiItemRepository] Loaded ${sortedItems.length} items`);
    }
  }

  /**
   * Subscribe to SSE changes for real-time updates
   */
  private subscribeToChanges(): void {
    if (!this.budgetId) return;

    // Unsubscribe from previous subscription if any
    this.unsubscribeFromChanges();

    const budgetId = this.budgetId;

    // Subscribe to item change events for this budget
    this.sseSubscription = sseManager.getChangeEvents('item').subscribe(
      (event: ChangeEvent) => {
        if (event.budgetId === budgetId) {
          this.handleChangeEvent(event);
        }
      }
    );
  }

  /**
   * Unsubscribe from SSE changes
   */
  private unsubscribeFromChanges(): void {
    if (this.sseSubscription) {
      this.sseSubscription.unsubscribe();
      this.sseSubscription = undefined;
    }
  }

  /**
   * Handle change event from SSE
   */
  private async handleChangeEvent(event: ChangeEvent): Promise<void> {
    console.log('[ApiItemRepository] Handling change event:', event);

    const items = this.itemsSubject.value || [];

    switch (event.operation) {
      case 'create':
        // Fetch the new item from API
        if (this.budgetId) {
          const createResponse = await apiClient.get<Item>(
            `/api/budgets/${this.budgetId}/items/${event.entityId}`
          );
          if (createResponse.data) {
            this.itemsCache.set(event.entityId, createResponse.data);
            const updatedItems = [...items, createResponse.data]
              .sort((a, b) => (a.s || 0) - (b.s || 0));
            this.itemsSubject.next(updatedItems);
          }
        }
        break;

      case 'update':
        // Fetch the updated item from API
        if (this.budgetId) {
          const updateResponse = await apiClient.get<Item>(
            `/api/budgets/${this.budgetId}/items/${event.entityId}`
          );
          if (updateResponse.data) {
            this.itemsCache.set(event.entityId, updateResponse.data);
            const updatedItems = items
              .map(item => item.id === event.entityId ? updateResponse.data! : item)
              .sort((a, b) => (a.s || 0) - (b.s || 0));
            this.itemsSubject.next(updatedItems);

            // Update selected item if it's the one that changed
            if (this.selectedItemSubject.value?.id === event.entityId) {
              this.selectedItemSubject.next(updateResponse.data);
            }
          }
        }
        break;

      case 'delete':
        // Remove from cache and list
        this.itemsCache.delete(event.entityId);
        const remainingItems = items.filter(item => item.id !== event.entityId);
        this.itemsSubject.next(remainingItems);

        // Clear selection if deleted item was selected
        if (this.selectedItemSubject.value?.id === event.entityId) {
          this.selectedItemSubject.next(null);
        }
        break;

      case 'reorder':
        // Reload items to get new order
        await this.loadItems();
        break;
    }
  }

  /**
   * Get all items (snapshot)
   */
  async getAll(): Promise<Item[]> {
    if (!this.budgetId) {
      return [];
    }

    const response = await apiClient.get<Item[]>(`/api/budgets/${this.budgetId}/items`);

    if (response.error) {
      console.error('[ApiItemRepository] Failed to get all items:', response.error);
      return [];
    }

    return response.data || [];
  }

  /**
   * Get items for current budget
   */
  async getItems(): Promise<Item[]> {
    return this.getAll();
  }

  /**
   * Get items by account ID
   */
  async getByAccountId(accountId: string): Promise<Item[]> {
    if (!this.budgetId) {
      return [];
    }

    const response = await apiClient.get<Item[]>(
      `/api/budgets/${this.budgetId}/items/by-account/${accountId}`
    );

    if (response.error) {
      console.error(`[ApiItemRepository] Failed to get items for account ${accountId}:`, response.error);
      return [];
    }

    return response.data || [];
  }

  /**
   * Get items by category ID
   */
  async getByCategoryId(categoryId: string): Promise<Item[]> {
    if (!this.budgetId) {
      return [];
    }

    const response = await apiClient.get<Item[]>(
      `/api/budgets/${this.budgetId}/items/by-category/${categoryId}`
    );

    if (response.error) {
      console.error(`[ApiItemRepository] Failed to get items for category ${categoryId}:`, response.error);
      return [];
    }

    return response.data || [];
  }

  /**
   * Get an item by ID
   */
  async getById(id: string): Promise<Item | null> {
    if (!this.budgetId) {
      return null;
    }

    // Check cache first
    if (this.itemsCache.has(id)) {
      return this.itemsCache.get(id) || null;
    }

    // Fetch from API
    const response = await apiClient.get<Item>(`/api/budgets/${this.budgetId}/items/${id}`);

    if (response.error) {
      console.error(`[ApiItemRepository] Failed to get item ${id}:`, response.error);
      return null;
    }

    if (response.data) {
      this.itemsCache.set(id, response.data);
    }

    return response.data || null;
  }

  /**
   * Create a new item
   */
  async create(item: Item): Promise<Item> {
    if (!this.budgetId) {
      throw new Error('Budget ID not set');
    }

    const cleanItem = removeUndefined(item);
    const response = await apiClient.post<Item>(
      `/api/budgets/${this.budgetId}/items`,
      cleanItem
    );

    if (response.error) {
      console.error('[ApiItemRepository] Failed to create item:', response.error);
      throw new Error(response.error);
    }

    if (!response.data) {
      throw new Error('No data returned from item creation');
    }

    // Add to cache
    this.itemsCache.set(response.data.id, response.data);

    // Update local state immediately for optimistic UI
    const items = this.itemsSubject.value || [];
    const updatedItems = [...items, response.data]
      .sort((a, b) => (a.s || 0) - (b.s || 0));
    this.itemsSubject.next(updatedItems);

    return response.data;
  }

  /**
   * Update an existing item
   */
  async update(id: string, data: Partial<Item>): Promise<void> {
    if (!this.budgetId) {
      throw new Error('Budget ID not set');
    }

    const cleanData = removeUndefined(data);
    const response = await apiClient.put(
      `/api/budgets/${this.budgetId}/items/${id}`,
      cleanData
    );

    if (response.error) {
      console.error(`[ApiItemRepository] Failed to update item ${id}:`, response.error);
      throw new Error(response.error);
    }

    // Optimistically update local state
    const items = this.itemsSubject.value || [];
    const updatedItems = items.map(item =>
      item.id === id ? { ...item, ...cleanData } : item
    ).sort((a, b) => (a.s || 0) - (b.s || 0));

    this.itemsSubject.next(updatedItems);

    // Update cache
    const cachedItem = this.itemsCache.get(id);
    if (cachedItem) {
      this.itemsCache.set(id, { ...cachedItem, ...cleanData });
    }

    // Update selected item if it's the one that changed
    if (this.selectedItemSubject.value?.id === id) {
      this.selectedItemSubject.next({
        ...this.selectedItemSubject.value,
        ...cleanData
      });
    }
  }

  /**
   * Delete an item
   */
  async delete(id: string): Promise<void> {
    if (!this.budgetId) {
      throw new Error('Budget ID not set');
    }

    const response = await apiClient.delete(
      `/api/budgets/${this.budgetId}/items/${id}`
    );

    if (response.error) {
      console.error(`[ApiItemRepository] Failed to delete item ${id}:`, response.error);
      throw new Error(response.error);
    }

    // Optimistically update local state
    const items = this.itemsSubject.value || [];
    const updatedItems = items.filter(item => item.id !== id);
    this.itemsSubject.next(updatedItems);

    // Remove from cache
    this.itemsCache.delete(id);

    // Clear selection if deleted
    if (this.selectedItemSubject.value?.id === id) {
      this.selectedItemSubject.next(null);
    }
  }

  /**
   * Save an item (create or update)
   */
  async saveItem(
    item: Item,
    batch?: any, // Keep parameter for interface compatibility but ignore it
    select: boolean = false
  ): Promise<void> {
    // batch parameter is ignored in API implementation

    if (item.id) {
      await this.update(item.id, item);
    } else {
      const newItem = await this.create(item);
      item.id = newItem.id;
    }

    if (select) {
      this.selectItem(item.id);
    }
  }

  /**
   * Select an item
   */
  selectItem(itemId: string | null): void {
    if (!itemId) {
      this.selectedItemSubject.next(null);
      return;
    }

    const item = this.itemsCache.get(itemId);
    if (item) {
      this.selectedItemSubject.next(item);
    } else {
      // If not in cache, try to find in current items
      const items = this.itemsSubject.value || [];
      const foundItem = items.find(i => i.id === itemId);
      this.selectedItemSubject.next(foundItem || null);
    }
  }

  /**
   * Reorder items
   */
  async reorder(itemId: string, newPosition: number): Promise<void> {
    if (!this.budgetId) {
      throw new Error('Budget ID not set');
    }

    const response = await apiClient.put(
      `/api/budgets/${this.budgetId}/items/reorder`,
      {
        itemId,
        position: newPosition
      }
    );

    if (response.error) {
      console.error('[ApiItemRepository] Failed to reorder items:', response.error);
      throw new Error(response.error);
    }

    // Reload items to get new order
    await this.loadItems();
  }

  /**
   * Update account references for multiple items
   */
  async updateAccountReferences(
    oldAccountId: string,
    newAccountId?: string
  ): Promise<void> {
    if (!this.budgetId) {
      throw new Error('Budget ID not set');
    }

    const response = await apiClient.put(
      `/api/budgets/${this.budgetId}/items/update-account-refs`,
      {
        oldAccountId,
        newAccountId: newAccountId || null
      }
    );

    if (response.error) {
      console.error('[ApiItemRepository] Failed to update account references:', response.error);
      throw new Error(response.error);
    }

    // Reload items to get updates
    await this.loadItems();
  }

  /**
   * Update category references for multiple items
   */
  async updateCategoryReferences(
    oldCategoryId: string,
    newCategoryId?: string
  ): Promise<void> {
    if (!this.budgetId) {
      throw new Error('Budget ID not set');
    }

    const response = await apiClient.put(
      `/api/budgets/${this.budgetId}/items/update-category-refs`,
      {
        oldCategoryId,
        newCategoryId: newCategoryId || null
      }
    );

    if (response.error) {
      console.error('[ApiItemRepository] Failed to update category references:', response.error);
      throw new Error(response.error);
    }

    // Reload items to get updates
    await this.loadItems();
  }

  /**
   * Get the currently selected item
   */
  getSelectedItem(): Item | null {
    return this.selectedItemSubject.value;
  }

  /**
   * Dispose of resources
   */
  dispose(): void {
    this.unsubscribeFromChanges();
    this.itemsSubject.complete();
    this.selectedItemSubject.complete();
    this.itemsCache.clear();
  }
}