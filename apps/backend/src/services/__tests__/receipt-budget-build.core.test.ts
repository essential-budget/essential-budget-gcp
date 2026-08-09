/**
 * Sync engine build contract (receipt sync v2, slice S2; E1/E2/E4/E8): prompt
 * assembly and the strict validator. The validator writes budget structure at
 * apply time, so every rejection path is pinned: an invalid response must be
 * a retryable failure (E1), never a degraded or silently different build.
 */

import { describe, expect, it } from 'bun:test';
import {
  buildReceiptBudgetBuildMessages,
  receiptBudgetBuildJsonSchema,
  validateReceiptBudgetBuildResponse,
  type ReceiptBudgetBuildInput,
} from '../receipt-budget-build.core';

const input: ReceiptBudgetBuildInput = {
  categories: [
    { id: 'cat-income', nm: 'Income', parentId: null, typ: 'I' },
    { id: 'cat-food', nm: 'Food', parentId: null, typ: 'E' },
    { id: 'cat-groceries', nm: 'Groceries', parentId: 'cat-food', typ: 'E' },
    { id: 'cat-transfers', nm: 'Transfers', parentId: null, typ: 'T' },
  ],
  flows: [
    {
      id: 'flow-groceries',
      nm: 'Groceries',
      categoryNm: 'Groceries',
      typ: 'E',
    },
    {
      id: 'flow-savings',
      nm: 'Savings Transfer',
      categoryNm: 'Transfers',
      typ: 'T',
    },
  ],
  merchants: [
    {
      merchant: 'green-basket-market',
      nm: 'Green Basket Market',
      receiptCount: 9,
      firstDate: '2026-06-01',
      lastDate: '2026-07-27',
      typicalGapDays: 7,
      totalCents: 41220,
      sampleProducts: ['Milk', 'Bread'],
    },
    {
      merchant: 'oakline-furniture-outlet',
      nm: 'Oakline Furniture Outlet',
      receiptCount: 1,
      firstDate: '2026-07-02',
      lastDate: '2026-07-02',
      typicalGapDays: null,
      totalCents: 64999,
      sampleProducts: ['Patio chair set'],
    },
  ],
  products: [
    {
      product: 'dog-food-24lb',
      nm: 'Dog food 24 lb',
      occurrenceCount: 4,
      firstDate: '2026-05-02',
      lastDate: '2026-07-25',
      typicalGapDays: 28,
      totalCents: 21960,
      seenAt: ['Green Basket Market'],
    },
  ],
};

/** A fully valid response for `input`, cloned and mutated per test. */
function validResponse() {
  return {
    newCategories: [
      { name: 'Pets', parentExisting: 0, parentNew: 0 },
      { name: 'Dog Care', parentExisting: 0, parentNew: 1 },
    ],
    flows: [
      {
        name: 'Weekly Groceries',
        existingCategory: 3,
        newCategory: 0,
        cadence: 'weekly',
        amountBasis: 'variable',
      },
      {
        name: 'Dog Food',
        existingCategory: 0,
        newCategory: 2,
        cadence: 'monthly',
        amountBasis: 'variable',
      },
    ],
    merchantRules: [
      { merchant: 1, existingFlow: 0, newFlow: 1 },
      { merchant: 2, existingFlow: 0, newFlow: 0 },
    ],
    productRules: [{ product: 1, existingFlow: 0, newFlow: 2 }],
  };
}

function validate(
  mutate: (response: ReturnType<typeof validResponse>) => void,
) {
  const response = validResponse();
  mutate(response);
  return validateReceiptBudgetBuildResponse(JSON.stringify(response), input);
}

