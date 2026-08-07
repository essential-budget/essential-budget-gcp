/**
 * ApiBudgetService - API-based implementation of BudgetService
 *
 * Uses the unified ApiService for all HTTP operations and SSE subscriptions.
 *
 * Key Features:
 * - Implements BudgetService interface exactly
 * - Delegates to ApiService singleton for HTTP calls
 * - No type conversion needed (API uses frontend types)
 */

import { BudgetService } from './BudgetService';
import { Budget } from '@my-eb-app/shared/types/budget-tracker';
import { ApiService } from '@/services/api/ApiService';
import { Observable, firstValueFrom } from 'rxjs';
import type {
  BudgetShareResponse,
  ShareBudgetRequest,
  UpdateSharePermissionRequest,
  PermissionLevel,
  PublicBudgetDetails,
} from '@my-eb-app/shared/schemas';
import type { BudgetPermission } from '@my-eb-app/shared';
import type { ApiCallOptions } from '@/core/hooks/useApiRequest';
import {
  ACCESS_TYPE,
  ShareBudgetRequestSchema,
  UpdateSharePermissionRequestSchema,
} from '@my-eb-app/shared/schemas';

export class ApiBudgetService implements BudgetService {
  private apiService: ApiService;

  constructor() {
    this.apiService = ApiService.getInstance();
  }

  // ============= OBSERVABLES =============

  get budgetCreationUsage$(): Observable<{
    used: number;
    limit: number;
  } | null> {
    return this.apiService.budgetCreationUsage$;
  }

  get budgets$(): Observable<Budget[] | null> {
    return this.apiService.budgets$;
  }

  get selectedBudget$(): Observable<Budget | null> {
    return this.apiService.selectedBudget$;
  }

  // ============= INITIALIZATION =============

  async initialize(): Promise<void> {
    await this.apiService.loadBudgets();
  }

  async loadBudgets(): Promise<void> {
    await this.apiService.loadBudgets();
  }

  async loadBudgetsOrThrow(): Promise<Budget[]> {
    return this.apiService.loadBudgetsOrThrow();
  }

  clearAllData(): void {
    this.apiService.clearAllData();
  }

  // ============= CRUD OPERATIONS =============

  /**
   * Extract updateable fields from a Budget object
   * Matches UpdateBudgetSchema - single source of truth
   * Note: sort is no longer updateable via this method - use changeBudgetSort instead
   */
  private extractUpdateableFields(budget: Budget): Partial<Budget> {
    const updates: Partial<Budget> = {};

    // Optimistic locking. This whitelist is the second place a version can be
    // dropped (BudgetEditModal is the first), and dropping it silently turns
    // budget.repository.update's conflict check off: it only runs when `ver`
    // arrives, so a missing version is a last-write-wins overwrite.
    if (budget.ver !== undefined) updates.ver = budget.ver;

    // Required fields
    if (budget.nm !== undefined) updates.nm = budget.nm;
    if (budget.cur !== undefined) updates.cur = budget.cur;

    // Optional fields - only include if present
    if (budget.ddt !== undefined) updates.ddt = budget.ddt;
    if (budget.ai !== undefined) updates.ai = budget.ai;
    if (budget.int !== undefined) updates.int = budget.int;
    if (budget.shrVis !== undefined) updates.shrVis = budget.shrVis;
    // Theme and Icon Set - nullable (null means "default")
    if (budget.thmId !== undefined) updates.thmId = budget.thmId;
    if (budget.icnSetId !== undefined) updates.icnSetId = budget.icnSetId;
    // Computed field - for local optimistic updates only (not sent to API)
    if (budget.shrCnt !== undefined) updates.shrCnt = budget.shrCnt;

    return updates;
  }

