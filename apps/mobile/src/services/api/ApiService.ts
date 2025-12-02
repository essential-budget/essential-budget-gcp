/**
 * Unified API Service - Single service handling all entity types
 *
 * As per the migration strategy:
 * - Single ApiService class (no "Repository" in the name)
 * - Handles all entity types (budgets, accounts, categories, items, etc.)
 * - Makes HTTP calls to backend endpoints
 * - Works with DataSyncSSEService for real-time updates
 * - Uses the same data types as frontend (no conversion needed!)
 * - Provides a simpler, unified interface
 */

import { auth } from '@/core/config/firebase-config';
import { buildApiUrl } from '@/config/api';
import {
  dataSyncSSE,
  type BudgetChangeEvent,
  type AccountChangeEvent,
  type CategoryChangeEvent,
  type ItemChangeEvent,
  type ItemEventChangeEvent,
} from '../DataSyncSSEService';
import { BehaviorSubject, Subject } from 'rxjs';
import { DateUtils } from '@my-eb-app/shared';
import { v4 as uuidv4 } from 'uuid';
import type {
  Budget,
  Account,
  Category,
  Item,
  ItemEvent,
  ItemEventChange,
  HistoryItem,
  ItemEventStatus,
} from '@my-eb-app/shared/types/budget-tracker';
import type { CreateHistoryEntry } from '@my-eb-app/shared/schemas';
import {
  BudgetSchema,
  AccountSchema,
  CategorySchema,
  ItemSchema,
  UpdateBudgetSchema,
  UpdateAccountSchema,
  UpdateCategorySchema,
  UpdateItemSchema,
  ScheduleBaseSchema,
} from '@my-eb-app/shared/schemas';
import { z } from 'zod';
import { AuthService } from '@/core/features/user-account/services/AuthService';
import { EnhancedApiMutationService } from './EnhancedApiMutationService';
import { ApiErrorHandler } from './ApiErrorHandler';

/**
 * Request history entry for rate limit detection
 */
interface RequestHistoryEntry {
  timestamp: number;
  failed: boolean;
  error?: string;
}

/**
 * Custom error class for sanitized API errors
 */
export class SanitizedApiError extends Error {
  constructor(
    message: string,
    public code: string,
  ) {
    super(message);
    this.name = 'SanitizedApiError';
  }
}

/**
 * Unified API Service that handles all entity types
 */
export class ApiService {
  private static instance: ApiService;

  // Enhanced mutation service for optimistic updates
  private enhancedMutationService = new EnhancedApiMutationService();

  // Error handler for sanitizing errors
  private errorHandler = new ApiErrorHandler();

  // Request history for rate limit detection (keep last 20 requests)
  private requestHistory: RequestHistoryEntry[] = [];
  private readonly MAX_HISTORY_SIZE = 20;

  // Observable subjects for each entity type
  private budgetsSubject = new BehaviorSubject<Budget[] | null>(null);
  private selectedBudgetSubject = new BehaviorSubject<Budget | null>(null);
  private accountsSubject = new BehaviorSubject<Account[] | null>(null);
  private selectedAccountSubject = new BehaviorSubject<Account | null>(null);
  private categoriesSubject = new BehaviorSubject<Category[] | null>(null);
  private selectedCategorySubject = new BehaviorSubject<Category | null>(null);
  private itemsSubject = new BehaviorSubject<Item[] | null>(null);
  private selectedItemSubject = new BehaviorSubject<Item | null>(null);
  private changesSubject = new BehaviorSubject<ItemEventChange[] | null>(null);
  private selectedHistoryItemSubject = new BehaviorSubject<HistoryItem | null>(
    null,
  );
  // Signal for when history grid should refresh (for AG-Grid infinite scroll)
  private historyRefreshTriggerSubject = new BehaviorSubject<number>(0);
  // Signal for when specific history items are removed (for incremental updates)
  private historyItemsRemovedSubject = new Subject<string[]>();
  // Signal for when new history items are added (for incremental updates without API call)
  private historyItemsAddedSubject = new Subject<HistoryItem[]>();
  // Signal for when custom icons should refresh (from SSE events)
  private customIconRefreshTriggerSubject = new BehaviorSubject<number>(0);

  // Public observables
  public readonly budgets$ = this.budgetsSubject.asObservable();
  public readonly selectedBudget$ = this.selectedBudgetSubject.asObservable();
  public readonly accounts$ = this.accountsSubject.asObservable();
  public readonly selectedAccount$ = this.selectedAccountSubject.asObservable();
  public readonly categories$ = this.categoriesSubject.asObservable();
  public readonly selectedCategory$ =
    this.selectedCategorySubject.asObservable();
  public readonly items$ = this.itemsSubject.asObservable();
  public readonly selectedItem$ = this.selectedItemSubject.asObservable();
  public readonly changes$ = this.changesSubject.asObservable();
  public readonly selectedHistoryItem$ =
    this.selectedHistoryItemSubject.asObservable();
  // Observable that emits incrementing numbers to trigger history grid refresh
  public readonly historyRefreshTrigger$ =
    this.historyRefreshTriggerSubject.asObservable();
  // Observable that emits history item IDs that were removed (for incremental updates)
  public readonly historyItemsRemoved$ =
    this.historyItemsRemovedSubject.asObservable();
  // Observable that emits new history items (for incremental updates without API call)
  public readonly historyItemsAdded$ =
    this.historyItemsAddedSubject.asObservable();
  // Observable that emits incrementing numbers to trigger custom icon refresh
  public readonly customIconRefreshTrigger$ =
    this.customIconRefreshTriggerSubject.asObservable();

  // Synchronous getter for current changes (no Promise overhead)
  public get currentChanges(): ItemEventChange[] {
    return this.changesSubject.value || [];
  }

  private budgetId: string | null = null;
  private unsubscribeSSE?: () => void;

  // Track last SSE event timestamp for out-of-order detection
  private lastEventTimestamp = 0;
  private isRefreshing = false;

  private constructor() {
    this.setupSSEListeners();
  }

  static getInstance(): ApiService {
    if (!ApiService.instance) {
      ApiService.instance = new ApiService();
    }
    return ApiService.instance;
  }

  /**
   * Get the current authentication token
   */
  private async getAuthToken(): Promise<string> {
    const user = auth.currentUser;
    if (!user) {
      throw new Error('Not authenticated');
    }
    return user.getIdToken();
  }