describe('buildReceiptBudgetBuildMessages', () => {
  const messages = buildReceiptBudgetBuildMessages(input);
  const system = messages[0]!.content;
  const user = messages[1]!.content;

  it('numbers the user chart with subcategory paths and type labels', () => {
    expect(messages).toHaveLength(2);
    expect(messages[0]!.role).toBe('system');
    expect(messages[1]!.role).toBe('user');
    expect(user).toContain('1. "Income" (income)');
    expect(user).toContain('3. "Food > Groceries" (expense)');
    expect(user).toContain('4. "Transfers" (transfer)');
  });

  it('numbers existing flows and residue evidence with integer-cent context', () => {
    expect(user).toContain('1. "Groceries" - category "Groceries" (E)');
    expect(user).toContain('2. "Savings Transfer"');
    expect(user).toContain(
      '1. "Green Basket Market" - 9 receipt(s) from 2026-06-01 to 2026-07-27, typically 7 days apart, 41220 cents total; sells: Milk, Bread',
    );
    expect(user).toContain('no spacing evidence');
    expect(user).toContain(
      '1. "Dog food 24 lb" - bought 4 time(s) from 2026-05-02 to 2026-07-25, typically 28 days apart, 21960 cents total; seen at: Green Basket Market',
    );
    // Amounts stay integer cents: never a formatted dollar string.
    expect(user).not.toContain('$');
  });

  it('carries the canonical tree as an UN-numbered example only (E2/E3)', () => {
    expect(system).toContain('EXAMPLE (not selectable');
    expect(system).toContain(
      '- Utilities: Electric, Water, Natural Gas, Internet, Phone',
    );
    // Example lines are bulleted, never numbered, so they cannot be selected.
    expect(system).not.toMatch(/\d+\. "Utilities"/);
    // The income group is not a spending example.
    expect(system).not.toMatch(/^- Income/m);
  });

  it('renders empty sections explicitly instead of dropping them', () => {
    const empty = buildReceiptBudgetBuildMessages({
      categories: [],
      flows: [],
      merchants: [],
      products: [],
    });
    expect(empty[1]!.content).toContain('(none yet)');
    expect(empty[1]!.content).toContain('(none)');
  });

  it('exports a structure-only Gemini schema derived from the shared contract', () => {
    const json = JSON.stringify(receiptBudgetBuildJsonSchema);
    expect(json).toContain('"newCategories"');
    expect(json).toContain('"merchantRules"');
    expect(json).not.toContain('"maxLength"');
    expect(json).not.toContain('"minimum"');
  });
});

