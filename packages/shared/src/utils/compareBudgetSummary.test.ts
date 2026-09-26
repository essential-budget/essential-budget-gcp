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

  describe('fourth count: payments seen once (R004)', () => {
    it('defaults to zero, so three-count calls read exactly as before', () => {
      expect(buildCompareBudgetSummary(5, 5, 2, 0)).toBe(
        buildCompareBudgetSummary(5, 5, 2),
      );
    });

    it('pluralizes on its own', () => {
      expect(buildCompareBudgetSummary(0, 0, 0, 1)).toBe(
        'Found 1 payment seen once.',
      );
      expect(buildCompareBudgetSummary(0, 0, 0, 2)).toBe(
        'Found 2 payments seen once.',
      );
    });

    it('joins after every other part', () => {
      expect(buildCompareBudgetSummary(1, 0, 0, 2)).toBe(
        'Found 1 new charge and 2 payments seen once.',
      );
      expect(buildCompareBudgetSummary(0, 1, 1, 1)).toBe(
        'Found 1 budget update, 1 inactive flow, and 1 payment seen once.',
      );
      expect(buildCompareBudgetSummary(2, 3, 1, 4)).toBe(
        'Found 2 new charges, 3 budget updates, 1 inactive flow, and 4 payments seen once.',
      );
    });

    it('covers every combination of the four counts', () => {
      // Exhaustive over present/absent for each part: the sentence names
      // exactly the non-zero parts, in order, and is empty when none are.
      const labels = [
        '1 new charge',
        '1 budget update',
        '1 inactive flow',
        '1 payment seen once',
      ];
      for (let mask = 0; mask < 16; mask++) {
        const counts = [0, 1, 2, 3].map((bit) => (mask >> bit) & 1) as [
          number,
          number,
          number,
          number,
        ];
        const present = labels.filter((_, i) => counts[i] === 1);
        const sentence = buildCompareBudgetSummary(...counts);
        if (present.length === 0) {
          expect(sentence).toBe('');
          continue;
        }
        const body =
          present.length === 1
            ? present[0]
            : present.length === 2
              ? `${present[0]} and ${present[1]}`
              : `${present.slice(0, -1).join(', ')}, and ${present[present.length - 1]}`;
        expect(sentence).toBe(`Found ${body}.`);
      }
    });
  });
});
