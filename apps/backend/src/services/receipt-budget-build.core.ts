/**
 * Pure logic for the AI Sync engine's build call (receipt-based budgeting v2,
 * slice S2; decisions E1/E2/E3/E4/E8): assemble the model prompt from the
 * user's chart + the canonical example tree + the residue evidence, and
 * validate the model's response back into real category/flow ids.
 *
 * Dependency-light (type-only AI import + zod + shared constants) so it
 * unit-tests without the AI provider / DB graph; the S4 job does the RLS
 * reads and the model call and hands the rows here. The benchmark workload
 * (`benchmarks/ai-models/receipt-budget-build.ts`) uses the SAME builder and
 * validator, so what is measured is what ships.
 *
 * Contract stance (E1): an invalid response is a retryable build failure.
 * The validator REJECTS - it never degrades, never guesses, never silently
 * produces a different result. This is the opposite of
 * `product-mapping-suggest.core.ts`'s graceful all-null fallback, and it is
 * deliberate: a build writes budget structure, so a half-understood response
 * must never be applied.
 *
 * References are 1-based integers into the prompt's numbered lists, never
 * database ids (an LLM garbles UUIDs; see the module doc in
 * `receipt-budget-build.schema.ts`).
 */

import { z } from 'zod';
import { CANONICAL_CATEGORY_TREE } from '@my-eb-app/shared';
import {
  ReceiptBudgetBuildResponseSchema,
  type BuildAmountBasis,
  type BuildCadence,
  type ReceiptBudgetBuildResponse,
} from '@my-eb-app/shared/schemas/budget-tracker';
import type { AIMessage } from '../lib/ai-providers';
import { stripBoundsForGemini } from './receipt-parse.schema';

// --- prompt input -----------------------------------------------------------

/** One category of the user's chart, either level (E2: sent with EVERY build). */
export interface BuildChartCategory {
  /** Real category id (resolved back into the validated output). */
  id: string;
  nm: string;
  /** Set for a subcategory: the parent's category id. */
  parentId: string | null;
  /** Category type: 'I' income, 'E' expense, 'T' transfer. */
  typ: 'I' | 'E' | 'T';
}

/** An existing flow a rule may route evidence into (update mode). */
export interface BuildExistingFlow {
  id: string;
  nm: string;
  /** Display name of the flow's category. */
  categoryNm: string;
  /** The flow's category type ('E' | 'I' | 'T'); only 'E' is routable. */
  typ: string;
}

/** Residue merchant evidence (E8: only uncovered merchants reach the model). */
export interface BuildResidueMerchant {
  /** Canonical merchant key (written into the durable rule). */
  merchant: string;
  /** Display name as receipts show it. */
  nm: string;
  receiptCount: number;
  /** 'YYYY-MM-DD' bounds of the merchant's receipts. */
  firstDate: string;
  lastDate: string;
  /** Typical days between receipts (spacing evidence, E4); null with < 2. */
  typicalGapDays: number | null;
  /** Total observed spend, integer cents (context only; amounts are E6's). */
  totalCents: number;
  /** A few product names seen on this merchant's receipts. */
  sampleProducts: string[];
}

/** Residue product evidence (mixed-basket merchants route per product). */
export interface BuildResidueProduct {
  /** Canonical product key (written into the durable rule). */
  product: string;
  nm: string;
  occurrenceCount: number;
  firstDate: string;
  lastDate: string;
  typicalGapDays: number | null;
  totalCents: number;
  /** Merchant display names this product was seen at. */
  seenAt: string[];
}

/** Everything the prompt (and the validator) needs. */
export interface ReceiptBudgetBuildInput {
  categories: BuildChartCategory[];
  flows: BuildExistingFlow[];
  merchants: BuildResidueMerchant[];
  products: BuildResidueProduct[];
}

// --- Gemini structured-output schema ----------------------------------------

/**
 * JSON schema handed to Gemini's structured-output mode, built from the
 * shared Zod schema so the two can never drift, then stripped to
 * structure-only (Gemini rejects bound keywords).
 */