describe('validateReceiptBudgetBuildResponse', () => {
  it('accepts a complete response and resolves every reference to real ids', () => {
    const result = validateReceiptBudgetBuildResponse(
      JSON.stringify(validResponse()),
      input,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.newCategories).toEqual([
      { index: 1, name: 'Pets', parentCategoryId: null, parentNewIndex: null },
      { index: 2, name: 'Dog Care', parentCategoryId: null, parentNewIndex: 1 },
    ]);
    expect(result.value.flows[0]).toEqual({
      index: 1,
      name: 'Weekly Groceries',
      categoryId: 'cat-groceries',
      newCategoryIndex: null,
      cadence: 'weekly',
      amountBasis: 'variable',
    });
    expect(result.value.flows[1]!.newCategoryIndex).toBe(2);
    expect(result.value.rules).toEqual([
      {
        kind: 'merchant',
        key: 'green-basket-market',
        existingFlowId: null,
        newFlowIndex: 1,
      },
      {
        kind: 'merchant',
        key: 'oakline-furniture-outlet',
        existingFlowId: null,
        newFlowIndex: null,
      },
      {
        kind: 'product',
        key: 'dog-food-24lb',
        existingFlowId: null,
        newFlowIndex: 2,
      },
    ]);
  });

  it('resolves an appended category under an existing top-level expense parent', () => {
    const result = validate((response) => {
      response.newCategories[1] = {
        name: 'Dog Care',
        parentExisting: 2,
        parentNew: 0,
      };
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.newCategories[1]).toEqual({
      index: 2,
      name: 'Dog Care',
      parentCategoryId: 'cat-food',
      parentNewIndex: null,
    });
  });

  it('accepts a rule routed to an existing expense flow, resolved to its id', () => {
    const result = validate((response) => {
      response.flows.splice(1, 1);
      response.newCategories = [];
      response.flows[0] = {
        ...response.flows[0]!,
        existingCategory: 3,
        newCategory: 0,
      };
      response.merchantRules = [
        { merchant: 1, existingFlow: 1, newFlow: 0 },
        { merchant: 2, existingFlow: 0, newFlow: 0 },
      ];
      response.productRules = [{ product: 1, existingFlow: 0, newFlow: 1 }];
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.rules[0]!.existingFlowId).toBe('flow-groceries');
  });

  it('rejects unparseable JSON and unknown keys (strict schema)', () => {
    expect(
      validateReceiptBudgetBuildResponse('I cannot help with that', input).ok,
    ).toBe(false);
    const withExtra = { ...validResponse(), amounts: [] };
    const result = validateReceiptBudgetBuildResponse(
      JSON.stringify(withExtra),
      input,
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toContain('response schema');
  });

  it('rejects unknown category references (both placement kinds)', () => {
    const outOfRange = validate((response) => {
      response.flows[0]!.existingCategory = 99;
    });
    expect(outOfRange).toEqual({
      ok: false,
      reason: 'flows[0]: unknown category 99',
    });
    const unknownNew = validate((response) => {
      response.flows[1]!.newCategory = 7;
    });
    expect(unknownNew).toEqual({
      ok: false,
      reason: 'flows[1]: unknown new category 7',
    });
  });

  it('rejects placements into non-expense categories and flows', () => {
    const income = validate((response) => {
      response.flows[0]!.existingCategory = 1;
    });
    expect(income.ok).toBe(false);
    if (!income.ok) expect(income.reason).toContain('not an expense category');
    const transferFlow = validate((response) => {
      response.merchantRules[0] = { merchant: 1, existingFlow: 2, newFlow: 0 };
    });
    expect(transferFlow.ok).toBe(false);
    if (!transferFlow.ok) {
      expect(transferFlow.reason).toContain('not an expense flow');
    }
  });

  it('rejects a flow with neither or both placements', () => {
    const neither = validate((response) => {
      response.flows[0] = {
        ...response.flows[0]!,
        existingCategory: 0,
        newCategory: 0,
      };
    });
    expect(neither.ok).toBe(false);
    const both = validate((response) => {
      response.flows[0] = {
        ...response.flows[0]!,
        existingCategory: 3,
        newCategory: 1,
      };
    });
    expect(both.ok).toBe(false);
    const blank = validate((response) => {
      response.flows[0]!.name = '   ';
    });
    expect(blank).toEqual({ ok: false, reason: 'flows[0]: blank name' });
  });

  it('rejects appended-category name collisions, chart-wide and within the response', () => {
    const existing = validate((response) => {
      response.newCategories[0]!.name = 'groceries';
    });
    expect(existing.ok).toBe(false);
    if (!existing.ok) expect(existing.reason).toContain('already exists');
    const duplicate = validate((response) => {
      response.newCategories[1]!.name = ' PETS ';
      response.newCategories[1]!.parentNew = 0;
    });
    expect(duplicate.ok).toBe(false);
    if (!duplicate.ok) expect(duplicate.reason).toContain('duplicate name');
    const blank = validate((response) => {
      response.newCategories[0]!.name = '  ';
    });
    expect(blank.ok).toBe(false);
  });

  it('enforces the two-level chart on appended categories', () => {
    const twoParents = validate((response) => {
      response.newCategories[1] = {
        name: 'Dog Care',
        parentExisting: 2,
        parentNew: 1,
      };
    });
    expect(twoParents.ok).toBe(false);
    if (!twoParents.ok) expect(twoParents.reason).toContain('two parents');
    const subParent = validate((response) => {
      // Groceries (3) is itself a subcategory: cannot parent a new one.
      response.newCategories[1] = {
        name: 'Dog Care',
        parentExisting: 3,
        parentNew: 0,
      };
    });
    expect(subParent.ok).toBe(false);
    if (!subParent.ok) expect(subParent.reason).toContain('not top-level');
    const nonExpenseParent = validate((response) => {
      response.newCategories[1] = {
        name: 'Dog Care',
        parentExisting: 4,
        parentNew: 0,
      };
    });
    expect(nonExpenseParent.ok).toBe(false);
    const selfParent = validate((response) => {
      response.newCategories[1] = {
        name: 'Dog Care',
        parentExisting: 0,
        parentNew: 2,
      };
    });
    expect(selfParent.ok).toBe(false);
    const newParentNotTopLevel = validate((response) => {
      response.newCategories.push({
        name: 'Puppy Chow',
        parentExisting: 0,
        parentNew: 2,
      });
      response.flows[1]!.newCategory = 3;
    });
    expect(newParentNotTopLevel.ok).toBe(false);
    if (!newParentNotTopLevel.ok) {
      expect(newParentNotTopLevel.reason).toContain('two levels');
    }
    const unknownExistingParent = validate((response) => {
      response.newCategories[0] = {
        name: 'Pets',
        parentExisting: 42,
        parentNew: 0,
      };
    });
    expect(unknownExistingParent.ok).toBe(false);
    const unknownNewParent = validate((response) => {
      response.newCategories[1] = {
        name: 'Dog Care',
        parentExisting: 0,
        parentNew: 9,
      };
    });
    expect(unknownNewParent.ok).toBe(false);
  });

  it('requires exactly one rule per residue item (missing, duplicate, unknown)', () => {
    const missing = validate((response) => {
      response.merchantRules.pop();
    });
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.reason).toContain('expected exactly 2');
    const duplicate = validate((response) => {
      response.merchantRules[1] = { merchant: 1, existingFlow: 0, newFlow: 0 };
    });
    expect(duplicate.ok).toBe(false);
    if (!duplicate.ok) expect(duplicate.reason).toContain('duplicate merchant');
    const unknown = validate((response) => {
      response.productRules[0] = { product: 5, existingFlow: 0, newFlow: 2 };
    });
    expect(unknown).toEqual({
      ok: false,
      reason: 'productRules[0]: unknown product 5',
    });
    const extraProducts = validate((response) => {
      response.productRules.push({ product: 1, existingFlow: 0, newFlow: 2 });
    });
    expect(extraProducts.ok).toBe(false);
  });

  it('rejects rules with two targets or unknown flow references', () => {
    const twoTargets = validate((response) => {
      response.merchantRules[0] = { merchant: 1, existingFlow: 1, newFlow: 1 };
    });
    expect(twoTargets.ok).toBe(false);
    if (!twoTargets.ok) expect(twoTargets.reason).toContain('two flow targets');
    const unknownExisting = validate((response) => {
      response.merchantRules[0] = { merchant: 1, existingFlow: 9, newFlow: 0 };
    });
    expect(unknownExisting.ok).toBe(false);
    const unknownNew = validate((response) => {
      response.productRules[0] = { product: 1, existingFlow: 0, newFlow: 9 };
    });
    expect(unknownNew).toEqual({
      ok: false,
      reason: 'productRules[0]: unknown new flow 9',
    });
  });

  it('rejects a proposed flow no evidence routes to (orphan)', () => {
    const orphan = validate((response) => {
      // Route the product to the first flow too, leaving flow 2 orphaned.
      response.productRules[0] = { product: 1, existingFlow: 0, newFlow: 1 };
    });
    expect(orphan.ok).toBe(false);
    if (!orphan.ok) {
      expect(orphan.reason).toContain('no evidence routed to it');
    }
  });
});
