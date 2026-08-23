/**
 * The occurrence badge (presentation pass, slice 5.1; audit P2-8): "#1" read
 * as a rank and said nothing about what it counted. It is an ordinal now,
 * through the shared getOrdinal, and the period keeps its words.
 */
import { describe, it, expect } from 'vitest';
import { formatBadgeText, formatOccurrence } from './itemNameUtils';

describe('occurrence badge text', () => {
  it('spells the occurrence as an ordinal, never as a # rank', () => {
    expect(formatOccurrence('1')).toBe('1st');
    expect(formatOccurrence(2)).toBe('2nd');
    expect(formatOccurrence('3')).toBe('3rd');
    expect(formatOccurrence('11')).toBe('11th');
    expect(formatBadgeText('1')).toBe('1st');
    expect(formatBadgeText('1')).not.toContain('#');
  });

  it('keeps the period in words beside the ordinal', () => {
    expect(formatBadgeText('1', 14)).toBe('1st 2 weeks');
    expect(formatBadgeText(undefined, 7)).toBe('1 week');
    expect(formatBadgeText(undefined, 1)).toBe('');
    expect(formatBadgeText()).toBe('');
  });

  it('shows a non-numeric position as given rather than inventing an ordinal', () => {
    expect(formatOccurrence('A')).toBe('A');
  });
});
