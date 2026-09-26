import { describe, it, expect } from 'vitest';
import {
  BudgetAnalysisResponseSchema,
  BudgetAnalysisAIResponseSchema,
  AnalysisFirstOccurrenceSchema,
  MAX_FIRST_OCCURRENCES,
} from './budget-analysis.schema';

describe('BudgetAnalysisResponseSchema', () => {
  it('should validate a complete response', () => {
    const data = {
      newFlows: [
        {
          nm: 'Gym Membership',
          bnk: 'PLANET FITNESS',
          act: 'Checking',
          amt: 2499,
          freq: 'monthly',
          rng: false,
          typ: 'E',
          pld: 'stream-gym-123',
          reason: 'Detected 3 monthly charges of $24.99',
        },
      ],
      updates: [
        {
          flowId: 'a1b2c3d4-e5f6-4a7b-8c9d-e0f1a2b3c4d5',
          currentAmt: 40000,
          suggestedAmt: 62000,
          reason: 'Grocery spending averaged $620/mo over last 3 months',
        },
      ],
      removals: [
        {
          flowId: 'b2c3d4e5-f6a7-4b8c-9d0e-f1a2b3c4d5e6',
          reason: 'No matching transactions in last 90 days',
        },
      ],
      summary: 'Found 1 new charge, 1 amount increase, 1 inactive item',
    };

    const result = BudgetAnalysisResponseSchema.safeParse(data);
    expect(result.success).toBe(true);
  });

  it('should validate empty suggestions', () => {
    const data = {
      newFlows: [],
      updates: [],
      removals: [],
      summary: 'Your budget is up to date.',
    };

    const result = BudgetAnalysisResponseSchema.safeParse(data);
    expect(result.success).toBe(true);
  });

  it('should accept all frequency types', () => {
    const frequencies = [
      'weekly',
      'biweekly',
      'semi_monthly',
      'monthly',
      'quarterly',
      'annually',
    ];

    for (const freq of frequencies) {
      const data = {
        newFlows: [
          {
            nm: 'Test',
            act: 'Checking',
            amt: 1000,
            freq,
            typ: 'E',
            reason: 'Test',
          },
        ],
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
      newFlows: [
        {
          nm: 'Test',
          act: 'Checking',
          amt: 1000,
          freq: 'daily',
          typ: 'E',
          reason: 'Test',
        },
      ],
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
        newFlows: [
          {
            nm: 'Test',
            act: 'Checking',
            amt: 1000,
            freq: 'monthly',
            typ,
            reason: 'Test',
          },
        ],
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
      newFlows: [
        {
          nm: 'Test',
          act: 'Checking',
          amt: 1000,
          freq: 'monthly',
          typ: 'E',
          reason: 'Test',
          // bnk, rng, pld, cat are all optional
        },
      ],
      updates: [],
      removals: [],
      summary: 'Test',
    };

    const result = BudgetAnalysisResponseSchema.safeParse(data);
    expect(result.success).toBe(true);
  });

  it('should accept an optional cat (category name) on new items', () => {
    const data = {
      newFlows: [
        {
          nm: 'Netflix',
          act: 'Checking',
          cat: 'Streaming',
          amt: 1599,
          freq: 'monthly',
          typ: 'E',
          reason: 'Detected monthly subscription',
        },
      ],
      updates: [],
      removals: [],
      summary: 'Test',
    };

    const result = BudgetAnalysisResponseSchema.safeParse(data);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.newFlows[0].cat).toBe('Streaming');
    }
  });

  it('should reject an empty cat string (cat is min 1 when present)', () => {
    const data = {
      newFlows: [
        {
          nm: 'Netflix',
          act: 'Checking',
          cat: '',
          amt: 1599,
          freq: 'monthly',
          typ: 'E',
          reason: 'Test',
        },
      ],
      updates: [],
      removals: [],
      summary: 'Test',
    };

    expect(BudgetAnalysisResponseSchema.safeParse(data).success).toBe(false);
  });

  it('should require reason on all suggestion types', () => {
    // Missing reason on new item
    const data1 = {
      newFlows: [
        { nm: 'Test', act: 'Checking', amt: 1000, freq: 'monthly', typ: 'E' },
      ],
      updates: [],
      removals: [],
      summary: 'Test',
    };
    expect(BudgetAnalysisResponseSchema.safeParse(data1).success).toBe(false);

    // Missing reason on update
    const data2 = {
      newFlows: [],
      updates: [
        {
          flowId: 'c3d4e5f6-a7b8-4c9d-ae0f-1a2b3c4d5e6f',
          currentAmt: 100,
          suggestedAmt: 200,
        },
      ],
      removals: [],
      summary: 'Test',
    };
    expect(BudgetAnalysisResponseSchema.safeParse(data2).success).toBe(false);

    // Missing reason on removal
    const data3 = {
      newFlows: [],
      updates: [],
      removals: [{ flowId: 'c3d4e5f6-a7b8-4c9d-ae0f-1a2b3c4d5e6f' }],
      summary: 'Test',
    };
    expect(BudgetAnalysisResponseSchema.safeParse(data3).success).toBe(false);
  });

  it('should require summary', () => {
    const data = {
      newFlows: [],
      updates: [],
      removals: [],
    };

    const result = BudgetAnalysisResponseSchema.safeParse(data);
    expect(result.success).toBe(false);
  });

  it('should reject null on optional bnk (strict schema)', () => {
    // Demonstrates the underlying Gemini failure mode that BudgetAnalysisAIResponseSchema fixes:
    // the model returns `null` for optional fields rather than omitting them.
    const data = {
      newFlows: [
        {
          nm: 'Heartland Dental Payroll',
          bnk: null,
          act: 'Checking',
          amt: 385081,
          freq: 'biweekly',
          typ: 'I',
          reason: 'Detected new payroll deposit',
        },
      ],
      updates: [],
      removals: [],
      summary: 'Found 1 new charge',
    };

    expect(BudgetAnalysisResponseSchema.safeParse(data).success).toBe(false);
  });
});

