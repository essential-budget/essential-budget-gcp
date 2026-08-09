/**
 * Deterministic build stub for e2e and integration tests (receipt-based
 * budgeting v2, slice S7; mirrors the parse stub `receipt-parse.stub.ts`,
 * receipt plan 1 section 10.1): the Sync job's pro-tier model call is
 * stubbed behind an env flag, generating a deterministic
 * `ReceiptBudgetBuildResponse` from the REAL build input, so tests are
 * deterministic and AI-free.
 *
 * Enable with E2E_STUB_BUILD=1. The stub's output goes through the SAME
 * strict validator as a real model response (E1's reject-never-degrade
 * contract stays exercised), and the sync job caches and serves it through
 * the ordinary residue-hash cache - only the network call is skipped, so a
 * stubbed run draws no AI credits (the trigger's pre-spend gate still runs,
 * which is what the blocked-state specs exercise).
 *
 * Placement rules (deterministic from the input alone, so the residue-hash
 * cache behaves exactly as in production):
 * - Every residue merchant becomes one proposed flow named after it, placed
 *   on the CANONICAL category tree (plan decision E11): a keyword map sends
 *   a grocery store to Food > Groceries, a fuel stop to Transportation >
 *   Gas, an electricity bill to Utilities > Electric, and so on. The
 *   previous behavior - one appended catch-all category named "From
 *   Receipts" - produced chart rows that exist nowhere in the product, and
 *   those rows reached published documentation screenshots.
 * - A category the chart already has (either level) is SELECTED, never
 *   duplicated; anything missing is appended parents-before-children, and
 *   two merchants that map to the same place share the one appended row.
 * - Cadence derives from the merchant's typical receipt spacing (the same
 *   vocabulary the prompt gives the model): <= 10 days weekly, <= 45
 *   monthly, <= 135 quarterly, else yearly; no spacing evidence = monthly.
 * - Every residue product gets a skip verdict (0/0): product-level routing
 *   is exercised by unit fixtures, not the e2e path, and a skip keeps the
 *   stub valid for ANY residue (every item must carry exactly one rule).
 */

import type { BuildCadence } from '@my-eb-app/shared/schemas/budget-tracker';
import type {
  BuildChartCategory,
  ReceiptBudgetBuildInput,
} from './receipt-budget-build.core';

export function isBuildStubEnabled(): boolean {
  return process.env.E2E_STUB_BUILD === '1';
}

/** Model id recorded on stubbed builds (visible in the proposal payload). */
export const STUB_BUILD_MODEL = 'e2e-stub-build';

/** A canonical placement: a top-level category and an optional subcategory. */
export interface StubBuildPlacement {
  /** A top-level node of the canonical tree. */
  readonly category: string;
  /** A subcategory of `category`, or null to budget at the top level. */
  readonly subcategory: string | null;
}

/**
 * Merchant keyword -> canonical placement (E11). Matched against the
 * lowercased merchant display name, FIRST match wins, so the more specific
 * keywords are listed first. Every target below is a real node of
 * `CANONICAL_CATEGORY_TREE` (packages/shared/src/constants/canonical-categories.ts);
 * the shared tree is deliberately NOT imported here, because these names are
 * the stub's fixture expectations and a silent tree rename must fail the
 * stub's own test rather than quietly change what tests and documentation
 * screenshots depict. `receipt-budget-build.stub.test.ts` pins every target
 * against the live tree.
 */
