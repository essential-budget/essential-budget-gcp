/**
 * `calculateEventDateRange` derives the stretch of days one event of a flow
 * marked Due Over a Date Range covers: its own date through the day before the
 * schedule's next occurrence.
 *
 * The derivation is ephemeral. The schedule is never rewritten to fit a range,
 * so a schedule with several dates or weekdays splits the interval between its
 * events, and each purchase in the period belongs to exactly one of them.
 *
 * Every expectation here is cross-checked against the events
 * `calculateFlowEvents` actually generates, so a range can never describe a
 * cadence the planner does not produce.
 */

import { describe, it, expect } from 'vitest';
import {
  calculateEventDateRange,
  calculateFlowEvents,
} from './FlowEventCalculator';
import type { Schedule, Flow } from '../types/budget-tracker';

function schedule(overrides: Partial<Schedule>): Schedule {
  return {
    id: 'sch-1',
    amt: 20000,
    rep: true,
    weekly: false,
    evy: 1,
    ...overrides,
  } as Schedule;
}

/** The range for an event on `date`, as plain YYYY-MM-DD strings. */
function rangeOn(sch: Schedule, date: string) {
  const period = calculateEventDateRange(sch, new Date(`${date}T12:00:00Z`));
  return period && `${period.start}..${period.end}`;
}

describe('calculateEventDateRange - monthly schedules', () => {
  it('runs a single-date schedule to the day before the next month', () => {
    const sch = schedule({ dts: [1] });
    expect(rangeOn(sch, '2026-05-01')).toBe('2026-05-01..2026-05-31');
    expect(rangeOn(sch, '2026-06-01')).toBe('2026-06-01..2026-06-30');
  });

  it('splits a month between two selected dates instead of overlapping them', () => {
    const sch = schedule({ dts: [1, 15] });
    expect(rangeOn(sch, '2026-05-01')).toBe('2026-05-01..2026-05-14');
    expect(rangeOn(sch, '2026-05-15')).toBe('2026-05-15..2026-05-31');
    // ...and the second event runs into the next month's first date.
    expect(rangeOn(sch, '2026-06-15')).toBe('2026-06-15..2026-06-30');
  });

  it('splits a month between three selected dates', () => {
    const sch = schedule({ dts: [1, 10, 20] });
    expect(rangeOn(sch, '2026-05-01')).toBe('2026-05-01..2026-05-09');
    expect(rangeOn(sch, '2026-05-10')).toBe('2026-05-10..2026-05-19');
    expect(rangeOn(sch, '2026-05-20')).toBe('2026-05-20..2026-05-31');
  });

  it('carries the last event of an every-N-months schedule across the skipped months', () => {
    const sch = schedule({ dts: [1, 15], evy: 3 });
    expect(rangeOn(sch, '2026-05-01')).toBe('2026-05-01..2026-05-14');
    // Next active month is August, so the May 15th event owns the gap.
    expect(rangeOn(sch, '2026-05-15')).toBe('2026-05-15..2026-07-31');
  });

  it('clamps a date the month is too short for, without leaving a gap', () => {
    const sch = schedule({ dts: [15, 31] });
    // February has no 31st, so that event lands on the 28th.
    expect(rangeOn(sch, '2026-02-15')).toBe('2026-02-15..2026-02-27');
    expect(rangeOn(sch, '2026-02-28')).toBe('2026-02-28..2026-03-14');
  });

  it('treats the Last-day entry as the day it resolves to', () => {
    const sch = schedule({ dts: [1, 32] });
    expect(rangeOn(sch, '2026-05-01')).toBe('2026-05-01..2026-05-30');
    expect(rangeOn(sch, '2026-05-31')).toBe('2026-05-31..2026-05-31');
  });

  it('does not produce a zero-length period when two entries resolve to the same day', () => {
    // In a 31-day month the 31st and Last are the same day; the period has to
    // skip the duplicate rather than end before it starts.
    const sch = schedule({ dts: [31, 32] });
    expect(rangeOn(sch, '2026-05-31')).toBe('2026-05-31..2026-06-29');
  });
});

