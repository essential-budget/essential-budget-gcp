import { describe, it, expect } from 'vitest';
import { BudgetAnalysisResponseSchema } from './budget-analysis.schema';

describe('BudgetAnalysisResponseSchema', () => {
  it('should validate a complete response', () => {
    const data = {
      newItems: [{
        nm: 'Gym Membership',
        bnk: 'PLANET FITNESS',
        act: 'Checking',
        amt: 2499,
        freq: 'monthly',
        trk: false,
        typ: 'E',
        pld: 'stream-gym-123',
        reason: 'Detected 3 monthly charges of $24.99',
      }],
      updates: [{
        itemId: 'a1b2c3d4-e5f6-4a7b-8c9d-e0f1a2b3c4d5',
        currentAmt: 40000,
        suggestedAmt: 62000,
        reason: 'Grocery spending averaged $620/mo over last 3 months',
      }],
      removals: [{
        itemId: 'b2c3d4e5-f6a7-4b8c-9d0e-f1a2b3c4d5e6',
        reason: 'No matching transactions in last 90 days',
      }],
      summary: 'Found 1 new charge, 1 amount increase, 1 inactive item',
    };

    const result = BudgetAnalysisResponseSchema.safeParse(data);
    expect(result.success).toBe(true);
  });

  it('should validate empty suggestions', () => {
    const data = {
      newItems: [],
      updates: [],
      removals: [],
      summary: 'Your budget is up to date.',
    };

    const result = BudgetAnalysisResponseSchema.safeParse(data);
    expect(result.success).toBe(true);
  });

  it('should accept all frequency types', () => {
    const frequencies = ['weekly', 'biweekly', 'semi_monthly', 'monthly', 'quarterly', 'annually'];

    for (const freq of frequencies) {
      const data = {
        newItems: [{ nm: 'Test', act: 'Checking', amt: 1000, freq, typ: 'E', reason: 'Test' }],
        updates: [],
        removals: [],
        summary: 'Test',
      };
      const result = BudgetAnalysisResponseSchema.safeParse(data);
      expect(result.success).toBe(true);
    }
  });

  it('should reject invalid frequency', () => {
    const data = {
      newItems: [{ nm: 'Test', act: 'Checking', amt: 1000, freq: 'daily', typ: 'E', reason: 'Test' }],
      updates: [],
      removals: [],
      summary: 'Test',
    };

    const result = BudgetAnalysisResponseSchema.safeParse(data);
    expect(result.success).toBe(false);
  });

  it('should accept income and expense types', () => {
    for (const typ of ['I', 'E']) {
      const data = {
        newItems: [{ nm: 'Test', act: 'Checking', amt: 1000, freq: 'monthly', typ, reason: 'Test' }],
        updates: [],
        removals: [],
        summary: 'Test',
      };
      const result = BudgetAnalysisResponseSchema.safeParse(data);
      expect(result.success).toBe(true);
    }
  });

  it('should allow optional fields on new items', () => {
    const data = {
      newItems: [{
        nm: 'Test',
        act: 'Checking',
        amt: 1000,
        freq: 'monthly',
        typ: 'E',
        reason: 'Test',
        // bnk, trk, pld are all optional
      }],
      updates: [],
      removals: [],
      summary: 'Test',
    };

    const result = BudgetAnalysisResponseSchema.safeParse(data);
    expect(result.success).toBe(true);
  });

  it('should require reason on all suggestion types', () => {
    // Missing reason on new item
    const data1 = {
      newItems: [{ nm: 'Test', act: 'Checking', amt: 1000, freq: 'monthly', typ: 'E' }],
      updates: [],
      removals: [],
      summary: 'Test',
    };
    expect(BudgetAnalysisResponseSchema.safeParse(data1).success).toBe(false);

    // Missing reason on update
    const data2 = {
      newItems: [],
      updates: [{ itemId: 'c3d4e5f6-a7b8-4c9d-ae0f-1a2b3c4d5e6f', currentAmt: 100, suggestedAmt: 200 }],
      removals: [],
      summary: 'Test',
    };
    expect(BudgetAnalysisResponseSchema.safeParse(data2).success).toBe(false);

    // Missing reason on removal
    const data3 = {
      newItems: [],
      updates: [],
      removals: [{ itemId: 'c3d4e5f6-a7b8-4c9d-ae0f-1a2b3c4d5e6f' }],
      summary: 'Test',
    };
    expect(BudgetAnalysisResponseSchema.safeParse(data3).success).toBe(false);
  });

  it('should require summary', () => {
    const data = {
      newItems: [],
      updates: [],
      removals: [],
    };

    const result = BudgetAnalysisResponseSchema.safeParse(data);
    expect(result.success).toBe(false);
  });
});
