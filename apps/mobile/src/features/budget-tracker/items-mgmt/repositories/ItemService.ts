/**
 * ItemService interface defines operations for managing budget items.
 * Items represent recurring or one-time financial events and support:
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
 * - Item resolution tracking (deleted/resolved positions)
 *
 * Dependencies:
 * - AccountService - Provides account data and updates
 * - CategoryService - Provides category data and updates
 *
 * @remarks
 * Path: users/{userId}/budgets/{budgetId}/items/{itemId}
 * Items automatically maintain references to accounts and categories through service subscriptions.
 * Selection state is managed through observable streams.
 */

import { Repository } from '@/core/repositories/Repository';
import { Item } from '@my-eb-app/shared/types/budget-tracker';
import { Observable } from 'rxjs';
import type { ApiCallOptions } from '@/core/hooks/useApiRequest';

export interface ItemService extends Repository<Item> {
  /**
   * Stream of all items for the current budget
   */
  items$: Observable<Item[] | null>;

  /**
   * Stream of the currently selected item
   */
  selectedItem$: Observable<Item | null>;

  /**
   * Sets the current budget context and initializes data streams
   * @param userId Current user ID
   * @param budgetId Current budget ID or null to clear
   */
  setBudgetId(userId: string, budgetId: string | null): Promise<void>;

  /**
   * Gets items for a specific budget
   */
  getItems(): Promise<Item[]>;

  /**
   * Gets items for a specific account
   * @param accountId Account ID
   */
  getByAccountId(accountId: string): Promise<Item[]>;

  /**
   * Gets items for a specific category
   * @param categoryId Category ID
   */
  getByCategoryId(categoryId: string): Promise<Item[]>;

  /**
   * Loads items for a specific budget into the observable stream
   * Automatically resolves account and category references
   */
  loadItems(): Promise<void>;

  /**
   * Saves an item
   * @param item Item to save
   * @param batch Deprecated - unused, pass undefined
   * @param select Whether to select the item after saving
   * @param opts API call options (correlation ID for SSE tracking)
   */
  saveItem(
    item: Item,
    batch?: unknown,
    select?: boolean,
    opts?: ApiCallOptions,
  ): Promise<void>;

  /**
   * Deletes an item
   * @param id Item ID to delete
   * @param opts API call options (correlation ID for SSE tracking)
   */
  delete(id: string, opts?: ApiCallOptions): Promise<void>;

  /**
   * Selects an item
   * @param itemId Item ID to select
   */
  selectItem(itemId: string | null): Promise<void>;

  /**
   * Reorders items
   * @param itemId Item ID to move
   * @param newPosition New position in the list
   */
  reorder(itemId: string, newPosition: number): Promise<void>;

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
  getSelectedItem(): Item | null;

  /**
   * Releases resources including repository subscriptions
   */
  dispose(): void;
}
