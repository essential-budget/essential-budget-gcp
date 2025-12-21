/**
 * ChangeApiService - Handles all item event change API operations
 *
 * Responsibilities:
 * - Change CRUD operations
 * - Bulk upsert for multiple changes
 * - Optimistic updates with rollback
 */

import { ApiClient } from '../ApiClient';
import { ApiStateManager } from '../ApiStateManager';
import { EnhancedApiMutationService } from '../EnhancedApiMutationService';
import type { ItemEventChange } from '@my-eb-app/shared/types/budget-tracker';

/**
 * Sanitizes an ItemEventChange for API submission.
 * Only includes fields that UpsertChangeSchema expects, preventing validation errors.
 */
function sanitizeChangePayload(change: ItemEventChange): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    itemId: change.itemId,
    schId: change.schId, // Required: schedule ID for schedule-level positions
    pos: typeof change.pos === 'number' ? change.pos : Number(change.pos),
  };

  console.log('[sanitizeChangePayload] Input change:', {
    itemId: change.itemId,
    schId: change.schId,
    pos: change.pos,
    payOn: change.payOn,
    sort: change.sort,
  });

  if (change.nm !== undefined) payload.nm = change.nm;
  if (change.des !== undefined) payload.des = change.des;
  if (change.cat !== undefined) payload.cat = change.cat;
  if (change.act !== undefined) payload.act = change.act;
  if (change.xfr !== undefined) payload.xfr = change.xfr;
  if (change.sort !== undefined) payload.sort = change.sort;
  if (change.amt !== undefined) payload.amt = change.amt;
  if (change.sts !== undefined) payload.sts = change.sts;
  if (change.payOn !== undefined) payload.payOn = change.payOn;
  if (change.pdOn !== undefined) payload.pdOn = change.pdOn;

  if (change.txs && Array.isArray(change.txs)) {
    payload.txs = change.txs.map((tx) => ({
      id: tx.id,
      amount: tx.amount,
      date: tx.date,
      description: tx.description || undefined,
    }));
  }

  return payload;
}

/**
 * Service for item event change API operations
 */
export class ChangeApiService {
  private static instance: ChangeApiService;

  private apiClient = ApiClient.getInstance();
  private stateManager = ApiStateManager.getInstance();
  private enhancedMutationService = new EnhancedApiMutationService();

  private constructor() {}

  static getInstance(): ChangeApiService {
    if (!ChangeApiService.instance) {
      ChangeApiService.instance = new ChangeApiService();
    }
    return ChangeApiService.instance;
  }

  async loadChanges(): Promise<void> {
    const budgetId = this.stateManager.budgetId;
    if (!budgetId) {
      this.stateManager.setChanges([]);
      return;
    }

    try {
      const response = await this.apiClient.request<ItemEventChange[]>(
        'GET',
        `/api/budgets/${budgetId}/changes`,
      );

      if (this.stateManager.budgetId !== budgetId) {
        console.log('[ChangeApiService] Ignoring stale loadChanges response - budget changed');
        return;
      }

      this.stateManager.setChanges(response);
    } catch (error) {
      if (this.stateManager.budgetId === budgetId) {
        console.error('Failed to load changes:', error);
        this.stateManager.setChanges([]);
      }
    }
  }

  async getChangesByItemId(itemId: string): Promise<ItemEventChange[]> {
    if (!this.stateManager.budgetId) return [];

    try {
      return await this.apiClient.request<ItemEventChange[]>(
        'GET',
        `/api/budgets/${this.stateManager.budgetId}/items/${itemId}/changes`,
      );
    } catch (error) {
      console.error('Failed to load changes by item:', error);
      return [];
    }
  }

  async getChangeByPosition(itemId: string, position: number): Promise<ItemEventChange | null> {
    if (!this.stateManager.budgetId) return null;

    try {
      return await this.apiClient.request<ItemEventChange>(
        'GET',
        `/api/budgets/${this.stateManager.budgetId}/items/${itemId}/changes/${position}`,
      );
    } catch (error) {
      console.error('Failed to load change by position:', error);
      return null;
    }
  }

