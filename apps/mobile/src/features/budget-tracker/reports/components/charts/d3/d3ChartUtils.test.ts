import { describe, it, expect } from 'vitest';
import {
  formatBarLabel,
  calculateDimensions,
  truncateText,
  sqrtScale,
  sqrtScaleSigned,
  sqrtUnscale,
  sqrtUnscaleSigned,
  calculateOutlierCap,
  calculateCappedSqrtWeights,
} from './d3ChartUtils';

describe('d3ChartUtils', () => {
  describe('formatBarLabel', () => {
    it('returns empty string for zero value', () => {
      expect(formatBarLabel(0, 'USD')).toBe('');
    });

    it('returns empty string for negative value', () => {
      expect(formatBarLabel(-10, 'USD')).toBe('');
    });

    it('formats small values with full decimals', () => {
      expect(formatBarLabel(30.14, 'USD')).toBe('$30.14');
      expect(formatBarLabel(5.5, 'USD')).toBe('$5.50');
      expect(formatBarLabel(100, 'USD')).toBe('$100.00');
      expect(formatBarLabel(999.99, 'USD')).toBe('$999.99');
    });

    it('formats values at threshold with compact notation', () => {
      // Note: Intl.NumberFormat returns trailing zero for whole thousands
      expect(formatBarLabel(1000, 'USD')).toBe('$1.0K');
      expect(formatBarLabel(1500, 'USD')).toBe('$1.5K');
    });

    it('formats large values with compact notation', () => {
      expect(formatBarLabel(2500, 'USD')).toBe('$2.5K');
      // Note: Intl.NumberFormat returns trailing zero for whole tens of thousands
      expect(formatBarLabel(10000, 'USD')).toBe('$10.0K');
      expect(formatBarLabel(15750, 'USD')).toBe('$15.8K');
      expect(formatBarLabel(100000, 'USD')).toBe('$100.0K');
      expect(formatBarLabel(1500000, 'USD')).toBe('$1.5M');
    });

    it('handles different currencies', () => {
      expect(formatBarLabel(30.14, 'EUR')).toBe('€30.14');
      expect(formatBarLabel(1500, 'EUR')).toBe('€1.5K');
      expect(formatBarLabel(30.14, 'GBP')).toBe('£30.14');
      expect(formatBarLabel(1500, 'GBP')).toBe('£1.5K');
    });

    it('preserves decimal precision for values under 1000', () => {
      // This is the key test case - $30.14 should NOT become $30.1
      expect(formatBarLabel(30.14, 'USD')).toBe('$30.14');
      expect(formatBarLabel(30.1, 'USD')).toBe('$30.10');
      expect(formatBarLabel(0.99, 'USD')).toBe('$0.99');
      expect(formatBarLabel(0.01, 'USD')).toBe('$0.01');
    });

    it('rounds compact values to 1 decimal place', () => {
      // 1234.56 -> $1.2K (rounded)
      expect(formatBarLabel(1234.56, 'USD')).toBe('$1.2K');
      // 1250 -> $1.3K (rounded up from 1.25)
      expect(formatBarLabel(1250, 'USD')).toBe('$1.3K');
    });
  });

  describe('calculateDimensions', () => {
    it('calculates inner dimensions correctly', () => {
      const result = calculateDimensions(800, 600, {
        top: 20,
        right: 30,
        bottom: 50,
        left: 60,
      });

      expect(result.width).toBe(800);
      expect(result.height).toBe(600);
      expect(result.marginTop).toBe(20);
      expect(result.marginRight).toBe(30);
      expect(result.marginBottom).toBe(50);
      expect(result.marginLeft).toBe(60);
      expect(result.innerWidth).toBe(710); // 800 - 60 - 30
      expect(result.innerHeight).toBe(530); // 600 - 20 - 50
    });

    it('returns zero for negative inner dimensions', () => {
      const result = calculateDimensions(50, 50, {
        top: 30,
        right: 30,
        bottom: 30,
        left: 30,
      });

      expect(result.innerWidth).toBe(0);
      expect(result.innerHeight).toBe(0);
    });
  });

  describe('truncateText', () => {
    it('returns original text if shorter than max length', () => {
      expect(truncateText('Hello', 10)).toBe('Hello');
    });

    it('truncates text with ellipsis when too long', () => {
      expect(truncateText('Hello World', 8)).toBe('Hello...');
    });

    it('handles exact length', () => {
      expect(truncateText('Hello', 5)).toBe('Hello');
    });

    it('handles very short max length', () => {
      expect(truncateText('Hello World', 4)).toBe('H...');
    });
  });

  describe('sqrtScale', () => {
    it('returns sqrt for positive values', () => {
      expect(sqrtScale(100)).toBe(10);
      expect(sqrtScale(400)).toBe(20);
      expect(sqrtScale(9)).toBe(3);
    });

    it('returns 0 for zero', () => {
      expect(sqrtScale(0)).toBe(0);
    });

    it('returns 0 for negative values', () => {
      expect(sqrtScale(-100)).toBe(0);
      expect(sqrtScale(-1)).toBe(0);
    });

    it('handles decimal values', () => {
      expect(sqrtScale(0.25)).toBe(0.5);
      expect(sqrtScale(2.25)).toBe(1.5);
    });
  });

  describe('sqrtScaleSigned', () => {
    it('returns sqrt for positive values', () => {
      expect(sqrtScaleSigned(100)).toBe(10);
      expect(sqrtScaleSigned(400)).toBe(20);
    });

    it('returns 0 for zero', () => {
      expect(sqrtScaleSigned(0)).toBe(0);
    });

    it('returns negative sqrt for negative values', () => {
      expect(sqrtScaleSigned(-100)).toBe(-10);
      expect(sqrtScaleSigned(-400)).toBe(-20);
    });

    it('handles decimal values with sign', () => {
      expect(sqrtScaleSigned(0.25)).toBe(0.5);
      expect(sqrtScaleSigned(-0.25)).toBe(-0.5);
    });
  });

  describe('sqrtUnscale', () => {
    it('returns squared value (inverse of sqrtScale)', () => {
      expect(sqrtUnscale(10)).toBe(100);
      expect(sqrtUnscale(20)).toBe(400);
      expect(sqrtUnscale(3)).toBe(9);
    });

    it('returns 0 for zero', () => {
      expect(sqrtUnscale(0)).toBe(0);
    });

    it('handles decimal values', () => {
      expect(sqrtUnscale(0.5)).toBe(0.25);
      expect(sqrtUnscale(1.5)).toBe(2.25);
    });
  });

  describe('sqrtUnscaleSigned', () => {
    it('returns squared value for positive', () => {
      expect(sqrtUnscaleSigned(10)).toBe(100);
    });

    it('returns negative squared value for negative', () => {
      expect(sqrtUnscaleSigned(-10)).toBe(-100);
      expect(sqrtUnscaleSigned(-20)).toBe(-400);
    });

    it('returns 0 for zero', () => {
      expect(sqrtUnscaleSigned(0)).toBe(0);
    });
  });

  describe('calculateOutlierCap', () => {
    it('returns Infinity for fewer than 3 data points', () => {
      expect(calculateOutlierCap([])).toBe(Infinity);
      expect(calculateOutlierCap([100])).toBe(Infinity);
      expect(calculateOutlierCap([100, 200])).toBe(Infinity);
    });

    it('calculates 4x median for odd number of values', () => {
      // Values: 100, 400, 900 -> sqrt: 10, 20, 30 -> median: 20 -> cap: 80
      const amounts = [100, 400, 900];
      expect(calculateOutlierCap(amounts)).toBe(80);
    });

    it('calculates 4x median for even number of values', () => {
      // Values: 100, 400, 900, 1600 -> sqrt: 10, 20, 30, 40 -> median: (20+30)/2=25 -> cap: 100
      const amounts = [100, 400, 900, 1600];
      expect(calculateOutlierCap(amounts)).toBe(100);
    });

    it('ignores zero and negative values', () => {
      // Only positive values count: 100, 400, 900
      const amounts = [0, -50, 100, 400, 900];
      expect(calculateOutlierCap(amounts)).toBe(80);
    });

    it('handles real-world outlier scenario', () => {
      // Typical case: small expenses with one large outlier
      // $20, $30, $50, $80, $100, $3000
      // sqrt: 4.47, 5.48, 7.07, 8.94, 10, 54.77
      // sorted sqrt: 4.47, 5.48, 7.07, 8.94, 10, 54.77
      // median (even=6): (7.07 + 8.94) / 2 = 8.005
      // cap: 8.005 * 4 = 32.02
      const amounts = [20, 30, 50, 80, 100, 3000];
      const cap = calculateOutlierCap(amounts);
      // The $3000 sqrt is 54.77, which exceeds cap of ~32
      expect(cap).toBeGreaterThan(30);
      expect(cap).toBeLessThan(35);
      expect(Math.sqrt(3000)).toBeGreaterThan(cap); // Confirms $3000 would be capped
    });

    it('handles unsorted input', () => {
      // Same values as above but unsorted
      const amounts = [3000, 20, 100, 50, 30, 80];
      const cap = calculateOutlierCap(amounts);
      expect(cap).toBeGreaterThan(30);
      expect(cap).toBeLessThan(35);
    });
  });

  describe('calculateCappedSqrtWeights', () => {
    it('returns empty array for empty input', () => {
      expect(calculateCappedSqrtWeights([])).toEqual([]);
    });

    it('returns [1] for single value', () => {
      expect(calculateCappedSqrtWeights([100])).toEqual([1]);
    });

    it('returns equal weights for two equal values', () => {
      const weights = calculateCappedSqrtWeights([100, 100]);
      expect(weights).toEqual([0.5, 0.5]);
    });

    it('returns sqrt-proportional weights for two values', () => {
      // sqrt(100) = 10, sqrt(400) = 20
      // weights: 10/(10+20) = 1/3, 20/(10+20) = 2/3
      const weights = calculateCappedSqrtWeights([100, 400]);
      expect(weights[0]).toBeCloseTo(1 / 3);
      expect(weights[1]).toBeCloseTo(2 / 3);
    });

    it('caps outlier segments to prevent dominance', () => {
      // With outlier: 100, 100, 100, 10000
      // sqrt: 10, 10, 10, 100
      // median of sqrts: 10 (middle of 10, 10, 10, 100)
      // cap: 10 * 4 = 40
      // capped: 10, 10, 10, 40 (100 capped to 40)
      // total: 70
      // Without capping, the 10000 would get 100/130 = 77% of the bar
      // With capping, it gets 40/70 = 57% - still largest but not dominant
      const weights = calculateCappedSqrtWeights([100, 100, 100, 10000]);

      // The outlier weight should be capped (less than it would be uncapped)
      const outlierWeight = weights[3];
      const uncappedOutlierWeight = 100 / (10 + 10 + 10 + 100); // 0.77
      expect(outlierWeight).toBeLessThan(uncappedOutlierWeight);

      // All weights should sum to 1
      const sum = weights.reduce((a, b) => a + b, 0);
      expect(sum).toBeCloseTo(1);
    });

    it('handles all zero values', () => {
      // When all values are zero, return equal weights
      const weights = calculateCappedSqrtWeights([0, 0, 0]);
      expect(weights).toEqual([1 / 3, 1 / 3, 1 / 3]);
    });

    it('weights always sum to 1', () => {
      const testCases = [
        [100, 200, 300],
        [50, 50, 50, 50],
        [10, 100, 1000, 10000],
        [1, 2, 3, 4, 5],
      ];

      testCases.forEach((amounts) => {
        const weights = calculateCappedSqrtWeights(amounts);
        const sum = weights.reduce((a, b) => a + b, 0);
        expect(sum).toBeCloseTo(1);
      });
    });
  });
});
