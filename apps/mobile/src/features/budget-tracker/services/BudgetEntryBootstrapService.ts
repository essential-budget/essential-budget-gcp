import { ApiClient } from '@/services/api/ApiClient';
import type {
  Account,
  Budget,
  Category,
  Flow,
  FlowEventChange,
} from '@my-eb-app/shared/types/budget-tracker';
import type { BudgetPermission } from '@my-eb-app/shared';

export type BudgetBootstrapInclude =
  | 'permission'
  | 'accounts'
  | 'categories'
  | 'flows'
  | 'changes';

export interface BudgetEntryBootstrapData {
  budget: Budget;
  permission?: BudgetPermission;
  accounts?: Account[];
  categories?: Category[];
  flows?: Flow[];
  changes?: FlowEventChange[];
}

interface BudgetEntryBootstrapOptions {
  budgetId: string;
  entryPath?: string;
  include?: BudgetBootstrapInclude[];
}

const apiClient = ApiClient.getInstance();

export const CORE_BUDGET_ENTRY_INCLUDES: readonly BudgetBootstrapInclude[] = [
  'permission',
  'accounts',
  'categories',
  'flows',
  'changes',
];

// Receipt routes skip the planner core (accounts, changes, and the event
// recalculation behind them) but still need categories + flows: the receipt
// line-item Map pickers list the budget's expense Flows out of
// EntityStateStore, which only this entry bootstrap hydrates on a direct
// landing or reload.
const RECEIPT_BUDGET_ENTRY_INCLUDES: readonly BudgetBootstrapInclude[] = [
  'permission',
  'categories',
  'flows',
];

const ROUTE_INCLUDE_PROFILES: Array<{
  matches: (entryPath: string) => boolean;
  include: readonly BudgetBootstrapInclude[];
}> = [
  {
    matches: (entryPath) => entryPath.includes('/receipts'),
    include: RECEIPT_BUDGET_ENTRY_INCLUDES,
  },
  {
    matches: (entryPath) => entryPath.includes('/planner'),
    include: CORE_BUDGET_ENTRY_INCLUDES,
  },
  {
    matches: (entryPath) => entryPath.includes('/reports'),
    include: CORE_BUDGET_ENTRY_INCLUDES,
  },
  {
    matches: (entryPath) => entryPath.includes('/history'),
    include: CORE_BUDGET_ENTRY_INCLUDES,
  },
  {
    matches: (entryPath) =>
      entryPath.includes('/accounts') ||
      entryPath.includes('/categories') ||
      entryPath.includes('/items'),
    include: CORE_BUDGET_ENTRY_INCLUDES,
  },
];

/**
 * Window during which a freshly-resolved bootstrap result is returned to
 * subsequent callers without refetching. Covers the common
 * `BudgetRequiredRoute` → `TabsContainer` sequential mount pattern: the
 * inner component mounts a few hundred milliseconds after the outer one,
 * after the first fetch has already resolved, so plain in-flight dedupe
 * misses it. Short enough that a genuine later refetch (tab re-focus,
 * SSE staleness) still hits the network.
 */
const RESOLVED_CACHE_TTL_MS = 1500;

interface ResolvedEntry {
  data: BudgetEntryBootstrapData;
  resolvedAt: number;
}

export class BudgetEntryBootstrapService {
  private static inFlight = new Map<
    string,
    Promise<BudgetEntryBootstrapData>
  >();
  private static resolvedCache = new Map<string, ResolvedEntry>();

  static resolveIncludesForPath(entryPath?: string): BudgetBootstrapInclude[] {
    if (entryPath) {
      const matched = ROUTE_INCLUDE_PROFILES.find((profile) =>
        profile.matches(entryPath),
      );
      if (matched) {
        return [...matched.include];
      }
    }

    return [...CORE_BUDGET_ENTRY_INCLUDES];
  }

  static async load(
    options: BudgetEntryBootstrapOptions,
  ): Promise<BudgetEntryBootstrapData> {
    const include =
      options.include ?? this.resolveIncludesForPath(options.entryPath);
    const key = this.buildKey(options.budgetId, include);

    const existing = this.inFlight.get(key);
    if (existing) {
      return existing;
    }

    const cached = this.resolvedCache.get(key);
    if (cached && Date.now() - cached.resolvedAt < RESOLVED_CACHE_TTL_MS) {
      return cached.data;
    }
    if (cached) {
      // Past TTL; stop holding a reference.
      this.resolvedCache.delete(key);
    }

    const request = apiClient
      .request<BudgetEntryBootstrapData>(
        'GET',
        this.buildPath(options.budgetId, include),
      )
      .then((data) => {
        this.resolvedCache.set(key, { data, resolvedAt: Date.now() });
        return data;
      })
      .finally(() => {
        this.inFlight.delete(key);
      });

    this.inFlight.set(key, request);
    return request;
  }

  static clear(budgetId?: string): void {
    if (!budgetId) {
      this.inFlight.clear();
      this.resolvedCache.clear();
      return;
    }

    for (const key of this.inFlight.keys()) {
      if (key.startsWith(`${budgetId}|`)) {
        this.inFlight.delete(key);
      }
    }
    for (const key of this.resolvedCache.keys()) {
      if (key.startsWith(`${budgetId}|`)) {
        this.resolvedCache.delete(key);
      }
    }
  }

  private static buildKey(
    budgetId: string,
    include: BudgetBootstrapInclude[],
  ): string {
    return `${budgetId}|${[...include].sort().join(',')}`;
  }

  private static buildPath(
    budgetId: string,
    include: BudgetBootstrapInclude[],
  ): string {
    const params = new URLSearchParams();
    for (const value of include) {
      params.append('include', value);
    }

    const query = params.toString();
    return query
      ? `/api/budgets/${budgetId}/bootstrap?${query}`
      : `/api/budgets/${budgetId}/bootstrap`;
  }
}
