/**
 * BudgetTrackerService - Core service for budget management application
 *
 * Provides centralized management of:
 * - Repository coordination
 * - Observable state management
 * - Error handling
 * - Event calculations
 * - Data transformations
 *
 * Uses singleton pattern with dependency injection for testability.
 */

import {
  BehaviorSubject,
  combineLatest,
  firstValueFrom,
  Observable,
  take,
  timeout,
  filter,
  of,
  Subscription,
} from 'rxjs';

import { User as FirebaseUser } from 'firebase/auth';
import { ColDef } from 'ag-grid-community';
import {
  Budget,
  Account,
  Category,
  Item,
  ItemEvent,
  ItemEventChange,
  HistoryItem,
  Schedule,
  PlannerHeaderType,
  GridItemEvent,
  User,
  ItemEventStatus,
  EXPENSE_CATEGORY,
  INCOME_CATEGORY,
  formatItemEventStatus,
} from '@my-eb-app/shared/types/budget-tracker';
import type {
  BudgetShareResponse,
  PermissionLevel,
} from '@my-eb-app/shared/schemas';
import { UserRepository } from '@/core/features/user-account/repositories/UserRepository';
import { BudgetService } from '@/features/budget-tracker/budgets-mgmt/repositories/BudgetService';
import { AccountService } from '@/features/budget-tracker/accounts-mgmt/repositories/AccountService';
import { CategoryService } from '@/features/budget-tracker/categories-mgmt/repositories/CategoryService';
import { ItemService } from '@/features/budget-tracker/items-mgmt/repositories/ItemService';
import { ItemChangeService } from '@/features/budget-tracker/items-mgmt/repositories/ItemChangeService';
import { ApiService } from '@/services/api/ApiService';
import {
  HistoryOptions,
  HistoryService,
  PaginationCursor,
} from '@/features/budget-tracker/history/repositories/HistoryService';
import { ErrorRepository } from '@/core/features/error-logging/repositories/ErrorRepository';
import { DateUtils } from '@my-eb-app/shared';
import { calculateItemEvents } from '@/core/utils/ItemEventCalculator';
import { IBudgetTrackerService } from './IBudgetTrackerService';
import { NumberUtils } from '@/core/utils/NumberUtils';
import { StorageUtils } from '@/core/utils/StorageUtils';
import { EntityHasher } from '@/core/utils/EntityHasher';

export class BudgetTrackerService implements IBudgetTrackerService {
  private static instance: BudgetTrackerService;
  private userId: string | null = null;
  private budgetId: string | null = null;
  private subscriptions: Subscription[] = [];
  private headerTypeSubject = new BehaviorSubject<PlannerHeaderType>(
    PlannerHeaderType.None,
  );
  public readonly headerType$ = this.headerTypeSubject.asObservable();

  // Core observables
  private readonly itemEventsSubject = new BehaviorSubject<GridItemEvent[]>([]);
  private readonly selectedItemEventSubject =
    new BehaviorSubject<ItemEvent | null>(null);
  private readonly budgetPermissionSubject = new BehaviorSubject<'view' | 'edit' | 'owner'>('owner');

  // Guard to prevent concurrent reorder operations
  private isReordering = false;

  // Track operation state to prevent duplicate operations
  private isOperationInProgress = false;

  // Track budget loading state to prevent premature recalculations
  private isLoadingBudget = false;

  // Public observables
  public readonly user$: Observable<User | null>;
  public readonly budgets$: Observable<Budget[] | null>;
  public readonly selectedBudget$: Observable<Budget | null>;
  public readonly budgetPermission$: Observable<'view' | 'edit' | 'owner'>;
  public readonly accounts$: Observable<Account[] | null>;
  public readonly selectedAccount$: Observable<Account | null>;
  public readonly categories$: Observable<Category[] | null>;
  public readonly selectedCategory$: Observable<Category | null>;
  public readonly selectedCategoryIndex$: Observable<number>;
  public readonly items$: Observable<Item[] | null>;
  public readonly selectedItem$: Observable<Item | null>;
  public readonly itemEvents$: Observable<GridItemEvent[]>;
  public readonly selectedItemEvent$: Observable<ItemEvent | null>;
  public readonly itemChanges$: Observable<ItemEventChange[] | null>;
  public readonly historyItems$: Observable<HistoryItem[] | null>;
  public readonly selectedHistoryItem$: Observable<HistoryItem | null>;
  private currentCalculation?: Subscription;

  private constructor(
    private readonly userRepository: UserRepository,
    private readonly budgetRepository: BudgetService,
    private readonly accountRepository: AccountService,
    private readonly categoryRepository: CategoryService,
    private readonly itemRepository: ItemService,
    private readonly itemChangeRepository: ItemChangeService,
    private readonly historyRepository: HistoryService,
    private readonly errorRepository: ErrorRepository,
    private readonly apiService: ApiService,
  ) {
    // Initialize observable streams
    this.user$ = this.userRepository.user$;
    this.budgets$ = this.budgetRepository.budgets$;
    this.selectedBudget$ = this.budgetRepository.selectedBudget$;
    this.budgetPermission$ = this.budgetPermissionSubject.asObservable();
    this.accounts$ = this.accountRepository.accounts$;
    this.selectedAccount$ = this.accountRepository.selectedAccount$;
    this.categories$ = this.categoryRepository.categories$;
    this.selectedCategory$ = this.categoryRepository.selectedCategory$;
    this.selectedCategoryIndex$ =
      this.categoryRepository.selectedCategoryIndex$;
    this.items$ = this.itemRepository.items$;
    this.selectedItem$ = this.itemRepository.selectedItem$;
    this.itemEvents$ = this.itemEventsSubject.asObservable();
    this.selectedItemEvent$ = this.selectedItemEventSubject.asObservable();
    this.itemChanges$ = this.itemChangeRepository.changes$;
    this.historyItems$ = this.historyRepository.history$;
    this.selectedHistoryItem$ = this.historyRepository.selectedHistoryItem$;

    // Load permission when budget changes
    this.selectedBudget$.subscribe(async (budget) => {
      if (budget?.id) {
        try {
          const permission = await this.budgetRepository.getBudgetPermission(budget.id);
          this.budgetPermissionSubject.next(permission);
        } catch (error) {
          console.error('Failed to load budget permission:', error);
          // Default to 'owner' if we can't fetch permission
          this.budgetPermissionSubject.next('owner');
        }
      } else {
        // No budget selected, default to owner
        this.budgetPermissionSubject.next('owner');
      }
    });

    // Load header type in constructor
    StorageUtils.getHeaderType().then((headerType) => {
      this.headerTypeSubject.next(headerType ?? PlannerHeaderType.None);
      // console.log('>>> recalculating from StorageUtils.getHeaderType callback in BudgetTrackerService')
      this.recalculateItemEvents(headerType ?? PlannerHeaderType.None);
    });

    // Create a subscription array to manage all subscriptions
    // These subscriptions are all needed to keep the planner in sync
    // with the database when documents are added, updated, or deleted.
    this.subscriptions = [
      this.accountRepository.accounts$.subscribe({
        next: async (accounts) => {
          // Skip reactive recalculations during budget loading to prevent
          // premature calculations with partial/mismatched data
          if (this.isLoadingBudget) {
            return;
          }

          if (accounts) {
            if (accounts.length === 0) {
              this.itemEventsSubject.next([]);
            } else {
              await this.recalculateItemEvents(
                this.headerTypeSubject.value ?? PlannerHeaderType.None,
              );
            }
          }
        },
        error: (error) => {
          console.error('Error with categories subscription:', error);
        },
      }),

      this.categoryRepository.categories$.subscribe({
        next: async (categories) => {
          // Skip reactive recalculations during budget loading to prevent
          // premature calculations with partial/mismatched data
          if (this.isLoadingBudget) {
            return;
          }

          if (categories) {
            if (categories.length === 0) {
              this.itemEventsSubject.next([]);
            } else {
              await this.recalculateItemEvents(
                this.headerTypeSubject.value ?? PlannerHeaderType.None,
              );
            }
          }
        },
        error: (error) => {
          console.error('Error with categories subscription:', error);
        },
      }),

      this.itemRepository.items$.subscribe({
        next: async (items) => {
          // Skip reactive recalculations during budget loading to prevent
          // premature calculations with partial/mismatched data
          if (this.isLoadingBudget) {
            return;
          }

          if (items) {
            if (items.length === 0) {
              this.itemEventsSubject.next([]);
            } else {
              await this.recalculateItemEvents(
                this.headerTypeSubject.value ?? PlannerHeaderType.None,
              );
            }
          }
        },
        error: (error) => {
          console.error('Error with items subscription:', error);
        },
      }),

      this.itemChangeRepository.changes$.subscribe({
        next: async (changes) => {
          // Skip reactive recalculations during budget loading to prevent
          // premature calculations with partial/mismatched data
          if (this.isLoadingBudget) {
            return;
          }

          // console.log('!!! [REACTIVE] BudgetTrackerService: changes$ update, count:', changes?.length);
          await this.recalculateItemEvents(
            this.headerTypeSubject.value ?? PlannerHeaderType.None,
          );
          // console.log('!!! [REACTIVE] BudgetTrackerService: recalculate completed');
        },
        error: (error) => {
          console.error('Error with changes subscription:', error);
        },
      }),
    ];

    // TODO: Subscribe to history repository
  }

  /**
   * Generates a hash for an item to detect changes that would affect undo safety.
   * Only hashes timing properties from the schedule array, excluding amounts.
   * This allows undo even when amounts or other non-timing properties change.
   *
   * @param item - The item to hash
   * @returns Promise<string> - The item hash value
   */
  private async generateItemHash(item: Item): Promise<string> {
    // Extract only timing properties from each schedule, excluding amounts
    const scheduleTimingProps =
      item.sch?.map((schedule) => {
        const { amt, ...timingProps } = schedule;
        return timingProps;
      }) || [];

    // Hash only the timing-critical schedule properties
    const itmHash = await EntityHasher.hash(scheduleTimingProps);

    return itmHash;
  }

