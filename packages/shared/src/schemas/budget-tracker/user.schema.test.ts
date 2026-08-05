import { describe, expect, it } from 'vitest';
import { isReservedUsername } from './user.schema';

describe('isReservedUsername', () => {
  it('blocks the exact brand names', () => {
    expect(isReservedUsername('eb')).toBe(true);
    expect(isReservedUsername('EB')).toBe(true);
    expect(isReservedUsername('official')).toBe(true);
  });

  it('blocks brand substrings in every separator spelling usernames allow', () => {
    for (const name of [
      'essentialbudget',
      'EssentialBudget',
      'essential_budget',
      'essential-budget',
      'the-essential-budget-fan',
      'ebapp',
      'EB_APP',
      'eb-app',
      'my-eb-app-tips',
    ]) {
      expect(isReservedUsername(name)).toBe(true);
    }
  });

  it('allows ordinary usernames', () => {
    for (const name of [
      'family-demo',
      'sam-patel',
      'budgeteer',
      'ebba',
      'essentials',
    ]) {
      expect(isReservedUsername(name)).toBe(false);
    }
  });
});
