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

  /**
   * Helper to update a schedule's position array (res or del) for optimistic updates.
   * Positions are stored per-schedule, not per-item.
   */
  private updateSchedulePositions(
    items: Item[],
    itemId: string,
    scheduleId: string,
    position: number,
    positionType: 'res' | 'del',
  ): Item[] {
    return items.map((i) => {
      if (i.id !== itemId) return i;
      const updatedSchedules = i.sch?.map((s) => {
        if (s.id !== scheduleId) return s;
        const positions = s[positionType] || [];
        if (positions.includes(position)) return s;
        return { ...s, [positionType]: [...positions, position] };
      });
      return { ...i, sch: updatedSchedules };
    });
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

      if (this.stateManager.budgetId !== budgetId) {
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
          this.stateManager.setItems([...currentItems, optimisticItem]);
          return optimisticItem;
        },

        apiCall: async () => {
          const created = await this.apiClient.request<Item>(
            'POST',
            `/api/budgets/${this.stateManager.budgetId}/items`,
            item,
          );

          const currentItems = this.stateManager.currentItems!;
          const realItemExists = currentItems.some((i) => i.id === created.id);

          if (realItemExists) {
            const updated = currentItems.filter((i) => i.id !== tempId);
            this.stateManager.setItems(updated);
          } else {
            const updated = currentItems.map((i) => (i.id === tempId ? created : i));
            this.stateManager.setItems(updated);
          }

          return created;
        },

        rollback: () => {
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
          const optimisticItem = { ...currentItem, ...updates };
          const updatedItems = currentItems.map((i) => (i.id === id ? optimisticItem : i));
          this.stateManager.setItems(updatedItems);

          if (currentSelectedItem?.id === id) {
            this.stateManager.setSelectedItem(optimisticItem);
          }

          return optimisticItem;
        },

        apiCall: async () => {
          // Use the response to get real schedule IDs for new schedules
          const updatedItem = await this.apiClient.request<Item>(
            'PUT',
            `/api/budgets/${this.stateManager.budgetId}/items/${id}`,
            updates,
          );

          // Update state with the server response to ensure we have real schedule IDs
          // This is critical for new schedules that don't have IDs until saved
          const currentItems = this.stateManager.currentItems ?? [];
          const finalItems = currentItems.map((i) => (i.id === id ? updatedItem : i));
          this.stateManager.setItems(finalItems);

          if (this.stateManager.currentSelectedItem?.id === id) {
            this.stateManager.setSelectedItem(updatedItem);
          }
        },

        rollback: () => {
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
          const updatedItems = currentItems.filter((i) => i.id !== id);
          this.stateManager.setItems(updatedItems);

          if (currentSelectedItem?.id === id) {
            this.stateManager.setSelectedItem(null);
          }

          return undefined;
        },

        apiCall: async () => {
          await this.apiClient.request(
            'DELETE',
            `/api/budgets/${this.stateManager.budgetId}/items/${id}`,
          );
        },

        rollback: () => {
          this.stateManager.setItems(currentItems);

          if (currentSelectedItem?.id === id) {
            this.stateManager.setSelectedItem(currentSelectedItem);
          }
        },
      },
    );
  }

  async markItemResolved(itemId: string, scheduleId: string, position: number): Promise<void> {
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
        operation: `mark-item-resolved:${itemId}:${scheduleId}:${position}`,

        optimisticUpdate: () => {
          const updated = this.updateSchedulePositions(currentItems, itemId, scheduleId, position, 'res');
          this.stateManager.setItems(updated);
          if (currentSelectedItem?.id === itemId) {
            this.stateManager.setSelectedItem(updated.find((i) => i.id === itemId) || null);
          }
          return undefined;
        },

        apiCall: async () => {
          await this.apiClient.request(
            'POST',
            `/api/budgets/${this.stateManager.budgetId}/items/${itemId}/resolve`,
            { scheduleId, position },
          );
        },

        rollback: () => {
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

    return await this.enhancedMutationService.executeMutation(
      'item',
      `budget:${this.stateManager.budgetId}:item:${itemEvent.item.id}`,
      {
        operation: `resolve-item-event-atomic:${itemEvent.item.id}:${itemEvent.pos}:${status}`,

        optimisticUpdate: () => {
          const updatedItems = this.updateSchedulePositions(
            currentItems, itemEvent.item.id, itemEvent.schId, itemEvent.pos, 'res'
          );
          this.stateManager.setItems(updatedItems);

          if (currentSelectedItem?.id === itemEvent.item.id) {
            this.stateManager.setSelectedItem(updatedItems.find((i) => i.id === itemEvent.item.id) || null);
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
          const result = await this.apiClient.request<{ success: boolean; historyId: string }>(
            'POST',
            `/api/budgets/${this.stateManager.budgetId}/items/${itemEvent.item.id}/resolve-event`,
            { itemEvent, status },
          );
          return result;
        },

        rollback: () => {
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

  async markItemDeleted(itemId: string, scheduleId: string, position: number): Promise<void> {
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
        operation: `mark-item-deleted:${itemId}:${scheduleId}:${position}`,

        optimisticUpdate: () => {
          const updated = this.updateSchedulePositions(currentItems, itemId, scheduleId, position, 'del');
          this.stateManager.setItems(updated);
          if (currentSelectedItem?.id === itemId) {
            this.stateManager.setSelectedItem(updated.find((i) => i.id === itemId) || null);
          }
          return undefined;
        },

        apiCall: async () => {
          await this.apiClient.request(
            'POST',
            `/api/budgets/${this.stateManager.budgetId}/items/${itemId}/delete-position`,
            { scheduleId, position },
          );
        },

        rollback: () => {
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

    return await this.enhancedMutationService.executeMutation(
      'item',
      `budget:${this.stateManager.budgetId}:item:${itemEvent.item.id}`,
      {
        operation: `delete-item-event-atomic:${itemEvent.item.id}:${itemEvent.pos}`,

        optimisticUpdate: () => {
          const updated = this.updateSchedulePositions(
            currentItems, itemEvent.item.id, itemEvent.schId, itemEvent.pos, 'del'
          );
          this.stateManager.setItems(updated);
          if (currentSelectedItem?.id === itemEvent.item.id) {
            this.stateManager.setSelectedItem(updated.find((i) => i.id === itemEvent.item.id) || null);
          }
          return undefined;
        },

        apiCall: async () => {
          const result = await this.apiClient.request<{ success: boolean; historyId: string }>(
            'POST',
            `/api/budgets/${this.stateManager.budgetId}/items/${itemEvent.item.id}/delete-event`,
            { itemEvent },
          );
          return result;
        },

        rollback: () => {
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