describe('BudgetAnalysisAIResponseSchema', () => {
  it('should accept null on optional bnk by stripping it', () => {
    const data = {
      newFlows: [
        {
          nm: 'Heartland Dental Payroll',
          bnk: null,
          act: 'Checking',
          amt: 385081,
          freq: 'biweekly',
          typ: 'I',
          reason: 'Detected new payroll deposit',
        },
      ],
      updates: [],
      removals: [],
      summary: 'Found 1 new charge',
    };

    const result = BudgetAnalysisAIResponseSchema.safeParse(data);
    expect(result.success).toBe(true);
    if (result.success) {
      // null was stripped, not preserved
      expect(result.data.newFlows[0]).not.toHaveProperty('bnk');
    }
  });

  it('should strip null on optional pld and rng fields', () => {
    const data = {
      newFlows: [
        {
          nm: 'Test',
          bnk: 'MERCHANT',
          act: 'Checking',
          amt: 1000,
          freq: 'monthly',
          rng: null,
          typ: 'E',
          pld: null,
          reason: 'Test',
        },
      ],
      updates: [],
      removals: [],
      summary: 'Test',
    };

    const result = BudgetAnalysisAIResponseSchema.safeParse(data);
    expect(result.success).toBe(true);
  });

  it('should still reject null on required fields', () => {
    // Required strings being null is a real error — the lenient schema should not paper over it.
    const data = {
      newFlows: [
        {
          nm: 'Test',
          act: 'Checking',
          amt: 1000,
          freq: 'monthly',
          typ: 'E',
          reason: null, // required
        },
      ],
      updates: [],
      removals: [],
      summary: 'Test',
    };

    expect(BudgetAnalysisAIResponseSchema.safeParse(data).success).toBe(false);
  });

  it('should strip nulls inside nested arrays', () => {
    const data = {
      newFlows: [
        {
          nm: 'A',
          bnk: null,
          act: 'Checking',
          amt: 100,
          freq: 'monthly',
          typ: 'E',
          reason: 'a',
        },
        {
          nm: 'B',
          bnk: null,
          act: 'Checking',
          amt: 200,
          freq: 'monthly',
          typ: 'E',
          reason: 'b',
        },
      ],
      updates: [],
      removals: [],
      summary: 'Test',
    };

    const result = BudgetAnalysisAIResponseSchema.safeParse(data);
    expect(result.success).toBe(true);
  });

  it('should preserve valid values unchanged', () => {
    const data = {
      newFlows: [
        {
          nm: 'Gym',
          bnk: 'PLANET FITNESS',
          act: 'Checking',
          amt: 2499,
          freq: 'monthly',
          rng: false,
          typ: 'E',
          pld: 'stream-123',
          reason: 'Detected 3 monthly charges',
        },
      ],
      updates: [],
      removals: [],
      summary: 'Found 1 new charge',
    };

    const result = BudgetAnalysisAIResponseSchema.safeParse(data);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.newFlows[0].bnk).toBe('PLANET FITNESS');
      expect(result.data.newFlows[0].pld).toBe('stream-123');
      expect(result.data.newFlows[0].rng).toBe(false);
    }
  });
});