  async upsertChange(change: ItemEventChange): Promise<ItemEventChange> {
    if (!this.stateManager.budgetId) throw new Error('No budget selected');

    const currentChanges = this.stateManager.currentChanges || [];
    // Changes are keyed by schId + pos (schedule-level positions)
    const existingIndex = currentChanges.findIndex(
      (c) => c.schId === change.schId && c.pos === change.pos,
    );
    const isUpdate = existingIndex >= 0;

    console.log('[upsertChange] DEBUG:', {
      schId: change.schId,
      itemId: change.itemId,
      pos: change.pos,
      payOn: change.payOn,
      sort: change.sort,
      existingIndex,
      isUpdate,
    });

    return await this.enhancedMutationService.executeMutation(
      'change',
      `budget:${this.stateManager.budgetId}:sch:${change.schId}:change:${change.pos}`,
      {
        operation: isUpdate
          ? `update-change:${change.id}`
          : `create-change:${change.schId}:${change.pos}`,

        optimisticUpdate: () => {
          console.log(
            `[OPTIMISTIC:${isUpdate ? 'update' : 'create'}-change] Updating change for schedule ${change.schId} position ${change.pos}`,
          );
          const updated = [...currentChanges];
          if (isUpdate) {
            updated[existingIndex] = change;
          } else {
            updated.push(change);
          }
          this.stateManager.setChanges(updated);
          return change;
        },

        apiCall: async () => {
          console.log(`[API:${isUpdate ? 'update' : 'create'}-change] Calling backend...`);

          const created = await this.apiClient.request<ItemEventChange>(
            'POST',
            `/api/budgets/${this.stateManager.budgetId}/changes`,
            sanitizeChangePayload(change),
          );
          console.log(`[API:${isUpdate ? 'update' : 'create'}-change] Success:`, created.id);
          return created;
        },

        rollback: () => {
          console.log(`[ROLLBACK:${isUpdate ? 'update' : 'create'}-change] Rolling back change`);
          this.stateManager.setChanges(currentChanges);
        },
      },
    );
  }

  async deleteChange(changeId: string): Promise<void> {
    if (!this.stateManager.budgetId) throw new Error('No budget selected');

    const currentChanges = this.stateManager.currentChanges || [];

    await this.enhancedMutationService.executeMutation(
      'change',
      `budget:${this.stateManager.budgetId}:change:${changeId}`,
      {
        operation: `delete-change:${changeId}`,

        optimisticUpdate: () => {
          console.log(`[OPTIMISTIC:delete-change] Deleting change ${changeId}`);
          const updated = currentChanges.filter((c) => c.id !== changeId);
          this.stateManager.setChanges(updated);
          return undefined;
        },

        apiCall: async () => {
          console.log(`[API:delete-change] Calling backend for change ${changeId}`);
          await this.apiClient.request(
            'DELETE',
            `/api/budgets/${this.stateManager.budgetId}/changes/${changeId}`,
          );
          console.log(`[API:delete-change] Success`);
        },

        rollback: () => {
          console.log(`[ROLLBACK:delete-change] Rolling back change ${changeId}`);
          this.stateManager.setChanges(currentChanges);
        },
      },
    );
  }

  async deleteChangeByPosition(itemId: string, position: number): Promise<void> {
    if (!this.stateManager.budgetId) throw new Error('No budget selected');

    const currentChanges = this.stateManager.currentChanges || [];

    await this.enhancedMutationService.executeMutation(
      'change',
      `budget:${this.stateManager.budgetId}:item:${itemId}:change:${position}`,
      {
        operation: `delete-change-by-position:${itemId}:${position}`,

        optimisticUpdate: () => {
          console.log(
            `[OPTIMISTIC:delete-change-by-position] Deleting change for item ${itemId} position ${position}`,
          );
          const updated = currentChanges.filter(
            (c) => !(c.itemId === itemId && c.pos === position),
          );
          this.stateManager.setChanges(updated);
          return undefined;
        },

        apiCall: async () => {
          console.log(
            `[API:delete-change-by-position] Calling backend for item ${itemId} position ${position}`,
          );
          await this.apiClient.request(
            'DELETE',
            `/api/budgets/${this.stateManager.budgetId}/items/${itemId}/changes/${position}`,
          );
          console.log(`[API:delete-change-by-position] Success`);
        },

        rollback: () => {
          console.log(
            `[ROLLBACK:delete-change-by-position] Rolling back item ${itemId} position ${position}`,
          );
          this.stateManager.setChanges(currentChanges);
        },
      },
    );
  }

  async bulkUpsertChanges(changes: ItemEventChange[]): Promise<void> {
    if (!this.stateManager.budgetId) throw new Error('No budget selected');
    if (changes.length === 0) return;

    console.log('[bulkUpsertChanges] DEBUG:', changes.map(c => ({
      schId: c.schId,
      itemId: c.itemId,
      pos: c.pos,
      payOn: c.payOn,
      sort: c.sort,
    })));

    // Save current state for potential rollback
    const previousChanges = this.stateManager.currentChanges || [];

    // Optimistic update - key by schId + pos (schedule-level positions)
    const changeMap = new Map(previousChanges.map((c) => [`${c.schId}_${c.pos}`, c]));

    changes.forEach((change) => {
      changeMap.set(`${change.schId}_${change.pos}`, change);
    });

    const updatedChanges = Array.from(changeMap.values());
    this.stateManager.setChanges(updatedChanges);

    try {
      // Send to API with sanitized payloads
      await this.apiClient.request(
        'POST',
        `/api/budgets/${this.stateManager.budgetId}/items/events/changes/bulk`,
        { changes: changes.map(sanitizeChangePayload) },
      );
    } catch (error) {
      // Rollback optimistic update on failure
      console.error('[bulkUpsertChanges] API call failed, rolling back:', error);
      this.stateManager.setChanges(previousChanges);
      throw error;
    }
  }
}
