import { describe, it, expect } from 'vitest';
import { TransactionAnalysisService } from './TransactionAnalysisService';

function makeBudgetJson(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    backupDate: '2026-07-01',
    backupType: 'complete',
    budget: { nm: 'Test Budget', cur: 'USD' },
    accounts: [{ nm: 'Checking', icn: 'Wallet', bal: 100000 }],
    categories: [{ nm: 'Housing', typ: 'E', icn: 'House' }],
    items: [
      {
        nm: 'Rent',
        act: 'Checking',
        cat: 'Housing',
        sch: [
          {
            amt: 150000,
            rep: true,
            weekly: false,
            dts: [1],
            beg: '2026-07-01',
          },
        ],
      },
    ],
    ...overrides,
  });
}

describe('TransactionAnalysisService.validateAIResponse', () => {
  const service = TransactionAnalysisService.getInstance();

  it('accepts a valid response and corrects budget name/currency', () => {
    const result = service.validateAIResponse(
      makeBudgetJson(),
      ['Checking'],
      'My Real Name',
      'EUR',
    );
    expect(result.errors).toBeUndefined();
    expect(result.data).not.toBeNull();
    expect(result.data!.budget.nm).toBe('My Real Name');
    expect(result.data!.budget.cur).toBe('EUR');
  });

  it('account-name mismatch feedback speaks budget flows, not budget items (slice 3.3)', () => {
    const result = service.validateAIResponse(makeBudgetJson(), [
      'Wells Fargo Checking',
    ]);
    expect(result.data).toBeNull();
    expect(result.errors).toBeDefined();
    const feedback = result.errors!.join('\n');
    expect(feedback).toContain('ACCOUNT NAME VALIDATION FAILED:');
    expect(feedback).toContain(
      '- Budget flows (the "items" array) must reference the correct accountName to track properly',
    );
    expect(feedback).not.toMatch(/budget items/i);
    // The wire key stays visible so the model still targets the right array
    expect(feedback).toContain('"items"');
  });

  it('suffixes duplicate flow names that live in different accounts', () => {
    const json = makeBudgetJson({
      accounts: [
        { nm: 'Checking', icn: 'Wallet' },
        { nm: 'Savings', icn: 'PiggyBank' },
      ],
      items: [
        {
          nm: 'Groceries',
          act: 'Checking',
          cat: 'Housing',
          sch: [
            {
              amt: 5000,
              rep: true,
              weekly: false,
              dts: [1],
              beg: '2026-07-01',
            },
          ],
        },
        {
          nm: 'Groceries',
          act: 'Savings',
          cat: 'Housing',
          sch: [
            {
              amt: 7000,
              rep: true,
              weekly: false,
              dts: [1],
              beg: '2026-07-01',
            },
          ],
        },
      ],
    });

    const result = service.validateAIResponse(json, ['Checking', 'Savings']);
    expect(result.data).not.toBeNull();
    const names = result.data!.flows.map((f) => f.nm).sort();
    expect(names).toEqual(['Groceries - Checking', 'Groceries - Savings']);
  });

  it('keeps duplicate flow names within the SAME account untouched', () => {
    const json = makeBudgetJson({
      items: [
        {
          nm: 'Utilities',
          act: 'Checking',
          cat: 'Housing',
          sch: [
            {
              amt: 5000,
              rep: true,
              weekly: false,
              dts: [1],
              beg: '2026-07-01',
            },
          ],
        },
        {
          nm: 'Utilities',
          act: 'Checking',
          cat: 'Housing',
          sch: [
            {
              amt: 3000,
              rep: true,
              weekly: false,
              dts: [15],
              beg: '2026-07-15',
            },
          ],
        },
      ],
    });

    const result = service.validateAIResponse(json, ['Checking']);
    expect(result.data).not.toBeNull();
    expect(result.data!.flows.map((f) => f.nm)).toEqual([
      'Utilities',
      'Utilities',
    ]);
  });

  it('returns formatted schema errors for invalid payloads', () => {
    const result = service.validateAIResponse(
      JSON.stringify({ backupType: 'complete' }),
    );
    expect(result.data).toBeNull();
    expect(result.errors!.length).toBeGreaterThan(0);
  });
});
