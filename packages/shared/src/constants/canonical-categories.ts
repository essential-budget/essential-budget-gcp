/**
 * Canonical category/subcategory tree (receipt-based budgeting v2, E3).
 *
 * ONE shared, versioned chart of categories, extracted from the Sample
 * Budget definition and expanded. It is:
 *
 * - the seed chart for budgets built from receipts, and
 * - the AI's EXAMPLE tree for the Sync engine's prompts (the user's actual
 *   categories always ride along and always win; the canonical tree never
 *   overrides user structure, E2).
 *
 * The Sample Budget consumes this tree (its backup categories are generated
 * by `flattenCanonicalCategories()`), and a unit test pins that equivalence
 * so the two can never drift.
 *
 * Structural constraints (verified against the live product, 2026-08-08):
 *
 * - EXACTLY two levels. The category editor offers only top-level categories
 *   as parents (CategoryEditModal), so a third level would be un-editable in
 *   the app. Subcategories therefore never have children here.
 * - Names are unique per budget, case-insensitively (migration 003's
 *   idx_categories_budget_name_unique), across BOTH levels. That is why the
 *   utility gas subcategory is "Natural Gas": "Gas" (vehicle fuel) already
 *   exists under Transportation.
 * - Subcategories inherit their parent's type (category.repository enforces
 *   type equality on parent links), so only top-level nodes carry `typ`.
 * - Icons must come from the BudgetingIcons enum: the mobile IconService
 *   resolves category icons ONLY through the generated budgeting icon map,
 *   so any other Lucide name renders as a missing-icon fallback.
 */

import { BudgetingIcons } from './BudgetingIcons';

/**
 * Version of the canonical tree. Bump on ANY change to the tree's nodes so
 * downstream consumers that cache derived results (e.g. the Sync engine's
 * residue/result cache) can key on it.
 */
export const CANONICAL_CATEGORY_TREE_VERSION = 1;

/** A second-level node. Type is inherited from the parent category. */
export interface CanonicalSubcategory {
  /** Display name; unique case-insensitively across the whole tree. */
  readonly nm: string;
  /** Icon name from the BudgetingIcons enum (see module doc). */
  readonly icn: BudgetingIcons;
}

/** A top-level node. `'I'` = income, `'E'` = expense. */
export interface CanonicalCategory {
  /** Display name; unique case-insensitively across the whole tree. */
  readonly nm: string;
  readonly typ: 'I' | 'E';
  /** Icon name from the BudgetingIcons enum (see module doc). */
  readonly icn: BudgetingIcons;
  readonly sub: readonly CanonicalSubcategory[];
}

/**
 * The canonical tree. Order is meaningful: it becomes the sort order of the
 * Sample Budget's categories (the backup importer assigns sort by array
 * position), so keep related groups adjacent.
 */
