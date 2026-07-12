/**
 * ApiFlowService - API-based implementation of FlowService
 *
 * Uses the unified ApiService for all HTTP operations and SSE subscriptions.
 */

import { FlowService } from './FlowService';
import { Flow } from '@my-eb-app/shared/types/budget-tracker';
import { ApiService } from '@/services/api/ApiService';
import { Observable, firstValueFrom } from 'rxjs';
import type { ApiCallOptions } from '@/core/hooks/useApiRequest';

export class ApiFlowService implements FlowService {
  private apiService: ApiService;

  constructor() {
    this.apiService = ApiService.getInstance();
  }

  // ============= OBSERVABLES =============

  get flows$(): Observable<Flow[] | null> {
    return this.apiService.flows$;
  }

  get selectedFlow$(): Observable<Flow | null> {
    return this.apiService.selectedFlow$;
  }

  // ============= INITIALIZATION =============

  async setBudgetId(userId: string, budgetId: string | null): Promise<void> {
    // userId parameter is no longer needed - ApiService uses auth.currentUser
    if (budgetId) {
      await this.loadFlows();
    }
  }

  async getFlows(): Promise<Flow[]> {
    const items = await firstValueFrom(this.flows$);
    return items || [];
  }

  async getByAccountId(accountId: string): Promise<Flow[]> {
    const items = await this.getFlows();
    return items.filter((item) => item.act === accountId);
  }

  async getByCategoryId(categoryId: string): Promise<Flow[]> {
    const items = await this.getFlows();
    return items.filter((item) => item.cat === categoryId);
  }

  async loadFlows(): Promise<void> {
    await this.apiService.loadFlows();
  }

  // ============= CRUD OPERATIONS =============

  async saveFlow(
    item: Flow,
    batch?: any,
    select?: boolean,
    opts?: ApiCallOptions,
  ): Promise<void> {
    if (!item.id) {
      // Create new item
      const created = await this.apiService.createFlow(item, opts);
      if (select) {
        this.apiService.selectFlow(created);
      }
    } else {
      // Update existing item
      await this.apiService.updateFlow(item.id, item, opts);
      if (select) {
        const items = await firstValueFrom(this.flows$);
        const updated = items?.find((i) => i.id === item.id) || item;
        this.apiService.selectFlow(updated);
      }
    }
  }

  async selectFlow(flowId: string | null): Promise<void> {
    if (flowId) {
      const items = await firstValueFrom(this.flows$);
      const item = items?.find((i) => i.id === flowId) || null;
      this.apiService.selectFlow(item);
    } else {
      this.apiService.selectFlow(null);
    }
  }

  async reorder(flowId: string, newPosition: number): Promise<void> {
    // Get items in current sort order
    const allItems = await firstValueFrom(this.flows$);
    if (!allItems) return;

    // Convert sort to numbers (defensive - backend should return numbers but handle cached string data)
    const sortedItems = [...allItems]
      .map((item) => ({
        ...item,
        sort: typeof item.sort === 'string' ? Number(item.sort) : item.sort,
      }))
      .sort((a, b) => a.sort - b.sort);
    const draggedItem = sortedItems.find((i) => i.id === flowId);

    if (!draggedItem) return;

    const oldPosition = sortedItems.findIndex((i) => i.id === flowId);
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
    await this.apiService.updateFlow(flowId, { sort: newSort });
  }

  async updateAccountReferences(
    oldAccountId: string,
    newAccountId?: string,
  ): Promise<void> {
    const items = await this.getFlows();
    const itemsToUpdate = items.filter((item) => item.act === oldAccountId);

    for (const item of itemsToUpdate) {
      await this.apiService.updateFlow(item.id, {
        act: newAccountId,
      });
    }
  }

  async updateCategoryReferences(
    oldCategoryId: string,
    newCategoryId?: string,
  ): Promise<void> {
    const items = await this.getFlows();
    const itemsToUpdate = items.filter((item) => item.cat === oldCategoryId);

    for (const item of itemsToUpdate) {
      await this.apiService.updateFlow(item.id, {
        cat: newCategoryId,
      });
    }
  }

  getSelectedFlow(): Flow | null {
    let current: Flow | null = null;
    this.apiService.selectedFlow$.subscribe((i) => (current = i)).unsubscribe();
    return current;
  }

  // ============= REPOSITORY INTERFACE METHODS =============

  generateId(): string {
    const timestamp = Date.now().toString(36);
    const randomStr = Math.random().toString(36).substring(2, 9);
    return `${timestamp}_${randomStr}`;
  }

  async getAll(): Promise<Flow[]> {
    return this.getFlows();
  }

  async getById(id: string): Promise<Flow | null> {
    const items = await firstValueFrom(this.flows$);
    if (!items) return null;
    return items.find((i) => i.id === id) || null;
  }

  async create(item: Flow): Promise<void> {
    await this.apiService.createFlow(item);
  }

  async update(item: Partial<Flow> & { id: string }): Promise<void> {
    await this.apiService.updateFlow(item.id, item);
  }

  async delete(id: string, opts?: ApiCallOptions): Promise<void> {
    await this.apiService.deleteFlow(id, opts);
  }

  // ============= CLEANUP =============

  dispose(): void {
    // ApiService is a singleton, don't dispose it here
  }
}
