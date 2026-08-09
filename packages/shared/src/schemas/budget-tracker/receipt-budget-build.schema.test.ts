import { describe, it, expect } from 'vitest';
import {
  BuildAmountBasisSchema,
  BuildCadenceSchema,
  RECEIPT_BUILD_AMOUNT_BASES,
  RECEIPT_BUILD_CADENCES,
  ReceiptBudgetBuildResponseSchema,
} from './receipt-budget-build.schema';

/**
 * Receipt-based budgeting v2 slice S2 (plan 2026-08-08, E1/E2/E4/E8): the
 * strict wire contract the Sync engine's model must emit. The schema is the
 * first of two gates - it rejects malformed structure outright; the backend
 * validator (`receipt-budget-build.core.ts`) then enforces the cross-field
 * rules against the user's actual chart.
 */

const validResponse = {
  newCategories: [{ name: 'Pets', parentExisting: 0, parentNew: 0 }],
  flows: [
    {
      name: 'Pet Supplies',
      existingCategory: 0,
      newCategory: 1,
      cadence: 'monthly',
      amountBasis: 'variable',
    },
  ],
  merchantRules: [{ merchant: 1, existingFlow: 0, newFlow: 1 }],
  productRules: [{ product: 1, existingFlow: 0, newFlow: 0 }],
};

describe('ReceiptBudgetBuildResponseSchema', () => {
  it('parses a complete response with an appended category and a skip rule', () => {
    const parsed = ReceiptBudgetBuildResponseSchema.parse(validResponse);
    expect(parsed.newCategories[0].name).toBe('Pets');
    expect(parsed.flows[0].cadence).toBe('monthly');
    expect(parsed.flows[0].amountBasis).toBe('variable');
    // Both references zero = "do not budget this" (still a durable rule, E8).
    expect(parsed.productRules[0].existingFlow).toBe(0);
    expect(parsed.productRules[0].newFlow).toBe(0);
  });

  it('parses an empty response (zero-residue syncs never reach the model, but the shape is total)', () => {
    const parsed = ReceiptBudgetBuildResponseSchema.parse({
      newCategories: [],
      flows: [],
      merchantRules: [],
      productRules: [],
    });
    expect(parsed.flows).toHaveLength(0);
  });

  it('rejects unknown keys at every level (strict contract)', () => {
    expect(
      ReceiptBudgetBuildResponseSchema.safeParse({
        ...validResponse,
        amounts: [],
      }).success,
    ).toBe(false);
    expect(
      ReceiptBudgetBuildResponseSchema.safeParse({
        ...validResponse,
        flows: [{ ...validResponse.flows[0], amountCents: 1200 }],
      }).success,
    ).toBe(false);
    expect(
      ReceiptBudgetBuildResponseSchema.safeParse({
        ...validResponse,
        merchantRules: [{ merchant: 1, existingFlow: 0, newFlow: 1, id: 'x' }],
      }).success,
    ).toBe(false);
  });

  it('rejects missing sections and malformed references', () => {
    const { productRules: _dropped, ...withoutProducts } = validResponse;
    expect(
      ReceiptBudgetBuildResponseSchema.safeParse(withoutProducts).success,
    ).toBe(false);
    // References are 1-based positive integers ("0" = none); negatives and
    // fractions are structural garbage, rejected before validation.
    expect(
      ReceiptBudgetBuildResponseSchema.safeParse({
        ...validResponse,
        flows: [{ ...validResponse.flows[0], existingCategory: -1 }],
      }).success,
    ).toBe(false);
    expect(
      ReceiptBudgetBuildResponseSchema.safeParse({
        ...validResponse,
        merchantRules: [{ merchant: 1.5, existingFlow: 0, newFlow: 1 }],
      }).success,
    ).toBe(false);
    // A rule must name its residue item: merchant 0 has no referent.
    expect(
      ReceiptBudgetBuildResponseSchema.safeParse({
        ...validResponse,
        merchantRules: [{ merchant: 0, existingFlow: 0, newFlow: 1 }],
      }).success,
    ).toBe(false);
  });

  it('rejects cadences and amount bases outside the locked vocabularies', () => {
    expect(BuildCadenceSchema.safeParse('daily').success).toBe(false);
    expect(BuildAmountBasisSchema.safeParse('median').success).toBe(false);
    expect(
      ReceiptBudgetBuildResponseSchema.safeParse({
        ...validResponse,
        flows: [{ ...validResponse.flows[0], cadence: 'biweekly' }],
      }).success,
    ).toBe(false);
  });

  it('locks the cadence and amount-basis vocabularies (E4/E6)', () => {
    expect(RECEIPT_BUILD_CADENCES).toEqual([
      'weekly',
      'monthly',
      'quarterly',
      'yearly',
    ]);
    expect(RECEIPT_BUILD_AMOUNT_BASES).toEqual(['fixed', 'variable']);
  });

  it('rejects category names outside the product limit (50 chars, matching nameSchema)', () => {
    expect(
      ReceiptBudgetBuildResponseSchema.safeParse({
        ...validResponse,
        newCategories: [
          { name: 'x'.repeat(51), parentExisting: 0, parentNew: 0 },
        ],
      }).success,
    ).toBe(false);
    expect(
      ReceiptBudgetBuildResponseSchema.safeParse({
        ...validResponse,
        newCategories: [{ name: '', parentExisting: 0, parentNew: 0 }],
      }).success,
    ).toBe(false);
  });
});