export const CANONICAL_CATEGORY_TREE: readonly CanonicalCategory[] = [
  {
    nm: 'Income',
    typ: 'I',
    icn: BudgetingIcons.TrendingUp,
    sub: [],
  },
  {
    nm: 'Housing',
    typ: 'E',
    icn: BudgetingIcons.House,
    sub: [
      { nm: 'Rent', icn: BudgetingIcons.Building },
      { nm: 'Maintenance', icn: BudgetingIcons.Wrench },
    ],
  },
  {
    nm: 'Utilities',
    typ: 'E',
    icn: BudgetingIcons.Zap,
    sub: [
      { nm: 'Electric', icn: BudgetingIcons.Zap },
      { nm: 'Water', icn: BudgetingIcons.Umbrella },
      { nm: 'Natural Gas', icn: BudgetingIcons.Fuel },
      { nm: 'Internet', icn: BudgetingIcons.Wifi },
      { nm: 'Phone', icn: BudgetingIcons.Phone },
    ],
  },
  {
    nm: 'Transportation',
    typ: 'E',
    icn: BudgetingIcons.Car,
    sub: [
      { nm: 'Gas', icn: BudgetingIcons.Fuel },
      { nm: 'Car Payment', icn: BudgetingIcons.Key },
    ],
  },
  {
    nm: 'Food',
    typ: 'E',
    icn: BudgetingIcons.UtensilsCrossed,
    sub: [
      { nm: 'Groceries', icn: BudgetingIcons.ShoppingCart },
      { nm: 'Dining Out', icn: BudgetingIcons.UtensilsCrossed },
    ],
  },
  {
    nm: 'Insurance',
    typ: 'E',
    icn: BudgetingIcons.Shield,
    sub: [
      { nm: 'Health Insurance', icn: BudgetingIcons.Stethoscope },
      { nm: 'Dental Insurance', icn: BudgetingIcons.Smile },
      { nm: 'Vision Insurance', icn: BudgetingIcons.Eye },
      { nm: 'Life Insurance', icn: BudgetingIcons.Heart },
      { nm: 'Home Insurance', icn: BudgetingIcons.ShieldCheck },
      { nm: 'Auto Insurance', icn: BudgetingIcons.Car },
    ],
  },
  {
    nm: 'Healthcare',
    typ: 'E',
    icn: BudgetingIcons.Pill,
    sub: [
      { nm: 'Medical Care', icn: BudgetingIcons.CreditCard },
      { nm: 'Medications', icn: BudgetingIcons.Pill },
    ],
  },
  {
    nm: 'Services',
    typ: 'E',
    icn: BudgetingIcons.Users,
    sub: [
      { nm: 'Childcare', icn: BudgetingIcons.Baby },
      { nm: 'Personal Services', icn: BudgetingIcons.Scissors },
      { nm: 'Home Services', icn: BudgetingIcons.Trash },
    ],
  },
  {
    nm: 'Personal Care',
    typ: 'E',
    icn: BudgetingIcons.Sparkles,
    sub: [],
  },
  {
    nm: 'Fitness',
    typ: 'E',
    icn: BudgetingIcons.Dumbbell,
    sub: [],
  },
  {
    nm: 'Education',
    typ: 'E',
    icn: BudgetingIcons.GraduationCap,
    sub: [],
  },
  {
    nm: 'Kids',
    typ: 'E',
    icn: BudgetingIcons.Baby,
    sub: [],
  },
  {
    nm: 'Pets',
    typ: 'E',
    icn: BudgetingIcons.Dog,
    sub: [],
  },
  {
    nm: 'Entertainment',
    typ: 'E',
    icn: BudgetingIcons.Gamepad2,
    sub: [{ nm: 'Subscriptions', icn: BudgetingIcons.Tv }],
  },
  {
    nm: 'Travel',
    typ: 'E',
    icn: BudgetingIcons.Plane,
    sub: [],
  },
  {
    nm: 'Holiday',
    typ: 'E',
    icn: BudgetingIcons.Gift,
    sub: [{ nm: 'Christmas', icn: BudgetingIcons.Trees }],
  },
  {
    nm: 'Gifts',
    typ: 'E',
    icn: BudgetingIcons.Gift,
    sub: [],
  },
  {
    nm: 'Transfers',
    typ: 'E',
    icn: BudgetingIcons.FolderKanban,
    sub: [
      { nm: 'Emergency Fund', icn: BudgetingIcons.FolderKanban },
      { nm: 'Savings', icn: BudgetingIcons.FolderKanban },
    ],
  },
];

/**
 * One flattened category row in the backup/restore format the importer
 * consumes (`baseCategorySchema`): parent references are BY NAME and
 * subcategories carry their parent's type.
 */
export interface CanonicalCategoryRow {
  readonly typ: 'I' | 'E';
  readonly nm: string;
  readonly icn: string;
  readonly par?: string;
}

/**
 * Flattens the canonical tree into backup-format category rows, each parent
 * immediately followed by its subcategories. This is exactly the array the
 * Sample Budget uses as its `categories` (pinned by a unit test).
 */
export function flattenCanonicalCategories(): CanonicalCategoryRow[] {
  const rows: CanonicalCategoryRow[] = [];
  for (const category of CANONICAL_CATEGORY_TREE) {
    rows.push({ typ: category.typ, nm: category.nm, icn: category.icn });
    for (const sub of category.sub) {
      rows.push({
        typ: category.typ,
        nm: sub.nm,
        icn: sub.icn,
        par: category.nm,
      });
    }
  }
  return rows;
}
