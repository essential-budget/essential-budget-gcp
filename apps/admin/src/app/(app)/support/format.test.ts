import { describe, expect, it } from 'vitest';
import { formatDays, formatMoment } from './format';

const NOW = '2026-09-07T15:04:00.000Z';

describe('formatMoment', () => {
  it('renders an instant in the runner locale, never the raw wire value', () => {
    expect(formatMoment(NOW)).toBe(
      new Intl.DateTimeFormat(undefined, {
        dateStyle: 'medium',
        timeStyle: 'short',
      }).format(new Date(NOW)),
    );
    // Whatever the locale, the ISO string itself never reaches a screen.
    expect(formatMoment(NOW)).not.toContain('T15:04');
    expect(formatMoment(NOW)).not.toContain('Z');
  });

  it('shows an unparseable instant as it came instead of throwing', () => {
    // Every wire timestamp on this desk is a bare `z.string()`, so a value
    // like this PARSES and reaches the formatter. `Intl` throws on it, and
    // this function is the module's only formatter: a throw here is a dead
    // screen for the operator, with no refusal panel and no Retry.
    expect(() => formatMoment('not-a-date')).not.toThrow();
    expect(formatMoment('not-a-date')).toBe('not-a-date');
    expect(formatMoment('')).toBe('');
    // A truncated instant the platform still understands is localised, not
    // dumped: the fallback covers what cannot be read, nothing more.
    expect(formatMoment('2026-09-07')).toBe(
      new Intl.DateTimeFormat(undefined, {
        dateStyle: 'medium',
        timeStyle: 'short',
      }).format(new Date('2026-09-07')),
    );
  });
});

describe('formatDays', () => {
  it('carries the unit, so a bare number never stands alone', () => {
    expect(formatDays(412)).toBe(
      new Intl.NumberFormat(undefined, {
        style: 'unit',
        unit: 'day',
        unitDisplay: 'long',
      }).format(412),
    );
    expect(formatDays(412)).toContain('412');
    // A brand new account is zero, not missing.
    expect(formatDays(0)).toContain('0');
  });
});
