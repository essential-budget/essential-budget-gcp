import { describe, it, expect } from 'vitest';
import { buildCompareBudgetSummary } from './compareBudgetSummary';

describe('buildCompareBudgetSummary', () => {
  it('returns empty string when nothing was found', () => {
    expect(buildCompareBudgetSummary(0, 0, 0)).toBe('');
  });

  it('speaks Flow for removals (Item -> Flow rename, slice 3.3)', () => {
    expect(buildCompareBudgetSummary(0, 0, 1)).toBe('Found 1 inactive flow.');
    expect(buildCompareBudgetSummary(0, 0, 2)).toBe('Found 2 inactive flows.');
  });

  it('pluralizes each part independently', () => {
    expect(buildCompareBudgetSummary(1, 0, 0)).toBe('Found 1 new charge.');
    expect(buildCompareBudgetSummary(3, 0, 0)).toBe('Found 3 new charges.');
    expect(buildCompareBudgetSummary(0, 1, 0)).toBe('Found 1 budget update.');
    expect(buildCompareBudgetSummary(0, 4, 0)).toBe('Found 4 budget updates.');
  });

  it('joins two parts with "and"', () => {
    expect(buildCompareBudgetSummary(2, 1, 0)).toBe(
      'Found 2 new charges and 1 budget update.',
    );
    expect(buildCompareBudgetSummary(0, 1, 1)).toBe(
      'Found 1 budget update and 1 inactive flow.',
    );
  });

  it('joins three parts with commas and a final "and"', () => {
    expect(buildCompareBudgetSummary(5, 5, 2)).toBe(
      'Found 5 new charges, 5 budget updates, and 2 inactive flows.',
    );
  });

  it('never says "inactive item" (protected rename)', () => {
    expect(buildCompareBudgetSummary(1, 1, 1)).not.toMatch(/inactive item/);
  });
});