export const receiptBudgetBuildJsonSchema = stripBoundsForGemini(
  z.toJSONSchema(ReceiptBudgetBuildResponseSchema),
) as Record<string, unknown>;

// --- prompt assembly --------------------------------------------------------

const TYPE_LABELS: Record<BuildChartCategory['typ'], string> = {
  I: 'income',
  E: 'expense',
  T: 'transfer',
};

function categoryLine(
  category: BuildChartCategory,
  index: number,
  byId: Map<string, BuildChartCategory>,
): string {
  const parent = category.parentId ? byId.get(category.parentId) : undefined;
  const path = parent ? `${parent.nm} > ${category.nm}` : category.nm;
  return `${index + 1}. "${path}" (${TYPE_LABELS[category.typ]})`;
}

/**
 * The canonical tree (E3) rendered as an EXAMPLE ONLY block: expense groups
 * with their subcategories. It is deliberately un-numbered so the model can
 * never reference it - the user's chart is the only selectable list (E2).
 */
function canonicalExampleLines(): string {
  return CANONICAL_CATEGORY_TREE.filter((category) => category.typ === 'E')
    .map((category) =>
      category.sub.length === 0
        ? `- ${category.nm}`
        : `- ${category.nm}: ${category.sub.map((sub) => sub.nm).join(', ')}`,
    )
    .join('\n');
}

function gapText(typicalGapDays: number | null): string {
  return typicalGapDays === null
    ? 'no spacing evidence'
    : `typically ${typicalGapDays} days apart`;
}

function merchantLine(merchant: BuildResidueMerchant, index: number): string {
  const products =
    merchant.sampleProducts.length > 0
      ? `; sells: ${merchant.sampleProducts.join(', ')}`
      : '';
  return (
    `${index + 1}. "${merchant.nm}" - ${merchant.receiptCount} receipt(s) ` +
    `from ${merchant.firstDate} to ${merchant.lastDate}, ` +
    `${gapText(merchant.typicalGapDays)}, ${merchant.totalCents} cents total` +
    products
  );
}

function productLine(product: BuildResidueProduct, index: number): string {
  const seenAt =
    product.seenAt.length > 0 ? `; seen at: ${product.seenAt.join(', ')}` : '';
  return (
    `${index + 1}. "${product.nm}" - bought ${product.occurrenceCount} time(s) ` +
    `from ${product.firstDate} to ${product.lastDate}, ` +
    `${gapText(product.typicalGapDays)}, ${product.totalCents} cents total` +
    seenAt
  );
}

/**
 * Build the system+user messages. The user's categories and existing flows
 * are the numbered candidate lists; the residue merchants/products are the
 * numbered things to place. Amounts stay integer cents (context only): the
 * model never proposes an amount (E6).
 */
