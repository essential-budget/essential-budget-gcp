import { ApiClient } from '@/services/api/ApiClient';
import type {
  Account,
  Budget,
  Category,
  Item,
  ItemEventChange,
} from '@my-eb-app/shared/types/budget-tracker';
import type { BudgetPermission } from '@my-eb-app/shared';

export type BudgetBootstrapInclude =
  | 'permission'
  | 'accounts'
  | 'categories'
  | 'items'
  | 'changes';

export interface BudgetEntryBootstrapData {
  budget: Budget;
  permission?: BudgetPermission;
  accounts?: Account[];
  categories?: Category[];
  items?: Item[];
  changes?: ItemEventChange[];
}

interface BudgetEntryBootstrapOptions {
  budgetId: string;
  entryPath?: string;
  include?: BudgetBootstrapInclude[];
}

const apiClient = ApiClient.getInstance();

const CORE_BUDGET_ENTRY_INCLUDES: readonly BudgetBootstrapInclude[] = [
  'permission',
  'accounts',
  'categories',
  'items',
  'changes',
];

const ROUTE_INCLUDE_PROFILES: Array<{
  matches: (entryPath: string) => boolean;
  include: readonly BudgetBootstrapInclude[];
}> = [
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
    matches: (entryPath) => entryPath.includes('/accounts') || entryPath.includes('/categories') || entryPath.includes('/items'),
    include: CORE_BUDGET_ENTRY_INCLUDES,
  },
];

export class BudgetEntryBootstrapService {
  private static inFlight = new Map<string, Promise<BudgetEntryBootstrapData>>();

  static resolveIncludesForPath(_entryPath?: string): BudgetBootstrapInclude[] {
    if (_entryPath) {
      const matched = ROUTE_INCLUDE_PROFILES.find((profile) =>
        profile.matches(_entryPath),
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
    const include = options.include ?? this.resolveIncludesForPath(options.entryPath);
    const key = this.buildKey(options.budgetId, include);
    const existing = this.inFlight.get(key);
    if (existing) {
      return existing;
    }

    const request = apiClient.request<BudgetEntryBootstrapData>(
      'GET',
      this.buildPath(options.budgetId, include),
    ).finally(() => {
      this.inFlight.delete(key);
    });

    this.inFlight.set(key, request);
    return request;
  }

  static clear(budgetId?: string): void {
    if (!budgetId) {
      this.inFlight.clear();
      return;
    }

    for (const key of this.inFlight.keys()) {
      if (key.startsWith(`${budgetId}|`)) {
        this.inFlight.delete(key);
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
