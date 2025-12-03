/**
 * ItemApiService - Handles all item-related API operations
 *
 * Responsibilities:
 * - Item CRUD operations
 * - Item event resolution and deletion (atomic operations)
 * - Position marking (resolved/deleted)
 * - Optimistic updates with rollback
 */

import { ApiClient } from '../ApiClient';
import { ApiStateManager } from '../ApiStateManager';
import { EnhancedApiMutationService } from '../EnhancedApiMutationService';
import { v4 as uuidv4 } from 'uuid';
import { z } from 'zod';
import {
  ItemSchema,
  UpdateItemSchema,
  ScheduleBaseSchema,
} from '@my-eb-app/shared/schemas';
import type { Item, ItemEvent } from '@my-eb-app/shared/types/budget-tracker';

/**
 * Service for item API operations
 */
export class ItemApiService {
  private static instance: ItemApiService;

  private apiClient = ApiClient.getInstance();
  private stateManager = ApiStateManager.getInstance();
  private enhancedMutationService = new EnhancedApiMutationService();

  private constructor() {}

  static getInstance(): ItemApiService {
    if (!ItemApiService.instance) {
      ItemApiService.instance = new ItemApiService();
    }
    return ItemApiService.instance;
  }

  async loadItems(): Promise<void> {
    const budgetId = this.stateManager.budgetId;
    if (!budgetId) {
      this.stateManager.setItems([]);
      return;
    }

    try {
      const response = await this.apiClient.request<{ items: Item[] }>(
        'GET',
        `/api/budgets/${budgetId}/items`,
      );

      console.log('[ItemApiService] loadItems: Response received, item count:', response.items.length);

      if (this.stateManager.budgetId !== budgetId) {
        console.log('[ItemApiService] Ignoring stale loadItems response - budget changed');
        return;
      }

      this.stateManager.setItems(response.items);
    } catch (error) {
      if (this.stateManager.budgetId === budgetId) {
        console.error('Failed to load items:', error);
        this.stateManager.setItems([]);
      }
    }
  }

  async createItem(item: Item): Promise<Item> {
    if (!this.stateManager.budgetId) throw new Error('No budget selected');

    const tempId = `temp-${uuidv4()}`;
    const optimisticItem = { ...item, id: tempId };
    const currentItems = this.stateManager.currentItems ?? [];

    return this.enhancedMutationService.executeMutation(
      'item',
      `budget:${this.stateManager.budgetId}:item:${tempId}`,
      {
        operation: `create-item:${item.nm}`,

        validate: (value: Item) => {
          const createItemValidationSchema = ItemSchema.omit({ sch: true })
            .extend({ sch: z.array(ScheduleBaseSchema) })
            .partial({ id: true, bgt: true, upd: true });

          const result = createItemValidationSchema.safeParse(value);
          if (!result.success) {
            console.error('[OPTIMISTIC:create-item] Validation failed:', result.error);
            return false;
          }
          return true;
        },

        optimisticUpdate: () => {
          console.log(`[OPTIMISTIC:create-item] Adding item with temp ID: ${tempId}`);
          this.stateManager.setItems([...currentItems, optimisticItem]);
          return optimisticItem;
        },

        apiCall: async () => {
          console.log(`[API:create-item] Calling backend...`);
          const created = await this.apiClient.request<Item>(
            'POST',
            `/api/budgets/${this.stateManager.budgetId}/items`,
            item,
          );
          console.log(`[API:create-item] Response:`, created.id);

          const currentItems = this.stateManager.currentItems!;
          const realItemExists = currentItems.some((i) => i.id === created.id);

          if (realItemExists) {
            console.log(`[API:create-item] Real item already exists from SSE, removing temp: ${tempId}`);
            const updated = currentItems.filter((i) => i.id !== tempId);
            this.stateManager.setItems(updated);
          } else {
            console.log(`[API:create-item] Real item not yet in array, replacing temp with real`);
            const updated = currentItems.map((i) => (i.id === tempId ? created : i));
            this.stateManager.setItems(updated);
          }

          return created;
        },

        rollback: () => {
          console.log(`[ROLLBACK:create-item] Removing temp item: ${tempId}`);
          this.stateManager.setItems(currentItems);
        },
      },
    );
  }

