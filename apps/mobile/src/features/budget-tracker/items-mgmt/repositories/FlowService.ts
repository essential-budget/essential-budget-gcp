/**
 * FlowService interface defines operations for managing budget Flows, the
 * budget parent objects (historically named ItemService; renamed in the
 * Item -> Flow terminology migration, slice 2.1).
 * Flows represent recurring or one-time financial events and support:
 * - Complex scheduling (weekly, monthly, custom intervals)
 * - Account and category relationships via service dependencies
 * - Auto-payment flags
 * - Sort ordering
 * - Event generation
 *
 * Key Features:
 * - Observable streams for items and selection
 * - Automatic relationship management through service dependencies
 * - Schedule management
 * - Sort order handling
 * - Flow resolution tracking (deleted/resolved positions)
 *
 * Dependencies:
 * - AccountService - Provides account data and updates
 * - CategoryService - Provides category data and updates
 *
 * @remarks
 * Wire path: /api/budgets/{budgetId}/flows/{flowId} (slice 5.1 rename)
 * Flows automatically maintain references to accounts and categories through service subscriptions.
 * Selection state is managed through observable streams.
 *
 * coverage-ignore-file: type-only module (interface declarations, no runtime
 * code).
 */

import { Repository } from '@/core/repositories/Repository';
import { Flow } from '@my-eb-app/shared/types/budget-tracker';
import { Observable } from 'rxjs';
import type { ApiCallOptions } from '@/core/hooks/useApiRequest';

export interface FlowService extends Repository<Flow> {
  /**
   * Stream of all items for the current budget
   */
  flows$: Observable<Flow[] | null>;

  /**
   * Stream of the currently selected item
   */
  selectedFlow$: Observable<Flow | null>;

  /**
   * Sets the current budget context and initializes data streams
   * @param userId Current user ID
   * @param budgetId Current budget ID or null to clear
   */
  setBudgetId(userId: string, budgetId: string | null): Promise<void>;

  /**
   * Gets items for a specific budget
   */
  getFlows(): Promise<Flow[]>;

  /**
   * Gets items for a specific account
   * @param accountId Account ID
   */
  getByAccountId(accountId: string): Promise<Flow[]>;

  /**
   * Gets items for a specific category
   * @param categoryId Category ID
   */
  getByCategoryId(categoryId: string): Promise<Flow[]>;

  /**
   * Loads items for a specific budget into the observable stream
   * Automatically resolves account and category references
   */
  loadFlows(): Promise<void>;

  /**
   * Saves an item
   * @param item Flow to save
   * @param batch Deprecated - unused, pass undefined
   * @param select Whether to select the item after saving
   * @param opts API call options (correlation ID for SSE tracking)
   */
  saveFlow(
    item: Flow,
    batch?: unknown,
    select?: boolean,
    opts?: ApiCallOptions,
  ): Promise<void>;

  /**
   * Deletes an item
   * @param id Flow ID to delete
   * @param opts API call options (correlation ID for SSE tracking)
   */
  delete(id: string, opts?: ApiCallOptions): Promise<void>;

  /**
   * Selects an item
   * @param flowId Flow ID to select
   */
  selectFlow(flowId: string | null): Promise<void>;

  /**
   * Reorders items
   * @param flowId Flow ID to move
   * @param newPosition New position in the list
   */
  reorder(flowId: string, newPosition: number): Promise<void>;

  /**
   * Updates account references for multiple items
   * @param oldAccountId Previous account ID
   * @param newAccountId New account ID
   */
  updateAccountReferences(
    oldAccountId: string,
    newAccountId?: string,
  ): Promise<void>;

  /**
   * Updates category references for multiple items
   * @param oldCategoryId Previous category ID
   * @param newCategoryId New category ID
   */
  updateCategoryReferences(
    oldCategoryId: string,
    newCategoryId?: string,
  ): Promise<void>;

  /**
   * Gets the currently selected item
   */
  getSelectedFlow(): Flow | null;

  /**
   * Releases resources including repository subscriptions
   */
  dispose(): void;
}