  /**
   * Validates if a history item can be safely undone.
   * Checks entity existence and content integrity.
   */
  async canUndoHistoryItem(historyItem: HistoryItem): Promise<{
    canUndo: boolean;
    reason?: string;
  }> {
    try {
      // Only allow undo for resolved and deleted items
      if (
        historyItem.sts !== ItemEventStatus.Resolved &&
        historyItem.sts !== ItemEventStatus.Deleted
      ) {
        return {
          canUndo: false,
          reason: 'Only resolved and deleted events can be undone',
        };
      }

      // Check if referenced entities still exist by exact ID
      const [currentItem, currentAccount, currentCategory] = await Promise.all([
        this.itemRepository.getById(historyItem.itmId),
        historyItem.actId
          ? this.accountRepository.getById(historyItem.actId)
          : null,
        this.categoryRepository.getById(historyItem.catId),
      ]);

      if (!currentItem) {
        return {
          canUndo: false,
          reason: 'The parent item no longer exists.',
        };
      }

      if (historyItem.actId && !currentAccount) {
        return {
          canUndo: false,
          reason: 'Original account no longer exists',
        };
      }

      if (!currentCategory) {
        return {
          canUndo: false,
          reason: 'Original category no longer exists',
        };
      }

      // For older history items without hashes, we cannot safely validate changes
      if (!historyItem.itmHash) {
        return {
          canUndo: false,
          reason:
            'This event history was created before undo support was introduced.',
        };
      }

      // Check if entities have been modified since resolution using helper function
      const currentItemHash = await this.generateItemHash(currentItem);

      if (historyItem.itmHash !== currentItemHash) {
        return {
          canUndo: false,
          reason: `The item's schedule has been modified since this event has been ${historyItem.sts === 'R' ? 'resolved' : 'deleted'}.`,
        };
      }

      return { canUndo: true };
    } catch (error) {
      return {
        canUndo: false,
        reason: 'Error validating undo eligibility',
      };
    }
  }

  public getCurrentUserId = (): string | null => {
    return this.userId;
  };

  /**
   * Gets the history service for direct access
   * Used by charts to query resolved items without affecting the history grid
   */
  public getHistoryRepository(): HistoryService {
    return this.historyRepository;
  }

  public clearUser(): void {
    this.userId = null;
    this.budgetId = null;
    // Clear all cached data from ApiService
    this.budgetRepository.clearAllData();
  }

  public getCurrentBudgetId = (): string | null => {
    return this.budgetId;
  };