  async updateItem(id: string, updates: Partial<Item>): Promise<void> {
    if (!this.stateManager.budgetId) throw new Error('No budget selected');

    const currentItems = this.stateManager.currentItems ?? [];
    const currentItem = currentItems.find((i) => i.id === id);
    const currentSelectedItem = this.stateManager.currentSelectedItem;

    if (!currentItem) {
      console.error('[updateItem] Item not found:', id);
      throw new Error('Item not found');
    }

    await this.enhancedMutationService.executeMutation(
      'item',
      `budget:${this.stateManager.budgetId}:item:${id}`,
      {
        operation: `update-item:${id}`,

        validate: () => {
          const result = UpdateItemSchema.safeParse(updates);
          if (!result.success) {
            console.error('[OPTIMISTIC:update-item] Validation failed:', result.error);
            return false;
          }
          return true;
        },

        optimisticUpdate: () => {
          console.log(`[OPTIMISTIC:update-item] Updating item ${id}`);
          const optimisticItem = { ...currentItem, ...updates };
          const updatedItems = currentItems.map((i) => (i.id === id ? optimisticItem : i));
          this.stateManager.setItems(updatedItems);

          if (currentSelectedItem?.id === id) {
            this.stateManager.setSelectedItem(optimisticItem);
          }

          return optimisticItem;
        },

        apiCall: async () => {
          console.log(`[API:update-item] Calling backend for item ${id}`);
          await this.apiClient.request(
            'PUT',
            `/api/budgets/${this.stateManager.budgetId}/items/${id}`,
            updates,
          );
          console.log(`[API:update-item] Success`);
        },

        rollback: () => {
          console.log(`[ROLLBACK:update-item] Rolling back item ${id}`);
          this.stateManager.setItems(currentItems);

          if (currentSelectedItem?.id === id) {
            this.stateManager.setSelectedItem(currentSelectedItem);
          }
        },
      },
    );
  }

  async deleteItem(id: string): Promise<void> {
    if (!this.stateManager.budgetId) throw new Error('No budget selected');

    const currentItems = this.stateManager.currentItems ?? [];
    const currentSelectedItem = this.stateManager.currentSelectedItem;

    await this.enhancedMutationService.executeMutation(
      'item',
      `budget:${this.stateManager.budgetId}:item:${id}`,
      {
        operation: `delete-item:${id}`,

        optimisticUpdate: () => {
          console.log(`[OPTIMISTIC:delete-item] Removing item ${id}`);
          const updatedItems = currentItems.filter((i) => i.id !== id);
          this.stateManager.setItems(updatedItems);

          if (currentSelectedItem?.id === id) {
            this.stateManager.setSelectedItem(null);
          }

          return undefined;
        },

        apiCall: async () => {
          console.log(`[API:delete-item] Calling backend for item ${id}`);
          await this.apiClient.request(
            'DELETE',
            `/api/budgets/${this.stateManager.budgetId}/items/${id}`,
          );
          console.log(`[API:delete-item] Success`);
        },

        rollback: () => {
          console.log(`[ROLLBACK:delete-item] Restoring item ${id}`);
          this.stateManager.setItems(currentItems);

          if (currentSelectedItem?.id === id) {
            this.stateManager.setSelectedItem(currentSelectedItem);
          }
        },
      },
    );
  }

  async markItemResolved(itemId: string, position: number): Promise<void> {
    if (!this.stateManager.budgetId) throw new Error('No budget selected');

    const currentItems = this.stateManager.currentItems ?? [];
    const currentItem = currentItems.find((i) => i.id === itemId);
    const currentSelectedItem = this.stateManager.currentSelectedItem;

    if (!currentItem) {
      console.error('[markItemResolved] Item not found:', itemId);
      throw new Error('Item not found');
    }

    await this.enhancedMutationService.executeMutation(
      'item',
      `budget:${this.stateManager.budgetId}:item:${itemId}`,
      {
        operation: `mark-item-resolved:${itemId}:${position}`,

        optimisticUpdate: () => {
          console.log(`[OPTIMISTIC:mark-item-resolved] Marking item ${itemId} position ${position} as resolved`);

          const updated = currentItems.map((i) => {
            if (i.id === itemId) {
              const res = i.res || [];
              if (!res.includes(position)) {
                return { ...i, res: [...res, position] };
              }
            }
            return i;
          });

          this.stateManager.setItems(updated);

          if (currentSelectedItem?.id === itemId) {
            const updatedItem = updated.find((i) => i.id === itemId);
            this.stateManager.setSelectedItem(updatedItem || null);
          }

          return undefined;
        },

        apiCall: async () => {
          console.log(`[API:mark-item-resolved] Calling backend for item ${itemId} position ${position}`);
          await this.apiClient.request(
            'POST',
            `/api/budgets/${this.stateManager.budgetId}/items/${itemId}/resolve`,
            { position },
          );
          console.log(`[API:mark-item-resolved] Success`);
        },

        rollback: () => {
          console.log(`[ROLLBACK:mark-item-resolved] Rolling back item ${itemId} position ${position}`);
          this.stateManager.setItems(currentItems);

          if (currentSelectedItem?.id === itemId) {
            this.stateManager.setSelectedItem(currentSelectedItem);
          }
        },
      },
    );
  }