export const STUB_MERCHANT_PLACEMENTS: readonly (readonly [
  string,
  StubBuildPlacement,
])[] = [
  ['pharmacy', { category: 'Healthcare', subcategory: 'Medications' }],
  ['drug', { category: 'Healthcare', subcategory: 'Medications' }],
  ['walgreens', { category: 'Healthcare', subcategory: 'Medications' }],
  ['cvs', { category: 'Healthcare', subcategory: 'Medications' }],
  ['clinic', { category: 'Healthcare', subcategory: 'Medical Care' }],
  ['electric', { category: 'Utilities', subcategory: 'Electric' }],
  ['power', { category: 'Utilities', subcategory: 'Electric' }],
  ['energy', { category: 'Utilities', subcategory: 'Electric' }],
  ['water', { category: 'Utilities', subcategory: 'Water' }],
  ['internet', { category: 'Utilities', subcategory: 'Internet' }],
  ['broadband', { category: 'Utilities', subcategory: 'Internet' }],
  ['wireless', { category: 'Utilities', subcategory: 'Phone' }],
  ['mobile', { category: 'Utilities', subcategory: 'Phone' }],
  ['gas station', { category: 'Transportation', subcategory: 'Gas' }],
  ['fuel', { category: 'Transportation', subcategory: 'Gas' }],
  ['shell', { category: 'Transportation', subcategory: 'Gas' }],
  ['chevron', { category: 'Transportation', subcategory: 'Gas' }],
  ['exxon', { category: 'Transportation', subcategory: 'Gas' }],
  ['cafe', { category: 'Food', subcategory: 'Dining Out' }],
  ['coffee', { category: 'Food', subcategory: 'Dining Out' }],
  ['restaurant', { category: 'Food', subcategory: 'Dining Out' }],
  ['diner', { category: 'Food', subcategory: 'Dining Out' }],
  ['pizza', { category: 'Food', subcategory: 'Dining Out' }],
  ['grill', { category: 'Food', subcategory: 'Dining Out' }],
  ['deli', { category: 'Food', subcategory: 'Dining Out' }],
  ['grocer', { category: 'Food', subcategory: 'Groceries' }],
  ['market', { category: 'Food', subcategory: 'Groceries' }],
  ['supermarket', { category: 'Food', subcategory: 'Groceries' }],
  ['walmart', { category: 'Food', subcategory: 'Groceries' }],
  ['target', { category: 'Food', subcategory: 'Groceries' }],
  ['costco', { category: 'Food', subcategory: 'Groceries' }],
  ['kroger', { category: 'Food', subcategory: 'Groceries' }],
  ['safeway', { category: 'Food', subcategory: 'Groceries' }],
  ['aldi', { category: 'Food', subcategory: 'Groceries' }],
  // Broad grocery suffix, last in the block so a named store wins first.
  ['mart', { category: 'Food', subcategory: 'Groceries' }],
  ['hardware', { category: 'Housing', subcategory: 'Maintenance' }],
  ['home depot', { category: 'Housing', subcategory: 'Maintenance' }],
  ['vet', { category: 'Pets', subcategory: null }],
  ['pet', { category: 'Pets', subcategory: null }],
  ['gym', { category: 'Fitness', subcategory: null }],
  ['fitness', { category: 'Fitness', subcategory: null }],
  ['salon', { category: 'Personal Care', subcategory: null }],
  ['barber', { category: 'Personal Care', subcategory: null }],
];

/**
 * Where an unrecognized merchant lands: a real top-level node of the
 * canonical tree, never an invented catch-all. A test that cares about the
 * placement seeds a merchant the map covers.
 */
export const STUB_FALLBACK_PLACEMENT: StubBuildPlacement = {
  category: 'Services',
  subcategory: null,
};

/** The canonical placement for one merchant name (E11), deterministic. */
export function stubPlacementForMerchant(name: string): StubBuildPlacement {
  const haystack = name.toLowerCase();
  for (const [keyword, placement] of STUB_MERCHANT_PLACEMENTS) {
    if (haystack.includes(keyword)) return placement;
  }
  return STUB_FALLBACK_PLACEMENT;
}

/** The prompt's spacing evidence mapped to a cadence, deterministically. */
export function stubCadenceForGap(typicalGapDays: number | null): BuildCadence {
  if (typicalGapDays === null) return 'monthly';
  if (typicalGapDays <= 10) return 'weekly';
  if (typicalGapDays <= 45) return 'monthly';
  if (typicalGapDays <= 135) return 'quarterly';
  return 'yearly';
}

const nameKey = (value: string): string => value.trim().toLowerCase();

/** A resolved placement target: an existing prompt index, or a new-category
 * index into the response's own `newCategories` array. */
interface CategoryRef {
  existing: number;
  fresh: number;
}

