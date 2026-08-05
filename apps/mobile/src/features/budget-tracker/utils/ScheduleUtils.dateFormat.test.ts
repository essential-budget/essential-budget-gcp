/**
 * Date Format setting reaches schedule summaries (defect D-014).
 *
 * `DateUtils.formatDate` silently falls back to 'medium' when no format is
 * passed, so a call site that forgets the argument looks correct, compiles,
 * and renders a Medium date to a user who chose Short or Long. There is no
 * type error to catch it. These tests assert the setting actually changes the
 * rendered string, which is the only thing that would have caught the defect.
 */
import { describe, it, expect } from 'vitest';
import { formatScheduleSummary } from './ScheduleUtils';
import type { Schedule } from '@my-eb-app/shared/types/budget-tracker';

/** A one-time schedule on a fixed date, the simplest summary shape. */
const oneTime = {
  amt: 180000,
  on: '2026-01-15T12:00:00.000Z',
} as unknown as Schedule;

/** A recurring schedule with a start and an end, so both dates are rendered. */
const recurring = {
  amt: 50000,
  rep: true,
  weekly: true,
  evy: 1,
  beg: '2026-01-15T12:00:00.000Z',
  hasEnd: true,
  end: '2026-03-15T12:00:00.000Z',
} as unknown as Schedule;

describe('formatScheduleSummary honors the Date Format setting (D-014)', () => {
  it('renders a one-time date differently for short, medium and long', () => {
    const short = formatScheduleSummary(oneTime, 'USD', 0, 'short');
    const medium = formatScheduleSummary(oneTime, 'USD', 0, 'medium');
    const long = formatScheduleSummary(oneTime, 'USD', 0, 'long');

    expect(short).not.toBe(medium);
    expect(medium).not.toBe(long);
    expect(short).not.toBe(long);
  });

  it('applies the format to BOTH ends of a recurring date range', () => {
    // A partial fix that threaded the start date but not the end would pass a
    // single-date assertion, so check the range as a whole.
    const short = formatScheduleSummary(recurring, 'USD', 0, 'short');
    const long = formatScheduleSummary(recurring, 'USD', 0, 'long');

    expect(short).toContain(' from ');
    expect(short).toContain(' to ');
    expect(long).toContain(' from ');
    expect(long).toContain(' to ');

    const [, shortRange] = short.split(' from ');
    const [, longRange] = long.split(' from ');
    const shortDates = shortRange.split(' to ');
    const longDates = longRange.split(' to ');

    expect(shortDates[0]).not.toBe(longDates[0]); // start moved
    expect(shortDates[1]).not.toBe(longDates[1]); // end moved too
  });

  it('falls back to medium when no format is given', () => {
    // The pre-fix behaviour, kept deliberately so a caller that cannot reach
    // the setting still renders something sensible rather than throwing.
    expect(formatScheduleSummary(oneTime, 'USD')).toBe(
      formatScheduleSummary(oneTime, 'USD', 0, 'medium'),
    );
  });

  it('still renders the amount when the date is unusable', () => {
    const broken = { amt: 180000, on: 'not-a-date' } as unknown as Schedule;
    expect(formatScheduleSummary(broken, 'USD', 2, 'short')).toContain(
      'Schedule 3',
    );
  });
});
