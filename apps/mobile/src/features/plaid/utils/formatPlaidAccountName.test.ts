import { describe, expect, it } from 'vitest';
import { formatPlaidAccountName } from './formatPlaidAccountName';

describe('formatPlaidAccountName', () => {
  it('appends the mask when the name does not already include it', () => {
    expect(formatPlaidAccountName('Chase Total Checking', '1234')).toBe(
      'Chase Total Checking ....1234',
    );
  });

  it('does not duplicate the mask when the name already contains it', () => {
    expect(formatPlaidAccountName('Everyday Checking ...7056', '7056')).toBe(
      'Everyday Checking ...7056',
    );
  });

  it('returns the name unchanged when mask is null', () => {
    expect(formatPlaidAccountName('Brokerage', null)).toBe('Brokerage');
  });

  it('returns the name unchanged when mask is undefined', () => {
    expect(formatPlaidAccountName('Brokerage', undefined)).toBe('Brokerage');
  });

  it('returns the name unchanged when mask is empty', () => {
    expect(formatPlaidAccountName('Brokerage', '')).toBe('Brokerage');
  });
});