describe('calculateEventDateRange - weekly schedules', () => {
  // 2026-05-04 is a Monday. Schema weekdays are 1-based: 1 = Sunday.
  it('runs a single-weekday schedule for the whole interval', () => {
    expect(rangeOn(schedule({ weekly: true, dys: [2] }), '2026-05-04')).toBe(
      '2026-05-04..2026-05-10',
    );
    expect(
      rangeOn(schedule({ weekly: true, dys: [2], evy: 2 }), '2026-05-04'),
    ).toBe('2026-05-04..2026-05-17');
  });

  it('splits a week between two selected weekdays', () => {
    const sch = schedule({ weekly: true, dys: [2, 5] }); // Monday, Thursday
    expect(rangeOn(sch, '2026-05-04')).toBe('2026-05-04..2026-05-06');
    expect(rangeOn(sch, '2026-05-07')).toBe('2026-05-07..2026-05-10');
  });

  it('carries the last weekday of an every-N-weeks schedule across the skipped week', () => {
    const sch = schedule({ weekly: true, dys: [2, 5], evy: 2 });
    expect(rangeOn(sch, '2026-05-04')).toBe('2026-05-04..2026-05-06');
    expect(rangeOn(sch, '2026-05-07')).toBe('2026-05-07..2026-05-17');
  });
});

describe('calculateEventDateRange - one-time schedules', () => {
  it('uses the explicit end date when the flow is due over a range', () => {
    const sch = schedule({
      rep: false,
      on: new Date('2026-05-01T12:00:00Z'),
      hasEnd: true,
      end: new Date('2026-05-20T12:00:00Z'),
    });
    expect(rangeOn(sch, '2026-05-01')).toBe('2026-05-01..2026-05-20');
  });

  it('falls back to the single day when no end date is set', () => {
    const sch = schedule({ rep: false, on: new Date('2026-05-01T12:00:00Z') });
    expect(rangeOn(sch, '2026-05-01')).toBe('2026-05-01..2026-05-01');
  });
});

describe('calculateEventDateRange - agrees with the generated events', () => {
  /** Build a range flow whose only schedule is `sch`. */
  function flowWith(sch: Schedule): Flow {
    return {
      id: 'flow-1',
      bgt: 'b1',
      nm: 'Groceries',
      des: '',
      act: 'acc-1',
      cat: 'cat-1',
      auto: false,
      prg: false,
      rng: true,
      sort: 1,
      sch: [sch],
      upd: '2026-05-01',
    } as unknown as Flow;
  }

  const accounts = [
    { id: 'acc-1', nm: 'Checking', bal: 0, typ: 1, sort: 1 },
  ] as never;
  const categories = [{ id: 'cat-1', nm: 'Food', typ: 'E', sort: 1 }] as never;

  it.each([
    { name: 'two dates a month', sch: schedule({ dts: [1, 15] }) },
    { name: 'three dates a month', sch: schedule({ dts: [1, 10, 20] }) },
    { name: 'two weekdays', sch: schedule({ weekly: true, dys: [2, 5] }) },
    {
      name: 'two weekdays every two weeks',
      sch: schedule({ weekly: true, dys: [2, 5], evy: 2 }),
    },
  ])(
    'each period ends the day before the next generated event ($name)',
    ({ sch }) => {
      const events = calculateFlowEvents({
        flows: [flowWith({ ...sch, beg: new Date('2026-05-01T12:00:00Z') })],
        changes: [],
        accounts,
        categories,
        forecastMonths: 6,
        startDate: new Date('2026-05-01T12:00:00Z'),
      }).filter((e) => !e.header);

      expect(events.length).toBeGreaterThan(3);

      // Walk consecutive events: one period must hand straight over to the next.
      for (let i = 0; i < events.length - 1; i++) {
        const period = calculateEventDateRange(
          sch as Schedule,
          new Date(events[i].payOn),
        );
        const nextDue = new Date(events[i + 1].payOn);
        const dayAfterPeriod = new Date(`${period!.end}T12:00:00Z`);
        dayAfterPeriod.setUTCDate(dayAfterPeriod.getUTCDate() + 1);

        expect(dayAfterPeriod.toISOString().split('T')[0]).toBe(
          nextDue.toISOString().split('T')[0],
        );
      }
    },
  );
});