/**
 * Resolve one canonical name against the chart, appending when it is
 * missing. Mutates `appended` (the response's `newCategories`) and its
 * lookup index, so several merchants mapping to the same place share one
 * appended row.
 *
 * Returns null when the name is unusable: the chart already holds a
 * non-expense category of that name, so the validator would reject both
 * selecting it (flows must land on an expense category) and appending it (a
 * name collision). The caller then tries the next candidate.
 */
function resolveCanonicalName(
  name: string,
  parent: CategoryRef | null,
  categories: readonly BuildChartCategory[],
  appended: { name: string; parentExisting: number; parentNew: number }[],
  appendedIndexByName: Map<string, number>,
): CategoryRef | null {
  const key = nameKey(name);
  const existingIndex = categories.findIndex(
    (category) => nameKey(category.nm) === key,
  );
  if (existingIndex !== -1) {
    return categories[existingIndex].typ === 'E'
      ? { existing: existingIndex + 1, fresh: 0 }
      : null;
  }
  const already = appendedIndexByName.get(key);
  if (already !== undefined) return { existing: 0, fresh: already };
  appended.push({
    name,
    parentExisting: parent?.existing ?? 0,
    parentNew: parent?.fresh ?? 0,
  });
  const index = appended.length;
  appendedIndexByName.set(key, index);
  return { existing: 0, fresh: index };
}

/**
 * Place one merchant's flow: the mapped subcategory when it can be resolved,
 * otherwise its parent category, otherwise the fallback category. A chart
 * whose only expense categories collide with all three is out of the stub's
 * scope: the validator rejects the response and the job fails retryably,
 * which is the honest outcome for an impossible placement.
 */
function resolveMerchantCategory(
  placement: StubBuildPlacement,
  categories: readonly BuildChartCategory[],
  appended: { name: string; parentExisting: number; parentNew: number }[],
  appendedIndexByName: Map<string, number>,
): CategoryRef {
  const resolveTop = (name: string): CategoryRef | null => {
    const ref = resolveCanonicalName(
      name,
      null,
      categories,
      appended,
      appendedIndexByName,
    );
    // A top-level target must be top-level in the chart too: a subcategory of
    // that name cannot parent anything (charts are exactly two levels).
    if (ref === null) return null;
    if (ref.existing !== 0) {
      const category = categories[ref.existing - 1];
      if (category.parentId !== null) return null;
    }
    return ref;
  };

  const parent = resolveTop(placement.category);
  if (placement.subcategory !== null && parent !== null) {
    const sub = resolveCanonicalName(
      placement.subcategory,
      parent,
      categories,
      appended,
      appendedIndexByName,
    );
    if (sub !== null) return sub;
  }
  if (parent !== null) return parent;

  const fallback = resolveTop(STUB_FALLBACK_PLACEMENT.category);
  if (fallback !== null) return fallback;
  const firstExpense = categories.findIndex(
    (category) => category.typ === 'E' && category.parentId === null,
  );
  return firstExpense !== -1
    ? { existing: firstExpense + 1, fresh: 0 }
    : { existing: 0, fresh: 0 };
}

/**
 * Generate the stub response CONTENT (the raw JSON string the validator
 * parses, exactly like a model response) for the given build input.
 */
export function stubReceiptBudgetBuildContent(
  input: ReceiptBudgetBuildInput,
): string {
  const newCategories: {
    name: string;
    parentExisting: number;
    parentNew: number;
  }[] = [];
  const appendedIndexByName = new Map<string, number>();

  const flows = input.merchants.map((merchant) => {
    const target = resolveMerchantCategory(
      stubPlacementForMerchant(merchant.nm),
      input.categories,
      newCategories,
      appendedIndexByName,
    );
    return {
      // The response schema caps names at 50 characters (like the DB).
      name: merchant.nm.slice(0, 50),
      existingCategory: target.existing,
      newCategory: target.fresh,
      cadence: stubCadenceForGap(merchant.typicalGapDays),
      amountBasis: 'variable' as const,
    };
  });

  const response = {
    newCategories,
    flows,
    merchantRules: input.merchants.map((_, index) => ({
      merchant: index + 1,
      existingFlow: 0,
      newFlow: index + 1,
    })),
    productRules: input.products.map((_, index) => ({
      product: index + 1,
      existingFlow: 0,
      newFlow: 0,
    })),
  };
  return JSON.stringify(response);
}