export function buildReceiptBudgetBuildMessages(
  input: ReceiptBudgetBuildInput,
): AIMessage[] {
  const byId = new Map(
    input.categories.map((category) => [category.id, category]),
  );
  const categoryLines =
    input.categories.length > 0
      ? input.categories
          .map((category, index) => categoryLine(category, index, byId))
          .join('\n')
      : '(none yet)';
  const flowLines =
    input.flows.length > 0
      ? input.flows
          .map(
            (flow, index) =>
              `${index + 1}. "${flow.nm}" - category "${flow.categoryNm}" (${flow.typ})`,
          )
          .join('\n')
      : '(none yet)';

  const system = [
    'You organize a household\'s real spending evidence ("residue":',
    'merchants and products no existing rule covers yet) into their budget.',
    'For each proposed budget line ("flow") you decide where it lives in the',
    "user's chart of categories, how often it recurs, and how its planned",
    'amount should be read. You never propose amounts: those are computed',
    'from the receipts deterministically.',
    '',
    'Rules:',
    "- The user's chart is authoritative. ALWAYS prefer selecting one of the",
    '  numbered existing categories/subcategories; append a new category ONLY',
    '  when nothing listed is a reasonable home.',
    '- The chart is exactly two levels deep: a new category is either',
    '  top-level or a child of a TOP-LEVEL category. Never reuse a name that',
    '  already exists in the chart (case-insensitive).',
    '- Place spending only into expense categories and flows. Never income,',
    '  never transfer.',
    '- cadence: judge each flow\'s rhythm from the receipt spacing ("weekly",',
    '  "monthly", "quarterly", or "yearly").',
    '- amountBasis: "fixed" for a bill-like line whose amount is the same',
    '  each period (rent, a subscription); "variable" for fluctuating spend',
    '  (groceries, fuel).',
    '- Every residue merchant AND every residue product must get exactly one',
    '  rule. Route it to an existing flow (existingFlow) or to one of your',
    '  proposed flows (newFlow). Use 0 for both ONLY for a genuine one-off',
    '  that should not be budgeted (for example a single furniture purchase).',
    '- A merchant whose products belong in different flows (a mixed basket)',
    '  should get 0/0 itself, with its residue products routed individually.',
    '- Every flow you propose must be the target of at least one rule.',
    '',
    'Typical household charts look like this EXAMPLE (not selectable - it is',
    'only a naming guide for categories you append):',
    canonicalExampleLines(),
    '',
    'Respond as JSON matching the response schema exactly. All references',
    'are the NUMBERS shown in the lists (1-based); 0 means "none".',
  ].join('\n');

  const user = [
    'The user\'s categories (select by number; "Parent > Child" shows a',
    'subcategory):',
    categoryLines,
    '',
    "The user's existing flows (routable by number):",
    flowLines,
    '',
    'Residue merchants to place (reference each by its number):',
    input.merchants.length > 0
      ? input.merchants.map(merchantLine).join('\n')
      : '(none)',
    '',
    'Residue products to place (reference each by its number):',
    input.products.length > 0
      ? input.products.map(productLine).join('\n')
      : '(none)',
  ].join('\n');

  return [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ];
}

// --- validation (strict, E1: reject, never degrade) -------------------------

/** A category the model appends, with its parent resolved. */
export interface ValidatedBuildNewCategory {
  /** 1-based position in the response's `newCategories`. */
  index: number;
  name: string;
  /** Resolved EXISTING top-level parent id, when the parent already exists. */
  parentCategoryId: string | null;
  /** 1-based index of a new top-level parent within `newCategories`. */
  parentNewIndex: number | null;
}

/** A proposed flow with its placement resolved. */
export interface ValidatedBuildFlow {
  /** 1-based position in the response's `flows`. */
  index: number;
  name: string;
  /** Resolved existing category id (either level), or null when placed in an
   * appended category. */
  categoryId: string | null;
  /** 1-based index into `newCategories`, or null when `categoryId` is set. */
  newCategoryIndex: number | null;
  cadence: BuildCadence;
  amountBasis: BuildAmountBasis;
}

/** One durable routing verdict (E8). Both targets null = do not budget. */
export interface ValidatedBuildRule {
  kind: 'merchant' | 'product';
  /** The canonical merchant/product key the rule is written for. */
  key: string;
  existingFlowId: string | null;
  /** 1-based index into the validated `flows`. */
  newFlowIndex: number | null;
}

export interface ValidatedReceiptBudgetBuild {
  newCategories: ValidatedBuildNewCategory[];
  flows: ValidatedBuildFlow[];
  rules: ValidatedBuildRule[];
}

export type ReceiptBudgetBuildValidation =
  | { ok: true; value: ValidatedReceiptBudgetBuild }
  | { ok: false; reason: string };

function invalid(reason: string): ReceiptBudgetBuildValidation {
  return { ok: false, reason };
}

