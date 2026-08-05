/**
 * Anniversary window math (owner rule 2026-07-29, defect log D-002/D-003):
 * monthly allowances reset on the anchor's day-of-month, clamped to short
 * months. windowStart is the most recent anniversary at or before now;
 * windowEnd is the next one strictly after now, so the pair always brackets
 * `now` with no gap and no overlap.
 */

import { describe, expect, it } from 'bun:test';
import {
  anniversaryWindowEnd,
  anniversaryWindowStart,
  monthStartUTC,
  resolveAllowanceAnchor,
} from './anniversary-window';

const d = (iso: string) => new Date(iso);

describe('anniversaryWindowStart', () => {
  it('uses this month once the anchor day has passed', () => {
    const start = anniversaryWindowStart(
      d('2026-03-15T09:00:00Z'),
      d('2026-07-20T00:00:00Z'),
    );
    expect(start.toISOString()).toBe('2026-07-15T00:00:00.000Z');
  });

  it('uses last month before the anchor day arrives', () => {
    const start = anniversaryWindowStart(
      d('2026-03-15T09:00:00Z'),
      d('2026-07-10T00:00:00Z'),
    );
    expect(start.toISOString()).toBe('2026-06-15T00:00:00.000Z');
  });

  it('clamps a 31st anchor to February', () => {
    const start = anniversaryWindowStart(
      d('2026-01-31T12:00:00Z'),
      d('2026-03-01T00:00:00Z'),
    );
    expect(start.toISOString()).toBe('2026-02-28T00:00:00.000Z');
  });
});

describe('anniversaryWindowEnd', () => {
  it('is next month once the anchor day has passed', () => {
    const end = anniversaryWindowEnd(
      d('2026-03-15T09:00:00Z'),
      d('2026-07-20T00:00:00Z'),
    );
    expect(end.toISOString()).toBe('2026-08-15T00:00:00.000Z');
  });

  it('is later this month before the anchor day arrives', () => {
    const end = anniversaryWindowEnd(
      d('2026-03-15T09:00:00Z'),
      d('2026-07-10T00:00:00Z'),
    );
    expect(end.toISOString()).toBe('2026-07-15T00:00:00.000Z');
  });

  it('clamps a 31st anchor to a 30-day month', () => {
    const end = anniversaryWindowEnd(
      d('2026-01-31T12:00:00Z'),
      d('2026-04-05T00:00:00Z'),
    );
    expect(end.toISOString()).toBe('2026-04-30T00:00:00.000Z');
  });

  it('always brackets now with windowStart: start <= now < end', () => {
    const anchors = ['2026-01-31T12:00:00Z', '2026-02-01T00:00:00Z'];
    const nows = [
      '2026-02-27T23:59:59Z',
      '2026-02-28T00:00:00Z',
      '2026-03-30T12:00:00Z',
      '2026-12-31T23:00:00Z',
    ];
    for (const anchor of anchors) {
      for (const now of nows) {
        const start = anniversaryWindowStart(d(anchor), d(now));
        const end = anniversaryWindowEnd(d(anchor), d(now));
        expect(start.getTime()).toBeLessThanOrEqual(d(now).getTime());
        expect(end.getTime()).toBeGreaterThan(d(now).getTime());
        expect(end.getTime()).toBeGreaterThan(start.getTime());
      }
    }
  });
});

describe('resolveAllowanceAnchor', () => {
  const signup = d('2026-01-05T08:00:00Z');
  const premium = d('2026-03-15T09:00:00Z');
  const manual = d('2026-02-20T10:00:00Z');

  it('prefers the premium activation over the signup date', () => {
    expect(
      resolveAllowanceAnchor({
        signupAt: signup,
        premiumAt: premium,
        manualPremiumSetAt: null,
      }),
    ).toEqual(premium);
  });

  it('takes the EARLIEST premium candidate when both exist', () => {
    expect(
      resolveAllowanceAnchor({
        signupAt: signup,
        premiumAt: premium,
        manualPremiumSetAt: manual,
      }),
    ).toEqual(manual);
  });

  it('falls back to the signup date for never-premium users', () => {
    expect(
      resolveAllowanceAnchor({
        signupAt: signup,
        premiumAt: null,
        manualPremiumSetAt: null,
      }),
    ).toEqual(signup);
  });

  it('returns null when no date is readable', () => {
    expect(
      resolveAllowanceAnchor({
        signupAt: null,
        premiumAt: null,
        manualPremiumSetAt: null,
      }),
    ).toBeNull();
  });
});

describe('monthStartUTC', () => {
  it('is the first instant of the calendar month', () => {
    expect(monthStartUTC(d('2026-07-29T18:00:00Z')).toISOString()).toBe(
      '2026-07-01T00:00:00.000Z',
    );
  });
});
