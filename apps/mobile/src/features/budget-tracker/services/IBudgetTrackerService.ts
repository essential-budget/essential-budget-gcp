import { Observable } from 'rxjs';
import {
  User,
  Budget,
  Account,
  Category,
  Item,
  ItemEvent,
  ItemEventChange,
  HistoryItem,
  Schedule,
  GridItemEvent,
  PlannerHeaderType,
} from '@my-eb-app/shared/types/budget-tracker';
import { User as FirebaseUser } from 'firebase/auth';
import { ColDef } from 'ag-grid-community';
import {
  HistoryOptions,
  HistoryService,
} from '@/features/budget-tracker/history/repositories/HistoryService';
import { PaginationCursor } from '../history/repositories/HistoryService';
import type {
  BudgetShareResponse,
  PermissionLevel,
} from '@my-eb-app/shared/schemas';

export interface IBudgetTrackerService {
  // Observable streams (including missing ones from data.service)
  readonly user$: Observable<User | null>;
  readonly budgets$: Observable<Budget[] | null>;
  readonly selectedBudget$: Observable<Budget | null>;
  readonly accounts$: Observable<Account[] | null>;
  readonly selectedAccount$: Observable<Account | null>;
  readonly categories$: Observable<Category[] | null>;
  readonly selectedCategory$: Observable<Category | null>;
  readonly selectedCategoryIndex$: Observable<number>;
  readonly items$: Observable<Item[] | null>;
  readonly selectedItem$: Observable<Item | null>;
  readonly itemEvents$: Observable<GridItemEvent[]>;
  readonly selectedItemEvent$: Observable<ItemEvent | null>;
  readonly itemChanges$: Observable<ItemEventChange[] | null>;
  readonly historyItems$: Observable<HistoryItem[] | null>;
  readonly selectedHistoryItem$: Observable<HistoryItem | null>;
  readonly headerType$: Observable<PlannerHeaderType>;

  // User Operations
  setUser(fbUser: FirebaseUser): Promise<void>;
  updateUserProfile(user: User): Promise<void>;

  // Budget Operations
  selectBudget(budgetId: string): Promise<void>;
  saveBudget(budget: Budget, select?: boolean): Promise<void>;
  loadBudgets(): Promise<void>;
  deleteBudget(budgetId: string): Promise<void>;
  reorderBudgets(budgetId: string, newPosition: number): Promise<void>;

  // Budget Sharing Operations
  shareBudget(budgetId: string, email: string, permission?: PermissionLevel): Promise<BudgetShareResponse>;
  getBudgetShares(budgetId: string): Promise<BudgetShareResponse[]>;
  updateSharePermission(budgetId: string, userFirebaseUid: string, permission: PermissionLevel): Promise<BudgetShareResponse>;
  revokeShare(budgetId: string, userFirebaseUid: string): Promise<void>;
  makeBudgetPublic(budgetId: string): Promise<{ deletedShareCount: number }>;
  makeBudgetPrivate(budgetId: string): Promise<void>;

  // Public Budget Operations
  getPublicBudget(budgetId: string): Promise<Budget | null>;
  addPublicBudget(budgetId: string): Promise<void>;
  removePublicBudget(budgetId: string): Promise<void>;
  hasAddedPublicBudget(budgetId: string): Promise<boolean>;

  // Account Operations
  selectAccount(accountId: string): void;
  saveAccount(account: Account, select?: boolean): Promise<void>;
  deleteAccount(
    accountId: string,
    replacementAccountId?: string,
  ): Promise<void>;
  reorderAccounts(accountId: string, newPosition: number): Promise<void>;

  // Category Operations
  selectCategory(categoryId: string): void;
  saveCategory(category: Category, select?: boolean): Promise<void>;
  deleteCategory(
    categoryId: string,
    replacementCategoryId?: string,
  ): Promise<void>;
  reorderCategories(categoryId: string, newPosition: number): Promise<void>;
  makeTopLevelCategory(categoryId: string): Promise<void>;
  makeSubcategory(categoryId: string): Promise<void>;
  addSuggestedCategories(): Promise<void>;
  getDefaultCategory(): Category;
  getCategoryChildren(categoryId: string): Promise<Category[]>;
  /**
   * Updates multiple categories at once, maintaining sort order and parent relationships
   * @param categories Categories to update
   */
  updateCategories(categories: Category[]): Promise<void>;

  // Item Operations
  selectItem(itemId: string | null): void;
  saveItem(item: Item, select?: boolean): Promise<void>;
  deleteItem(itemId: string): Promise<void>;
  reorderItems(itemId: string, newPosition: number): Promise<void>;
  getChangesCountForItem(itemId: string): number;

  // Schedule Operations
  addScheduleToItem(itemId: string, schedule: Schedule): Promise<void>;
  updateScheduleInItem(
    itemId: string,
    scheduleIndex: number,
    schedule: Schedule,
  ): Promise<void>;
  removeScheduleFromItem(itemId: string, scheduleIndex: number): Promise<void>;

  // Item Event Operations
  selectItemEvent(itemEvent: ItemEvent | null): void;
  deleteItemEvent(event: ItemEvent): Promise<void>;
  payItemEvent(): Promise<void>;
  resolveItemEvent(): Promise<void>;
  resolveItemEventManually(): Promise<void>;
  needsBalanceConfirmation(itemEvent: ItemEvent): boolean;
  resolveTrackedItemWithTransactions(
    itemId: string,
    position: number,
    change: ItemEventChange,
  ): Promise<void>;
  saveItemEventChange(
    event: ItemEvent,
    eventChange: Partial<ItemEventChange>,
  ): Promise<void>;
  batchUpdateItemEventChanges(changes: Array<ItemEventChange>): Promise<void>;
  batchResolveAllItems(
    trackingResolutions: Array<{
      itemId: string;
      position: number;
      transactions: any[];
      event: ItemEvent;
    }>,
    regularResolutions: Array<{
      itemId: string;
      position: number;
      transactionHash?: string;
    }>,
  ): Promise<{ successCount: number; errorCount: number; errors: string[] }>;
  batchResolveItems(
    resolutions: Array<{
      itemId: string;
      position: number;
      transactionHash?: string;
    }>,
    updateBalance: boolean,
  ): Promise<{ successCount: number; errorCount: number; errors: string[] }>;

  deleteChangeForItemEvent(itemId: string, position: number): Promise<void>;
  getChangeFromEvent(event: ItemEvent): Promise<ItemEventChange | null>;

  // History Operations
  selectHistoryItem(historyItemId: string | null): void;
  searchHistory(searchText: string, options?: HistoryOptions): Promise<void>;
  loadMoreHistory(options?: HistoryOptions): Promise<void>;
  getHistoryLastDocument(): PaginationCursor | null;
  clearHistorySearch(limit?: number): Promise<void>;
  // createHistoryItem(event: ItemEvent, deleted?: boolean): Promise<void>;

  recalculateItemEvents(
    headerType?: PlannerHeaderType,
    forecastYears?: number,
  ): Promise<void>;
  getCurrentItemEvents(): GridItemEvent[];

  getItemEventsExportData(columns: ColDef[]): Promise<any[]>;

  // Planner Operations
  setHeaderType(headerType: PlannerHeaderType): Promise<void>;
  reorderItemEvent(eventId: string, toIndex: number): void;

  // History Operations
  getHistoryItemsWithCursor(
    searchText: string,
    options?: HistoryOptions,
  ): Promise<any>;

  clearUser(): void;

  // Service Access
  getHistoryRepository(): HistoryService;

  // Service Lifecycle
  dispose(): void;
}