describe('first occurrences (R004)', () => {
  const candidate = {
    txId: 'plaid-tx-abc123',
    nm: 'John Smith',
    bnk: 'JOHN SMITH',
    act: 'Checking',
    amt: 25000,
    typ: 'E',
    date: '2026-08-14',
    reason: 'Seen once in the last 90 days',
  };
  const core = { newFlows: [], updates: [], removals: [], summary: '' };

  it('parses a candidate that has no freq', () => {
    const result = AnalysisFirstOccurrenceSchema.safeParse(candidate);
    expect(result.success).toBe(true);
  });

  it('strips a supplied freq: frequency is unknown by design', () => {
    const result = AnalysisFirstOccurrenceSchema.safeParse({
      ...candidate,
      freq: 'monthly',
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect('freq' in result.data).toBe(false);
      expect(result.data).toEqual(candidate);
    }
  });

  it('rejects a zero, negative or fractional amount (absolute cents)', () => {
    for (const amt of [0, -25000, 12.5]) {
      expect(
        AnalysisFirstOccurrenceSchema.safeParse({ ...candidate, amt }).success,
      ).toBe(false);
    }
  });

  it('requires a YYYY-MM-DD date and an I/E type', () => {
    for (const date of ['2026-8-14', '2026-08-14T12:00:00Z', '08/14/2026']) {
      expect(
        AnalysisFirstOccurrenceSchema.safeParse({ ...candidate, date }).success,
      ).toBe(false);
    }
    expect(
      AnalysisFirstOccurrenceSchema.safeParse({ ...candidate, typ: 'X' })
        .success,
    ).toBe(false);
  });

  it('carries candidates and the truncation flag on the full response', () => {
    const result = BudgetAnalysisResponseSchema.safeParse({
      ...core,
      firstOccurrences: [candidate],
      firstOccurrencesTruncated: true,
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.firstOccurrences).toEqual([candidate]);
      expect(result.data.firstOccurrencesTruncated).toBe(true);
    }
  });

  it('leaves both fields optional, so existing responses still parse', () => {
    const result = BudgetAnalysisResponseSchema.safeParse(core);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.firstOccurrences).toBeUndefined();
      expect(result.data.firstOccurrencesTruncated).toBeUndefined();
    }
  });

  it(`caps the list at ${MAX_FIRST_OCCURRENCES}`, () => {
    const many = Array.from({ length: MAX_FIRST_OCCURRENCES + 1 }, (_, i) => ({
      ...candidate,
      txId: `tx-${i}`,
    }));
    expect(
      BudgetAnalysisResponseSchema.safeParse({
        ...core,
        firstOccurrences: many.slice(0, MAX_FIRST_OCCURRENCES),
      }).success,
    ).toBe(true);
    expect(
      BudgetAnalysisResponseSchema.safeParse({
        ...core,
        firstOccurrences: many,
      }).success,
    ).toBe(false);
  });

  it('the AI schema strips an injected firstOccurrences and truncation flag', () => {
    // A model's output is parsed with the AI schema, which is built on the
    // core fields only: candidates can come from bank data, never a model.
    const result = BudgetAnalysisAIResponseSchema.safeParse({
      ...core,
      firstOccurrences: [candidate],
      firstOccurrencesTruncated: true,
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect('firstOccurrences' in result.data).toBe(false);
      expect('firstOccurrencesTruncated' in result.data).toBe(false);
    }
  });
});