  /**
   * Get user's timezone using browser API
   */
  private getUserTimezone(): string {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone;
    } catch {
      return 'UTC';
    }
  }

  /**
   * Make an authenticated API request
   */
  public async request<T>(
    method: string,
    path: string,
    body?: any,
  ): Promise<T> {
    try {
      const token = await this.getAuthToken();
      const url = buildApiUrl(path);

      // Generate correlationId for backend tracing (no longer tracked for SSE filtering)
      const correlationId = `${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;

      const response = await fetch(url, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          'X-Correlation-ID': correlationId,
          'X-Timezone': this.getUserTimezone(),
        },
        body: body ? JSON.stringify(body) : undefined,
      });

      if (!response.ok) {
        const errorText = await response.text();

        // Handle 401 AUTH_INVALID by signing out (triggers redirect to login)
        if (response.status === 401) {
          try {
            const errorData = JSON.parse(errorText);
            if (
              errorData.code === 'AUTH_INVALID' ||
              errorData.code === 'AUTH_REQUIRED'
            ) {
              console.log('[ApiService] Auth invalid, signing out user');
              // Sign out - this will trigger AuthContext to set user to null
              // which will cause PrivateRoute to redirect to login
              await AuthService.logout();
              throw new Error('Session expired');
            }
          } catch {
            // If JSON parse fails, continue with normal error handling
          }
        }

        // Record failure before throwing
        this.recordRequestFailure(`HTTP ${response.status}`);

        // Sanitize error before throwing
        const sanitized = this.errorHandler.sanitize({
          response: {
            status: response.status,
            data: errorText,
          },
        });

        throw new SanitizedApiError(sanitized.message, sanitized.code);
      }

      // Record success
      this.recordRequestSuccess();

      const data = await response.json();
      return this.convertDatesToObjects(data);
    } catch (error) {
      // If it's already a SanitizedApiError, re-throw it
      if (error instanceof SanitizedApiError) {
        throw error;
      }

      // Check if this is likely a rate limit error masked as CORS
      if (this.isLikelyRateLimit(error)) {
        this.recordRequestFailure('Rate limit (detected)');
        throw new SanitizedApiError(
          'Too many requests. Please wait a moment and try again.',
          'RATE_LIMITED',
        );
      }

      // Record failure
      const errorMessage = error instanceof Error ? error.message : 'Unknown error';
      this.recordRequestFailure(errorMessage);

      // Sanitize all other errors
      const sanitized = this.errorHandler.sanitize(error);
      throw new SanitizedApiError(sanitized.message, sanitized.code);
    }
  }

  /**
   * Record a successful request
   */
  private recordRequestSuccess(): void {
    this.requestHistory.push({
      timestamp: Date.now(),
      failed: false,
    });

    // Keep only last N requests
    if (this.requestHistory.length > this.MAX_HISTORY_SIZE) {
      this.requestHistory.shift();
    }
  }

  /**
   * Record a failed request
   */
  private recordRequestFailure(error: string): void {
    this.requestHistory.push({
      timestamp: Date.now(),
      failed: true,
      error,
    });

    // Keep only last N requests
    if (this.requestHistory.length > this.MAX_HISTORY_SIZE) {
      this.requestHistory.shift();
    }
  }

  /**
   * Detect if error is likely rate limiting masked as CORS/network error
   *
   * When Cloud Armor rate limits a request, it blocks it before CORS headers
   * are added, causing the browser to throw "Failed to fetch" (appears as CORS error).
   *
   * Pattern: Multiple "Failed to fetch" errors in quick succession = rate limiting
   */
  private isLikelyRateLimit(error: any): boolean {
    const errorMessage = error instanceof Error ? error.message : '';

    // Must be a "Failed to fetch" error
    const isFailedToFetch =
      errorMessage.includes('Failed to fetch') ||
      errorMessage.includes('fetch failed') ||
      errorMessage.includes('NetworkError');

    if (!isFailedToFetch) {
      return false;
    }

    // Check recent failures (last 60 seconds)
    const now = Date.now();
    const recentFailures = this.requestHistory.filter(
      (entry) => entry.failed && entry.timestamp > now - 60000,
    );

    // If we see 3+ failures in 60 seconds with "Failed to fetch",
    // it's likely rate limiting, not a network issue
    return recentFailures.length >= 3;
  }

  /**
   * Recursively convert ISO date strings to Date objects (normalized to noon UTC)
   * Handles nested objects and arrays
   * Uses DateUtils.toDateAtNoon() to ensure timezone-safe date handling
   */
  private convertDatesToObjects<T>(obj: any): T {
    if (obj === null || obj === undefined) {
      return obj;
    }

    // Handle arrays
    if (Array.isArray(obj)) {
      return obj.map((item) => this.convertDatesToObjects(item)) as any;
    }

    // Handle objects
    if (typeof obj === 'object') {
      const converted: any = {};
      for (const key in obj) {
        const value = obj[key];

        // Check if value is an ISO date string
        if (
          typeof value === 'string' &&
          /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(value)
        ) {
          // Normalize to noon UTC for consistent date handling across timezones
          converted[key] = DateUtils.toDateAtNoon(value);
        } else if (typeof value === 'object') {
          converted[key] = this.convertDatesToObjects(value);
        } else {
          converted[key] = value;
        }
      }
      return converted;
    }

    return obj;
  }

  /**
   * Set up SSE listeners for all entity types
   */
  private setupSSEListeners(): void {
    console.log('[SSE] Setting up SSE listeners');

    // Subscribe to system events
    dataSyncSSE.subscribe(
      'system.connected',
      this.handleReconnection.bind(this),
    );

    // Subscribe to all entity updates
    dataSyncSSE.subscribe('budget', this.handleBudgetUpdate.bind(this));
    dataSyncSSE.subscribe('account', this.handleAccountUpdate.bind(this));
    dataSyncSSE.subscribe('category', this.handleCategoryUpdate.bind(this));
    dataSyncSSE.subscribe('item', this.handleItemUpdate.bind(this));
    dataSyncSSE.subscribe('item-event', this.handleItemEventUpdate.bind(this));
    dataSyncSSE.subscribe('history', this.handleHistoryUpdate.bind(this));
    dataSyncSSE.subscribe('custom-icon', this.handleCustomIconUpdate.bind(this));
    dataSyncSSE.subscribe('bulk', this.handleBulkUpdate.bind(this));
    dataSyncSSE.subscribe('composite', this.handleCompositeUpdate.bind(this));
    console.log(
      '[SSE] SSE listeners setup complete, isConnected:',
      dataSyncSSE.isConnected(),
    );
  }

  /**
   * Handle SSE reconnection - refetch current budget data
   */
  private async handleReconnection(data: any): Promise<void> {
    console.log('[SSE] Connection (re)established:', data.connectionId);

    // Get the currently selected budget
    const currentBudget = this.selectedBudgetSubject.value;
    if (!currentBudget) {
      console.log('[SSE] No budget selected, skipping reconnection refetch');
      return;
    }

    console.log('[SSE] Refetching data for budget:', currentBudget.id);

    try {
      // Refetch all core data for the current budget
      await Promise.all([
        this.loadBudgets(), // Reload budget list
        this.loadAccounts(), // Reload accounts
        this.loadCategories(), // Reload categories
        this.loadItems(), // Reload items
        this.loadChanges(), // Reload item event changes
      ]);

      console.log('[SSE] Reconnection refetch completed successfully');
    } catch (error) {
      console.error('[SSE] Error during reconnection refetch:', error);
      // Don't throw - let the app continue with cached data
    }
  }

  /**
   * Force refetch all data for current budget
   * Called when out-of-order SSE event detected
   */
  private async refetchCurrentBudget(): Promise<void> {
    if (!this.budgetId || this.isRefreshing) return;

    this.isRefreshing = true;
    console.log('[SSE] Refetching all budget data due to out-of-order event');

    try {
      // Parallel fetch all data
      await Promise.all([
        this.loadAccounts(),
        this.loadCategories(),
        this.loadItems(),
        this.loadChanges(),
        // Note: History uses AG-Grid infinite scroll, manually trigger refresh
      ]);

      // Reset timestamp after successful refresh
      this.lastEventTimestamp = Date.now();
      console.log('[SSE] Budget data refetch complete');
    } catch (error) {
      console.error('[SSE] Refetch failed:', error);
    } finally {
      this.isRefreshing = false;
    }
  }

  private handleBudgetUpdate(event: BudgetChangeEvent): void {
    const budgets = this.budgetsSubject.value;
    if (!budgets) return;

    // Convert ISO date strings to Date objects (normalized to noon)
    const convertedData = event.data
      ? this.convertDatesToObjects<Budget>(event.data)
      : null;

    switch (event.operation) {
      case 'created':
        if (convertedData && !budgets.find((b) => b.id === convertedData.id)) {
          this.budgetsSubject.next([...budgets, convertedData]);
        }
        break;

      case 'updated':
        if (convertedData) {
          const existingBudget = budgets.find((b) => b.id === convertedData.id);

          if (existingBudget) {
            // Merge SSE data with existing budget to preserve fields not sent in SSE (like perm)
            const updatedBudgets = budgets.map((b) =>
              b.id === convertedData.id ? { ...b, ...convertedData } : b,
            );
            this.budgetsSubject.next(updatedBudgets);

            if (this.selectedBudgetSubject.value?.id === convertedData.id) {
              const mergedBudget = {
                ...this.selectedBudgetSubject.value,
                ...convertedData,
              };
              this.selectedBudgetSubject.next(mergedBudget);
            }
          } else {
            // Budget doesn't exist in list yet (newly shared budget) - add it
            this.budgetsSubject.next([...budgets, convertedData]);
          }
        }
        break;

      case 'deleted':
        this.budgetsSubject.next(
          budgets.filter((b) => b.id !== event.entityId),
        );
        if (this.selectedBudgetSubject.value?.id === event.entityId) {
          this.selectedBudgetSubject.next(null);
        }
        break;
    }
  }

  private handleAccountUpdate(event: AccountChangeEvent): void {
    console.log('[SSE] Account event received:', {
      eventBudgetId: event.budgetId,
      selectedBudgetId: this.budgetId,
      operation: event.operation,
      entityId: event.entityId,
      timestamp: event.timestamp,
      lastEventTimestamp: new Date(this.lastEventTimestamp).toISOString(),
    });

    // ⚠️ CRITICAL: Ignore events for non-selected budgets (THIRD LINE OF DEFENSE)
    // Prevents stale data from SSE events arriving after budget switch.
    // This is the final safety net after selectBudget() clearing and load method validation.
    if (event.budgetId !== this.budgetId) {
      console.log('[SSE] Ignoring account event - different budget');
      return;
    }

    // Ignore events during refresh
    if (this.isRefreshing) {
      console.log('[SSE] Ignoring event - currently refreshing');
      return;
    }

    // Out-of-order detection
    if (event.timestamp) {
      const eventTime = new Date(event.timestamp).getTime();

      if (eventTime < this.lastEventTimestamp) {
        console.warn(
          '[SSE] OUT OF ORDER EVENT DETECTED - Force refreshing budget',
          {
            eventTime: new Date(eventTime).toISOString(),
            lastEventTime: new Date(this.lastEventTimestamp).toISOString(),
            timeDiff: this.lastEventTimestamp - eventTime,
          },
        );

        // Force full refresh - guarantees consistency
        this.refetchCurrentBudget();
        return;
      }

      // Update timestamp tracker
      this.lastEventTimestamp = Math.max(this.lastEventTimestamp, eventTime);
    }

    const accounts = this.accountsSubject.value;
    if (!accounts) return;

    // Convert ISO date strings to Date objects (normalized to noon)
    const convertedData = event.data
      ? this.convertDatesToObjects<Account>(event.data)
      : null;

    switch (event.operation) {
      case 'created':
        if (convertedData && !accounts.find((a) => a.id === convertedData.id)) {
          this.accountsSubject.next([...accounts, convertedData]);
        }
        break;

      case 'updated':
        if (convertedData) {
          this.accountsSubject.next(
            accounts.map((a) =>
              a.id === convertedData.id ? convertedData : a,
            ),
          );
          if (this.selectedAccountSubject.value?.id === convertedData.id) {
            this.selectedAccountSubject.next(convertedData);
          }
        }
        break;

      case 'deleted':
        this.accountsSubject.next(
          accounts.filter((a) => a.id !== event.entityId),
        );
        if (this.selectedAccountSubject.value?.id === event.entityId) {
          this.selectedAccountSubject.next(null);
        }
        break;
    }
  }

  private handleCategoryUpdate(event: CategoryChangeEvent): void {
    console.log('[SSE] Category event received:', {
      eventBudgetId: event.budgetId,
      selectedBudgetId: this.budgetId,
      operation: event.operation,
      entityId: event.entityId,
      timestamp: event.timestamp,
      lastEventTimestamp: new Date(this.lastEventTimestamp).toISOString(),
    });

    // CRITICAL: Ignore events for non-selected budgets
    if (event.budgetId !== this.budgetId) {
      console.log('[SSE] Ignoring category event - different budget');
      return;
    }

    // Ignore events during refresh
    if (this.isRefreshing) {
      console.log('[SSE] Ignoring event - currently refreshing');
      return;
    }

    // Out-of-order detection
    if (event.timestamp) {
      const eventTime = new Date(event.timestamp).getTime();

      if (eventTime < this.lastEventTimestamp) {
        console.warn(
          '[SSE] OUT OF ORDER EVENT DETECTED - Force refreshing budget',
          {
            eventTime: new Date(eventTime).toISOString(),
            lastEventTime: new Date(this.lastEventTimestamp).toISOString(),
            timeDiff: this.lastEventTimestamp - eventTime,
          },
        );

        // Force full refresh - guarantees consistency
        this.refetchCurrentBudget();
        return;
      }

      // Update timestamp tracker
      this.lastEventTimestamp = Math.max(this.lastEventTimestamp, eventTime);
    }

    const categories = this.categoriesSubject.value;
    if (!categories) return;

    // Convert ISO date strings to Date objects (normalized to noon)
    const convertedData = event.data
      ? this.convertDatesToObjects<Category>(event.data)
      : null;

    switch (event.operation) {
      case 'created':
        if (convertedData) {
          // Check if this might be replacing a temp ID from an optimistic update
          const hasTempId = categories.some((c) => c.id.startsWith('temp-'));
          const alreadyExists = categories.find(
            (c) => c.id === convertedData.id,
          );

          if (hasTempId && !alreadyExists) {
            console.log(
              '[SSE] Replacing temp ID with real ID from created event',
            );
            // Replace the first temp ID category with the real one (with hierarchy rebuild)
            const tempCategory = categories.find((c) =>
              c.id.startsWith('temp-'),
            );
            const updated = categories.map((c) =>
              c.id === tempCategory?.id
                ? { ...convertedData, children: [] as Category[] }
                : { ...c, children: [] as Category[] },
            );

            // Sort by sort field (same as loadCategories)
            updated.sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0));

            // Rebuild the hierarchy - same logic as backend
            for (const cat of updated) {
              if (cat.par) {
                const parent = updated.find((c) => c.id === cat.par);
                if (parent) {
                  parent.children!.push(cat);
                }
              }
            }

            this.categoriesSubject.next(updated);
          } else if (!alreadyExists) {
            // No temp ID - this is a create from another source, add it with hierarchy rebuild
            console.log(
              '[SSE] Adding category from created event (no temp ID)',
            );
            const updated = [
              ...categories,
              { ...convertedData, children: [] as Category[] },
            ].map((c) => ({ ...c, children: [] as Category[] }));

            // Sort by sort field
            updated.sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0));

            // Rebuild the hierarchy
            for (const cat of updated) {
              if (cat.par) {
                const parent = updated.find((c) => c.id === cat.par);
                if (parent) {
                  parent.children!.push(cat);
                }
              }
            }

            this.categoriesSubject.next(updated);
          }
          // else: already exists, do nothing (prevents duplicates)
        }
        break;

      case 'updated':
        if (convertedData) {
          // Update with hierarchy rebuild
          const updated = categories.map((c) =>
            c.id === convertedData.id
              ? { ...convertedData, children: [] as Category[] }
              : { ...c, children: [] as Category[] },
          );

          // Sort by sort field
          updated.sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0));

          // Rebuild the hierarchy
          for (const cat of updated) {
            if (cat.par) {
              const parent = updated.find((c) => c.id === cat.par);
              if (parent) {
                parent.children!.push(cat);
              }
            }
          }

          this.categoriesSubject.next(updated);

          if (this.selectedCategorySubject.value?.id === convertedData.id) {
            this.selectedCategorySubject.next(convertedData);
          }
        }
        break;

      case 'deleted': {
        // Delete with hierarchy rebuild
        const updated = categories
          .filter((c) => c.id !== event.entityId)
          .map((c) => ({ ...c, children: [] as Category[] }));

        // Rebuild the hierarchy
        for (const cat of updated) {
          if (cat.par) {
            const parent = updated.find((c) => c.id === cat.par);
            if (parent) {
              parent.children!.push(cat);
            }
          }
        }

        this.categoriesSubject.next(updated);

        if (this.selectedCategorySubject.value?.id === event.entityId) {
          this.selectedCategorySubject.next(null);
        }
        break;
      }
    }
  }

  private handleItemUpdate(event: ItemChangeEvent): void {
    console.log('[SSE] Item event received:', {
      eventBudgetId: event.budgetId,
      selectedBudgetId: this.budgetId,
      operation: event.operation,
      entityId: event.entityId,
      timestamp: event.timestamp,
      lastEventTimestamp: new Date(this.lastEventTimestamp).toISOString(),
    });

    // CRITICAL: Ignore events for non-selected budgets
    if (event.budgetId !== this.budgetId) {
      console.log('[SSE] Ignoring item event - different budget');
      return;
    }

    // Ignore events during refresh
    if (this.isRefreshing) {
      console.log('[SSE] Ignoring event - currently refreshing');
      return;
    }

    // Out-of-order detection
    if (event.timestamp) {
      const eventTime = new Date(event.timestamp).getTime();

      if (eventTime < this.lastEventTimestamp) {
        console.warn(
          '[SSE] OUT OF ORDER EVENT DETECTED - Force refreshing budget',
          {
            eventTime: new Date(eventTime).toISOString(),
            lastEventTime: new Date(this.lastEventTimestamp).toISOString(),
            timeDiff: this.lastEventTimestamp - eventTime,
          },
        );

        // Force full refresh - guarantees consistency
        this.refetchCurrentBudget();
        return;
      }

      // Update timestamp tracker
      this.lastEventTimestamp = Math.max(this.lastEventTimestamp, eventTime);
    }

    const items = this.itemsSubject.value;
    if (!items) return;

    // Convert ISO date strings to Date objects (normalized to noon)
    const convertedData = event.data
      ? this.convertDatesToObjects<Item>(event.data)
      : null;

    switch (event.operation) {
      case 'created':
        if (convertedData && !items.find((i) => i.id === convertedData.id)) {
          this.itemsSubject.next([...items, convertedData]);
        }
        break;

      case 'updated':
        if (convertedData) {
          this.itemsSubject.next(
            items.map((i) => (i.id === convertedData.id ? convertedData : i)),
          );
          if (this.selectedItemSubject.value?.id === convertedData.id) {
            this.selectedItemSubject.next(convertedData);
          }
        }
        break;

      case 'deleted':
        this.itemsSubject.next(items.filter((i) => i.id !== event.entityId));
        if (this.selectedItemSubject.value?.id === event.entityId) {
          this.selectedItemSubject.next(null);
        }
        break;
    }
  }

  private handleItemEventUpdate(event: ItemEventChangeEvent): void {
    console.log('[SSE] Item event change received:', {
      eventBudgetId: event.budgetId,
      selectedBudgetId: this.budgetId,
      operation: event.operation,
      entityId: event.entityId,
      itemId: event.itemId,
      timestamp: event.timestamp,
      lastEventTimestamp: new Date(this.lastEventTimestamp).toISOString(),
    });

    // CRITICAL: Ignore events for non-selected budgets
    if (event.budgetId !== this.budgetId) {
      console.log('[SSE] Ignoring item event change - different budget');
      return;
    }

    // Ignore events during refresh
    if (this.isRefreshing) {
      console.log('[SSE] Ignoring event - currently refreshing');
      return;
    }

    // Out-of-order detection
    if (event.timestamp) {
      const eventTime = new Date(event.timestamp).getTime();

      if (eventTime < this.lastEventTimestamp) {
        console.warn(
          '[SSE] OUT OF ORDER EVENT DETECTED - Force refreshing budget',
          {
            eventTime: new Date(eventTime).toISOString(),
            lastEventTime: new Date(this.lastEventTimestamp).toISOString(),
            timeDiff: this.lastEventTimestamp - eventTime,
          },
        );

        // Force full refresh - guarantees consistency
        this.refetchCurrentBudget();
        return;
      }

      // Update timestamp tracker
      this.lastEventTimestamp = Math.max(this.lastEventTimestamp, eventTime);
    }

    const changes = this.changesSubject.value;
    if (!changes) {
      return;
    }

    // Convert ISO date strings to Date objects (normalized to noon)
    const convertedData = this.convertDatesToObjects<ItemEventChange>(
      event.data,
    );

    switch (event.operation) {
      case 'created':
        // Add if not already present
        if (
          !changes.find(
            (c) =>
              c.itemId === convertedData.itemId && c.pos === convertedData.pos,
          )
        ) {
          this.changesSubject.next([...changes, convertedData]);
        }
        break;

      case 'updated': {
        // Update if exists, add if doesn't (upsert behavior)
        const existingIndex = changes.findIndex(
          (c) =>
            c.itemId === convertedData.itemId && c.pos === convertedData.pos,
        );
        if (existingIndex >= 0) {
          const existing = changes[existingIndex];

          // Conflict resolution: Only apply update if incoming data is newer
          // This prevents stale SSE events from overwriting recent local changes
          if (convertedData.upd && existing.upd) {
            const incomingTime = new Date(convertedData.upd).getTime();
            const existingTime = new Date(existing.upd).getTime();

            if (incomingTime < existingTime) {
              console.log('[SSE] Ignoring stale item event update:', {
                itemId: convertedData.itemId,
                pos: convertedData.pos,
                incomingTime: new Date(incomingTime).toISOString(),
                existingTime: new Date(existingTime).toISOString(),
                timeDiff: existingTime - incomingTime,
              });
              return; // Don't apply stale update
            }
          }

          // Backend now sends complete data in SSE events (COALESCE preserves existing fields)
          // So we can safely replace the entire object
          this.changesSubject.next(
            changes.map((c) =>
              c.itemId === convertedData.itemId && c.pos === convertedData.pos
                ? convertedData
                : c,
            ),
          );
        } else {
          this.changesSubject.next([...changes, convertedData]);
        }
        break;
      }

      case 'deleted':
        // Remove by itemId + position
        this.changesSubject.next(
          changes.filter(
            (c) => !(c.itemId === event.itemId && c.pos === convertedData.pos),
          ),
        );
        break;
    }
  }

  private handleHistoryUpdate(event: any): void {
    console.log('[SSE] History event received:', {
      eventBudgetId: event.budgetId,
      selectedBudgetId: this.budgetId,
      operation: event.operation,
      entityId: event.entityId,
      timestamp: event.timestamp,
      lastEventTimestamp: new Date(this.lastEventTimestamp).toISOString(),
    });

    // CRITICAL: Ignore events for non-selected budgets
    if (event.budgetId !== this.budgetId) {
      console.log('[SSE] Ignoring history event - different budget');
      return;
    }

    // Ignore events during refresh
    if (this.isRefreshing) {
      console.log('[SSE] Ignoring event - currently refreshing');
      return;
    }

    // Out-of-order detection
    if (event.timestamp) {
      const eventTime = new Date(event.timestamp).getTime();

      if (eventTime < this.lastEventTimestamp) {
        console.warn(
          '[SSE] OUT OF ORDER EVENT DETECTED - Force refreshing budget',
          {
            eventTime: new Date(eventTime).toISOString(),
            lastEventTime: new Date(this.lastEventTimestamp).toISOString(),
            timeDiff: this.lastEventTimestamp - eventTime,
          },
        );

        // Force full refresh - guarantees consistency
        this.refetchCurrentBudget();
        return;
      }

      // Update timestamp tracker
      this.lastEventTimestamp = Math.max(this.lastEventTimestamp, eventTime);
    }

    // History uses AG-Grid infinite scroll with server-side pagination and filtering.
    // We can't modify historySubject directly because:
    // 1. The grid uses its own datasource that fetches from API with filters
    // 2. historySubject doesn't respect user's current search/status filters
    // 3. AG-Grid won't see changes to historySubject anyway
    //
    // Instead, we trigger a refresh of the grid's datasource so it refetches
    // from the API with the current filters applied.

    // Increment the trigger to signal that the history grid should refresh
    this.historyRefreshTriggerSubject.next(
      this.historyRefreshTriggerSubject.value + 1,
    );
  }

  private handleCustomIconUpdate(event: any): void {
    console.log('[SSE] Custom icon event received:', {
      eventBudgetId: event.budgetId,
      selectedBudgetId: this.budgetId,
      operation: event.operation,
      entityId: event.entityId,
      timestamp: event.timestamp,
    });

    // CRITICAL: Ignore events for non-selected budgets
    if (event.budgetId !== this.budgetId) {
      console.log('[SSE] Ignoring custom-icon event - different budget');
      return;
    }

    // Ignore events during refresh
    if (this.isRefreshing) {
      console.log('[SSE] Ignoring event - currently refreshing');
      return;
    }

    // Increment the trigger to signal that custom icons should refresh
    // The useCustomIcons hook subscribes to this and calls refresh()
    this.customIconRefreshTriggerSubject.next(
      this.customIconRefreshTriggerSubject.value + 1,
    );
  }

  private handleBulkUpdate(event: any): void {
    console.log('[SSE] Bulk event received:', {
      eventBudgetId: event.budgetId,
      selectedBudgetId: this.budgetId,
      operation: event.operation,
      changeCount: event.changes?.length || 0,
      timestamp: event.timestamp,
      lastEventTimestamp: new Date(this.lastEventTimestamp).toISOString(),
    });

    // CRITICAL: Ignore events for non-selected budgets
    if (event.budgetId && event.budgetId !== this.budgetId) {
      console.log('[SSE] Ignoring bulk event - different budget');
      return;
    }

    // Ignore events during refresh
    if (this.isRefreshing) {
      console.log('[SSE] Ignoring event - currently refreshing');
      return;
    }

    // Out-of-order detection - check all entity timestamps
    if (event.timestamp) {
      const eventTime = new Date(event.timestamp).getTime();

      if (eventTime < this.lastEventTimestamp) {
        console.warn(
          '[SSE] OUT OF ORDER EVENT DETECTED - Force refreshing budget',
          {
            eventTime: new Date(eventTime).toISOString(),
            lastEventTime: new Date(this.lastEventTimestamp).toISOString(),
            timeDiff: this.lastEventTimestamp - eventTime,
          },
        );

        // Force full refresh - guarantees consistency
        this.refetchCurrentBudget();
        return;
      }

      // Update timestamp tracker
      this.lastEventTimestamp = Math.max(this.lastEventTimestamp, eventTime);
    }

    // Bulk events contain multiple changes to process efficiently
    // event.changes is an array of { entityType, entityId, data }
    if (!event.changes || !Array.isArray(event.changes)) {
      console.warn('[SSE] Bulk event missing changes array');
      return;
    }

    // Group changes by entity type for efficient batch updates
    const budgetChanges = event.changes.filter(
      (c: any) => c.entityType === 'budget',
    );
    const accountChanges = event.changes.filter(
      (c: any) => c.entityType === 'account',
    );
    const categoryChanges = event.changes.filter(
      (c: any) => c.entityType === 'category',
    );
    const itemChanges = event.changes.filter(
      (c: any) => c.entityType === 'item',
    );
    const itemEventChanges = event.changes.filter(
      (c: any) => c.entityType === 'item-event',
    );

    // Update each entity type in batch
    if (budgetChanges.length > 0) {
      const current = this.budgetsSubject.value;
      if (current) {
        const updated = current.map((budget) => {
          const change = budgetChanges.find(
            (c: any) => c.entityId === budget.id,
          );
          return change && change.data ? change.data : budget;
        });
        this.budgetsSubject.next(updated);
      }
    }

    if (accountChanges.length > 0) {
      const current = this.accountsSubject.value;
      if (current) {
        const updated = current.map((account) => {
          const change = accountChanges.find(
            (c: any) => c.entityId === account.id,
          );
          return change && change.data ? change.data : account;
        });
        this.accountsSubject.next(updated);
      }
    }

    if (categoryChanges.length > 0) {
      const current = this.categoriesSubject.value;
      if (current) {
        const updated = current.map((category) => {
          const change = categoryChanges.find(
            (c: any) => c.entityId === category.id,
          );
          return change && change.data ? change.data : category;
        });
        this.categoriesSubject.next(updated);
      }
    }

    if (itemChanges.length > 0) {
      const current = this.itemsSubject.value;
      if (current) {
        const updated = current.map((item) => {
          const change = itemChanges.find((c: any) => c.entityId === item.id);
          return change && change.data ? change.data : item;
        });
        this.itemsSubject.next(updated);
      }
    }

    if (itemEventChanges.length > 0) {
      // Item events are keyed by itemId + position, so handle them specially
      const current = this.changesSubject.value;
      if (current) {
        let updated = [...current];

        for (const change of itemEventChanges) {
          if (change.data) {
            // Convert dates in the payload before storing
            const convertedChangeData = this.convertDatesToObjects<ItemEventChange>(change.data);
            
            // Upsert: update if exists, add if new
            const index = updated.findIndex(
              (c) =>
                c.itemId === convertedChangeData.itemId && c.pos === convertedChangeData.pos,
            );

            if (index >= 0) {
              updated[index] = convertedChangeData;
            } else {
              updated.push(convertedChangeData);
            }
          } else {
            // Deletion (data is empty/null)
            updated = updated.filter(
              (c) => !(c.itemId === change.itemId && c.pos === change.entityId),
            );
          }
        }

        this.changesSubject.next(updated);
      }
    }
  }

  private handleCompositeUpdate(event: any): void {
    console.log('[SSE] Composite event received:', {
      eventBudgetId: event.budgetId,
      selectedBudgetId: this.budgetId,
      operation: event.operation,
      correlationId: event.correlationId,
      affectedEntities: event.affectedEntities,
      timestamp: event.timestamp,
      lastEventTimestamp: new Date(this.lastEventTimestamp).toISOString(),
    });

    // CRITICAL: Ignore events for non-selected budgets
    // Note: Composite events for budget deletion don't have budgetId set (the budget is being deleted)
    // so we need to handle that case specially
    if (event.budgetId && event.budgetId !== this.budgetId) {
      console.log('[SSE] Ignoring composite event - different budget');
      return;
    }

    // Ignore events during refresh
    if (this.isRefreshing) {
      console.log('[SSE] Ignoring event - currently refreshing');
      return;
    }

    // Out-of-order detection
    if (event.timestamp) {
      const eventTime = new Date(event.timestamp).getTime();

      if (eventTime < this.lastEventTimestamp) {
        console.warn(
          '[SSE] OUT OF ORDER EVENT DETECTED - Force refreshing budget',
          {
            eventTime: new Date(eventTime).toISOString(),
            lastEventTime: new Date(this.lastEventTimestamp).toISOString(),
            timeDiff: this.lastEventTimestamp - eventTime,
          },
        );

        // Force full refresh - guarantees consistency
        this.refetchCurrentBudget();
        return;
      }

      // Update timestamp tracker
      this.lastEventTimestamp = Math.max(this.lastEventTimestamp, eventTime);
    }

    // Composite events are the authoritative source of truth from the database.
    // If the optimistic update was correct, the values will be the same and no
    // re-render will occur. If it was wrong, the SSE event corrects it.
    // Composite events also include multiple entities that may not have been
    // optimistically updated (e.g., history entries).

    // Composite events affect multiple entity types
    // affectedEntities: { budgets?: string[], items?: string[], accounts?: string[], history?: string[], ... }
    if (!event.affectedEntities) return;

    const {
      budgets: budgetIds,
      accounts: accountIds,
      categories: categoryIds,
      items: itemIds,
      history: historyIds,
      changeRecords: changeRecordKeys, // Format: "itemId|pos" - changes to remove
    } = event.affectedEntities;

    // Handle budget deletions
    if (budgetIds && budgetIds.length > 0 && event.operation === 'deleted') {
      const budgets = this.budgetsSubject.value;
      if (budgets) {
        const updatedBudgets = budgets.filter((b) => !budgetIds.includes(b.id));
        this.budgetsSubject.next(updatedBudgets);

        // Clear selected budget if it was deleted
        if (
          this.selectedBudgetSubject.value &&
          budgetIds.includes(this.selectedBudgetSubject.value.id)
        ) {
          this.selectedBudgetSubject.next(null);
        }
      }
    }

    // Handle account deletions
    if (accountIds && accountIds.length > 0 && event.operation === 'deleted') {
      const accounts = this.accountsSubject.value;
      if (accounts) {
        const updatedAccounts = accounts.filter(
          (a) => !accountIds.includes(a.id),
        );
        this.accountsSubject.next(updatedAccounts);

        // Clear selected account if it was deleted
        if (
          this.selectedAccountSubject.value &&
          accountIds.includes(this.selectedAccountSubject.value.id)
        ) {
          this.selectedAccountSubject.next(null);
        }
      }
    }

    // Handle category deletions
    if (
      categoryIds &&
      categoryIds.length > 0 &&
      event.operation === 'deleted'
    ) {
      const categories = this.categoriesSubject.value;
      if (categories) {
        const updatedCategories = categories.filter(
          (c) => !categoryIds.includes(c.id),
        );
        this.categoriesSubject.next(updatedCategories);

        // Clear selected category if it was deleted
        if (
          this.selectedCategorySubject.value &&
          categoryIds.includes(this.selectedCategorySubject.value.id)
        ) {
          this.selectedCategorySubject.next(null);
        }
      }
    }

    // Handle item deletions (explicit delete)
    const isItemRemoval = event.operation === 'deleted';

    if (itemIds && itemIds.length > 0 && isItemRemoval) {
      const items = this.itemsSubject.value;
      if (items) {
        const updatedItems = items.filter((i) => !itemIds.includes(i.id));
        this.itemsSubject.next(updatedItems);

        // Clear selected item if it was deleted
        if (
          this.selectedItemSubject.value &&
          itemIds.includes(this.selectedItemSubject.value.id)
        ) {
          this.selectedItemSubject.next(null);
        }
      }
    }

    // Handle updates/creations - use data from event if available, otherwise fetch
    // This handles operations like resolve/delete where multiple entities are updated
    if (
      event.operation === 'updated' ||
      event.operation === 'created' ||
      event.operation === 'historyUndone'
    ) {
      console.log(
        '[SSE] Composite event - affected entities:',
        JSON.stringify(
          {
            items: itemIds,
            accounts: accountIds,
            history: historyIds,
            categories: categoryIds,
            budgets: budgetIds,
            hasData: !!event.data,
          },
          null,
          2,
        ),
      );

      // If event includes data, update state directly (SCALABILITY: prevents N clients × M requests)
      if (event.data) {
        console.log(
          '[SSE] Event includes data, updating state directly without fetching',
        );

        // Update items from event data (for undo operations where items reappear)
        if (event.data.items && event.data.items.length > 0) {
          const items = this.itemsSubject.value || [];
          // Merge incoming items: update existing, add new
          const incomingItems = event.data.items as Item[];
          
          // Create a map of existing items for O(1) lookup
          const itemMap = new Map(items.map(i => [i.id, i]));
          
          // Update or add incoming items
          incomingItems.forEach(item => {
            itemMap.set(item.id, item);
          });
          
          // Convert back to array and sort
          const updated = Array.from(itemMap.values()).sort((a, b) => (a.sort || 0) - (b.sort || 0));
          
          this.itemsSubject.next(updated);
          console.log(
            '[SSE] Updated/Added',
            event.data.items.length,
            'items from event data',
          );
        }

        // Update accounts from event data
        if (event.data.accounts && event.data.accounts.length > 0) {
          const accounts = this.accountsSubject.value;
          if (accounts) {
            const updated = accounts.map((a) => {
              const eventAccount = event.data.accounts.find(
                (ea: any) => ea.id === a.id,
              );
              return eventAccount ? eventAccount : a;
            });
            this.accountsSubject.next(updated);
            console.log(
              '[SSE] Updated',
              event.data.accounts.length,
              'accounts from event data',
            );
          }
        }

        // Handle history items
        if (historyIds && historyIds.length > 0) {
          const historyDataIds = new Set(
            (event.data.history || []).map((h: { id: string }) => h.id)
          );
          // IDs in affectedEntities but not in data were removed
          const removedIds = historyIds.filter((id: string) => !historyDataIds.has(id));
          if (removedIds.length > 0) {
            console.log('[SSE] History items removed:', removedIds);
            this.historyItemsRemovedSubject.next(removedIds);
          }

          // If new history items were added, emit them for incremental update
          // (HistoryPage will filter based on current status/search filters)
          if (event.data.history && event.data.history.length > 0) {
            console.log('[SSE] History items added/updated:', event.data.history.length);
            this.historyItemsAddedSubject.next(event.data.history as HistoryItem[]);
          }
        }

        // Handle resolved changes - remove from local state (SCALABLE: no API call)
        // changeRecordKeys format: ["itemId|pos", "itemId|pos", ...]
        if (changeRecordKeys && changeRecordKeys.length > 0) {
          const changes = this.changesSubject.value;
          if (changes) {
            // Parse keys and create a Set for O(1) lookup
            const keysToRemove = new Set(changeRecordKeys);
            const updated = changes.filter(
              (c) => !keysToRemove.has(`${c.itemId}|${c.pos}`)
            );
            console.log(
              '[SSE] Removed',
              changes.length - updated.length,
              'resolved changes from local state',
            );
            this.changesSubject.next(updated);
          }
        }

        // Handle updated change records (tracking items with new transactions but not resolved)
        // These need to be UPDATED in local state, not removed
        if (event.data.updatedChangeRecords && event.data.updatedChangeRecords.length > 0) {
          const changes = this.changesSubject.value || [];
          const incomingChanges = event.data.updatedChangeRecords as ItemEventChange[];

          // Create a map of existing changes for O(1) lookup
          const changeMap = new Map(
            changes.map((c) => [`${c.itemId}|${c.pos}`, c])
          );

          // Update or add incoming changes
          incomingChanges.forEach((change) => {
            changeMap.set(`${change.itemId}|${change.pos}`, change);
          });

          // Convert back to array
          const updated = Array.from(changeMap.values());
          console.log(
            '[SSE] Updated',
            incomingChanges.length,
            'change records with new transactions',
          );
          this.changesSubject.next(updated);
        }
        // No loadChanges() call - data is already included in SSE event
      } else {
        // Fallback: event doesn't include data, fetch from API (legacy behavior)
        console.log(
          '[SSE] Event does NOT include data, falling back to API fetches',
        );
        const reloadPromises: Promise<void>[] = [];

        // Reload items if affected (e.g., res/del arrays updated)
        if (itemIds && itemIds.length > 0) {
          console.log('[SSE] Reloading items for composite event');
          reloadPromises.push(this.loadItems());
        }

        // Reload accounts if affected (e.g., balance updated)
        if (accountIds && accountIds.length > 0) {
          console.log(
            '[SSE] Reloading accounts for composite event, accountIds:',
            accountIds,
          );
          reloadPromises.push(this.loadAccounts());
        }

        // History is handled by SSE historyRefreshTrigger$ for AG-Grid refresh
        // No need to reload history here

        // Reload changes (always reload when composite event occurs, as changes may be affected)
        console.log('[SSE] Reloading changes for composite event');
        reloadPromises.push(this.loadChanges());

        // Execute all reloads in parallel
        if (reloadPromises.length > 0) {
          console.log(
            '[SSE] Executing',
            reloadPromises.length,
            'reload promises',
          );
          Promise.all(reloadPromises).catch((error) => {
            console.error(
              'Error reloading entities after composite update:',
              error,
            );
          });
        }
      }
    }
  }

  // ============= DATA MANAGEMENT =============

  /**
   * Clear all cached data (called on logout)
   */
  clearAllData(): void {
    this.budgetsSubject.next(null);
    this.selectedBudgetSubject.next(null);
    this.accountsSubject.next(null);
    this.selectedAccountSubject.next(null);
    this.categoriesSubject.next(null);
    this.selectedCategorySubject.next(null);
    this.itemsSubject.next(null);
    this.selectedItemSubject.next(null);
    this.changesSubject.next(null);
    this.selectedHistoryItemSubject.next(null);
  }

  // ============= BUDGET OPERATIONS =============

  async loadBudgets(): Promise<void> {
    try {
      const response = await this.request<{ budgets: Budget[] }>(
        'GET',
        '/api/budgets',
      );
      const sortedBudgets = response.budgets.sort(
        (a, b) => (a.sort ?? 0) - (b.sort ?? 0),
      );
      this.budgetsSubject.next(sortedBudgets);
    } catch (error) {
      console.error('Failed to load budgets:', error);
      this.budgetsSubject.next(null);
    }
  }

  async createBudget(budget: Budget): Promise<Budget> {
    // Validate before sending to backend (cost optimization - prevents invalid API calls)
    const validationResult = BudgetSchema.safeParse(budget);
    if (!validationResult.success) {
      console.error('[createBudget] Validation failed:', validationResult.error);
      throw new Error('Invalid budget data. Please check all fields and try again.');
    }

    const created = await this.request<Budget>('POST', '/api/budgets', budget);

    // Update local state
    const current = this.budgetsSubject.value ?? [];
    // Check if budget already exists (e.g. from SSE event)
    if (!current.find((b) => b.id === created.id)) {
      this.budgetsSubject.next([...current, created]);
    }

    return created;
  }

  async updateBudget(id: string, updates: Partial<Budget>): Promise<void> {
    const currentBudgets = this.budgetsSubject.value ?? [];
    const currentBudget = currentBudgets.find((b) => b.id === id);
    const currentSelectedBudget = this.selectedBudgetSubject.value;

    if (!currentBudget) {
      console.error('[updateBudget] Budget not found:', id);
      throw new Error('Budget not found');
    }

    await this.enhancedMutationService.executeMutation(
      'budget',
      `budget:${id}`,
      {
        operation: `update-budget:${id}`,

        validate: () => {
          // Validate the updates payload being sent to the API (not the merged optimistic result)
          const result = UpdateBudgetSchema.safeParse(updates);
          if (!result.success) {
            console.error(
              '[OPTIMISTIC:update-budget] Validation failed:',
              result.error,
            );
            return false;
          }
          return true;
        },

        optimisticUpdate: () => {
          console.log(`[OPTIMISTIC:update-budget] Updating budget ${id}`);
          const optimisticBudget = { ...currentBudget, ...updates };
          const updatedBudgets = currentBudgets.map((b) =>
            b.id === id ? optimisticBudget : b,
          );
          this.budgetsSubject.next(updatedBudgets);

          // Update selectedBudgetSubject if this is the selected budget
          if (currentSelectedBudget?.id === id) {
            this.selectedBudgetSubject.next(optimisticBudget);
          }

          return optimisticBudget;
        },

        apiCall: async () => {
          console.log(`[API:update-budget] Calling backend for budget ${id}`);
          await this.request('PUT', `/api/budgets/${id}`, updates);
          console.log(`[API:update-budget] Success`);
        },

        rollback: () => {
          console.log(`[ROLLBACK:update-budget] Rolling back budget ${id}`);
          this.budgetsSubject.next(currentBudgets);

          // Restore selectedBudgetSubject if needed
          if (currentSelectedBudget?.id === id) {
            this.selectedBudgetSubject.next(currentSelectedBudget);
          }
        },
      },
    );
  }

  /**
   * Update user's sort preference for a budget (optimistic update only)
   * The actual API call is made by ApiBudgetService.changeBudgetSort()
   */
  updateBudgetSort(id: string, newSort: number): void {
    const budgets = this.budgetsSubject.value;
    if (budgets) {
      const updated = budgets.map((b) =>
        b.id === id ? { ...b, sort: newSort } : b,
      );
      this.budgetsSubject.next(updated);
    }
  }

  async deleteBudget(id: string): Promise<void> {
    await this.request('DELETE', `/api/budgets/${id}`);

    // Optimistic update
    const budgets = this.budgetsSubject.value;
    if (budgets) {
      this.budgetsSubject.next(budgets.filter((b) => b.id !== id));
    }
  }

  selectBudget(budget: Budget | null): void {
    const oldBudgetId = this.budgetId;
    this.selectedBudgetSubject.next(budget);
    this.budgetId = budget?.id ?? null;

    console.log('[ApiService] Budget switched:', {
      from: oldBudgetId,
      to: this.budgetId,
    });

    // Reset timestamp tracking for new budget
    this.lastEventTimestamp = 0;
    this.isRefreshing = false;

    // ⚠️ CRITICAL: Clear all child collections when switching budgets to prevent stale data
    //
    // WHY THIS IS ESSENTIAL:
    // 1. Prevents showing Budget A data while Budget B is loading
    // 2. TabsContainer checks for non-null, non-empty arrays to enable tabs
    // 3. Setting to null signals "loading state" vs "no data"
    // 4. Without this, rapid budget switches could show mixed data
    //
    // SAFETY LAYERS (defense in depth):
    // - This immediate clearing (first line of defense)
    // - Budget ID validation in load methods (second line of defense - see loadAccounts line ~1340)
    // - SSE event budget filtering (third line of defense - see handleAccountUpdate line ~364)
    //
    // DO NOT REMOVE: This clearing is the PRIMARY protection against stale data.
    // The load methods do NOT clear data before fetching to prevent tab flicker.
    this.accountsSubject.next(null);
    this.selectedAccountSubject.next(null);
    this.categoriesSubject.next(null);
    this.selectedCategorySubject.next(null);
    this.itemsSubject.next(null);
    this.selectedItemSubject.next(null);
    this.changesSubject.next(null);
    this.selectedHistoryItemSubject.next(null);
  }

  // ============= ACCOUNT OPERATIONS =============

  async loadAccounts(): Promise<void> {
    const budgetId = this.budgetId; // Capture at start
    if (!budgetId) {
      this.accountsSubject.next([]);
      return;
    }

    console.log('[API] loadAccounts() called - fetching latest account data');

    // NOTE: We do NOT clear data here before fetching (unlike selectBudget).
    // Reason: Prevents tabs from flickering disabled during routine reloads.
    // Safety: selectBudget() already clears data when switching budgets (line ~1322).
    //         Budget ID validation below discards stale responses (line ~1354).

    try {
      const response = await this.request<{ accounts: Account[] }>(
        'GET',
        `/api/budgets/${budgetId}/accounts`,
      );

      // ✅ CRITICAL: Verify budget is still selected (SECOND LINE OF DEFENSE)
      // Discards response if budget switched during the async API call.
      // This prevents stale data even if selectBudget() clearing was somehow bypassed.
      if (this.budgetId !== budgetId) {
        console.log(
          '[API] Ignoring stale loadAccounts response - budget changed',
        );
        return;
      }

      console.log(
        '[API] Received accounts data:',
        response.accounts.length,
        'accounts',
      );
      const sortedAccounts = response.accounts.sort((a, b) => a.sort - b.sort);
      this.accountsSubject.next(sortedAccounts);
      console.log('[API] Accounts updated in subject');
    } catch (error) {
      // Only update error state if budget still selected
      if (this.budgetId === budgetId) {
        console.error('Failed to load accounts:', error);
        this.accountsSubject.next([]);
      }
    }
  }

  async createAccount(account: Account): Promise<Account> {
    if (!this.budgetId) throw new Error('No budget selected');

    // Validate before sending to backend (cost optimization - prevents invalid API calls)
    const validationResult = AccountSchema.safeParse(account);
    if (!validationResult.success) {
      console.error('[createAccount] Validation failed:', validationResult.error);
      throw new Error('Invalid account data. Please check all fields and try again.');
    }

    const created = await this.request<Account>(
      'POST',
      `/api/budgets/${this.budgetId}/accounts`,
      account,
    );

    // Update local state
    const current = this.accountsSubject.value ?? [];
    // Check if account already exists (e.g. from SSE event)
    if (!current.find((a) => a.id === created.id)) {
      this.accountsSubject.next([...current, created]);
    }

    return created;
  }

  async updateAccount(id: string, updates: Partial<Account>): Promise<void> {
    if (!this.budgetId) throw new Error('No budget selected');

    const currentAccounts = this.accountsSubject.value ?? [];
    const currentAccount = currentAccounts.find((a) => a.id === id);
    const currentSelectedAccount = this.selectedAccountSubject.value;

    if (!currentAccount) {
      console.error('[updateAccount] Account not found:', id);
      throw new Error('Account not found');
    }

    await this.enhancedMutationService.executeMutation(
      'account',
      `budget:${this.budgetId}:account:${id}`,
      {
        operation: `update-account:${id}`,

        validate: () => {
          // Validate the updates payload being sent to the API (not the merged optimistic result)
          const result = UpdateAccountSchema.safeParse(updates);
          if (!result.success) {
            console.error(
              '[OPTIMISTIC:update-account] Validation failed:',
              result.error,
            );
            return false;
          }
          return true;
        },

        optimisticUpdate: () => {
          console.log(`[OPTIMISTIC:update-account] Updating account ${id}`);
          const optimisticAccount = { ...currentAccount, ...updates };
          const updatedAccounts = currentAccounts.map((a) =>
            a.id === id ? optimisticAccount : a,
          );
          this.accountsSubject.next(updatedAccounts);

          // Update selectedAccountSubject if this is the selected account
          if (currentSelectedAccount?.id === id) {
            this.selectedAccountSubject.next(optimisticAccount);
          }

          return optimisticAccount;
        },

        apiCall: async () => {
          console.log(`[API:update-account] Calling backend for account ${id}`);
          await this.request(
            'PUT',
            `/api/budgets/${this.budgetId}/accounts/${id}`,
            updates,
          );
          console.log(`[API:update-account] Success`);
        },

        rollback: () => {
          console.log(`[ROLLBACK:update-account] Rolling back account ${id}`);
          this.accountsSubject.next(currentAccounts);

          // Restore selectedAccountSubject if needed
          if (currentSelectedAccount?.id === id) {
            this.selectedAccountSubject.next(currentSelectedAccount);
          }
        },
      },
    );
  }

  async deleteAccount(id: string, replacementAccountId?: string): Promise<void> {
    if (!this.budgetId) throw new Error('No budget selected');

    const url = replacementAccountId
      ? `/api/budgets/${this.budgetId}/accounts/${id}?replacementAccountId=${replacementAccountId}`
      : `/api/budgets/${this.budgetId}/accounts/${id}`;

    await this.request('DELETE', url);

    // Optimistic update
    const accounts = this.accountsSubject.value;
    if (accounts) {
      this.accountsSubject.next(accounts.filter((a) => a.id !== id));
    }
  }

  selectAccount(account: Account | null): void {
    this.selectedAccountSubject.next(account);
  }

  // ============= CATEGORY OPERATIONS =============

  async loadCategories(): Promise<void> {
    const budgetId = this.budgetId; // Capture at start
    if (!budgetId) {
      this.categoriesSubject.next([]);
      return;
    }

    // NOTE: We do NOT clear data here before fetching (unlike selectBudget).
    // Reason: Prevents tabs from flickering disabled during routine reloads.
    // Safety: selectBudget() already clears data when switching budgets (line ~1324).
    //         Budget ID validation below discards stale responses (line ~1497).

    try {
      const response = await this.request<{ categories: Category[] }>(
        'GET',
        `/api/budgets/${budgetId}/categories`,
      );

      // ✅ CRITICAL: Verify budget is still selected (SECOND LINE OF DEFENSE)
      // Discards response if budget switched during the async API call.
      // This prevents stale data even if selectBudget() clearing was somehow bypassed.
      if (this.budgetId !== budgetId) {
        console.log(
          '[API] Ignoring stale loadCategories response - budget changed',
        );
        return;
      }

      const sortedCategories = response.categories.sort(
        (a, b) => (a.sort ?? 0) - (b.sort ?? 0),
      );
      this.categoriesSubject.next(sortedCategories);
    } catch (error) {
      // Only update error state if budget still selected
      if (this.budgetId === budgetId) {
        console.error('Failed to load categories:', error);
        this.categoriesSubject.next([]);
      }
    }
  }

  async createCategory(category: Category): Promise<Category> {
    if (!this.budgetId) throw new Error('No budget selected');

    const tempId = `temp-${uuidv4()}`;
    const optimisticCategory = {
      ...category,
      id: tempId,
      // Ensure upd is always a string (not a Date object)
      upd: new Date().toISOString(),
    };
    const currentCategories = this.categoriesSubject.value ?? [];

    // Validate: No circular references when creating with a parent
    if (category.par) {
      const visited = new Set<string>();
      let currentId: string | null | undefined = category.par;
      while (currentId) {
        if (visited.has(currentId)) {
          throw new Error(
            'Cannot set parent: circular reference detected in existing hierarchy.',
          );
        }
        visited.add(currentId);
        const parent = currentCategories.find((c) => c.id === currentId);
        currentId = parent?.par;
      }
    }

    return this.enhancedMutationService.executeMutation(
      'category',
      `budget:${this.budgetId}:category:${tempId}`,
      {
        operation: `create-category:${category.nm}`,

        validate: (value: Category) => {
          const result = CategorySchema.safeParse(value);
          if (!result.success) {
            console.error(
              '[OPTIMISTIC:create-category] Validation failed:',
              result.error,
            );
            return false;
          }
          return true;
        },

        optimisticUpdate: () => {
          console.log(
            `[OPTIMISTIC:create-category] Adding category with temp ID: ${tempId}`,
          );

          // Add category to flat array with hierarchy rebuild
          const updated = [
            ...currentCategories,
            { ...optimisticCategory, children: [] as Category[] },
          ].map((c) => ({ ...c, children: [] as Category[] }));

          // Sort by sort field (same as loadCategories)
          updated.sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0));

          // Rebuild the hierarchy - same logic as backend
          for (const cat of updated) {
            if (cat.par) {
              const parent = updated.find((c) => c.id === cat.par);
              if (parent) {
                parent.children!.push(cat);
              }
            }
          }

          this.categoriesSubject.next(updated);
          return optimisticCategory;
        },

        apiCall: async () => {
          console.log(`[API:create-category] Calling backend...`);
          const created = await this.request<Category>(
            'POST',
            `/api/budgets/${this.budgetId}/categories`,
            category,
          );
          console.log(`[API:create-category] Response:`, created.id);

          // Handle temp→real ID transition (SSE may have already added real category)
          const currentCategories = this.categoriesSubject.value!;
          const realCategoryExists = currentCategories.some((c) => c.id === created.id);

          if (realCategoryExists) {
            console.log(`[API:create-category] Real category already exists from SSE, removing temp: ${tempId}`);
            // SSE already added real category - just remove temp
            const updated = currentCategories
              .filter((c) => c.id !== tempId)
              .map((c) => ({ ...c, children: [] as Category[] }));

            // Rebuild hierarchy
            for (const cat of updated) {
              if (cat.par) {
                const parent = updated.find((c) => c.id === cat.par);
                if (parent) {
                  parent.children!.push(cat);
                }
              }
            }

            this.categoriesSubject.next(updated);
          } else {
            console.log(`[API:create-category] Real category not yet in array, replacing temp with real`);
            // SSE hasn't arrived yet - replace temp with real
            const updated = currentCategories
              .map((c) => c.id === tempId ? { ...created, children: [] as Category[] } : { ...c, children: [] as Category[] });

            // Rebuild hierarchy
            for (const cat of updated) {
              if (cat.par) {
                const parent = updated.find((c) => c.id === cat.par);
                if (parent) {
                  parent.children!.push(cat);
                }
              }
            }

            this.categoriesSubject.next(updated);
          }

          return created;
        },

        rollback: () => {
          console.log(
            `[ROLLBACK:create-category] Removing temp category: ${tempId}`,
          );
          this.categoriesSubject.next(currentCategories);
        },
      },
    );
  }

  async updateCategory(id: string, updates: Partial<Category>): Promise<void> {
    if (!this.budgetId) throw new Error('No budget selected');

    const currentCategories = this.categoriesSubject.value ?? [];
    const currentCategory = currentCategories.find((c) => c.id === id);
    const currentSelectedCategory = this.selectedCategorySubject.value;

    if (!currentCategory) {
      console.error('[updateCategory] Category not found:', id);
      throw new Error('Category not found');
    }

    // Validate: Category with children cannot have a parent set
    if (updates.par !== undefined && updates.par !== null) {
      const hasChildren = currentCategories.some((c) => c.par === id);
      if (hasChildren) {
        throw new Error(
          'Cannot set parent on a category that has subcategories. Please move or delete subcategories first.',
        );
      }

      // Validate: No circular references
      const visited = new Set<string>();
      let currentId: string | null | undefined = updates.par;
      while (currentId) {
        if (currentId === id) {
          throw new Error(
            'Cannot set parent: this would create a circular reference.',
          );
        }
        if (visited.has(currentId)) {
          throw new Error(
            'Cannot set parent: circular reference detected in existing hierarchy.',
          );
        }
        visited.add(currentId);
        const parent = currentCategories.find((c) => c.id === currentId);
        currentId = parent?.par;
      }
    }

    await this.enhancedMutationService.executeMutation(
      'category',
      `budget:${this.budgetId}:category:${id}`,
      {
        operation: `update-category:${id}`,

        validate: () => {
          // Validate the updates payload being sent to the API (not the merged optimistic result)
          const result = UpdateCategorySchema.safeParse(updates);
          if (!result.success) {
            console.error(
              '[OPTIMISTIC:update-category] Validation failed:',
              result.error,
            );
            return false;
          }
          return true;
        },

        optimisticUpdate: () => {
          console.log(`[OPTIMISTIC:update-category] Updating category ${id}`);
          const optimisticCategory = {
            ...currentCategory,
            ...updates,
            // Ensure upd is always a string (not a Date object)
            upd: new Date().toISOString(),
          };

          // Update the category in the flat array with hierarchy rebuild
          const updated = currentCategories.map((c) =>
            c.id === id
              ? { ...optimisticCategory, children: [] as Category[] }
              : { ...c, children: [] as Category[] },
          );

          // Sort by sort field (same as loadCategories)
          updated.sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0));

          // Rebuild the hierarchy - same logic as backend
          for (const category of updated) {
            if (category.par) {
              const parent = updated.find((c) => c.id === category.par);
              if (parent) {
                parent.children!.push(category);
              }
            }
          }

          this.categoriesSubject.next(updated);

          // Update selectedCategorySubject if this is the selected category
          if (currentSelectedCategory?.id === id) {
            const updatedCategory = updated.find((c) => c.id === id);
            this.selectedCategorySubject.next(updatedCategory || null);
          }

          return optimisticCategory;
        },

        apiCall: async () => {
          console.log(
            `[API:update-category] Calling backend for category ${id}`,
          );
          await this.request(
            'PUT',
            `/api/budgets/${this.budgetId}/categories/${id}`,
            updates,
          );
          console.log(`[API:update-category] Success`);
        },

        rollback: () => {
          console.log(`[ROLLBACK:update-category] Rolling back category ${id}`);
          this.categoriesSubject.next(currentCategories);

          // Restore selectedCategorySubject if needed
          if (currentSelectedCategory?.id === id) {
            this.selectedCategorySubject.next(currentSelectedCategory);
          }
        },
      },
    );
  }

  async deleteCategory(id: string, replacementCategoryId?: string): Promise<void> {
    if (!this.budgetId) throw new Error('No budget selected');

    const url = replacementCategoryId
      ? `/api/budgets/${this.budgetId}/categories/${id}?replacementCategoryId=${replacementCategoryId}`
      : `/api/budgets/${this.budgetId}/categories/${id}`;

    await this.request('DELETE', url);

    // Optimistic update - only remove the category itself (SSE handles items)
    const categories = this.categoriesSubject.value;
    if (categories) {
      const updated = categories
        .filter((c) => c.id !== id)
        .map((c) => ({ ...c, children: [] as Category[] }));

      // Rebuild the hierarchy
      for (const cat of updated) {
        if (cat.par) {
          const parent = updated.find((c) => c.id === cat.par);
          if (parent) {
            parent.children!.push(cat);
          }
        }
      }

      this.categoriesSubject.next(updated);
    }

    // Clear selectedCategorySubject if this is the selected category
    const currentSelectedCategory = this.selectedCategorySubject.value;
    if (currentSelectedCategory?.id === id) {
      this.selectedCategorySubject.next(null);
    }
  }


  selectCategory(category: Category | null): void {
    this.selectedCategorySubject.next(category);
  }

  // ============= ITEM OPERATIONS =============

  async loadItems(): Promise<void> {
    const budgetId = this.budgetId; // Capture at start
    if (!budgetId) {
      this.itemsSubject.next([]);
      return;
    }

    // NOTE: We do NOT clear data here before fetching (unlike selectBudget).
    // Reason: Prevents tabs from flickering disabled during routine reloads.
    // Safety: selectBudget() already clears data when switching budgets (line ~1327).
    //         Budget ID validation below discards stale responses (line ~1808).

    try {
      const response = await this.request<{ items: Item[] }>(
        'GET',
        `/api/budgets/${budgetId}/items`,
      );

      console.log('*** ApiService.loadItems: Response received, item count:', response.items.length);

      // Log first few items with xfr field
      const itemsWithXfr = response.items.filter(i => i.xfr);
      if (itemsWithXfr.length > 0) {
        console.log('*** ApiService.loadItems: Items with xfr field:', itemsWithXfr.map(i => ({
          id: i.id,
          nm: i.nm,
          xfr: i.xfr,
          act: i.act,
        })));
      }

      // ✅ CRITICAL: Verify budget is still selected (SECOND LINE OF DEFENSE)
      // Discards response if budget switched during the async API call.
      // This prevents stale data even if selectBudget() clearing was somehow bypassed.
      if (this.budgetId !== budgetId) {
        console.log('[API] Ignoring stale loadItems response - budget changed');
        return;
      }

      console.log('*** ApiService.loadItems: Setting items in subject');
      this.itemsSubject.next(response.items);
    } catch (error) {
      // Only update error state if budget still selected
      if (this.budgetId === budgetId) {
        console.error('Failed to load items:', error);
        this.itemsSubject.next([]);
      }
    }
  }

  async createItem(item: Item): Promise<Item> {
    if (!this.budgetId) throw new Error('No budget selected');

    const tempId = `temp-${uuidv4()}`;
    const optimisticItem = { ...item, id: tempId };
    const currentItems = this.itemsSubject.value ?? [];

    return this.enhancedMutationService.executeMutation(
      'item',
      `budget:${this.budgetId}:item:${tempId}`,
      {
        operation: `create-item:${item.nm}`,

        validate: (value: Item) => {
          // For create operations, use a schema that allows schedules without IDs
          // since the backend assigns IDs when saving
          const createItemValidationSchema = ItemSchema.omit({ sch: true })
            .extend({
              sch: z.array(ScheduleBaseSchema),
            })
            .partial({ id: true, bgt: true, upd: true });

          const result = createItemValidationSchema.safeParse(value);
          if (!result.success) {
            console.error(
              '[OPTIMISTIC:create-item] Validation failed:',
              result.error,
            );
            return false;
          }
          return true;
        },

        optimisticUpdate: () => {
          console.log(
            `[OPTIMISTIC:create-item] Adding item with temp ID: ${tempId}`,
          );
          this.itemsSubject.next([...currentItems, optimisticItem]);
          return optimisticItem;
        },

        apiCall: async () => {
          console.log(`[API:create-item] Calling backend...`);
          console.log('*** ApiService.createItem: Request payload:', {
            nm: item.nm,
            xfr: item.xfr,
            act: item.act,
          });
          const created = await this.request<Item>(
            'POST',
            `/api/budgets/${this.budgetId}/items`,
            item,
          );
          console.log(`[API:create-item] Response:`, created.id);
          console.log('*** ApiService.createItem: Response item:', {
            id: created.id,
            nm: created.nm,
            xfr: created.xfr,
            act: created.act,
          });

          // Remove temp ID (real item already added by SSE)
          // SSE events typically arrive before the API response completes,
          // so the real item is already in the array. We just need to remove the temp.
          const currentItems = this.itemsSubject.value!;
          const realItemExists = currentItems.some((i) => i.id === created.id);

          if (realItemExists) {
            console.log(`[API:create-item] Real item already exists from SSE, removing temp: ${tempId}`);
            const updated = currentItems.filter((i) => i.id !== tempId);
            this.itemsSubject.next(updated);
          } else {
            console.log(`[API:create-item] Real item not yet in array, replacing temp with real`);
            const updated = currentItems.map((i) =>
              i.id === tempId ? created : i,
            );
            this.itemsSubject.next(updated);
          }

          return created;
        },

        rollback: () => {
          console.log(`[ROLLBACK:create-item] Removing temp item: ${tempId}`);
          this.itemsSubject.next(currentItems);
        },
      },
    );
  }

  async updateItem(id: string, updates: Partial<Item>): Promise<void> {
    if (!this.budgetId) throw new Error('No budget selected');

    const currentItems = this.itemsSubject.value ?? [];
    const currentItem = currentItems.find((i) => i.id === id);
    const currentSelectedItem = this.selectedItemSubject.value;

    if (!currentItem) {
      console.error('[updateItem] Item not found:', id);
      throw new Error('Item not found');
    }

    await this.enhancedMutationService.executeMutation(
      'item',
      `budget:${this.budgetId}:item:${id}`,
      {
        operation: `update-item:${id}`,

        validate: () => {
          // Validate the updates payload being sent to the API (not the merged optimistic result)
          // Use UpdateItemSchema which is partial and allows schedules without IDs
          const result = UpdateItemSchema.safeParse(updates);
          if (!result.success) {
            console.error(
              '[OPTIMISTIC:update-item] Validation failed:',
              result.error,
            );
            return false;
          }
          return true;
        },

        optimisticUpdate: () => {
          console.log(`[OPTIMISTIC:update-item] Updating item ${id}`);
          const optimisticItem = { ...currentItem, ...updates };
          const updatedItems = currentItems.map((i) =>
            i.id === id ? optimisticItem : i,
          );
          this.itemsSubject.next(updatedItems);

          // Update selectedItemSubject if this is the selected item
          if (currentSelectedItem?.id === id) {
            this.selectedItemSubject.next(optimisticItem);
          }

          return optimisticItem;
        },

        apiCall: async () => {
          console.log(`[API:update-item] Calling backend for item ${id}`);
          await this.request(
            'PUT',
            `/api/budgets/${this.budgetId}/items/${id}`,
            updates,
          );
          console.log(`[API:update-item] Success`);
        },

        rollback: () => {
          console.log(`[ROLLBACK:update-item] Rolling back item ${id}`);
          this.itemsSubject.next(currentItems);

          // Restore selectedItemSubject if needed
          if (currentSelectedItem?.id === id) {
            this.selectedItemSubject.next(currentSelectedItem);
          }
        },
      },
    );
  }

  async deleteItem(id: string): Promise<void> {
    if (!this.budgetId) throw new Error('No budget selected');

    const currentItems = this.itemsSubject.value ?? [];
    const currentSelectedItem = this.selectedItemSubject.value;

    await this.enhancedMutationService.executeMutation(
      'item',
      `budget:${this.budgetId}:item:${id}`,
      {
        operation: `delete-item:${id}`,

        optimisticUpdate: () => {
          console.log(`[OPTIMISTIC:delete-item] Removing item ${id}`);
          const updatedItems = currentItems.filter((i) => i.id !== id);
          this.itemsSubject.next(updatedItems);

          // Clear selectedItemSubject if this is the selected item
          if (currentSelectedItem?.id === id) {
            this.selectedItemSubject.next(null);
          }

          return undefined;
        },

        apiCall: async () => {
          console.log(`[API:delete-item] Calling backend for item ${id}`);
          await this.request(
            'DELETE',
            `/api/budgets/${this.budgetId}/items/${id}`,
          );
          console.log(`[API:delete-item] Success`);
        },

        rollback: () => {
          console.log(`[ROLLBACK:delete-item] Restoring item ${id}`);
          this.itemsSubject.next(currentItems);

          // Restore selectedItemSubject if needed
          if (currentSelectedItem?.id === id) {
            this.selectedItemSubject.next(currentSelectedItem);
          }
        },
      },
    );
  }

  async markItemResolved(itemId: string, position: number): Promise<void> {
    if (!this.budgetId) throw new Error('No budget selected');

    const currentItems = this.itemsSubject.value ?? [];
    const currentItem = currentItems.find((i) => i.id === itemId);
    const currentSelectedItem = this.selectedItemSubject.value;

    if (!currentItem) {
      console.error('[markItemResolved] Item not found:', itemId);
      throw new Error('Item not found');
    }

    await this.enhancedMutationService.executeMutation(
      'item',
      `budget:${this.budgetId}:item:${itemId}`,
      {
        operation: `mark-item-resolved:${itemId}:${position}`,

        optimisticUpdate: () => {
          console.log(
            `[OPTIMISTIC:mark-item-resolved] Marking item ${itemId} position ${position} as resolved`,
          );

          const updated = currentItems.map((i) => {
            if (i.id === itemId) {
              const res = i.res || [];
              if (!res.includes(position)) {
                return { ...i, res: [...res, position] };
              }
            }
            return i;
          });

          this.itemsSubject.next(updated);

          // Update selectedItemSubject if this is the selected item
          if (currentSelectedItem?.id === itemId) {
            const updatedItem = updated.find((i) => i.id === itemId);
            this.selectedItemSubject.next(updatedItem || null);
          }

          return undefined;
        },

        apiCall: async () => {
          console.log(
            `[API:mark-item-resolved] Calling backend for item ${itemId} position ${position}`,
          );
          await this.request(
            'POST',
            `/api/budgets/${this.budgetId}/items/${itemId}/resolve`,
            { position },
          );
          console.log(`[API:mark-item-resolved] Success`);
        },

        rollback: () => {
          console.log(
            `[ROLLBACK:mark-item-resolved] Rolling back item ${itemId} position ${position}`,
          );
          this.itemsSubject.next(currentItems);

          // Restore selectedItemSubject if needed
          if (currentSelectedItem?.id === itemId) {
            this.selectedItemSubject.next(currentSelectedItem);
          }
        },
      },
    );
  }

  /**
   * Atomically resolve an item event in a single ACID transaction.
   * This endpoint handles all resolution operations on the backend:
   * 1. Marks position as resolved
   * 2. Updates account balance
   * 3. Creates history record
   * 4. Deletes change record
   * 5. Publishes SSE event with [item, history, account]
   */
  async resolveItemEventAtomic(
    itemEvent: ItemEvent,
    status: 'R' | 'D' = 'R',
  ): Promise<{ success: boolean; historyId: string }> {
    if (!this.budgetId) throw new Error('No budget selected');

    // Capture current state for rollback (multi-entity: item + account)
    const currentItems = this.itemsSubject.value ?? [];
    const currentAccounts = this.accountsSubject.value ?? [];
    const currentSelectedItem = this.selectedItemSubject.value;
    const currentSelectedAccount = this.selectedAccountSubject.value;

    // Pre-calculate account update details
    const accountId = itemEvent.change?.act || itemEvent.item.act;
    const categoryType = itemEvent.change?.cat
      ? this.categoriesSubject.value?.find(
          (c) => c.id === itemEvent.change?.cat,
        )?.typ
      : this.categoriesSubject.value?.find((c) => c.id === itemEvent.item.cat)
          ?.typ;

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
      `budget:${this.budgetId}:item:${itemEvent.item.id}`,
      {
        operation: `resolve-item-event-atomic:${itemEvent.item.id}:${itemEvent.pos}:${status}`,

        optimisticUpdate: () => {
          console.log(
            `[OPTIMISTIC:resolve-item-event-atomic] Updating item ${itemEvent.item.id} position ${itemEvent.pos} and account ${accountId}`,
          );

          // Update item: Add position to resolved array
          const updatedItems = currentItems.map((i) => {
            if (i.id === itemEvent.item.id) {
              const res = i.res || [];
              if (!res.includes(itemEvent.pos)) {
                return { ...i, res: [...res, itemEvent.pos] };
              }
            }
            return i;
          });
          this.itemsSubject.next(updatedItems);

          // Update selectedItemSubject if this is the selected item
          if (currentSelectedItem?.id === itemEvent.item.id) {
            const updatedItem = updatedItems.find(
              (i) => i.id === itemEvent.item.id,
            );
            this.selectedItemSubject.next(updatedItem || null);
          }

          // Update account balance (only if status is 'R' - resolved)
          if (accountId && status === 'R') {
            // For tracked items with transactions, use transaction sum for balance adjustment
            // Otherwise, use the budgeted/effective amount
            let balanceAmount = itemEvent.change?.amt ?? itemEvent.amt ?? 0;
            if (itemEvent.change?.txs && itemEvent.change.txs.length > 0) {
              // Use Math.abs() on each transaction to handle legacy negative amounts
              const transactionSum = itemEvent.change.txs.reduce(
                (sum: number, tx: { amount: number }) => sum + Math.abs(tx.amount),
                0,
              );
              balanceAmount = transactionSum;
              console.log(
                '[OPTIMISTIC:resolve-item-event-atomic] Using transaction sum for balance:',
                {
                  budgetedAmount: itemEvent.change?.amt ?? itemEvent.amt ?? 0,
                  transactionSum,
                  transactionCount: itemEvent.change.txs.length,
                },
              );
            }
            const balanceChange = categoryType === 'I' ? balanceAmount : -balanceAmount;

            console.log(
              '[OPTIMISTIC:resolve-item-event-atomic] Updating account balance:',
              {
                accountId,
                amount: balanceAmount,
                categoryType,
                balanceChange,
              },
            );

            const updatedAccounts = currentAccounts.map((a) => {
              if (a.id === accountId) {
                return { ...a, bal: a.bal + balanceChange };
              }
              return a;
            });
            this.accountsSubject.next(updatedAccounts);

            // Update selectedAccountSubject if this is the selected account
            if (currentSelectedAccount?.id === accountId) {
              const updatedAccount = updatedAccounts.find(
                (a) => a.id === accountId,
              );
              this.selectedAccountSubject.next(updatedAccount || null);
            }
          }

          return undefined;
        },

        apiCall: async () => {
          console.log(
            `[API:resolve-item-event-atomic] Calling backend for item ${itemEvent.item.id} position ${itemEvent.pos}`,
          );
          const result = await this.request<{
            success: boolean;
            historyId: string;
          }>(
            'POST',
            `/api/budgets/${this.budgetId}/items/${itemEvent.item.id}/resolve-event`,
            { itemEvent, status },
          );
          console.log('[API:resolve-item-event-atomic] Success:', result);
          return result;
        },

        rollback: () => {
          console.log(
            `[ROLLBACK:resolve-item-event-atomic] Rolling back item ${itemEvent.item.id} and account ${accountId}`,
          );

          // Rollback item state
          this.itemsSubject.next(currentItems);
          if (currentSelectedItem?.id === itemEvent.item.id) {
            this.selectedItemSubject.next(currentSelectedItem);
          }

          // Rollback account state (only if we updated it)
          if (accountId && status === 'R') {
            this.accountsSubject.next(currentAccounts);
            if (currentSelectedAccount?.id === accountId) {
              this.selectedAccountSubject.next(currentSelectedAccount);
            }
          }
        },
      },
    );
  }

  async markItemDeleted(itemId: string, position: number): Promise<void> {
    if (!this.budgetId) throw new Error('No budget selected');

    const currentItems = this.itemsSubject.value ?? [];
    const currentItem = currentItems.find((i) => i.id === itemId);
    const currentSelectedItem = this.selectedItemSubject.value;

    if (!currentItem) {
      console.error('[markItemDeleted] Item not found:', itemId);
      throw new Error('Item not found');
    }

    await this.enhancedMutationService.executeMutation(
      'item',
      `budget:${this.budgetId}:item:${itemId}`,
      {
        operation: `mark-item-deleted:${itemId}:${position}`,

        optimisticUpdate: () => {
          console.log(
            `[OPTIMISTIC:mark-item-deleted] Marking item ${itemId} position ${position} as deleted`,
          );

          const updated = currentItems.map((i) => {
            if (i.id === itemId) {
              const del = i.del || [];
              if (!del.includes(position)) {
                return { ...i, del: [...del, position] };
              }
            }
            return i;
          });

          this.itemsSubject.next(updated);

          // Update selectedItemSubject if this is the selected item
          if (currentSelectedItem?.id === itemId) {
            const updatedItem = updated.find((i) => i.id === itemId);
            this.selectedItemSubject.next(updatedItem || null);
          }

          return undefined;
        },

        apiCall: async () => {
          console.log(
            `[API:mark-item-deleted] Calling backend for item ${itemId} position ${position}`,
          );
          await this.request(
            'POST',
            `/api/budgets/${this.budgetId}/items/${itemId}/delete-position`,
            { position },
          );
          console.log(`[API:mark-item-deleted] Success`);
        },

        rollback: () => {
          console.log(
            `[ROLLBACK:mark-item-deleted] Rolling back item ${itemId} position ${position}`,
          );
          this.itemsSubject.next(currentItems);

          // Restore selectedItemSubject if needed
          if (currentSelectedItem?.id === itemId) {
            this.selectedItemSubject.next(currentSelectedItem);
          }
        },
      },
    );
  }

  /**
   * Atomically delete an item event in a single ACID transaction.
   * This endpoint handles all deletion operations on the backend:
   * 1. Marks position as deleted
   * 2. Creates history record with status 'D'
   * 3. Deletes change record (if exists)
   * 4. Publishes SSE event with [item, history]
   * Note: Delete operations never affect account balance
   */
  async deleteItemEventAtomic(
    itemEvent: ItemEvent,
  ): Promise<{ success: boolean; historyId: string }> {
    if (!this.budgetId) throw new Error('No budget selected');

    const currentItems = this.itemsSubject.value ?? [];
    const currentSelectedItem = this.selectedItemSubject.value;

    console.log('[deleteItemEventAtomic] Starting atomic deletion:', {
      itemId: itemEvent.item.id,
      position: itemEvent.pos,
    });

    return await this.enhancedMutationService.executeMutation(
      'item',
      `budget:${this.budgetId}:item:${itemEvent.item.id}`,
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

          this.itemsSubject.next(updated);

          if (currentSelectedItem?.id === itemEvent.item.id) {
            const updatedItem = updated.find((i) => i.id === itemEvent.item.id);
            this.selectedItemSubject.next(updatedItem || null);
          }

          return undefined;
        },

        apiCall: async () => {
          console.log(
            `[API:delete-item-event-atomic] Calling backend for item ${itemEvent.item.id} position ${itemEvent.pos}`,
          );
          const result = await this.request<{
            success: boolean;
            historyId: string;
          }>(
            'POST',
            `/api/budgets/${this.budgetId}/items/${itemEvent.item.id}/delete-event`,
            { itemEvent },
          );
          console.log('[API:delete-item-event-atomic] Success:', result);
          return result;
        },

        rollback: () => {
          console.log(
            `[ROLLBACK:delete-item-event-atomic] Rolling back item ${itemEvent.item.id} position ${itemEvent.pos}`,
          );
          this.itemsSubject.next(currentItems);

          if (currentSelectedItem?.id === itemEvent.item.id) {
            this.selectedItemSubject.next(currentSelectedItem);
          }
        },
      },
    );
  }

  selectItem(item: Item | null): void {
    this.selectedItemSubject.next(item);
  }

  // ============= ITEM EVENT CHANGE OPERATIONS =============

  async loadChanges(): Promise<void> {
    const budgetId = this.budgetId; // Capture at start
    if (!budgetId) {
      this.changesSubject.next([]);
      return;
    }

    // NOTE: We do NOT clear data here before fetching (unlike selectBudget).
    // Reason: Prevents tabs from flickering disabled during routine reloads.
    // Safety: selectBudget() already clears data when switching budgets (line ~1329).
    //         Budget ID validation below discards stale responses (line ~2396).

    try {
      const response = await this.request<ItemEventChange[]>(
        'GET',
        `/api/budgets/${budgetId}/changes`,
      );

      // ✅ CRITICAL: Verify budget is still selected (SECOND LINE OF DEFENSE)
      // Discards response if budget switched during the async API call.
      // This prevents stale data even if selectBudget() clearing was somehow bypassed.
      if (this.budgetId !== budgetId) {
        console.log(
          '[API] Ignoring stale loadChanges response - budget changed',
        );
        return;
      }

      this.changesSubject.next(response);
    } catch (error) {
      // Only update error state if budget still selected
      if (this.budgetId === budgetId) {
        console.error('Failed to load changes:', error);
        this.changesSubject.next([]);
      }
    }
  }

  async getChangesByItemId(itemId: string): Promise<ItemEventChange[]> {
    if (!this.budgetId) return [];

    try {
      return await this.request<ItemEventChange[]>(
        'GET',
        `/api/budgets/${this.budgetId}/items/${itemId}/changes`,
      );
    } catch (error) {
      console.error('Failed to load changes by item:', error);
      return [];
    }
  }

  async getChangeByPosition(
    itemId: string,
    position: number,
  ): Promise<ItemEventChange | null> {
    if (!this.budgetId) return null;

    try {
      return await this.request<ItemEventChange>(
        'GET',
        `/api/budgets/${this.budgetId}/items/${itemId}/changes/${position}`,
      );
    } catch (error) {
      console.error('Failed to load change by position:', error);
      return null;
    }
  }

  async upsertChange(change: ItemEventChange): Promise<ItemEventChange> {
    if (!this.budgetId) throw new Error('No budget selected');

    const currentChanges = this.changesSubject.value || [];
    const existingIndex = currentChanges.findIndex(
      (c) => c.itemId === change.itemId && c.pos === change.pos,
    );
    const isUpdate = existingIndex >= 0;

    return await this.enhancedMutationService.executeMutation(
      'change',
      `budget:${this.budgetId}:item:${change.itemId}:change:${change.pos}`,
      {
        operation: isUpdate
          ? `update-change:${change.id}`
          : `create-change:${change.itemId}:${change.pos}`,

        optimisticUpdate: () => {
          console.log(
            `[OPTIMISTIC:${isUpdate ? 'update' : 'create'}-change] Updating change for item ${change.itemId} position ${change.pos}`,
          );
          const updated = [...currentChanges];
          if (isUpdate) {
            updated[existingIndex] = change;
          } else {
            updated.push(change);
          }
          this.changesSubject.next(updated);
          return change;
        },

        apiCall: async () => {
          console.log(
            `[API:${isUpdate ? 'update' : 'create'}-change] Calling backend...`,
          );

          // Sanitize payload: extract only fields that match UpsertChangeSchema
          // The API endpoint uses UpsertChangeSchema which doesn't include id, budgetId, or upd
          const payload: Record<string, unknown> = {
            itemId: change.itemId,
            pos: typeof change.pos === 'number' ? change.pos : Number(change.pos),
          };

          // Add optional fields only if they're defined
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

          // Thoroughly sanitize transactions to ensure strict schema compliance
          if (change.txs && Array.isArray(change.txs)) {
            payload.txs = change.txs.map((tx) => ({
              id: tx.id,
              amount: tx.amount,
              date: tx.date,
              description: tx.description || undefined, // Ensure null becomes undefined to be stripped by JSON.stringify
            }));
          }

          console.log(
            `[API:${isUpdate ? 'update' : 'create'}-change] Payload:`,
            JSON.stringify(payload),
          );

          const created = await this.request<ItemEventChange>(
            'POST',
            `/api/budgets/${this.budgetId}/changes`,
            payload,
          );
          console.log(
            `[API:${isUpdate ? 'update' : 'create'}-change] Success:`,
            created.id,
          );
          return created;
        },

        rollback: () => {
          console.log(
            `[ROLLBACK:${isUpdate ? 'update' : 'create'}-change] Rolling back change`,
          );
          this.changesSubject.next(currentChanges);
        },
      },
    );
  }

  async deleteChange(changeId: string): Promise<void> {
    if (!this.budgetId) throw new Error('No budget selected');

    const currentChanges = this.changesSubject.value || [];

    await this.enhancedMutationService.executeMutation(
      'change',
      `budget:${this.budgetId}:change:${changeId}`,
      {
        operation: `delete-change:${changeId}`,

        optimisticUpdate: () => {
          console.log(`[OPTIMISTIC:delete-change] Deleting change ${changeId}`);
          const updated = currentChanges.filter((c) => c.id !== changeId);
          this.changesSubject.next(updated);
          return undefined;
        },

        apiCall: async () => {
          console.log(
            `[API:delete-change] Calling backend for change ${changeId}`,
          );
          await this.request(
            'DELETE',
            `/api/budgets/${this.budgetId}/changes/${changeId}`,
          );
          console.log(`[API:delete-change] Success`);
        },

        rollback: () => {
          console.log(
            `[ROLLBACK:delete-change] Rolling back change ${changeId}`,
          );
          this.changesSubject.next(currentChanges);
        },
      },
    );
  }

  async deleteChangeByPosition(
    itemId: string,
    position: number,
  ): Promise<void> {
    if (!this.budgetId) throw new Error('No budget selected');

    const currentChanges = this.changesSubject.value || [];

    await this.enhancedMutationService.executeMutation(
      'change',
      `budget:${this.budgetId}:item:${itemId}:change:${position}`,
      {
        operation: `delete-change-by-position:${itemId}:${position}`,

        optimisticUpdate: () => {
          console.log(
            `[OPTIMISTIC:delete-change-by-position] Deleting change for item ${itemId} position ${position}`,
          );
          const updated = currentChanges.filter(
            (c) => !(c.itemId === itemId && c.pos === position),
          );
          this.changesSubject.next(updated);
          return undefined;
        },

        apiCall: async () => {
          console.log(
            `[API:delete-change-by-position] Calling backend for item ${itemId} position ${position}`,
          );
          await this.request(
            'DELETE',
            `/api/budgets/${this.budgetId}/items/${itemId}/changes/${position}`,
          );
          console.log(`[API:delete-change-by-position] Success`);
        },

        rollback: () => {
          console.log(
            `[ROLLBACK:delete-change-by-position] Rolling back item ${itemId} position ${position}`,
          );
          this.changesSubject.next(currentChanges);
        },
      },
    );
  }

  // ============= HISTORY OPERATIONS =============

  async getHistoryByItemId(itemId: string): Promise<HistoryItem[]> {
    if (!this.budgetId) return [];

    try {
      return await this.request<HistoryItem[]>(
        'GET',
        `/api/budgets/${this.budgetId}/history/item/${itemId}`,
      );
    } catch (error) {
      console.error('Failed to load history by item:', error);
      return [];
    }
  }

  async getHistory(options?: {
    status?: ItemEventStatus[];
    searchText?: string;
    limit?: number;
  }): Promise<HistoryItem[]> {
    if (!this.budgetId) return [];

    try {
      const params = new URLSearchParams();
      if (options?.status && options.status.length > 0) {
        options.status.forEach((s) => params.append('status', s));
      }
      if (options?.searchText) {
        params.append('searchText', options.searchText);
      }
      if (options?.limit) {
        params.append('limit', options.limit.toString());
      }

      const queryString = params.toString();
      return await this.request<HistoryItem[]>(
        'GET',
        `/api/budgets/${this.budgetId}/history${queryString ? `?${queryString}` : ''}`,
      );
    } catch (error) {
      console.error('Failed to load history:', error);
      return [];
    }
  }

  async getHistoryStatus(): Promise<{
    count: number;
    limit: number | null;
    isPremium: boolean;
    showWarning: boolean;
    warningDismissed: boolean;
  } | null> {
    if (!this.budgetId) return null;

    try {
      return await this.request<{
        count: number;
        limit: number | null;
        isPremium: boolean;
        showWarning: boolean;
        warningDismissed: boolean;
      }>(
        'GET',
        `/api/budgets/${this.budgetId}/history/status`,
      );
    } catch (error) {
      console.error('Failed to load history status:', error);
      return null;
    }
  }

  async getResolvedHistoryForDateRange(
    startDate: Date,
    endDate: Date,
  ): Promise<HistoryItem[]> {
    if (!this.budgetId) return [];

    try {
      const params = new URLSearchParams({
        startDate: startDate.toISOString(),
        endDate: endDate.toISOString(),
      });

      return await this.request<HistoryItem[]>(
        'GET',
        `/api/budgets/${this.budgetId}/history/chart?${params.toString()}`,
      );
    } catch (error) {
      console.error('Failed to load chart history:', error);
      return [];
    }
  }

  async createHistoryEntry(entry: CreateHistoryEntry): Promise<string> {
    if (!this.budgetId) throw new Error('No budget selected');

    const currentRefreshCount = this.historyRefreshTriggerSubject.value;

    return await this.enhancedMutationService.executeMutation(
      'history',
      `budget:${this.budgetId}:history:create`,
      {
        operation: `create-history-entry`,

        optimisticUpdate: () => {
          console.log(
            `[OPTIMISTIC:create-history-entry] Triggering AG-Grid refresh`,
          );
          // AG-Grid pattern: Increment refresh trigger instead of updating historySubject
          this.historyRefreshTriggerSubject.next(currentRefreshCount + 1);
          return undefined;
        },

        apiCall: async () => {
          console.log(`[API:create-history-entry] Calling backend`);
          const response = await this.request<{ id: string }>(
            'POST',
            `/api/budgets/${this.budgetId}/history`,
            entry,
          );
          console.log(`[API:create-history-entry] Success, ID: ${response.id}`);
          return response.id;
        },

        rollback: () => {
          console.log(
            `[ROLLBACK:create-history-entry] Rolling back AG-Grid refresh`,
          );
          this.historyRefreshTriggerSubject.next(currentRefreshCount);
        },
      },
    );
  }

  async deleteHistoryEntry(historyId: string): Promise<void> {
    if (!this.budgetId) throw new Error('No budget selected');

    const currentRefreshCount = this.historyRefreshTriggerSubject.value;

    await this.enhancedMutationService.executeMutation(
      'history',
      `budget:${this.budgetId}:history:${historyId}`,
      {
        operation: `delete-history-entry:${historyId}`,

        optimisticUpdate: () => {
          console.log(
            `[OPTIMISTIC:delete-history-entry] Triggering AG-Grid refresh`,
          );
          // AG-Grid pattern: Increment refresh trigger instead of updating historySubject
          this.historyRefreshTriggerSubject.next(currentRefreshCount + 1);
          return undefined;
        },

        apiCall: async () => {
          console.log(
            `[API:delete-history-entry] Calling backend for history ${historyId}`,
          );
          await this.request(
            'DELETE',
            `/api/budgets/${this.budgetId}/history/${historyId}`,
          );
          console.log(`[API:delete-history-entry] Success`);
        },

        rollback: () => {
          console.log(
            `[ROLLBACK:delete-history-entry] Rolling back AG-Grid refresh`,
          );
          this.historyRefreshTriggerSubject.next(currentRefreshCount);
        },
      },
    );
  }

  async undoHistoryEntry(
    historyId: string,
    reverseBalance: boolean = true,
  ): Promise<{
    success: boolean;
    itemId: string;
    position: number;
    changeRestored: boolean;
  }> {
    if (!this.budgetId) throw new Error('No budget selected');

    // Note: HistoryPage handles optimistic updates locally.
    // SSE event will notify other clients via historyItemsRemoved$.
    return await this.enhancedMutationService.executeMutation(
      'history',
      `budget:${this.budgetId}:history:${historyId}:undo`,
      {
        operation: `undo-history-entry:${historyId}`,

        // No-op: HistoryPage manages its own optimistic updates
        optimisticUpdate: () => undefined,

        apiCall: async () => {
          console.log(
            `[API:undo-history-entry] Calling backend for history ${historyId}`,
          );
          const result = await this.request<{
            success: boolean;
            itemId: string;
            position: number;
            changeRestored: boolean;
          }>(
            'POST',
            `/api/budgets/${this.budgetId}/history/${historyId}/undo`,
            {
              reverseBalance,
            },
          );

          console.log(
            `[API:undo-history-entry] Success, reloading items and changes`,
          );

          // Reload items and changes to reflect the undo
          await Promise.all([this.loadItems(), this.loadChanges()]);

          return result;
        },

        // No-op: HistoryPage handles rollback by reloading on error
        rollback: () => {},
      },
    );
  }

  selectHistoryItem(historyItem: HistoryItem | null): void {
    this.selectedHistoryItemSubject.next(historyItem);
  }

  /**
   * Bulk upsert multiple item event changes
   */
  async bulkUpsertChanges(changes: ItemEventChange[]): Promise<void> {
    if (!this.budgetId) throw new Error('No budget selected');
    if (changes.length === 0) return;

    // Optimistic update
    const currentChanges = this.changesSubject.value || [];
    const changeMap = new Map(
      currentChanges.map((c) => [`${c.itemId}_${c.pos}`, c]),
    );

    changes.forEach((change) => {
      changeMap.set(`${change.itemId}_${change.pos}`, change);
    });

    const updatedChanges = Array.from(changeMap.values());
    this.changesSubject.next(updatedChanges);

    // Send to API
    await this.request(
      'POST',
      `/api/budgets/${this.budgetId}/items/events/changes/bulk`,
      { changes },
    );
  }

  // ============= CLEANUP =============

  dispose(): void {
    this.unsubscribeSSE?.();
    this.budgetsSubject.complete();
    this.selectedBudgetSubject.complete();
    this.accountsSubject.complete();
    this.selectedAccountSubject.complete();
    this.categoriesSubject.complete();
    this.selectedCategorySubject.complete();
    this.itemsSubject.complete();
    this.selectedItemSubject.complete();
    this.changesSubject.complete();
    this.selectedHistoryItemSubject.complete();
    this.historyRefreshTriggerSubject.complete();
  }
}
