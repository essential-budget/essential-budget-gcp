/**
 * mergePlaidFlowsIntoAIResponse (pure) over the parsed canonical budget-data
 * shape (the `flows` array key, Item -> Flow rename slice 5.1): pre-created
 * Plaid stream items merge IN FRONT of the AI flows, missing categories are
 * added, and category names re-map onto the AI's casing.
 */

import { describe, it, expect } from 'bun:test';

process.env.DATABASE_URL ||= 'postgresql://localhost:5432/unused';
process.env.FIREBASE_PROJECT_ID ||= 'test-project';
process.env.FRONTEND_URL ||= 'http://localhost:3000';
process.env.NODE_ENV ||= 'test';

const { mergePlaidFlowsIntoAIResponse } = await import(
  '../plaid-budget.helpers'
);

type InMemoryItem = Parameters<typeof mergePlaidFlowsIntoAIResponse>[1][0];
type InMemoryCategory =
  Parameters<typeof mergePlaidFlowsIntoAIResponse>[2] extends Map<
    string,
    infer V
  >
    ? V
    : never;

const aiData = () => ({
  categories: [{ nm: 'Subscriptions' }],
  flows: [{ nm: 'Netflix', cat: 'Subscriptions' }],
});

const preCreated = (over: Partial<InMemoryItem> = {}) =>
  ({
    nm: 'Paycheck',
    act: 'Checking',
    cat: 'income',
    sch: [],
    ...over,
  }) as InMemoryItem;

describe('mergePlaidFlowsIntoAIResponse (canonical flows key)', () => {
  it('returns the AI data untouched when nothing was pre-created', () => {
    const data = aiData();
    expect(mergePlaidFlowsIntoAIResponse(data, [], new Map())).toBe(data);
  });

  it('prepends pre-created flows, adds their missing categories, and re-maps casing', () => {
    const cats = new Map<string, InMemoryCategory>([
      ['income', { nm: 'Income' } as InMemoryCategory],
      // Same name as an AI category, different casing -> NOT duplicated.
      ['subscriptions', { nm: 'SUBSCRIPTIONS' } as InMemoryCategory],
    ]);
    const merged = mergePlaidFlowsIntoAIResponse(
      aiData(),
      [preCreated(), preCreated({ nm: 'Gym', cat: 'SUBSCRIPTIONS' })],
      cats,
    );

    // Missing category added once; the AI's existing category not duplicated.
    expect(merged.categories.map((c) => c.nm)).toEqual([
      'Subscriptions',
      'Income',
    ]);
    // Pre-created flows come first, then the AI flows.
    expect(merged.flows.map((f) => (f as { nm: string }).nm)).toEqual([
      'Paycheck',
      'Gym',
      'Netflix',
    ]);
    // The pre-created flow's category re-mapped onto the AI's casing.
    expect((merged.flows[1] as { cat: string }).cat).toBe('Subscriptions');
    expect((merged.flows[0] as { cat: string }).cat).toBe('Income');
  });
});