  async saveBudget(
    budget: Budget,
    batch?: any,
    select?: boolean,
    opts?: ApiCallOptions,
  ): Promise<Budget | undefined> {
    if (!budget.id) {
      // Create new budget (sort order automatically created by database trigger)
      const created = await this.apiService.createBudget(budget, opts);
      if (select) {
        this.apiService.selectBudget(created);
      }
      // Callers that create need the server-assigned id (e.g. the Welcome
      // modal's receipts-first fork navigates to the new budget's Receipts tab)
      return created;
    } else {
      // Update existing budget - extract only updateable fields
      const updates = this.extractUpdateableFields(budget);

      await this.apiService.updateBudget(budget.id, updates, opts);
      if (select) {
        const budgets = await firstValueFrom(this.budgets$);
        const updated = budgets?.find((b) => b.id === budget.id) || budget;
        this.apiService.selectBudget(updated);
      }
      return undefined;
    }
  }

  async changeBudgetSort(budgetId: string, newPosition: number): Promise<void> {
    // Get budgets in current sort order
    const allBudgets = await firstValueFrom(this.budgets$);
    if (!allBudgets) return;

    // Helper to determine budget group (personal, shared, public)
    const getBudgetGroup = (
      budget: Budget,
    ): 'personal' | 'shared' | 'public' => {
      if (budget.acc === ACCESS_TYPE.PUBLIC) return 'public';
      if (budget.acc === ACCESS_TYPE.SHARED) return 'shared';
      return 'personal';
    };

    // Filter budgets with valid sort values and sort them
    // Budgets without sort values are treated as having sort = 0
    // IMPORTANT: Convert sort to number (it may be a string from the API)
    const allSortedBudgets = [...allBudgets]
      .map((b) => ({
        ...b,
        sort:
          typeof b.sort === 'number' ? b.sort : parseFloat(String(b.sort)) || 0,
      }))
      .sort((a, b) => a.sort - b.sort);

    const draggedBudget = allSortedBudgets.find((b) => b.id === budgetId);
    if (!draggedBudget) return;

    // Filter to only budgets in the same group (personal, shared, or public)
    const draggedGroup = getBudgetGroup(draggedBudget);
    const sortedBudgets = allSortedBudgets.filter(
      (b) => getBudgetGroup(b) === draggedGroup,
    );

    const oldPosition = sortedBudgets.findIndex((b) => b.id === budgetId);
    if (oldPosition === newPosition) return;

    // Remove budget from current position to get the correct neighbors
    sortedBudgets.splice(oldPosition, 1);

    // Calculate new sort value based on neighbors at new position within the group
    let newSort: number;

    if (newPosition === 0) {
      // Moving to first position in group
      const firstSort = sortedBudgets[0]?.sort ?? 1;
      newSort = firstSort / 2;
    } else if (newPosition >= sortedBudgets.length) {
      // Moving to last position in group
      const lastSort = sortedBudgets[sortedBudgets.length - 1]?.sort ?? 0;
      newSort = lastSort + 1;
    } else {
      // Moving between two items in group
      const prevBudget = sortedBudgets[newPosition - 1];
      const nextBudget = sortedBudgets[newPosition];
      const prevSort = prevBudget?.sort ?? 0;
      const nextSort = nextBudget?.sort ?? 1;
      newSort = (prevSort + nextSort) / 2;
    }

    // Update user's sort preference using new endpoint
    // This only requires view access, not edit permission
    await this.apiService.request('PATCH', `/api/budgets/${budgetId}/my-sort`, {
      sort: newSort,
    });

    // Manually update sort order in local state for immediate UI feedback
    // SSE will eventually sync this, but we update immediately for responsiveness
    this.apiService.updateBudgetSort(budgetId, newSort);
  }

  async selectBudget(budgetId: string): Promise<void> {
    // If empty string passed, clear selection
    if (!budgetId || budgetId.trim() === '') {
      this.apiService.selectBudget(null);
      return;
    }

    // First try to find in loaded budgets
    let budgets = await firstValueFrom(this.budgets$);

    // If budgets haven't loaded yet (null or empty), load them first
    if (!budgets || budgets.length === 0) {
      await this.loadBudgets();
      budgets = await firstValueFrom(this.budgets$);
    }

    let budget = budgets?.find((b) => b.id === budgetId) || null;

    // If budget not in list (e.g., deep link), fetch it from API
    if (!budget) {
      budget = await this.getById(budgetId);
      if (!budget) {
        throw new Error(
          `Budget ${budgetId} not found. You may not have access to this budget.`,
        );
      }
    }

    this.apiService.selectBudget(budget);
  }