  async setUser(fbUser: FirebaseUser): Promise<void> {
    try {
      const userId = fbUser.uid;
      this.userId = userId;

      // Initialize all repositories
      this.errorRepository.setUserId(fbUser.uid);
      await this.userRepository.setUser(fbUser);
      await this.budgetRepository.initialize();
      await this.accountRepository.setBudgetId(userId, null);
      await this.categoryRepository.setBudgetId(userId, null);
      await this.itemRepository.setBudgetId(userId, null);
      await this.itemChangeRepository.setBudgetId(userId, null);
      this.historyRepository.setBudgetId(userId, null);

      // DO NOT auto-select any budget - let the user choose
      // Budgets list should load without any selection
      const budgets = await firstValueFrom(this.budgets$);
      // budgets loaded, but no budget selected
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'initialize',
        entity: 'Service',
        data: { userId: fbUser.uid },
      });
    }
  }

  public async setHeaderType(headerType: PlannerHeaderType): Promise<void> {
    const currentHeaderType = this.headerTypeSubject.value;
    if (currentHeaderType !== headerType) {
      await StorageUtils.saveHeaderType(headerType);
      this.headerTypeSubject.next(headerType);
      // console.log('>>> recalculating from setHeaderType in BudgetTrackerService')
      await this.recalculateItemEvents(headerType);
    }
  }

  /**
   * Gets singleton instance with injected dependencies
   */
  static getInstance(repositories: {
    userRepository: UserRepository;
    budgetRepository: BudgetService;
    accountRepository: AccountService;
    categoryRepository: CategoryService;
    itemRepository: ItemService;
    itemChangeRepository: ItemChangeService;
    historyRepository: HistoryService;
    errorRepository: ErrorRepository;
    apiService: ApiService;
  }): BudgetTrackerService {
    if (!BudgetTrackerService.instance) {
      BudgetTrackerService.instance = new BudgetTrackerService(
        repositories.userRepository,
        repositories.budgetRepository,
        repositories.accountRepository,
        repositories.categoryRepository,
        repositories.itemRepository,
        repositories.itemChangeRepository,
        repositories.historyRepository,
        repositories.errorRepository,
        repositories.apiService,
      );
    }
    return BudgetTrackerService.instance;
  }

  /**
   * User Operations
   */
  async updateUserProfile(user: User): Promise<void> {
    try {
      if (!this.userId || this.userId !== user.id) {
        throw new Error('User ID not set. Call initialize first.');
      }
      await this.userRepository.updateProfile(user);
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'updateUserProfile',
        entity: 'User',
        data: { userId: user.id },
      });
    }
  }

  /**
   * Budget Operations
   */
  async selectBudget(budgetId: string): Promise<void> {
    try {
      if (!this.userId) {
        throw new Error('User ID not set.');
      }

      // Check if we're already on this budget
      const isAlreadySelected = this.budgetId === budgetId;

      // If already selected, don't reload everything
      if (isAlreadySelected) {
        return;
      }

      this.budgetId = budgetId;

      // Set loading flag to prevent reactive subscriptions from triggering
      // premature recalculations with partial/mismatched data
      this.isLoadingBudget = true;

      // Cancel any in-flight event calculations to prevent race conditions
      // when switching budgets rapidly
      if (this.currentCalculation) {
        this.currentCalculation.unsubscribe();
        this.currentCalculation = undefined;
      }

      // Clear item events for new budget
      this.itemEventsSubject.next([]);
      this.selectedItemEventSubject.next(null);

      // CRITICAL: Must set budget FIRST before loading child data
      // If we run these in parallel, child repositories may load data using the OLD budgetId
      await this.budgetRepository.selectBudget(budgetId);

      // Now load all child data in parallel (budgetId is already set)
      await Promise.all([
        this.accountRepository.setBudgetId(this.userId, budgetId),
        this.categoryRepository.setBudgetId(this.userId, budgetId),
        this.itemRepository.setBudgetId(this.userId, budgetId),
        this.itemChangeRepository.setBudgetId(this.userId, budgetId),
      ]);

      // Clear loading flag before recalculation
      this.isLoadingBudget = false;

      // After all data is loaded, recalculate events
      await this.recalculateItemEvents(
        this.headerTypeSubject.value ?? PlannerHeaderType.None,
      );

      // move into promise.all above when implemented and returns a promise
      this.historyRepository.setBudgetId(this.userId, budgetId);

      // console.log(`>>>>> budgetId set in BudgetTrackerService selectBudget for all repositories: user ${this.userId}, budget id: ${budgetId}`)
    } catch (error) {
      // Clear loading flag on error
      this.isLoadingBudget = false;

      await this.handleError(error as Error, {
        operation: 'selectBudget',
        entity: 'Budget',
        data: { budgetId },
      });
    }
  }

  async saveBudget(budget: Budget, select: boolean = false): Promise<void> {
    try {
      // Check for duplicate name when updating
      if (budget.id) {
        const existingBudgets = await this.getBudgets();
        const duplicateBudget = existingBudgets.find(
          (b) =>
            b.nm.toLowerCase() === budget.nm.toLowerCase() &&
            b.id !== budget.id,
        );
        if (duplicateBudget) {
          throw new Error(`A budget named "${budget.nm}" already exists`);
        }
      }

      await this.budgetRepository.saveBudget(budget, select);
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'saveBudget',
        entity: 'Budget',
        data: { budgetId: budget.id },
      });
    }
  }

  async loadBudgets(): Promise<void> {
    try {
      await this.budgetRepository.loadBudgets();
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'loadBudgets',
        entity: 'Budget',
      });
    }
  }

  async deleteBudget(budgetId: string): Promise<void> {
    try {
      await this.budgetRepository.softDelete(budgetId);
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'deleteBudget',
        entity: 'Budget',
        data: { budgetId },
      });
    }
  }

  async shareBudget(
    budgetId: string,
    email: string,
    permission: PermissionLevel = 'view',
  ): Promise<BudgetShareResponse> {
    try {
      return await this.budgetRepository.shareBudget(
        budgetId,
        email,
        permission,
      );
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'shareBudget',
        entity: 'Budget',
        data: { budgetId, email, permission },
      });
      throw error;
    }
  }

  async getBudgetShares(budgetId: string): Promise<BudgetShareResponse[]> {
    try {
      return await this.budgetRepository.getBudgetShares(budgetId);
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'getBudgetShares',
        entity: 'Budget',
        data: { budgetId },
      });
      throw error;
    }
  }

  async updateSharePermission(
    budgetId: string,
    userFirebaseUid: string,
    permission: PermissionLevel,
  ): Promise<BudgetShareResponse> {
    try {
      return await this.budgetRepository.updateSharePermission(
        budgetId,
        userFirebaseUid,
        permission,
      );
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'updateSharePermission',
        entity: 'Budget',
        data: { budgetId, userFirebaseUid, permission },
      });
      throw error;
    }
  }

  async revokeShare(budgetId: string, userFirebaseUid: string): Promise<void> {
    try {
      await this.budgetRepository.revokeShare(budgetId, userFirebaseUid);
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'revokeShare',
        entity: 'Budget',
        data: { budgetId, userFirebaseUid },
      });
      throw error;
    }
  }

  async makeBudgetPublic(budgetId: string): Promise<{ deletedShareCount: number }> {
    try {
      return await this.budgetRepository.makeBudgetPublic(budgetId);
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'makeBudgetPublic',
        entity: 'Budget',
        data: { budgetId },
      });
      throw error;
    }
  }

  async makeBudgetPrivate(budgetId: string): Promise<void> {
    try {
      await this.budgetRepository.makeBudgetPrivate(budgetId);
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'makeBudgetPrivate',
        entity: 'Budget',
        data: { budgetId },
      });
      throw error;
    }
  }

  async getPublicBudget(budgetId: string): Promise<Budget | null> {
    try {
      return await this.budgetRepository.getPublicBudget(budgetId);
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'getPublicBudget',
        entity: 'Budget',
        data: { budgetId },
      });
      return null;
    }
  }

  async addPublicBudget(budgetId: string): Promise<void> {
    try {
      await this.budgetRepository.addPublicBudget(budgetId);
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'addPublicBudget',
        entity: 'Budget',
        data: { budgetId },
      });
      throw error;
    }
  }

  async removePublicBudget(budgetId: string): Promise<void> {
    try {
      await this.budgetRepository.removePublicBudget(budgetId);
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'removePublicBudget',
        entity: 'Budget',
        data: { budgetId },
      });
      throw error;
    }
  }

  async hasAddedPublicBudget(budgetId: string): Promise<boolean> {
    try {
      return await this.budgetRepository.hasAddedPublicBudget(budgetId);
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'hasAddedPublicBudget',
        entity: 'Budget',
        data: { budgetId },
      });
      return false;
    }
  }

  async reorderBudgets(budgetId: string, newPosition: number): Promise<void> {
    try {
      await this.budgetRepository.changeBudgetSort(budgetId, newPosition);
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'reorderBudgets',
        entity: 'Budget',
        data: { budgetId, newPosition },
      });
    }
  }

  /**
   * Account Operations
   */

  selectAccount(accountId: string | null): void {
    this.accountRepository.selectAccount(accountId);
  }

  async saveAccount(account: Account, select: boolean = false): Promise<void> {
    try {
      if (!this.budgetId) {
        throw new Error('No budget selected.');
      }

      // Check for duplicate name when updating
      if (account.id) {
        const existingAccounts = await this.getAccounts(account.bgt);
        const duplicateAccount = existingAccounts.find(
          (a) =>
            a.nm.toLowerCase() === account.nm.toLowerCase() &&
            a.id !== account.id,
        );
        if (duplicateAccount) {
          throw new Error(
            `An account named "${account.nm}" already exists in this budget`,
          );
        }
      }

      await this.accountRepository.saveAccount(account, select);
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'saveAccount',
        entity: 'Account',
        data: { accountId: account.id },
      });
    }
  }

  async deleteAccount(
    accountId: string,
    replacementAccountId?: string,
  ): Promise<void> {
    try {
      if (!this.budgetId) {
        throw new Error('Budget ID not set. Select a budget first.');
      }
      if (replacementAccountId) {
        await this.itemRepository.updateAccountReferences(
          accountId,
          replacementAccountId,
        );
      }
      await this.accountRepository.delete(accountId);
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'deleteAccount',
        entity: 'Account',
        data: { accountId, replacementAccountId },
      });
    }
  }

  async reorderAccounts(accountId: string, newPosition: number): Promise<void> {
    try {
      if (!this.budgetId) {
        throw new Error('Budget ID not set. Select a budget first.');
      }
      await this.accountRepository.changeAccountSort(accountId, newPosition);
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'reorderAccounts',
        entity: 'Account',
        data: { accountId, newPosition },
      });
    }
  }

  /**
   * Category Operations
   */

  selectCategory(categoryId: string): void {
    this.categoryRepository.selectCategory(categoryId);
  }

  async saveCategory(
    category: Category,
    select: boolean = false,
  ): Promise<void> {
    try {
      if (!this.budgetId) {
        throw new Error('Budget ID not set. Select a budget first.');
      }

      // Check for duplicate name when updating
      if (category.id) {
        const existingCategories = await this.getCategories(category.bgt);
        const duplicateCategory = existingCategories.find(
          (c) =>
            c.nm.toLowerCase() === category.nm.toLowerCase() &&
            c.id !== category.id,
        );
        if (duplicateCategory) {
          throw new Error(
            `A category named "${category.nm}" already exists in this budget`,
          );
        }
      }

      await this.categoryRepository.saveCategory(category, select);
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'saveCategory',
        entity: 'Category',
        data: { categoryId: category.id },
      });
    }
  }

  async deleteCategory(
    categoryId: string,
    replacementCategoryId?: string,
  ): Promise<void> {
    try {
      if (!this.budgetId) {
        throw new Error('Budget ID not set. Select a budget first.');
      }
      if (replacementCategoryId) {
        await this.itemRepository.updateCategoryReferences(
          categoryId,
          replacementCategoryId,
        );
      }
      await this.categoryRepository.delete(categoryId);
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'deleteCategory',
        entity: 'Category',
        data: { categoryId, replacementCategoryId },
      });
    }
  }

  async reorderCategories(
    categoryId: string,
    newPosition: number,
  ): Promise<void> {
    try {
      if (!this.budgetId) {
        throw new Error('Budget ID not set. Select a budget first.');
      }
      await this.categoryRepository.reorder(categoryId, newPosition);
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'reorderCategories',
        entity: 'Category',
        data: { categoryId, newPosition },
      });
    }
  }

  async makeTopLevelCategory(categoryId: string): Promise<void> {
    try {
      if (!this.budgetId) {
        throw new Error('Budget ID not set. Select a budget first.');
      }
      await this.categoryRepository.makeTopLevel(categoryId);
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'makeTopLevelCategory',
        entity: 'Category',
        data: { categoryId },
      });
    }
  }

  async makeSubcategory(categoryId: string): Promise<void> {
    try {
      if (!this.budgetId) {
        throw new Error('Budget ID not set. Select a budget first.');
      }
      const selectedCategory = this.categoryRepository.getSelectedCategory();
      if (!selectedCategory) {
        throw new Error('No category selected to be parent');
      }
      await this.categoryRepository.makeSubcategory(
        categoryId,
        selectedCategory.id,
      );
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'makeSubcategory',
        entity: 'Category',
        data: { categoryId },
      });
    }
  }

  async addSuggestedCategories(): Promise<void> {
    try {
      if (!this.budgetId) {
        throw new Error('Budget ID not set. Select a budget first.');
      }
      // Implementation depends on your default categories logic
      // Add your default categories here
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'addSuggestedCategories',
        entity: 'Category',
      });
    }
  }

  getDefaultCategory(): Category {
    return {
      id: '',
      bgt: this.budgetId || '',
      typ: EXPENSE_CATEGORY,
      nm: 'Uncategorized',
      des: '',
      sort: 0,
      clr: '#ccc',
      bg: '#f5f5f5',
      icn: 'folder',
    };
  }

  async getCategoryChildren(categoryId: string): Promise<Category[]> {
    const categories = await firstValueFrom(this.categories$);
    return (categories ?? []).filter((c) => c.par === categoryId);
  }

  /**
   * Updates multiple categories at once to handle reordering and parent changes
   * @param categories Array of categories to update
   */
  async updateCategories(categories: Category[]): Promise<void> {
    try {
      const selectedBudget = await firstValueFrom(this.selectedBudget$);
      if (!selectedBudget) {
        throw new Error('No budget selected');
      }

      // Ensure all categories belong to current budget
      for (const category of categories) {
        if (category.bgt !== selectedBudget.id) {
          throw new Error('Category does not belong to current budget');
        }
      }

      await this.categoryRepository.updateCategories(categories);
    } catch (error) {
      console.error('Error updating categories:', error);
      await this.errorRepository.logError(error as Error, {
        operation: 'updateCategories',
        entity: 'category',
        data: { categories },
      });
      throw error;
    }
  }

  /**
   * Item Operations
   */

  async selectItem(itemId: string | null): Promise<void> {
    await this.itemRepository.selectItem(itemId);
  }

  async saveItem(item: Item, select: boolean = false): Promise<void> {
    try {
      if (!this.budgetId) {
        throw new Error('Budget ID not set. Select a budget first.');
      }

      // Check for duplicate item name across all items
      const existingItems = await this.getItems(this.budgetId);
      const duplicateItem = existingItems.find(
        (i) => i.nm.toLowerCase() === item.nm.toLowerCase() && i.id !== item.id, // Exclude the current item when updating
      );
      if (duplicateItem) {
        throw new Error(`An item named "${item.nm}" already exists`);
      }

      await this.itemRepository.saveItem(item, select);
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'saveItem',
        entity: 'Item',
        data: { itemId: item.id },
      });
    }
  }

  async deleteItem(itemId: string): Promise<void> {
    try {
      if (!this.budgetId) {
        throw new Error('Budget ID not set. Select a budget first.');
      }
      await this.itemChangeRepository.deleteChangesForItem(itemId);
      await this.itemRepository.delete(itemId);
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'deleteItem',
        entity: 'Item',
        data: { itemId },
      });
    }
  }

  async clearItemEventChanges(itemId: string): Promise<void> {
    try {
      if (!this.budgetId) {
        throw new Error('Budget ID not set. Select a budget first.');
      }
      await this.itemChangeRepository.deleteChangesForItem(itemId);
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'clearItemEventChanges',
        entity: 'ItemEventChange',
        data: { itemId },
      });
    }
  }

  async saveItemWithScheduleReset(
    item: Item,
    select: boolean = false,
  ): Promise<void> {
    try {
      if (!this.budgetId) {
        throw new Error('Budget ID not set. Select a budget first.');
      }

      // Check for duplicate item name across all items
      const existingItems = await this.getItems(this.budgetId);
      const duplicateItem = existingItems.find(
        (i) => i.nm.toLowerCase() === item.nm.toLowerCase() && i.id !== item.id, // Exclude the current item when updating
      );
      if (duplicateItem) {
        throw new Error(`An item named "${item.nm}" already exists`);
      }

      // First clear all changes for this item since positions are no longer valid
      await this.itemChangeRepository.deleteChangesForItem(item.id);

      // Then save the item (this will trigger event recalculation)
      await this.itemRepository.saveItem(item, select);
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'saveItemWithScheduleReset',
        entity: 'Item',
        data: { itemId: item.id },
      });
    }
  }

  async reorderItems(itemId: string, newPosition: number): Promise<void> {
    try {
      if (!this.budgetId) {
        throw new Error('Budget ID not set. Select a budget first.');
      }
      await this.itemRepository.reorder(itemId, newPosition);
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'reorderItems',
        entity: 'Item',
        data: { itemId, newPosition },
      });
    }
  }

  /**
   * Reorders an item event in the planner view
   * Handles both position changes and date context changes
   *
   * @param eventId ID of the event being reordered
   * @param toIndex New index position in the events array
   * @returns Promise that resolves when the reordering is complete
   */
  async reorderItemEvent(eventId: string, toIndex: number): Promise<void> {
    // Prevent concurrent reorder operations
    if (this.isReordering) {
      return;
    }

    try {
      this.isReordering = true;

      // Get the current events to pass to the repository
      const currentEvents = this.getCurrentItemEvents();
      const currentHeaderType = this.headerTypeSubject.value;

      // Call the repository method to handle the reordering logic
      await this.itemChangeRepository.reorderItemEvent(
        eventId,
        toIndex,
        currentEvents,
        currentHeaderType,
      );

      // No need to manually refresh events - changes to the repository
      // will trigger updates through the changes$ observable
    } catch (error) {
      console.error('Error reordering item event:', error);
      throw error;
    } finally {
      this.isReordering = false;
    }
  }

  /**
   * Moves an item event to a specific date.
   * Used by the calendar view for drag-and-drop operations.
   *
   * @param eventId ID of the event being moved (format: 'itemId-position')
   * @param targetDate The date to move the event to
   * @returns Promise that resolves when the move is complete
   */
  async moveItemEventToDate(eventId: string, targetDate: Date): Promise<void> {
    try {
      // Parse the eventId to get itemId and position
      // Event ID format is 'itemId-position' where itemId may contain hyphens
      const lastHyphenIndex = eventId.lastIndexOf('-');
      if (lastHyphenIndex === -1) {
        throw new Error(`Invalid eventId format: ${eventId}`);
      }

      const itemId = eventId.substring(0, lastHyphenIndex);
      const positionStr = eventId.substring(lastHyphenIndex + 1);
      const position = parseInt(positionStr, 10);

      if (!itemId || isNaN(position)) {
        throw new Error(`Invalid eventId format: ${eventId}`);
      }

      // Find the event in our current events
      const currentEvents = this.getCurrentItemEvents();
      const event = currentEvents.find((e) => e.id === eventId);

      if (!event || event.header === true) {
        // Try to find by item ID and position as fallback
        const eventByParts = currentEvents.find((e) => {
          if ('header' in e && e.header === true) return false;
          const evt = e as ItemEvent;
          return evt.item?.id === itemId && evt.pos === position;
        });

        if (eventByParts && eventByParts.header !== true) {
          // Found event by item ID and position, use that instead
          const itemEvent = eventByParts as ItemEvent;
          await this.saveItemEventChange(itemEvent, { payOn: targetDate });
          return;
        }

        throw new Error(`Event with ID ${eventId} not found or is a header`);
      }

      const itemEvent = event as ItemEvent;

      // Create or update the change for this event
      await this.saveItemEventChange(itemEvent, { payOn: targetDate });
    } catch (error) {
      console.error('Error moving item event to date:', error);
      throw error;
    }
  }

  getChangesCountForItem(itemId: string): number {
    return this.itemChangeRepository.getChangeCount(itemId);
  }

  /**
   * Item Event Operations
   */

  selectItemEvent(itemEvent: ItemEvent | null): void {
    this.selectedItemEventSubject.next(itemEvent?.header ? null : itemEvent);
  }

  async payItemEvent(): Promise<void> {
    // Prevent duplicate operations
    if (this.isOperationInProgress) {
      return;
    }

    const itemEvent = this.selectedItemEventSubject.value;

    try {
      if (!this.budgetId) {
        throw new Error('Budget ID not set. Select a budget first.');
      }
      if (!itemEvent) {
        throw new Error('No item event selected.');
      }

      // Set operation in progress
      this.isOperationInProgress = true;

      await this.saveItemEventChange(itemEvent, { sts: ItemEventStatus.Paid });
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'payItemEvent',
        entity: 'ItemEvent',
        data: { itemId: itemEvent?.item.id, position: itemEvent?.pos },
      });
    } finally {
      // Always reset operation state
      this.isOperationInProgress = false;
    }
  }

  /**
   * Updates an account balance directly.
   * Used when tracking transactions on tracked items.
   */
  async updateAccountBalanceDirectly(
    accountId: string,
    newBalance: number,
  ): Promise<void> {
    try {
      if (!this.budgetId) {
        throw new Error('Budget ID not set. Select a budget first.');
      }

      await this.accountRepository.updateBalance(accountId, newBalance);

      // Reload accounts to refresh the UI
      await this.accountRepository.loadAccounts();
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'updateAccountBalanceDirectly',
        entity: 'Account',
        data: { accountId, newBalance },
      });
    }
  }

  /**
   * Gets an ItemEvent from the current itemEvents by itemId and position
   */
  private getItemEventByIdAndPosition(
    itemId: string,
    position: number,
  ): ItemEvent | null {
    const events = this.itemEventsSubject.value;

    const itemEvent = events.find((event) => {
      const isHeader = 'header' in event && event.header === true;
      if (isHeader) return false;

      const evt = event as ItemEvent;
      return evt.item?.id === itemId && evt.pos === position;
    }) as ItemEvent | undefined;

    return itemEvent || null;
  }

  /**
   * Resolves a tracked item with transactions atomically in a single batch
   * This ensures all operations (save change, resolve, create history) happen together
   * Also updates the item's transaction hash array for idempotent processing
   *
   * NOTE: This method is superseded by batchResolveAllItems() which handles both
   * tracking and regular items in a single batch for better performance.
   * Kept for backward compatibility.
   */
  async resolveTrackedItemWithTransactions(
    itemId: string,
    position: number,
    change: ItemEventChange,
    newHashes?: Array<{ h: string; d: Date }>,
  ): Promise<void> {
    try {
      if (!this.budgetId) {
        throw new Error('Budget ID not set. Select a budget first.');
      }

      // Get the actual ItemEvent from the planner grid data
      const itemEvent = this.getItemEventByIdAndPosition(itemId, position);
      if (!itemEvent) {
        throw new Error(
          `ItemEvent not found for itemId: ${itemId}, position: ${position}`,
        );
      }

      // Check if already resolved
      if (itemEvent.item.res && itemEvent.item.res.includes(position)) {
        return; // Already resolved
      }

      // Save the change with transactions in the batch
      await this.saveItemEventChange(itemEvent, change);

      // IMPORTANT: Never update balance for tracked items - the actual transactions already updated it
      // This method is only used for tracked items, so balance update is skipped

      // Add to item's resolved array and update transaction hashes
      if (!itemEvent.item.res) {
        itemEvent.item.res = [];
      }
      itemEvent.item.res.push(itemEvent.pos);

      // Add new transaction hashes if provided
      if (newHashes && newHashes.length > 0) {
        if (!itemEvent.item.txHsh) {
          itemEvent.item.txHsh = [];
        }
        itemEvent.item.txHsh.push(...newHashes);
      }

      await this.itemRepository.saveItem(itemEvent.item, false);

      // Update the event with the change data for history
      itemEvent.change = change;

      // Get the last transaction hash if we have new hashes
      const transactionHash =
        newHashes && newHashes.length > 0
          ? newHashes[newHashes.length - 1].h
          : undefined;

      // Create history record with the change data including transactions
      await this.historyRepository.createHistoryItem(
        await this.createHistoryItemFromEvent(
          itemEvent,
          false,
          transactionHash,
        ),
      );

      // Delete the change as part of the batch (for atomicity)
      await this.itemChangeRepository.deleteChangeForPosition(
        itemEvent.item.id,
        itemEvent.pos,
      );

      // Commit all operations atomically
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'resolveTrackedItemWithTransactions',
        entity: 'Item',
        data: { itemId, position },
      });
      throw error;
    }
  }

  /**
   * Adds transaction hashes to an item without resolving it.
   * Used when tracked items receive transactions that don't fully meet the budget amount.
   *
   * NOTE: This functionality is now integrated into batchResolveAllItems()
   * for better batch performance. Kept for backward compatibility.
   */
  async addTransactionHashes(
    itemId: string,
    newHashes: Array<{ h: string; d: Date }>,
  ): Promise<void> {
    try {
      if (!this.budgetId) {
        throw new Error('Budget ID not set. Select a budget first.');
      }

      // Get the current item
      const item = await this.itemRepository.getById(itemId);
      if (!item) {
        throw new Error(`Item not found: ${itemId}`);
      }

      // Initialize txHsh array if it doesn't exist
      if (!item.txHsh) {
        item.txHsh = [];
      }

      // Add the new hashes
      item.txHsh.push(...newHashes);

      // Save the item with updated hashes
      await this.itemRepository.saveItem(item);
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'addTransactionHashes',
        entity: 'Item',
        data: { itemId, hashCount: newHashes.length },
      });
      throw error;
    }
  }

  /**
   * Resolves a specific item event by itemId and position
   * This is the core resolution logic used by both resolveItemEvent and transaction matching
   */
  async resolveItemByIdAndPosition(
    itemId: string,
    position: number,
    updateBalance: boolean = true,
  ): Promise<void> {
    try {
      if (!this.budgetId) {
        throw new Error('Budget ID not set. Select a budget first.');
      }

      // Get the actual ItemEvent from the planner grid data
      const itemEvent = this.getItemEventByIdAndPosition(itemId, position);

      if (!itemEvent) {
        throw new Error(
          `ItemEvent not found for itemId: ${itemId}, position: ${position}`,
        );
      }

      // Check if already resolved
      if (itemEvent.item.res && itemEvent.item.res.includes(position)) {
        // Already resolved, skip
        return;
      }

      // Update account balance if requested
      // IMPORTANT: Never update balance for tracked items - the actual transactions already updated it
      if (updateBalance && !itemEvent.item.trk) {
        const newBalance =
          itemEvent.item.account.bal +
          (itemEvent.item.category.typ === INCOME_CATEGORY
            ? itemEvent.amt
            : -itemEvent.amt);

        await this.accountRepository.updateBalance(
          itemEvent.item.account.id,
          newBalance,
        );
      }

      // Add to item's resolved array
      if (!itemEvent.item.res) {
        itemEvent.item.res = [];
      }
      itemEvent.item.res.push(itemEvent.pos);
      await this.itemRepository.saveItem(itemEvent.item, false);

      // Get the latest change data from in-memory (synchronous, no overhead)
      const latestChange = this.itemChangeRepository
        .getCurrentChanges()
        .find((c) => c.itemId === itemEvent.item.id && c.pos === itemEvent.pos);

      // Update the event with latest change data if it exists
      if (latestChange) {
        itemEvent.change = latestChange;
      }

      // Create history record using the actual event with latest change
      await this.historyRepository.createHistoryItem(
        await this.createHistoryItemFromEvent(itemEvent),
      );

      // Delete any existing change
      if (itemEvent.change) {
        await this.itemChangeRepository.deleteChangeForPosition(
          itemEvent.item.id,
          itemEvent.pos,
        );
      }
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'resolveItemByIdAndPosition',
        entity: 'Item',
        data: { itemId, position },
      });
      throw error; // Re-throw so caller knows it failed
    }
  }

  /**
   * Batch resolve multiple items at specific positions
   * This is used for transaction matching where we need to resolve multiple items at once
   *
   * NOTE: For transaction matching, use batchResolveAllItems() instead which
   * handles both tracking and regular items in a single atomic batch.
   *
   * @param resolutions Array of {itemId, position} pairs to resolve
   * @param updateBalance Whether to update account balances (false for matched transactions)
   * @returns Object with success/error counts and any error details
   */
  async batchResolveItems(
    resolutions: Array<{
      itemId: string;
      position: number;
      transactionHash?: string;
    }>,
    updateBalance: boolean = false,
  ): Promise<{ successCount: number; errorCount: number; errors: string[] }> {
    try {
      if (!this.budgetId) {
        throw new Error('Budget ID not set. Select a budget first.');
      }

      const errors: string[] = [];
      let successCount = 0;
      let errorCount = 0;

      // Process each resolution
      for (const { itemId, position, transactionHash } of resolutions) {
        try {
          // Get the actual ItemEvent using the existing method
          const itemEvent = this.getItemEventByIdAndPosition(itemId, position);

          if (!itemEvent) {
            errors.push(
              `Item event not found for item ${itemId} at position ${position}`,
            );
            errorCount++;
            continue;
          }

          // Validate event can be resolved
          if (itemEvent.sts === 'R' || itemEvent.sts === 'P') {
            errors.push(
              `Item ${itemId} at position ${position} is already resolved/paid`,
            );
            errorCount++;
            continue;
          }

          // Update account balance if requested (using batch)
          // IMPORTANT: Never update balance for tracked items - the actual transactions already updated it
          if (updateBalance && !itemEvent.item.trk) {
            const isIncome = itemEvent.item.category.typ === 'I';
            const newBalance =
              itemEvent.item.account.bal +
              (isIncome ? itemEvent.amt : -itemEvent.amt);

            await this.accountRepository.updateBalance(
              itemEvent.item.account.id,
              newBalance,
            );
          }

          // Add to item's resolved array
          if (!itemEvent.item.res) {
            itemEvent.item.res = [];
          }
          if (!itemEvent.item.res.includes(position)) {
            itemEvent.item.res.push(position);
          }

          // Add transaction hash if provided (for transaction matching)
          if (transactionHash) {
            if (!itemEvent.item.txHsh) {
              itemEvent.item.txHsh = [];
            }
            const hashEntry = { h: transactionHash, d: new Date() };
            itemEvent.item.txHsh.push(hashEntry);
          }

          await this.itemRepository.saveItem(itemEvent.item, false);

          // Get the latest change data from in-memory (synchronous, no overhead)
          const latestChange = this.itemChangeRepository
            .getCurrentChanges()
            .find(
              (c) => c.itemId === itemEvent.item.id && c.pos === itemEvent.pos,
            );

          // Update the event with latest change data if it exists
          if (latestChange) {
            itemEvent.change = latestChange;
          }

          // Create history record with latest change data
          await this.historyRepository.createHistoryItem(
            await this.createHistoryItemFromEvent(itemEvent),
          );

          // Delete any existing change (separate operation, not part of batch)
          // This is handled separately to match the existing pattern

          successCount++;
        } catch (error) {
          const errorMessage =
            error instanceof Error ? error.message : 'Unknown error';
          errors.push(
            `Failed to resolve ${itemId} at position ${position}: ${errorMessage}`,
          );
          errorCount++;
        }
      }

      // Commit all changes at once
      if (successCount > 0) {
        // Delete any existing changes after successful batch commit
        // This is done separately to match the existing pattern
        for (const { itemId, position } of resolutions) {
          const itemEvent = this.getItemEventByIdAndPosition(itemId, position);
          if (itemEvent?.change) {
            try {
              await this.itemChangeRepository.deleteChangeForPosition(
                itemId,
                position,
              );
            } catch (error) {
              // Log but don't fail the whole operation since the main resolution succeeded
              console.warn(
                `Failed to delete change for ${itemId} at position ${position}:`,
                error,
              );
            }
          }
        }
      }

      return { successCount, errorCount, errors };
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'batchResolveItems',
        entity: 'Item',
        data: { resolutionCount: resolutions.length },
      });
      throw error;
    }
  }

  /**
   * Unified batch resolution for both tracking and regular items
   * Automatically chunks large batches
   */
  async batchResolveAllItems(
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
  ): Promise<{ successCount: number; errorCount: number; errors: string[] }> {
    try {
      if (!this.budgetId) {
        throw new Error('Budget ID not set. Select a budget first.');
      }

      // Estimate operations per item type
      const TRACKING_OPS = 4; // item save, change save, history create, balance update
      const REGULAR_OPS = 4; // item save, history create, balance update, change delete (if exists)
      const MAX_OPS_PER_BATCH = 450; // Conservative limit Max is 500
      // Note: Using 4 ops for regular items as worst case (when change exists)

      const totalEstimatedOps =
        trackingResolutions.length * TRACKING_OPS +
        regularResolutions.length * REGULAR_OPS;

      // If under the limit, process everything in one batch
      if (totalEstimatedOps <= MAX_OPS_PER_BATCH) {
        return await this.processSingleBatch(
          trackingResolutions,
          regularResolutions,
        );
      }

      // Otherwise, chunk the work
      return await this.processInChunks(
        trackingResolutions,
        regularResolutions,
        MAX_OPS_PER_BATCH,
        TRACKING_OPS,
        REGULAR_OPS,
      );
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'batchResolveAllItems',
        entity: 'Item',
        data: {
          trackingCount: trackingResolutions.length,
          regularCount: regularResolutions.length,
        },
      });
      throw error;
    }
  }

  /**
   * Process items in chunks
   * If any chunk fails, stops processing and returns error
   */
  private async processInChunks(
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
    maxOpsPerBatch: number,
    trackingOps: number,
    regularOps: number,
  ): Promise<{ successCount: number; errorCount: number; errors: string[] }> {
    let totalSuccess = 0;
    let totalErrors = 0;
    const allErrors: string[] = [];
    const processedChunks: number[] = [];

    let trackingIndex = 0;
    let regularIndex = 0;
    let chunkNumber = 1;
    const totalChunks = Math.ceil(
      (trackingResolutions.length * trackingOps +
        regularResolutions.length * regularOps) /
        maxOpsPerBatch,
    );

    try {
      while (
        trackingIndex < trackingResolutions.length ||
        regularIndex < regularResolutions.length
      ) {
        const trackingChunk: typeof trackingResolutions = [];
        const regularChunk: typeof regularResolutions = [];
        let currentOps = 0;

        // Fill chunk with tracking items first (they're more complex)
        while (trackingIndex < trackingResolutions.length) {
          if (currentOps + trackingOps > maxOpsPerBatch) break;
          trackingChunk.push(trackingResolutions[trackingIndex++]);
          currentOps += trackingOps;
        }

        // Fill remaining space with regular items
        while (regularIndex < regularResolutions.length) {
          if (currentOps + regularOps > maxOpsPerBatch) break;
          regularChunk.push(regularResolutions[regularIndex++]);
          currentOps += regularOps;
        }

        // Process this chunk - will throw if batch fails
        const result = await this.processSingleBatch(
          trackingChunk,
          regularChunk,
        );

        processedChunks.push(chunkNumber);
        totalSuccess += result.successCount;
        totalErrors += result.errorCount;
        allErrors.push(...result.errors);

        chunkNumber++;
      }
    } catch (error) {
      // A chunk failed - report which chunks succeeded and which failed
      const errorMessage =
        error instanceof Error ? error.message : 'Unknown error';
      console.error(
        `[batchResolveAllItems] Chunk ${chunkNumber} failed:`,
        errorMessage,
      );

      if (processedChunks.length > 0) {
        allErrors.unshift(
          `⚠️ Partial success: ${totalSuccess} items resolved in ${processedChunks.length} batch(es). ` +
            `Batch ${chunkNumber} failed with error: ${errorMessage}. ` +
            `Some items may not have been processed. Please review and try again.`,
        );
      } else {
        allErrors.unshift(`Failed to process items: ${errorMessage}`);
      }

      // Set error count to indicate partial failure
      if (processedChunks.length > 0) {
        totalErrors = Math.max(1, totalErrors); // Ensure at least 1 error is reported
      }
    }

    return {
      successCount: totalSuccess,
      errorCount: totalErrors,
      errors: allErrors,
    };
  }

  /**
   * Process a single batch of items (used by both single batch and chunked processing)
   */
  private async processSingleBatch(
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
  ): Promise<{ successCount: number; errorCount: number; errors: string[] }> {
    const errors: string[] = [];
    let successCount = 0;
    const errorCount = 0;

    // Track cumulative balance changes per account to handle multiple items with same account
    const accountBalanceChanges = new Map<string, number>();

    // Constants for lazy pruning
    const RETENTION_DAYS = 120;
    const cutoffDate = new Date();
    cutoffDate.setDate(cutoffDate.getDate() - RETENTION_DAYS);

    // Process tracking items (no individual try-catch for atomicity)
    for (const {
      itemId,
      position,
      transactions,
      event,
    } of trackingResolutions) {
      // Clone the item to avoid modifying the cached event object
      // This ensures we're working with a fresh object that can be saved
      const item = { ...event.item };

      // Ensure item has an ID (it should be the same as itemId)
      if (!item.id) {
        item.id = itemId;
      }

      // Lazy prune old hashes
      if (item.txHsh) {
        item.txHsh = item.txHsh.filter(
          (entry: { d: Date; h: string }) => entry.d > cutoffDate,
        );
      } else {
        item.txHsh = [];
      }

      // Create a Set of existing hashes for O(1) lookup
      const existingHashes = new Set(
        item.txHsh.map((entry: { d: Date; h: string }) => entry.h),
      );

      // Filter out duplicate transactions
      const uniqueTransactions = transactions.filter((transaction) => {
        const txHash = transaction.hash || transaction.transactionHash;
        return !txHash || !existingHashes.has(txHash);
      });

      if (uniqueTransactions.length === 0) {
        continue;
      }

      // Get or create change record
      let change = await this.getChangeFromEvent(event);
      if (!change) {
        change = {
          id: '',
          budgetId: event.item.bgt,
          itemId: event.item.id,
          pos: event.pos,
          txs: [],
        } as ItemEventChange;
      }

      if (!change.txs) {
        change.txs = [];
      }

      // Add transactions and collect new hashes
      const newHashes: { h: string; d: Date }[] = [];
      const MAX_TRANSACTIONS_PER_EVENT = 100; // Reasonable limit
      const MAX_DESCRIPTION_LENGTH = 500;

      for (const transaction of uniqueTransactions) {
        if (change.txs.length >= MAX_TRANSACTIONS_PER_EVENT) {
          break;
        }

        const txHash = transaction.hash || transaction.transactionHash;
        let description = transaction.description || '';
        if (description.length > MAX_DESCRIPTION_LENGTH) {
          description = description.substring(0, MAX_DESCRIPTION_LENGTH);
        }

        const transactionAmount = Math.abs(transaction.amount * 100);
        change.txs.push({
          id: `tx_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`,
          amount: transactionAmount,
          date: new Date(transaction.date),
          description,
        });

        if (txHash) {
          newHashes.push({ h: txHash, d: new Date() });
        }
      }

      // Check if should resolve
      const totalAmount = change.txs.reduce(
        (sum: number, tx: { amount: number }) => sum + tx.amount,
        0,
      );
      const shouldResolve = totalAmount >= event.amt;

      if (shouldResolve) {
        change.sts = 'R' as any; // ItemEventStatus.Resolved

        // Add to item's resolved array
        if (!item.res) item.res = [];
        if (!item.res.includes(position)) {
          item.res.push(position);
        }

        // Create history item for tracking item resolution
        const historyItem = {
          id: Date.now().toString(36) + Math.random().toString(36).substring(2),
          bgtId: this.budgetId!,
          itmId: itemId,
          pos: position,
          typ: 'R' as any,
          dt: new Date(),
          amt: event.amt,
          bal: totalAmount,
          chg: change,
          sts: 'R' as any,
          nm: item.nm,
          desc: `Resolved with ${change.txs.length} transaction(s)`,
          due: event.dueOn,
          catId: event.item.category.id || '',
          catTyp: event.item.category.typ || 'E',
          catNm: event.item.category.nm || '',
        };
        await this.historyRepository.createHistoryItem(historyItem);
      }

      // Update item's txHsh array
      if (newHashes.length > 0) {
        item.txHsh.push(...newHashes);
      }

      // Update account balance for tracked items based on actual transactions
      // For tracked items, update the balance based on the actual bank transactions
      if (uniqueTransactions.length > 0 && event.item.account) {
        // Calculate the total of new transactions
        // Bank transactions come in as negative for debits/expenses, positive for credits/income
        const totalTransactionAmount = uniqueTransactions.reduce((sum, tx) => {
          // Convert to cents and keep the sign
          // Negative values reduce the balance (expenses/debits)
          // Positive values increase the balance (income/credits)
          return sum + tx.amount * 100;
        }, 0);

        // Accumulate balance changes for this account
        // This handles multiple tracking items with the same account in one batch
        const accountId = event.item.account.id;
        const currentChange = accountBalanceChanges.get(accountId) || 0;
        accountBalanceChanges.set(
          accountId,
          currentChange + totalTransactionAmount,
        );
      }

      // Save item and change
      await this.itemRepository.saveItem(item, false);
      await this.itemChangeRepository.saveChange(change);

      // Count the number of unique transactions processed (not duplicates)
      successCount += uniqueTransactions.length;
    }

    // Process regular items (no individual try-catch for atomicity)
    for (const { itemId, position, transactionHash } of regularResolutions) {
      const itemEvent = this.getItemEventByIdAndPosition(itemId, position);

      if (!itemEvent) {
        throw new Error(
          `Item event not found for item ${itemId} at position ${position}`,
        );
      }

      if (itemEvent.sts === 'R' || itemEvent.sts === 'P') {
        throw new Error(
          `Item ${itemId} at position ${position} is already resolved/paid`,
        );
      }

      // Clone the item to avoid modifying the cached event object
      const item = { ...itemEvent.item };

      // Ensure item has an ID (it should be the same as itemId)
      if (!item.id) {
        item.id = itemId;
      }

      if (!item.res) item.res = [];
      if (!item.res.includes(position)) {
        item.res.push(position);
      }

      // Add transaction hash if provided
      if (transactionHash) {
        if (!item.txHsh) item.txHsh = [];
        item.txHsh.push({ h: transactionHash, d: new Date() });
      }

      await this.itemRepository.saveItem(item, false);

      // Update account balance for non-tracked items
      // IMPORTANT: Never update balance for tracked items - the actual transactions already updated it
      if (!itemEvent.item.trk && itemEvent.item.account) {
        const isIncome = itemEvent.item.category.typ === 'I';
        const amountChange = isIncome ? itemEvent.amt : -itemEvent.amt;

        // Accumulate balance changes for this account
        // This handles multiple items (tracked and regular) with the same account in one batch
        const accountId = itemEvent.item.account.id;
        const currentChange = accountBalanceChanges.get(accountId) || 0;
        accountBalanceChanges.set(accountId, currentChange + amountChange);
      }

      // Delete any existing change as part of the batch
      if (itemEvent.change) {
        await this.itemChangeRepository.deleteChangeForPosition(
          itemId,
          position,
        );
      }

      // Create history item using the existing helper method for consistency
      const historyItem = await this.createHistoryItemFromEvent(
        itemEvent,
        false, // not deleted
        transactionHash,
      );
      await this.historyRepository.createHistoryItem(historyItem);

      successCount++;
    }

    // Apply accumulated balance changes for all accounts
    // This ensures multiple tracking items with the same account are handled correctly
    for (const [accountId, totalChange] of accountBalanceChanges.entries()) {
      // Get the current account to find its current balance
      const accounts = await firstValueFrom(this.accounts$);
      const account = accounts?.find((a: Account) => a.id === accountId);
      if (account) {
        const newBalance = account.bal + totalChange;
        await this.accountRepository.updateBalance(accountId, newBalance);
      }
    }

    // Commit all operations in a single batch

    // and trigger recalculation of item events

    return { successCount, errorCount, errors };
  }

  /**
   * Checks if a tracked item cannot be resolved due to no transactions
   * Returns true if item is tracked and has no positive transactions
   */
  needsBalanceConfirmation(itemEvent: ItemEvent): boolean {
    if (!itemEvent.item.trk) {
      return false; // Non-tracked items can always be resolved
    }

    // Check if there's at least one transaction with amount > 0
    const hasPositiveTransaction =
      itemEvent.change?.txs?.some((tx: { amount: number }) => tx.amount > 0) ||
      false;

    // Prevent resolution only if there are no positive transactions
    return !hasPositiveTransaction;
  }

  // Deprecated - kept for backward compatibility
  async resolveItemEventManually(): Promise<void> {
    return this.resolveItemEvent();
  }

  /**
   * Resolves an item event manually
   * For tracked items: Only updates balance if transactions meet budget
   * For non-tracked items: Always updates balance
   * Note: UI prevents resolution of tracked items with insufficient transactions
   */
  async resolveItemEvent(): Promise<void> {
    // Prevent duplicate operations
    if (this.isOperationInProgress) {
      return;
    }

    const itemEvent = this.selectedItemEventSubject.value;

    try {
      if (!itemEvent) {
        return;
      }

      // Set operation in progress
      this.isOperationInProgress = true;

      // For non-tracked items: always update balance
      // For tracked items: balance already handled by transactions (safety check prevents update)
      const shouldUpdateBalance = !itemEvent.item.trk;

      // Use the shared resolution method
      await this.resolveItemByIdAndPosition(
        itemEvent.item.id,
        itemEvent.pos,
        shouldUpdateBalance,
      );

      // Clear the selected item event to prevent duplicate operations
      this.selectedItemEventSubject.next(null);
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'resolveItemEvent',
        entity: 'ItemEvent',
        data: { itemId: itemEvent?.item.id, position: itemEvent?.pos },
      });
    } finally {
      // Always reset operation state
      this.isOperationInProgress = false;
    }
  }

  async saveItemEventChange(
    event: ItemEvent,
    eventChange: Partial<ItemEventChange>,
  ): Promise<void> {
    try {
      if (!this.budgetId) {
        throw new Error('Budget ID not set. Select a budget first.');
      }
      if (eventChange.sts === 'R') {
        throw new Error(
          'saveItemEventChange can not be called to resolve an item event. Call resolveItemEvent instead.',
        );
      }

      if (eventChange.sts === ItemEventStatus.Paid && !eventChange.pdOn) {
        eventChange.pdOn = new Date();
      }

      // Get existing change from in-memory (synchronous, no overhead)
      const existingChange = this.itemChangeRepository
        .getCurrentChanges()
        .find((c) => c.itemId === event.item.id && c.pos === event.pos);
      // console.log(`>>>>> existingChange`)
      // console.log(JSON.stringify(existingChange))

      // Build a new change object preserving existing fields and overlaying new changes
      // Support two patterns:
      // 1. Partial updates (payItemEvent): preserve all existing fields
      // 2. Explicit deletion: undefined values remove fields
      const updatedChange: ItemEventChange = {
        // Start with existing change to preserve all fields (like txs, amt, etc.)
        ...existingChange,
        // Always include required fields
        id: existingChange?.id || '',
        budgetId: existingChange?.budgetId || event.item.bgt,
        itemId: existingChange?.itemId || event.item.id,
        pos: existingChange?.pos || event.pos,
        // Apply new changes (will override existing fields if present)
        ...eventChange,
      };

      // Remove fields explicitly set to undefined (for field deletion)
      (Object.keys(updatedChange) as Array<keyof ItemEventChange>).forEach(key => {
        if (updatedChange[key] === undefined && key !== 'id' && key !== 'budgetId' && key !== 'itemId' && key !== 'pos') {
          delete updatedChange[key];
        }
      });
      // console.log(`>>>>> updatedChange`)
      // console.log(JSON.stringify(updatedChange))

      await this.itemChangeRepository.saveChange(updatedChange);
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'saveItemEventChange',
        entity: 'ItemEventChange',
        data: { itemId: event.item.id, position: event.pos },
      });
    }
  }

  async batchUpdateItemEventChanges(
    changes: Array<ItemEventChange>,
  ): Promise<void> {
    try {
      if (!this.budgetId) {
        throw new Error('Budget ID not set. Select a budget first.');
      }

      if (!changes.length) return;

      // console.log('Starting batch update with changes:', JSON.stringify(changes, null, 2))

      // Step 1: Get existing changes from in-memory (synchronous, no overhead)
      const allChanges = this.itemChangeRepository.getCurrentChanges();

      // Step 2: Prepare all changes with the correct IDs
      const preparedChanges = changes.map((change) => {
        // Find existing change in memory by itemId and position
        const existingChange = allChanges.find(
          (c) => c.itemId === change.itemId && c.pos === change.pos,
        );

        if (existingChange) {
          // Use existing ID if found
          return { ...change, id: existingChange.id };
        } else if (!change.id) {
          // Generate new ID if needed
          return {
            ...change,
            id: this.itemChangeRepository.generateChangeId(),
          };
        }

        return change;
      });

      // Step 3: Create a write batch with all operations

      // Add all changes to the batch
      for (const change of preparedChanges) {
        // Use simplified saveChange that won't do lookups in batch mode
        this.itemChangeRepository.saveChange(change);
      }

      // Step 4: Commit the batch
      // console.log('Committing batch with prepared changes:', JSON.stringify(preparedChanges, null, 2))
      // console.log('Batch committed successfully')

      // Step 5: Refresh the changes stream
      await this.itemChangeRepository.loadChanges();
    } catch (error) {
      console.error('Error in batchUpdateItemEventChanges:', error);
      await this.handleError(error as Error, {
        operation: 'batchUpdateItemEventChanges',
        entity: 'ItemEventChange',
        data: { changeCount: changes.length },
      });
      throw error;
    }
  }

  async deleteItemEvent(event: ItemEvent): Promise<void> {
    // Prevent duplicate operations
    if (this.isOperationInProgress) {
      return;
    }

    try {
      if (!this.budgetId) {
        throw new Error('Budget ID not set. Select a budget first.');
      }

      // Set operation in progress
      this.isOperationInProgress = true;

      // Add to item's deleted array
      if (!event.item.del) {
        event.item.del = [];
      }
      event.item.del.push(event.pos);
      await this.itemRepository.saveItem(event.item);

      // Create history record for deletion BEFORE deleting the change
      // (history references the change_id via foreign key)
      await this.historyRepository.createHistoryItem(
        await this.createHistoryItemFromEvent(event, true),
      );

      // Delete any existing change AFTER creating history
      if (event.change) {
        await this.itemChangeRepository.deleteChangeForPosition(
          event.item.id,
          event.pos,
        );
      }

      // Clear the selected item event to prevent duplicate operations
      this.selectedItemEventSubject.next(null);
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'deleteItemEvent',
        entity: 'ItemEvent',
        data: { itemId: event.item.id, position: event.pos },
      });
    } finally {
      // Always reset operation state
      this.isOperationInProgress = false;
    }
  }

  async getChangeFromEvent(event: ItemEvent): Promise<ItemEventChange | null> {
    return this.itemChangeRepository.getByPosition(event.item.id, event.pos);
  }

  async deleteChangeForItemEvent(
    itemId: string,
    position: number,
  ): Promise<void> {
    try {
      if (!this.budgetId) {
        throw new Error('Budget ID not set. Select a budget first.');
      }
      await this.itemChangeRepository.deleteChangeForPosition(itemId, position);
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'deleteChangeForItemEvent',
        entity: 'ItemEventChange',
        data: { itemId, position },
      });
    }
  }

  /**
   * Scheule Operations
   */

  async addScheduleToItem(itemId: string, schedule: Schedule): Promise<void> {
    try {
      const item = await this.itemRepository.getById(itemId);
      if (!item) throw new Error('Item not found');

      item.sch.push(schedule);
      await this.itemRepository.saveItem(item);
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'addScheduleToItem',
        entity: 'Schedule',
        data: { itemId },
      });
    }
  }

  async updateScheduleInItem(
    itemId: string,
    scheduleIndex: number,
    schedule: Schedule,
  ): Promise<void> {
    try {
      const item = await this.itemRepository.getById(itemId);
      if (!item) throw new Error('Item not found');
      if (scheduleIndex >= item.sch.length)
        throw new Error('Invalid schedule index');

      item.sch[scheduleIndex] = schedule;
      await this.itemRepository.saveItem(item);
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'updateScheduleInItem',
        entity: 'Schedule',
        data: { itemId, scheduleIndex },
      });
    }
  }

  async removeScheduleFromItem(
    itemId: string,
    scheduleIndex: number,
  ): Promise<void> {
    try {
      const item = await this.itemRepository.getById(itemId);
      if (!item) throw new Error('Item not found');
      if (scheduleIndex >= item.sch.length)
        throw new Error('Invalid schedule index');

      item.sch.splice(scheduleIndex, 1);
      await this.itemRepository.saveItem(item);
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'removeScheduleFromItem',
        entity: 'Schedule',
        data: { itemId, scheduleIndex },
      });
    }
  }

  private async createHistoryItemFromEvent(
    event: ItemEvent,
    deleted: boolean = false,
    transactionHash?: string,
  ): Promise<HistoryItem> {
    // Generate entity hashe for undo validation using helper function
    const itmHash = await this.generateItemHash(event.item);

    // Determine the actual amount based on whether tracking is enabled
    let actualAmount: number;
    if (event.item.trk && event.change?.txs && event.change.txs.length > 0) {
      // For tracked items, use the total from transactions as the actual amount
      actualAmount = event.change.txs.reduce(
        (sum: number, tx: { amount: number }) => sum + tx.amount,
        0,
      );
    } else {
      // For non-tracked items, use the event amount (which may be user-modified)
      actualAmount = event.amt;
    }

    // Get the original budgeted amount from the schedule
    // This preserves the planned amount for historical comparison
    const originalBudgetedAmount = event.schedule?.amt;

    return {
      bgtId: event.item.bgt,
      id: Date.now().toString(36) + Math.random().toString(36).substring(2),
      // resolved or deleted date (may be different than pdOn)
      dt: new Date(),
      sts: deleted ? ItemEventStatus.Deleted : ItemEventStatus.Resolved,
      itmId: event.item.id,
      pos: event.pos,
      due: event.dueOn,
      nm: event.nm,
      des: event.des || '', // replace empty string with undefined
      amt: actualAmount, // Actual amount: transaction total for tracked items, event amount for non-tracked
      bgtAmt: originalBudgetedAmount, // Store original budgeted amount for planned vs actual analysis
      pd: event.pdOn ?? new Date(),
      catId: event.item.category.id,
      catTyp: event.item.category.typ,
      catNm: event.item.category.nm,
      actId: event.item.account.id,
      actNm: event.item.account.nm,
      bg: event.item.category.bg,
      clr: event.item.category.clr,
      icn: event.item.category.icn,
      // Item hash for undo resolve/delete validation
      itmHash,
      // Store change record for undo restoration if it exists
      chg: event.change || undefined,
      // Transaction hash if this resolution was from transaction matching
      txHsh: transactionHash,
    };
  }

  async selectHistoryItem(historyItemId: string): Promise<void> {
    await this.historyRepository.selectHistoryItem(historyItemId);
  }

  /**
   * Undoes a resolved or deleted history item by reversing the actions.
   * Restores any associated change records and uses batched transactions for atomicity.
   */
  async undoHistoryItem(historyItem: HistoryItem): Promise<void> {
    try {
      if (!this.budgetId) {
        throw new Error('Budget ID not set. Select a budget first.');
      }

      // First validate that undo is safe
      const validation = await this.canUndoHistoryItem(historyItem);
      if (!validation.canUndo) {
        throw new Error(`Cannot undo: ${validation.reason}`);
      }

      // Call backend API to handle the undo
      // This will:
      // - Remove from item_resolved_positions or item_deleted_positions tables
      // - Update account balance if needed
      // - Restore the change record if it exists
      // - Delete the history entry
      // - Update item's res/del arrays in the database
      await this.apiService.undoHistoryEntry(historyItem.id);

      // The API service reloads items and changes, so we just need to trigger
      // event recalculation by reloading the planner grid data
      // This ensures ItemEventCalculator recalculates all events with the updated data
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'undoHistoryItem',
        entity: 'HistoryItem',
        data: { historyItemId: historyItem.id, itemId: historyItem.itmId },
      });
      throw error;
    }
  }

  /**
   * Search history with pagination support
   */
  async searchHistory(
    searchText: string,
    options?: HistoryOptions,
  ): Promise<void> {
    try {
      if (!this.budgetId) {
        throw new Error('Budget ID not set. Select a budget first.');
      }

      // Default limit if not provided
      const searchOptions = {
        ...options,
        limit: options?.limit || 10,
      };

      await this.historyRepository.search(searchText, searchOptions);
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'searchHistory',
        entity: 'History',
        data: { searchText, options },
      });
    }
  }

  async getHistoryItemsWithCursor(
    searchText: string,
    options?: HistoryOptions,
  ): Promise<any> {
    if (!this.historyRepository) {
      throw new Error('History repository not initialized');
    }

    // Add throttling to prevent too many requests
    // This helps avoid rapid subsequent requests that might cause flickering
    const now = Date.now();
    if (
      this.lastHistoryRequestTime &&
      now - this.lastHistoryRequestTime < 100
    ) {
      // Throttle requests that come too quickly
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    this.lastHistoryRequestTime = Date.now();

    try {
      // Make the request to the repository
      // Pass the full status array to the repository
      const statusFilter = options?.status;

      const result = await this.historyRepository.getHistoryItemsWithCursor(
        searchText,
        options?.lastDoc ?? null,
        options?.limit ?? 50,
        statusFilter,
      );

      // For debugging purposes
      // console.log(
      //   `Service received ${result.items.length} items, hasMore: ${result.hasMoreRows}`,
      // );

      // Ensure we're always setting the correct hasMoreRows value
      // This is crucial for the grid to know when to stop requesting data
      const fixedResult = {
        ...result,
        // Force hasMoreRows to false if we got fewer items than requested
        hasMoreRows:
          result.items.length >= (options?.limit ?? 50) && result.hasMoreRows,
      };

      return fixedResult;
    } catch (error) {
      console.error('Error fetching history items with cursor:', error);
      throw error;
    }
  }

  // Add this property to the class
  private lastHistoryRequestTime: number | null = null;

  /**
   * Load more history items (for pagination)
   */
  async loadMoreHistory(options?: HistoryOptions): Promise<void> {
    try {
      if (!this.budgetId) {
        throw new Error('Budget ID not set. Select a budget first.');
      }

      // If we're in a search context, use search with lastDoc
      if (options?.searchText) {
        await this.historyRepository.search(options.searchText, options);
      } else {
        // Otherwise load regular history with lastDoc
        await this.historyRepository.loadHistory(options);
      }
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'loadMoreHistory',
        entity: 'History',
        data: { options },
      });
    }
  }

  /**
   * Get the last document for pagination
   */
  getHistoryLastDocument(): PaginationCursor | null {
    return this.historyRepository.getLastDocument();
  }

  /**
   * Clear history search and load default items
   */
  async clearHistorySearch(limit?: number): Promise<void> {
    try {
      if (!this.budgetId) {
        throw new Error('Budget ID not set. Select a budget first.');
      }

      await this.historyRepository.loadHistory({
        limit: limit || 10,
      });
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'clearHistorySearch',
        entity: 'History',
      });
    }
  }

  /**
   * Utility Operations
   */
  private async handleError(
    error: Error,

    context: { operation: string; entity: string; data?: any },
  ): Promise<void> {
    console.error(`Error in ${context.operation}:`, error);

    if (this.userId) {
      await this.errorRepository.logError(error, context);
    }

    throw error;
  }

  /**
   * Recalculates all item events based on current data state.
   *
   * Requirements before calculation:
   * 1. Selected budget must exist
   * 2. Accounts must have at least 1 record
   * 3. Categories must have at least 1 record
   * 4. Items must have at least 1 record
   * 5. Changes collection must be fully loaded (but can be empty)
   *
   * If any of requirements 1-4 are not met, itemEvents will be set to empty array.
   *
   * @param headerType - Type of grouping header to use in the planner view
   * @param forecastYears - Number of years to forecast into the future
   */
  public recalculateItemEvents(
    headerType: PlannerHeaderType = PlannerHeaderType.PayPeriod,
    forecastYears: number = 5,
  ): Promise<void> {
    // Class property to track current calculation - add this to your class
    // private currentCalculation?: Subscription;

    // Cancel any existing calculation in progress
    if (this.currentCalculation) {
      this.currentCalculation.unsubscribe();
      this.currentCalculation = undefined;
    }

    const processItemEvents = (
      headerType: PlannerHeaderType,
      forecastYears: number,
      resolve: () => void,
      reject: (error: unknown) => void,
    ): void => {
      // The filter operator creates a new Observable that only emits values that pass the predicate
      // In this case, budget$ will only emit when selectedBudget$ emits a non-null value
      // If selectedBudget$ emits null, filter prevents that emission from continuing down the stream
      const budget$ = this.budgetRepository.selectedBudget$.pipe(
        filter((budget) => budget !== null),
      );

      // Similar to budget$, these observables will only emit when their respective
      // collections have at least one record. filter blocks emissions until the
      // length check passes
      const accounts$ = this.accountRepository.accounts$.pipe(
        filter((accounts) => accounts !== null && accounts.length > 0),
      );

      const categories$ = this.categoryRepository.categories$.pipe(
        filter((categories) => categories !== null && categories.length > 0),
      );

      const items$ = this.itemRepository.items$.pipe(
        filter((items) => items !== null && items.length > 0),
      );

      // Wait for changes to be loaded (not null), similar to other repositories
      // This ensures we don't calculate with an empty changes array before loadChanges() completes
      const changes$ = this.itemChangeRepository.changes$.pipe(
        filter((changes) => changes !== null),
      );

      // combineLatest creates an Observable that emits an array of the latest values
      // from all source Observables whenever any source Observable emits
      // It will not emit until all source Observables have emitted at least once
      this.currentCalculation = combineLatest([
        budget$,
        accounts$,
        categories$,
        items$,
        changes$,
      ])
        .pipe(
          // take(1) to process current state once per call
          take(1),
          // timeout operator will error if the source doesn't emit within specified time
          // The 'with' parameter provides a fallback Observable that will be used if timeout occurs
          // In this case, we emit null/empty values after 10 seconds
          timeout({
            first: 10000, // 10 second timeout
            with: () => {
              console.warn('Timeout waiting for collections to load');
              // of creates an Observable that emits these values then completes
              return of([null, [], [], [], []]);
            },
          }),
        )
        .subscribe({
          // next handler receives the array of latest values from all source Observables
          // This only runs when we have a complete set of data (or after timeout)
          next: ([selectedBudget, accounts, categories, items, changes]) => {
            // Even though our filtered observables ensure data validity,
            // we double check after timeout just to be safe
            if (
              !selectedBudget ||
              !accounts?.length ||
              !categories?.length ||
              !items?.length
            ) {
              console.warn('Required collections are empty:', {
                hasBudget: !!selectedBudget,
                accountCount: accounts?.length ?? 0,
                categoryCount: categories?.length ?? 0,
                itemCount: items?.length ?? 0,
              });
              this.itemEventsSubject.next([]);
              this.currentCalculation = undefined;
              resolve();
              return;
            }

            // Validate all data is from the same budget to prevent race conditions
            // when switching budgets rapidly
            // Type guard: selectedBudget is guaranteed to be a Budget object here (not null/array)
            // because we checked it above in the if (!selectedBudget) block
            const selectedBudgetId = (selectedBudget as Budget).id;

            // Check if any items reference accounts/categories not in the current arrays
            // This detects mixed data from different budgets
            const accountIds = new Set(accounts.map(a => a.id));
            const categoryIds = new Set(categories.map(c => c.id));

            const invalidItems = items.filter(item =>
              !accountIds.has(item.act) || !categoryIds.has(item.cat)
            );

            if (invalidItems.length > 0) {
              console.warn('Skipping event calculation - data mismatch detected:', {
                budgetId: selectedBudgetId,
                invalidItemCount: invalidItems.length,
                invalidItems: invalidItems.map(i => ({
                  name: i.nm,
                  id: i.id,
                  accountId: i.act,
                  categoryId: i.cat,
                  accountExists: accountIds.has(i.act),
                  categoryExists: categoryIds.has(i.cat),
                })),
                availableAccountIds: Array.from(accountIds),
                availableCategoryIds: Array.from(categoryIds),
              });

              // Don't calculate events with mismatched data - keep current events
              this.currentCalculation = undefined;
              resolve();
              return;
            }

            // console.log('Calculating events with:', {
            //   itemsCount: items.length,
            //   categoryCount: categories.length,
            //   accountsCount: accounts.length,
            //   changesCount: changes?.length ?? 0,
            //   headerType,
            //   forecastYears,
            // });

            // console.log(`>>> calculating item events with changes:`)
            // console.log(JSON.stringify(changes, null, 2))

            const events = calculateItemEvents({
              items,
              accounts,
              categories,
              changes: changes ?? [],
              settings: {
                plnHd: headerType,
              },
              forecastYears,
            });

            // Final check: Only emit events if budget hasn't changed during calculation
            // This prevents race conditions when switching budgets rapidly
            if (this.budgetId !== selectedBudgetId) {
              console.warn('Budget changed during calculation - discarding stale events:', {
                calculatedFor: selectedBudgetId,
                currentBudget: this.budgetId,
              });
              this.currentCalculation = undefined;
              resolve();
              return;
            }

            // console.log(
            //   '!!! [REACTIVE] BudgetTrackerService: emitting new events, count:',
            //   events?.length,
            // );
            this.itemEventsSubject.next(events);

            // Update selected item event if one is currently selected
            const currentSelected = this.selectedItemEventSubject.value;
            if (currentSelected && events) {
              const updatedSelected = events.find(
                (event) =>
                  !event.header && // Only check ItemEvents, not headers
                  (event as ItemEvent).item.id === currentSelected.item.id &&
                  (event as ItemEvent).pos === currentSelected.pos,
              ) as ItemEvent | undefined;
              if (updatedSelected) {
                this.selectedItemEventSubject.next(updatedSelected);
              }
            }

            this.currentCalculation = undefined;
            resolve();
          },
          // Error handler catches timeout errors or any other errors in the pipeline
          error: (error) => {
            console.error('Error calculating item events:', error);
            this.itemEventsSubject.next([]);
            this.currentCalculation = undefined;
            reject(error);
          },
        });
    };

    return new Promise((resolve, reject) => {
      this.currentCalculation = this.budgetRepository.selectedBudget$
        .pipe(take(1))
        .subscribe({
          next: (selectedBudget) => {
            if (!selectedBudget) {
              // Immediately set item events to empty array and return
              this.itemEventsSubject.next([]);
              this.currentCalculation = undefined;
              resolve();
              return;
            }

            // Continue with the normal processing
            processItemEvents(headerType, forecastYears, resolve, reject);
          },
          error: (error) => {
            console.error('Error checking selected budget:', error);
            this.itemEventsSubject.next([]);
            this.currentCalculation = undefined;
            reject(error);
          },
        });
    });
  }

  getCurrentItemEvents(): GridItemEvent[] {
    let currentEvents: GridItemEvent[] = [];
    // Get the current value synchronously from the BehaviorSubject
    this.itemEvents$.pipe(take(1)).subscribe((events) => {
      currentEvents = events;
    });
    return currentEvents;
  }

  /**
   * Export Operations
   */

  async getItemEventsExportData(columns: ColDef[]): Promise<any[]> {
    const events = this.itemEventsSubject.getValue();
    const accounts = await firstValueFrom(this.accounts$);
    const selectedBudget = await firstValueFrom(this.selectedBudget$);

    return events
      .filter((event) => !event.header)
      .map((event) => {
        const itemEvent = event as ItemEvent;

        const row: Record<string, any> = {};
        for (const col of columns) {
          if (!col.headerName || !col.field) continue;

          const name = col.headerName;

          switch (col.field) {
            case 'amt':
              row[name] =
                itemEvent.item.category.typ === EXPENSE_CATEGORY
                  ? -itemEvent.amt
                  : itemEvent.amt;
              break;
            case 'dueOn':
              row[name] = DateUtils.formatDate(itemEvent.dueOn);
              break;
            case 'payOn':
              row[name] = DateUtils.formatDate(itemEvent.payOn);
              break;
            case 'sts':
              row[name] =
                itemEvent.sts === formatItemEventStatus(itemEvent.sts);
              break;
            case 'totals':
              accounts?.forEach((account, i) => {
                row[account.nm] = NumberUtils.formatCurrency(
                  itemEvent.totals[i].bal,
                  selectedBudget?.cur ?? 'USD',
                );
              });
              break;
            default:
              row[name] = itemEvent[col.field as keyof typeof itemEvent];
          }
        }
        return row;
      });
  }

  /**
   * Cleanup Operations
   */
  public dispose(): void {
    this.userId = null;
    this.budgetId = null;
    this.subscriptions.forEach((sub) => sub.unsubscribe());
    this.headerTypeSubject.complete();
    this.itemEventsSubject.complete();
    this.selectedItemEventSubject.complete();

    // Dispose repositories
    this.userRepository.dispose();
    this.budgetRepository.dispose();
    this.accountRepository.dispose();
    this.categoryRepository.dispose();
    this.itemRepository.dispose();
    this.itemChangeRepository.dispose();
    this.historyRepository.dispose();
    this.errorRepository.dispose();
  }

  // Helper methods for backup/restore UI components
  // These methods provide read-only access to data for BackupModal and RestoreModal

  async getBudgets(): Promise<Budget[]> {
    const budgets = await firstValueFrom(
      this.budgets$.pipe(
        filter((budgets) => budgets !== null),
        take(1),
      ),
    );
    return budgets || [];
  }

  async getSelectedBudget(): Promise<Budget | null> {
    const budget = await firstValueFrom(this.selectedBudget$.pipe(take(1)));
    return budget || null;
  }

  async getAccounts(budgetId: string): Promise<Account[]> {
    const currentBudgetId = this.budgetId;
    if (currentBudgetId !== budgetId) {
      await this.selectBudget(budgetId);
    }

    const accounts = await firstValueFrom(
      this.accounts$.pipe(
        filter((accounts) => accounts !== null),
        take(1),
      ),
    );

    if (currentBudgetId !== budgetId) {
      await this.selectBudget(currentBudgetId || '');
    }

    return accounts || [];
  }

  async getCategories(budgetId: string): Promise<Category[]> {
    const currentBudgetId = this.budgetId;
    if (currentBudgetId !== budgetId) {
      await this.selectBudget(budgetId);
    }

    const categories = await firstValueFrom(
      this.categories$.pipe(
        filter((categories) => categories !== null),
        take(1),
      ),
    );

    if (currentBudgetId !== budgetId) {
      await this.selectBudget(currentBudgetId || '');
    }

    return categories || [];
  }

  async getItems(budgetId: string): Promise<Item[]> {
    const currentBudgetId = this.budgetId;
    if (currentBudgetId !== budgetId) {
      await this.selectBudget(budgetId);
    }

    const items = await firstValueFrom(
      this.items$.pipe(
        filter((items) => items !== null),
        take(1),
      ),
    );

    if (currentBudgetId !== budgetId) {
      await this.selectBudget(currentBudgetId || '');
    }

    return items || [];
  }
}
