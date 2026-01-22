import { describe, it, expect } from 'vitest';
import {
  formatBarLabel,
  calculateDimensions,
  truncateText,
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
});