  async hardDelete(budgetId: string, opts?: ApiCallOptions): Promise<void> {
    await this.apiService.deleteBudget(budgetId, opts);
  }

  // Legacy method name for backward compatibility
  async softDelete(
    budgetId: string,
    _retentionDays?: number,
    opts?: ApiCallOptions,
  ): Promise<void> {
    await this.hardDelete(budgetId, opts);
  }

  getSelectedBudget(): Budget | null {
    let currentBudget: Budget | null = null;
    this.apiService.selectedBudget$
      .subscribe((b) => (currentBudget = b))
      .unsubscribe();
    return currentBudget;
  }

  async reorder(budgetId: string, newPosition: number): Promise<void> {
    await this.changeBudgetSort(budgetId, newPosition);
  }

  // ============= REPOSITORY INTERFACE METHODS =============

  generateId(): string {
    const timestamp = Date.now().toString(36);
    const randomStr = Math.random().toString(36).substring(2, 9);
    return `${timestamp}_${randomStr}`;
  }

  async getAll(): Promise<Budget[]> {
    await this.loadBudgets();
    const budgets = await firstValueFrom(this.budgets$);
    return budgets || [];
  }

  async getById(id: string): Promise<Budget | null> {
    try {
      // Fetch directly from API endpoint
      const budget = await this.apiService.request<Budget>(
        'GET',
        `/api/budgets/${id}`,
      );
      return budget;
    } catch (error) {
      console.error(`Failed to fetch budget ${id}:`, error);
      return null;
    }
  }

  async create(item: Budget): Promise<void> {
    await this.apiService.createBudget(item);
  }

  async update(item: Partial<Budget> & { id: string }): Promise<void> {
    await this.apiService.updateBudget(item.id, item);
  }

  async delete(id: string): Promise<void> {
    await this.apiService.deleteBudget(id);
  }

  // ============= BUDGET SHARING =============

  /**
   * Share a budget with another user
   * @param budgetId Budget ID to share
   * @param email Email of user to share with
   * @param permission Permission level (view, edit, owner)
   */
  async shareBudget(
    budgetId: string,
    email: string,
    permission: PermissionLevel = 'view',
  ): Promise<BudgetShareResponse> {
    const request: ShareBudgetRequest = { email, permission };

    // Validate with Zod before sending
    const validation = ShareBudgetRequestSchema.safeParse(request);
    if (!validation.success) {
      throw new Error(`Invalid share data: ${validation.error.message}`);
    }

    const response = await this.apiService.request<{
      success: boolean;
      share: BudgetShareResponse;
    }>('POST', `/api/budgets/${budgetId}/share`, validation.data);
    return response.share;
  }

  /**
   * Get all shares for a budget
   * @param budgetId Budget ID
   */
  async getBudgetShares(budgetId: string): Promise<BudgetShareResponse[]> {
    return this.apiService.request<BudgetShareResponse[]>(
      'GET',
      `/api/budgets/${budgetId}/shares`,
    );
  }

  /**
   * Update share permission for a user
   * @param budgetId Budget ID
   * @param userFirebaseUid Firebase UID of the shared user
   * @param permission New permission level
   */
  async updateSharePermission(
    budgetId: string,
    userFirebaseUid: string,
    permission: PermissionLevel,
  ): Promise<BudgetShareResponse> {
    const request: UpdateSharePermissionRequest = { permission };

    // Validate with Zod before sending
    const validation = UpdateSharePermissionRequestSchema.safeParse(request);
    if (!validation.success) {
      throw new Error(`Invalid permission data: ${validation.error.message}`);
    }

    const response = await this.apiService.request<{
      success: boolean;
      share: BudgetShareResponse;
    }>(
      'PATCH',
      `/api/budgets/${budgetId}/share/${userFirebaseUid}`,
      validation.data,
    );
    return response.share;
  }

  /**
   * Revoke budget share for a user
   * @param budgetId Budget ID
   * @param userIdentifier Firebase UID or email of the shared user (email for pending shares)
   */
  async revokeShare(budgetId: string, userIdentifier: string): Promise<void> {
    await this.apiService.request<{ success: boolean; message: string }>(
      'DELETE',
      `/api/budgets/${budgetId}/share/${userIdentifier}`,
    );
  }