function validateNewCategories(
  response: ReceiptBudgetBuildResponse,
  input: ReceiptBudgetBuildInput,
): { value?: ValidatedBuildNewCategory[]; reason?: string } {
  const existingNames = new Set(
    input.categories.map((category) => category.nm.trim().toLowerCase()),
  );
  const seenNames = new Set<string>();
  const value: ValidatedBuildNewCategory[] = [];
  for (const [i, category] of response.newCategories.entries()) {
    const name = category.name.trim();
    const nameKey = name.toLowerCase();
    if (name.length === 0) {
      return { reason: `newCategories[${i}]: blank name` };
    }
    if (existingNames.has(nameKey)) {
      return {
        reason: `newCategories[${i}]: "${name}" already exists in the chart`,
      };
    }
    if (seenNames.has(nameKey)) {
      return { reason: `newCategories[${i}]: duplicate name "${name}"` };
    }
    seenNames.add(nameKey);
    if (category.parentExisting !== 0 && category.parentNew !== 0) {
      return { reason: `newCategories[${i}]: two parents` };
    }
    let parentCategoryId: string | null = null;
    let parentNewIndex: number | null = null;
    if (category.parentExisting !== 0) {
      const parent = input.categories[category.parentExisting - 1];
      if (!parent) {
        return {
          reason: `newCategories[${i}]: unknown category ${category.parentExisting}`,
        };
      }
      if (parent.parentId !== null) {
        return {
          reason: `newCategories[${i}]: parent "${parent.nm}" is not top-level`,
        };
      }
      if (parent.typ !== 'E') {
        return {
          reason: `newCategories[${i}]: parent "${parent.nm}" is not an expense category`,
        };
      }
      parentCategoryId = parent.id;
    } else if (category.parentNew !== 0) {
      const parent = response.newCategories[category.parentNew - 1];
      if (!parent || category.parentNew === i + 1) {
        return {
          reason: `newCategories[${i}]: unknown new parent ${category.parentNew}`,
        };
      }
      if (parent.parentExisting !== 0 || parent.parentNew !== 0) {
        return {
          reason: `newCategories[${i}]: new parent ${category.parentNew} is not top-level (charts are two levels)`,
        };
      }
      parentNewIndex = category.parentNew;
    }
    value.push({ index: i + 1, name, parentCategoryId, parentNewIndex });
  }
  return { value };
}

function validateFlows(
  response: ReceiptBudgetBuildResponse,
  input: ReceiptBudgetBuildInput,
): { value?: ValidatedBuildFlow[]; reason?: string } {
  const value: ValidatedBuildFlow[] = [];
  for (const [i, flow] of response.flows.entries()) {
    const name = flow.name.trim();
    if (name.length === 0) return { reason: `flows[${i}]: blank name` };
    const hasExisting = flow.existingCategory !== 0;
    const hasNew = flow.newCategory !== 0;
    if (hasExisting === hasNew) {
      return { reason: `flows[${i}]: exactly one placement required` };
    }
    let categoryId: string | null = null;
    let newCategoryIndex: number | null = null;
    if (hasExisting) {
      const category = input.categories[flow.existingCategory - 1];
      if (!category) {
        return {
          reason: `flows[${i}]: unknown category ${flow.existingCategory}`,
        };
      }
      if (category.typ !== 'E') {
        return {
          reason: `flows[${i}]: "${category.nm}" is not an expense category`,
        };
      }
      categoryId = category.id;
    } else {
      if (!response.newCategories[flow.newCategory - 1]) {
        return {
          reason: `flows[${i}]: unknown new category ${flow.newCategory}`,
        };
      }
      newCategoryIndex = flow.newCategory;
    }
    value.push({
      index: i + 1,
      name,
      categoryId,
      newCategoryIndex,
      cadence: flow.cadence,
      amountBasis: flow.amountBasis,
    });
  }
  return { value };
}

