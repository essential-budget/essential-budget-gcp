import { describe, it, expect } from 'vitest';
import { calculateTrackingGroupTotals } from './projectedBalance';

describe('calculateTrackingGroupTotals', () => {
  it('returns zeros for an empty group', () => {
    const totals = calculateTrackingGroupTotals([], [], 0);
    expect(totals.newSignedSum).toBe(0);
    expect(totals.newAbsSum).toBe(0);
    expect(totals.existingSignedSum).toBe(0);
    expect(totals.existingAbsSum).toBe(0);
    expect(totals.totalAbs).toBe(0);
    expect(totals.budgetAmount).toBe(0);
    expect(totals.progressPercentage).toBe(0);
    // 0 abs >= 0 budget — resolves trivially. The caller guards with
    // selectedGroupMatches.length > 0 before applying it.
    expect(totals.willResolve).toBe(true);
  });

  it('treats negative amounts as expenses (signed) but absolute for resolution math', () => {
    const totals = calculateTrackingGroupTotals(
      [{ transaction: { amount: -2500 } }, { transaction: { amount: -1500 } }],
      [],
      5000,
    );
    expect(totals.newSignedSum).toBe(-4000);
    expect(totals.newAbsSum).toBe(4000);
    expect(totals.totalAbs).toBe(4000);
    expect(totals.budgetAmount).toBe(5000);
    expect(totals.progressPercentage).toBe(80);
    expect(totals.willResolve).toBe(false);
  });

  it('marks the group as resolving once total absolute spend hits the budget', () => {
    const totals = calculateTrackingGroupTotals(
      [{ transaction: { amount: -3000 } }],
      [{ amount: -2500 }],
      5000,
    );
    expect(totals.totalAbs).toBe(5500);
    expect(totals.willResolve).toBe(true);
    expect(totals.progressPercentage).toBeCloseTo(110, 5);
  });

  it('preserves sign on income (positive) amounts', () => {
    const totals = calculateTrackingGroupTotals(
      [{ transaction: { amount: 4000 } }],
      [],
      4000,
    );
    expect(totals.newSignedSum).toBe(4000);
    expect(totals.newAbsSum).toBe(4000);
    expect(totals.willResolve).toBe(true);
  });

  it('skips matches with no transaction amount', () => {
    const totals = calculateTrackingGroupTotals(
      [
        { transaction: { amount: -1000 } },
        { transaction: undefined },
        { transaction: {} },
      ],
      [],
      2000,
    );
    expect(totals.newSignedSum).toBe(-1000);
    expect(totals.newAbsSum).toBe(1000);
  });

  it('handles a negative event budget by taking its absolute value', () => {
    // Backend stores some event amounts as negative (e.g. for expense items).
    const totals = calculateTrackingGroupTotals(
      [{ transaction: { amount: -2000 } }],
      [],
      -3000,
    );
    expect(totals.budgetAmount).toBe(3000);
    expect(totals.progressPercentage).toBeCloseTo(66.67, 1);
    expect(totals.willResolve).toBe(false);
  });
});