  /**
   * Get the current user's permission level for a budget
   * @param budgetId Budget ID
   * @returns Permission level ('view', 'edit', or 'owner')
   */
  async getBudgetPermission(budgetId: string): Promise<BudgetPermission> {
    const response = await this.apiService.request<{
      permission: BudgetPermission;
    }>('GET', `/api/budgets/${budgetId}/permission`);
    return response.permission;
  }

  /**
   * Make a budget public (preserves all direct shares)
   * @param budgetId Budget ID
   */
  async makeBudgetPublic(budgetId: string): Promise<void> {
    await this.apiService.request<{
      success: boolean;
      message: string;
    }>('POST', `/api/budgets/${budgetId}/make-public`);
  }

  /**
   * Make a budget private (remove public status)
   * @param budgetId Budget ID
   */
  async makeBudgetPrivate(budgetId: string): Promise<void> {
    await this.apiService.request<{ success: boolean; message: string }>(
      'POST',
      `/api/budgets/${budgetId}/make-private`,
    );
  }

  /**
   * Make a budget shared (enable direct user sharing)
   * @param budgetId Budget ID
   */
  async makeBudgetShared(budgetId: string): Promise<void> {
    await this.apiService.request<{ success: boolean; message: string }>(
      'POST',
      `/api/budgets/${budgetId}/make-shared`,
    );
  }

  /**
   * Get public budget details (no authentication required)
   * @param budgetId Budget ID
   * @returns Public budget details (with owner info) or null if not found or not public
   */
  async getPublicBudget(budgetId: string): Promise<PublicBudgetDetails | null> {
    try {
      return await this.apiService.request<PublicBudgetDetails>(
        'GET',
        `/api/budgets/${budgetId}/public`,
      );
    } catch (error) {
      console.error('Error fetching public budget:', error);
      return null;
    }
  }

  /**
   * Add a public budget to user's list
   * @param budgetId Budget ID
   */
  async addPublicBudget(budgetId: string): Promise<void> {
    await this.apiService.request<{
      success: boolean;
      message: string;
      id: string;
    }>('POST', `/api/budgets/${budgetId}/add-public`);
  }

  /**
   * Remove a public budget from user's list
   * @param budgetId Budget ID
   * @param opts API call options (for correlation ID tracking)
   */
  async removePublicBudget(
    budgetId: string,
    opts?: ApiCallOptions,
  ): Promise<void> {
    await this.apiService.request<{ success: boolean; message: string }>(
      'DELETE',
      `/api/budgets/${budgetId}/remove-public`,
      undefined,
      opts,
    );
  }

  /**
   * Check if user has added a public budget to their list
   * @param budgetId Budget ID
   * @returns True if user has added this budget, false otherwise
   */
  async hasAddedPublicBudget(budgetId: string): Promise<boolean> {
    const response = await this.apiService.request<{ hasAdded: boolean }>(
      'GET',
      `/api/budgets/${budgetId}/has-added`,
    );
    return response.hasAdded;
  }

  // ============= OWNERSHIP RULES =============

  /**
   * Get the count of accepted owners for a budget
   * Used for ownership rule validation (last owner warnings)
   * @param budgetId Budget ID
   * @returns Count of accepted owners
   */
  async getOwnerCount(budgetId: string): Promise<number> {
    const response = await this.apiService.request<{
      budgetId: string;
      ownerCount: number;
    }>('GET', `/api/budgets/${budgetId}/owner-count`);
    return response.ownerCount;
  }

  /**
   * Leave a shared budget (for editors/viewers only)
   * Removes the current user's access to the budget and notifies owners
   * @param budgetId Budget ID to leave
   * @param opts API call options (for correlation ID tracking)
   */
  async leaveBudget(budgetId: string, opts?: ApiCallOptions): Promise<void> {
    await this.apiService.request<{ success: boolean; message: string }>(
      'POST',
      `/api/budgets/${budgetId}/leave`,
      undefined,
      opts,
    );
  }

  // ============= CLEANUP =============

  dispose(): void {
    // ApiService is a singleton, don't dispose it here
  }
}