  /**
   * Atomically resolve an item event in a single ACID transaction.
   */
  async resolveItemEventAtomic(
    itemEvent: ItemEvent,
    status: 'R' | 'D' = 'R',
  ): Promise<{ success: boolean; historyId: string }> {
    if (!this.stateManager.budgetId) throw new Error('No budget selected');

    const currentItems = this.stateManager.currentItems ?? [];
    const currentAccounts = this.stateManager.currentAccounts ?? [];
    const currentSelectedItem = this.stateManager.currentSelectedItem;
    const currentSelectedAccount = this.stateManager.currentSelectedAccount;

    const accountId = itemEvent.change?.act || itemEvent.item.act;
    const categoryType = itemEvent.change?.cat
      ? this.stateManager.currentCategories?.find((c) => c.id === itemEvent.change?.cat)?.typ
      : this.stateManager.currentCategories?.find((c) => c.id === itemEvent.item.cat)?.typ;

    console.log('[resolveItemEventAtomic] Starting atomic resolution:', {
      itemId: itemEvent.item.id,
      position: itemEvent.pos,
      amount: itemEvent.amt,
      accountId,
      categoryType,
      status,
    });

    return await this.enhancedMutationService.executeMutation(
      'item',
      `budget:${this.stateManager.budgetId}:item:${itemEvent.item.id}`,
      {
        operation: `resolve-item-event-atomic:${itemEvent.item.id}:${itemEvent.pos}:${status}`,

        optimisticUpdate: () => {
          console.log(
            `[OPTIMISTIC:resolve-item-event-atomic] Updating item ${itemEvent.item.id} position ${itemEvent.pos} and account ${accountId}`,
          );

          const updatedItems = currentItems.map((i) => {
            if (i.id === itemEvent.item.id) {
              const res = i.res || [];
              if (!res.includes(itemEvent.pos)) {
                return { ...i, res: [...res, itemEvent.pos] };
              }
            }
            return i;
          });
          this.stateManager.setItems(updatedItems);

          if (currentSelectedItem?.id === itemEvent.item.id) {
            const updatedItem = updatedItems.find((i) => i.id === itemEvent.item.id);
            this.stateManager.setSelectedItem(updatedItem || null);
          }

          if (accountId && status === 'R') {
            let balanceAmount = itemEvent.change?.amt ?? itemEvent.amt ?? 0;
            if (itemEvent.change?.txs && itemEvent.change.txs.length > 0) {
              const transactionSum = itemEvent.change.txs.reduce(
                (sum: number, tx: { amount: number }) => sum + Math.abs(tx.amount),
                0,
              );
              balanceAmount = transactionSum;
            }
            const balanceChange = categoryType === 'I' ? balanceAmount : -balanceAmount;

            const updatedAccounts = currentAccounts.map((a) => {
              if (a.id === accountId) {
                return { ...a, bal: a.bal + balanceChange };
              }
              return a;
            });
            this.stateManager.setAccounts(updatedAccounts);

            if (currentSelectedAccount?.id === accountId) {
              const updatedAccount = updatedAccounts.find((a) => a.id === accountId);
              this.stateManager.setSelectedAccount(updatedAccount || null);
            }
          }

          return undefined;
        },

        apiCall: async () => {
          console.log(
            `[API:resolve-item-event-atomic] Calling backend for item ${itemEvent.item.id} position ${itemEvent.pos}`,
          );
          const result = await this.apiClient.request<{ success: boolean; historyId: string }>(
            'POST',
            `/api/budgets/${this.stateManager.budgetId}/items/${itemEvent.item.id}/resolve-event`,
            { itemEvent, status },
          );
          console.log('[API:resolve-item-event-atomic] Success:', result);
          return result;
        },

        rollback: () => {
          console.log(
            `[ROLLBACK:resolve-item-event-atomic] Rolling back item ${itemEvent.item.id} and account ${accountId}`,
          );

          this.stateManager.setItems(currentItems);
          if (currentSelectedItem?.id === itemEvent.item.id) {
            this.stateManager.setSelectedItem(currentSelectedItem);
          }

          if (accountId && status === 'R') {
            this.stateManager.setAccounts(currentAccounts);
            if (currentSelectedAccount?.id === accountId) {
              this.stateManager.setSelectedAccount(currentSelectedAccount);
            }
          }
        },
      },
    );
  }

