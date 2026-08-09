// coverage-ignore-file: type-only module (interfaces only, no runtime code
// to execute; the shapes are exercised everywhere fetchBudgetStructure's
// output is consumed).

/**
 * The budget-structure evidence shapes the AI Sync engine reads (E2): the
 * user's real chart of categories, flows, and schedule cadences, fetched
 * RLS-scoped by `fetchBudgetStructure` (`receipt-budget.service.ts`) and
 * consumed by the build-input composer (`receipt-budget-sync.core.ts`), the
 * update-mode diff (`receipt-budget-update.core.ts`), and the sync apply.
 *
 * Dependency-free leaf on purpose: the pure `.core` modules type off these
 * shapes without importing any I/O module. (Successor of the deleted
 * deterministic proposal engine's input types - the engine went with v2 E1,
 * the structure evidence stayed.)
 */

export interface ExistingCategoryLite {
  id: string;
  nm: string;
  typ: 'I' | 'E' | 'T';
  /** Parent category id for a subcategory (charts are two levels). The Sync
   * build prompt needs it to render "Parent > Child" and enforce the
   * two-level rule. */
  parentId?: string | null;
}

export interface ExistingScheduleLite {
  id: string;
  /** Integer cents, PER OCCURRENCE (not per month). */
  amt: number;
  repeating: boolean;
  weekly: boolean;
  /**
   * `schedules.interval_every`: the cadence multiplier (3 = quarterly,
   * 12 = annually). NULL means every 1.
   */
  intervalEvery: number | null;
  /**
   * Count of the schedule's `schedule_monthly_dates` rows. 2+ (e.g. the 1st
   * and the 15th) means 2+ occurrences of `amt` per month.
   */
  monthlyDatesCount: number;
}

export interface ExistingFlowLite {
  id: string;
  nm: string;
  catId: string;
  schedules: ExistingScheduleLite[];
}

/** The budget's current structure: the chart the AI selects from or appends
 * to (E2), and the flows update mode diffs against (E6/E9). */
export interface ExistingStructure {
  categories: ExistingCategoryLite[];
  flows: ExistingFlowLite[];
}