function validateRules(
  kind: 'merchant' | 'product',
  rules: readonly {
    existingFlow: number;
    newFlow: number;
  }[],
  itemIndexes: readonly number[],
  itemCount: number,
  keys: readonly string[],
  input: ReceiptBudgetBuildInput,
  flowCount: number,
): { value?: ValidatedBuildRule[]; reason?: string } {
  if (rules.length !== itemCount) {
    return {
      reason: `${kind} rules: expected exactly ${itemCount}, got ${rules.length}`,
    };
  }
  const seen = new Set<number>();
  const value: ValidatedBuildRule[] = [];
  for (const [i, rule] of rules.entries()) {
    const itemIndex = itemIndexes[i]!;
    if (itemIndex < 1 || itemIndex > itemCount) {
      return { reason: `${kind}Rules[${i}]: unknown ${kind} ${itemIndex}` };
    }
    if (seen.has(itemIndex)) {
      return { reason: `${kind}Rules[${i}]: duplicate ${kind} ${itemIndex}` };
    }
    seen.add(itemIndex);
    if (rule.existingFlow !== 0 && rule.newFlow !== 0) {
      return { reason: `${kind}Rules[${i}]: two flow targets` };
    }
    let existingFlowId: string | null = null;
    let newFlowIndex: number | null = null;
    if (rule.existingFlow !== 0) {
      const flow = input.flows[rule.existingFlow - 1];
      if (!flow) {
        return {
          reason: `${kind}Rules[${i}]: unknown flow ${rule.existingFlow}`,
        };
      }
      if (flow.typ !== 'E') {
        return {
          reason: `${kind}Rules[${i}]: flow "${flow.nm}" is not an expense flow`,
        };
      }
      existingFlowId = flow.id;
    } else if (rule.newFlow !== 0) {
      if (rule.newFlow > flowCount) {
        return {
          reason: `${kind}Rules[${i}]: unknown new flow ${rule.newFlow}`,
        };
      }
      newFlowIndex = rule.newFlow;
    }
    value.push({
      kind,
      key: keys[itemIndex - 1]!,
      existingFlowId,
      newFlowIndex,
    });
  }
  return { value };
}

/**
 * Parse and validate the model's raw output against the exact input the
 * prompt was built from. Any violation - unparseable JSON, a schema miss, an
 * unknown or non-expense reference, a name collision, a missing or duplicate
 * rule, an orphan flow - REJECTS with a reason (E1: retryable failure, never
 * a silently different build).
 */
export function validateReceiptBudgetBuildResponse(
  rawContent: string,
  input: ReceiptBudgetBuildInput,
): ReceiptBudgetBuildValidation {
  let json: unknown;
  try {
    json = JSON.parse(rawContent);
  } catch {
    return invalid('response is not valid JSON');
  }
  const parsed = ReceiptBudgetBuildResponseSchema.safeParse(json);
  if (!parsed.success) {
    return invalid(`response schema: ${parsed.error.issues[0]?.message}`);
  }
  const response = parsed.data;

  const newCategories = validateNewCategories(response, input);
  if (!newCategories.value) return invalid(newCategories.reason!);
  const flows = validateFlows(response, input);
  if (!flows.value) return invalid(flows.reason!);

  const merchantRules = validateRules(
    'merchant',
    response.merchantRules,
    response.merchantRules.map((rule) => rule.merchant),
    input.merchants.length,
    input.merchants.map((merchant) => merchant.merchant),
    input,
    response.flows.length,
  );
  if (!merchantRules.value) return invalid(merchantRules.reason!);
  const productRules = validateRules(
    'product',
    response.productRules,
    response.productRules.map((rule) => rule.product),
    input.products.length,
    input.products.map((product) => product.product),
    input,
    response.flows.length,
  );
  if (!productRules.value) return invalid(productRules.reason!);

  const rules = [...merchantRules.value, ...productRules.value];
  const targeted = new Set(
    rules
      .map((rule) => rule.newFlowIndex)
      .filter((index): index is number => index !== null),
  );
  for (const flow of flows.value) {
    if (!targeted.has(flow.index)) {
      return invalid(
        `flows[${flow.index - 1}]: "${flow.name}" has no evidence routed to it`,
      );
    }
  }

  return {
    ok: true,
    value: { newCategories: newCategories.value, flows: flows.value, rules },
  };
}