  async markItemDeleted(itemId: string, position: number): Promise<void> {
    if (!this.stateManager.budgetId) throw new Error('No budget selected');

    const currentItems = this.stateManager.currentItems ?? [];
    const currentItem = currentItems.find((i) => i.id === itemId);
    const currentSelectedItem = this.stateManager.currentSelectedItem;

    if (!currentItem) {
      console.error('[markItemDeleted] Item not found:', itemId);
      throw new Error('Item not found');
    }

    await this.enhancedMutationService.executeMutation(
      'item',
      `budget:${this.stateManager.budgetId}:item:${itemId}`,
      {
        operation: `mark-item-deleted:${itemId}:${position}`,

        optimisticUpdate: () => {
          console.log(`[OPTIMISTIC:mark-item-deleted] Marking item ${itemId} position ${position} as deleted`);

          const updated = currentItems.map((i) => {
            if (i.id === itemId) {
              const del = i.del || [];
              if (!del.includes(position)) {
                return { ...i, del: [...del, position] };
              }
            }
            return i;
          });

          this.stateManager.setItems(updated);

          if (currentSelectedItem?.id === itemId) {
            const updatedItem = updated.find((i) => i.id === itemId);
            this.stateManager.setSelectedItem(updatedItem || null);
          }

          return undefined;
        },

        apiCall: async () => {
          console.log(`[API:mark-item-deleted] Calling backend for item ${itemId} position ${position}`);
          await this.apiClient.request(
            'POST',
            `/api/budgets/${this.stateManager.budgetId}/items/${itemId}/delete-position`,
            { position },
          );
          console.log(`[API:mark-item-deleted] Success`);
        },

        rollback: () => {
          console.log(`[ROLLBACK:mark-item-deleted] Rolling back item ${itemId} position ${position}`);
          this.stateManager.setItems(currentItems);

          if (currentSelectedItem?.id === itemId) {
            this.stateManager.setSelectedItem(currentSelectedItem);
          }
        },
      },
    );
  }

  /**
   * Atomically delete an item event in a single ACID transaction.
   */
  async deleteItemEventAtomic(itemEvent: ItemEvent): Promise<{ success: boolean; historyId: string }> {
    if (!this.stateManager.budgetId) throw new Error('No budget selected');

    const currentItems = this.stateManager.currentItems ?? [];
    const currentSelectedItem = this.stateManager.currentSelectedItem;

    console.log('[deleteItemEventAtomic] Starting atomic deletion:', {
      itemId: itemEvent.item.id,
      position: itemEvent.pos,
    });

    return await this.enhancedMutationService.executeMutation(
      'item',
      `budget:${this.stateManager.budgetId}:item:${itemEvent.item.id}`,
      {
        operation: `delete-item-event-atomic:${itemEvent.item.id}:${itemEvent.pos}`,

        optimisticUpdate: () => {
          console.log(
            `[OPTIMISTIC:delete-item-event-atomic] Marking item ${itemEvent.item.id} position ${itemEvent.pos} as deleted`,
          );

          const updated = currentItems.map((i) => {
            if (i.id === itemEvent.item.id) {
              const del = i.del || [];
              if (!del.includes(itemEvent.pos)) {
                return { ...i, del: [...del, itemEvent.pos] };
              }
            }
            return i;
          });

          this.stateManager.setItems(updated);

          if (currentSelectedItem?.id === itemEvent.item.id) {
            const updatedItem = updated.find((i) => i.id === itemEvent.item.id);
            this.stateManager.setSelectedItem(updatedItem || null);
          }

          return undefined;
        },

        apiCall: async () => {
          console.log(
            `[API:delete-item-event-atomic] Calling backend for item ${itemEvent.item.id} position ${itemEvent.pos}`,
          );
          const result = await this.apiClient.request<{ success: boolean; historyId: string }>(
            'POST',
            `/api/budgets/${this.stateManager.budgetId}/items/${itemEvent.item.id}/delete-event`,
            { itemEvent },
          );
          console.log('[API:delete-item-event-atomic] Success:', result);
          return result;
        },

        rollback: () => {
          console.log(
            `[ROLLBACK:delete-item-event-atomic] Rolling back item ${itemEvent.item.id} position ${itemEvent.pos}`,
          );
          this.stateManager.setItems(currentItems);

          if (currentSelectedItem?.id === itemEvent.item.id) {
            this.stateManager.setSelectedItem(currentSelectedItem);
          }
        },
      },
    );
  }

  selectItem(item: Item | null): void {
    this.stateManager.setSelectedItem(item);
  }
}
