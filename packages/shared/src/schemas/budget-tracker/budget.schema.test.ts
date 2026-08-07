import { describe, it, expect } from 'vitest';
import {
  BudgetSchema,
  CreateBudgetSchema,
  UpdateBudgetSchema,
} from './budget.schema';
import { DEFAULT_RECEIPTS_FIRST_BUDGET_NAME } from '../../constants';

/**
 * Receipt-based budgeting slice 1 (plan 2026-08-06, D2): the API schema
 * carries receiptsFirst on budgets, accepts it at creation, and refuses to
 * carry it through the update path (the flag is set once, never flipped).
 */

describe('BudgetSchema.receiptsFirst', () => {
  it('round-trips receiptsFirst on a budget', () => {
    const parsed = BudgetSchema.parse({
      id: 'b-1',
      nm: 'My Budget',
      upd: '2026-08-06T12:00:00.000Z',
      receiptsFirst: true,
    });
    expect(parsed.receiptsFirst).toBe(true);
  });

  it('stays optional: classic budgets parse without it', () => {
    const parsed = BudgetSchema.parse({
      id: 'b-1',
      nm: 'My Budget',
      upd: '2026-08-06T12:00:00.000Z',
    });
    expect(parsed.receiptsFirst).toBeUndefined();
  });

  it('rejects non-boolean values', () => {
    const result = BudgetSchema.safeParse({
      id: 'b-1',
      nm: 'My Budget',
      upd: '2026-08-06T12:00:00.000Z',
      receiptsFirst: 'yes',
    });
    expect(result.success).toBe(false);
  });
});

describe('CreateBudgetSchema.receiptsFirst', () => {
  it('accepts the flag at creation (the receipt-first entry points)', () => {
    const parsed = CreateBudgetSchema.parse({
      nm: 'My Budget',
      receiptsFirst: true,
    });
    expect(parsed.receiptsFirst).toBe(true);
  });

  it('pins the D1 default container name and accepts it at creation', () => {
    // Locked product copy (plan 2026-08-06, D1): every receipt-first entry
    // point prefills this exact name when the user does not type one.
    expect(DEFAULT_RECEIPTS_FIRST_BUDGET_NAME).toBe('My Budget');
    const parsed = CreateBudgetSchema.parse({
      nm: DEFAULT_RECEIPTS_FIRST_BUDGET_NAME,
      receiptsFirst: true,
    });
    expect(parsed.nm).toBe('My Budget');
  });

  it('leaves the flag unset when omitted (classic create unchanged)', () => {
    const parsed = CreateBudgetSchema.parse({ nm: 'My Budget' });
    expect(parsed.receiptsFirst).toBeUndefined();
  });
});

describe('UpdateBudgetSchema excludes receiptsFirst (D2: never flipped)', () => {
  it('strips receiptsFirst from update payloads', () => {
    const parsed = UpdateBudgetSchema.parse({
      nm: 'Renamed',
      receiptsFirst: true,
    });
    expect('receiptsFirst' in parsed).toBe(false);
  });

  it('has no receiptsFirst key in its shape', () => {
    expect(
      Object.keys(UpdateBudgetSchema.shape).includes('receiptsFirst'),
    ).toBe(false);
  });
});
