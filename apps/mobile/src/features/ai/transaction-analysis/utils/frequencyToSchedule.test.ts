import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  DateUtils,
  baseRecurringScheduleSchema,
  TimeUnit,
  generateScheduleDueDates,
  type AnalysisFrequency,
} from '@my-eb-app/shared';
import { frequencyToSchedule } from './frequencyToSchedule';

// The real occurrence engine, with a switch that lets one test make it
// return nothing so the "no occurrence" guard can be proven to fail loudly.
const { engineOverride } = vi.hoisted(() => ({
  engineOverride: { empty: false },
}));
vi.mock('@my-eb-app/shared', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@my-eb-app/shared')>();
  return {
    ...actual,
    generateScheduleDueDates: (
      ...args: Parameters<typeof actual.generateScheduleDueDates>
    ) => (engineOverride.empty ? [] : actual.generateScheduleDueDates(...args)),
  };
});

// Local-calendar readers over local-noon inputs, so every assertion reads the
// same calendar day in any timezone (UTC-12 to UTC+14).
const monthDay = (d: Date) => d.getDate();
const yyyyMmDd = (d: Date) => DateUtils.toDateOnlyString(d);

describe('frequencyToSchedule — beg always aligned with the schedule pattern', () => {
  describe('monthly on the 1st', () => {
    it('snaps beg forward to the next 1st when today is mid-month', () => {
      // Today is Apr 30 — not the 1st.
      const today = DateUtils.toDateAtNoon('2026-04-30');
      const result = frequencyToSchedule('monthly', 1605, today);

      expect(result.dts).toEqual([1]);
      expect(monthDay(result.beg)).toBe(1);
      // Should land on the next available 1st: May 1, 2026.
      expect(yyyyMmDd(result.beg)).toBe('2026-05-01');
    });

    it('keeps beg on the 1st when today is already the 1st', () => {
      const today = DateUtils.toDateAtNoon('2026-04-01');
      const result = frequencyToSchedule('monthly', 1000, today);

      expect(yyyyMmDd(result.beg)).toBe('2026-04-01');
    });
  });

  describe('semi-monthly on the 1st and 15th', () => {
    it('snaps beg forward to the next 15th when today is between the 2nd and 14th', () => {
      const today = DateUtils.toDateAtNoon('2026-04-10');
      const result = frequencyToSchedule('semi_monthly', 500, today);

      expect(result.dts).toEqual([1, 15]);
      expect(yyyyMmDd(result.beg)).toBe('2026-04-15');
    });

    it('snaps beg forward to the next 1st when today is after the 15th', () => {
      const today = DateUtils.toDateAtNoon('2026-04-20');
      const result = frequencyToSchedule('semi_monthly', 500, today);

      expect(yyyyMmDd(result.beg)).toBe('2026-05-01');
    });
  });

  describe('weekly', () => {
    it('snaps beg forward to a day matching the dys pattern', () => {
      // Default weekly maps to dys: [2] (Monday in this schema's 1=Sun..7=Sat convention).
      // 2026-04-30 is a Thursday — should snap forward to Monday 2026-05-04.
      const today = DateUtils.toDateAtNoon('2026-04-30');
      const result = frequencyToSchedule('weekly', 100, today);

      expect(result.weekly).toBe(true);
      expect(result.dys).toEqual([2]);
      expect(result.beg.getDay()).toBe(1); // JS: Monday = 1
    });
  });

  describe('quarterly on the 1st', () => {
    it('produces a beg landing on the 1st of a month aligned to a 3-month cadence', () => {
      const today = DateUtils.toDateAtNoon('2026-04-30');
      const result = frequencyToSchedule('quarterly', 9999, today);

      expect(result.dts).toEqual([1]);
      expect(result.evy).toBe(3);
      expect(monthDay(result.beg)).toBe(1);
    });
  });

  describe('amount handling', () => {
    it('takes the absolute value and rounds to integer cents', () => {
      const today = DateUtils.toDateAtNoon('2026-04-01');
      expect(frequencyToSchedule('monthly', -1605.49, today).amt).toBe(1605);
      expect(frequencyToSchedule('monthly', 1605.5, today).amt).toBe(1606);
    });
  });
});

describe('frequencyToSchedule: biweekly is every 2 weeks on one weekday', () => {
  it('without an anchor: weekly schedule, evy 2, the Monday default weekday', () => {
    const today = DateUtils.toDateAtNoon('2026-04-30');
    const result = frequencyToSchedule('biweekly', 300000, today);

    expect(result.weekly).toBe(true);
    expect(result.evy).toBe(2);
    expect(result.dys).toEqual([2]);
    expect(result).not.toHaveProperty('dts');
    expect(result.beg.getDay()).toBe(1);
  });
});

describe('frequencyToSchedule: anchored on the date a payment was seen', () => {
  // Local noon, the way buildAnalysisPrefillFlow turns a YYYY-MM-DD anchor
  // into a Date, so getDay/getDate read the calendar day in any timezone.
  const noon = (ymd: string) => DateUtils.toDateAtNoon(ymd);
  const ymd = (d: Date) => DateUtils.toDateOnlyString(d);
  // Saturday 2026-09-26.
  const today = noon('2026-09-26');

  it('weekly takes the anchor weekday', () => {
    // 2026-09-10 is a Thursday (schedule day 5).
    const result = frequencyToSchedule(
      'weekly',
      1000,
      today,
      noon('2026-09-10'),
    );
    expect(result.dys).toEqual([5]);
    expect(ymd(result.beg)).toBe('2026-10-01');
  });

  it('biweekly takes the anchor weekday and keeps the anchor two-week rhythm', () => {
    // Anchor Thu Sep 10: the rhythm is Sep 24, Oct 8, ... Oct 1 is off-week.
    const result = frequencyToSchedule(
      'biweekly',
      120000,
      today,
      noon('2026-09-10'),
    );
    expect(result).toMatchObject({ weekly: true, evy: 2, dys: [5] });
    expect(ymd(result.beg)).toBe('2026-10-08');
  });

  it('monthly takes the anchor day of month', () => {
    const result = frequencyToSchedule(
      'monthly',
      1999,
      today,
      noon('2026-09-12'),
    );
    expect(result).toMatchObject({ weekly: false, evy: 1, dts: [12] });
    expect(ymd(result.beg)).toBe('2026-10-12');
  });

  it('monthly starts today when today is the anchor day', () => {
    const result = frequencyToSchedule(
      'monthly',
      1999,
      today,
      noon('2026-08-26'),
    );
    expect(ymd(result.beg)).toBe('2026-09-26');
  });

  it('quarterly lands on the anchor day in the anchor quarter rhythm', () => {
    const result = frequencyToSchedule(
      'quarterly',
      18500,
      today,
      noon('2026-08-28'),
    );
    expect(result).toMatchObject({ evy: 3, dts: [28] });
    expect(ymd(result.beg)).toBe('2026-11-28');
  });

  it('annually lands on the anchor day a year on', () => {
    const result = frequencyToSchedule(
      'annually',
      9900,
      today,
      noon('2026-08-28'),
    );
    expect(result).toMatchObject({ evy: 12, dts: [28] });
    expect(ymd(result.beg)).toBe('2027-08-28');
  });

  it('semi-monthly keeps the 1st and 15th', () => {
    const result = frequencyToSchedule(
      'semi_monthly',
      5000,
      today,
      noon('2026-09-12'),
    );
    expect(result.dts).toEqual([1, 15]);
    expect(ymd(result.beg)).toBe('2026-10-01');
  });

  it.each<AnalysisFrequency>([
    'weekly',
    'biweekly',
    'semi_monthly',
    'monthly',
    'quarterly',
    'annually',
  ])(
    '%s never starts before today and passes the recurring schedule schema',
    (freq) => {
      const result = frequencyToSchedule(freq, 1234, today, noon('2026-07-03'));
      expect(ymd(result.beg) >= ymd(today)).toBe(true);
      const parsed = baseRecurringScheduleSchema.safeParse({
        ...result,
        beg: ymd(result.beg),
      });
      expect(parsed.success).toBe(true);
    },
  );
});

describe('frequencyToSchedule: an anchor day the month does not have', () => {
  // The planner clamps "the 31st" to the last day of a shorter month, so the
  // start date must too; otherwise the prefilled flow skips real payments.
  const noon = (ymd: string) => DateUtils.toDateAtNoon(ymd);
  const ymd = (d: Date) => DateUtils.toDateOnlyString(d);
  const today = noon('2026-09-26');

  /** The next `count` occurrences the saved flow would actually produce. */
  const occurrencesFrom = (
    result: ReturnType<typeof frequencyToSchedule>,
    count: number,
  ) =>
    generateScheduleDueDates(
      result,
      DateUtils.addTime(result.beg, 3, TimeUnit.Year),
    )
      .slice(0, count)
      .map(ymd);

  it('monthly anchored on Aug 31 starts Sep 30, not Oct 31', () => {
    const result = frequencyToSchedule(
      'monthly',
      1000,
      today,
      noon('2026-08-31'),
    );
    expect(result).toMatchObject({ evy: 1, dts: [31] });
    expect(ymd(result.beg)).toBe('2026-09-30');
    expect(occurrencesFrom(result, 3)).toEqual([
      '2026-09-30',
      '2026-10-31',
      '2026-11-30',
    ]);
  });

  it('quarterly anchored on Aug 31 starts Nov 30 and keeps Feb 28', () => {
    const result = frequencyToSchedule(
      'quarterly',
      1000,
      today,
      noon('2026-08-31'),
    );
    expect(result).toMatchObject({ evy: 3, dts: [31] });
    expect(ymd(result.beg)).toBe('2026-11-30');
    expect(occurrencesFrom(result, 3)).toEqual([
      '2026-11-30',
      '2027-02-28',
      '2027-05-31',
    ]);
  });

  it('quarterly anchored on Nov 30 starts on Feb 28 when the cycle reaches February', () => {
    const result = frequencyToSchedule(
      'quarterly',
      1000,
      noon('2027-01-05'),
      noon('2026-11-30'),
    );
    expect(result.dts).toEqual([30]);
    expect(ymd(result.beg)).toBe('2027-02-28');
    expect(occurrencesFrom(result, 2)).toEqual(['2027-02-28', '2027-05-30']);
  });

  it('annually anchored on Feb 29 falls on Feb 28 in a common year', () => {
    const result = frequencyToSchedule(
      'annually',
      1000,
      noon('2028-03-10'),
      noon('2028-02-29'),
    );
    expect(result).toMatchObject({ evy: 12, dts: [29] });
    expect(ymd(result.beg)).toBe('2029-02-28');
  });

  it('annually anchored on Feb 29 returns to Feb 29 in the next leap year', () => {
    const result = frequencyToSchedule(
      'annually',
      1000,
      noon('2027-09-26'),
      noon('2024-02-29'),
    );
    expect(ymd(result.beg)).toBe('2028-02-29');
  });

  it('starts on the anchor itself when the anchor is after today', () => {
    const result = frequencyToSchedule(
      'annually',
      1000,
      today,
      noon('2028-01-15'),
    );
    expect(ymd(result.beg)).toBe('2028-01-15');
  });
});

describe('frequencyToSchedule: no occurrence found', () => {
  afterEach(() => {
    engineOverride.empty = false;
  });

  it('throws instead of prefilling a start date no occurrence backs', () => {
    engineOverride.empty = true;
    expect(() =>
      frequencyToSchedule('monthly', 100, DateUtils.toDateAtNoon('2026-09-26')),
    ).toThrow('No schedule occurrence found for the prefilled flow');
  });
});

describe('frequencyToSchedule: no default cadence', () => {
  it('throws on a value outside the frequency enum instead of guessing monthly', () => {
    // A runtime value the type system cannot see (e.g. an unvalidated
    // payload); the cast is the point of the test.
    const bogus = 'fortnightly' as AnalysisFrequency;
    expect(() => frequencyToSchedule(bogus, 100)).toThrow(
      'Unknown analysis frequency: fortnightly',
    );
  });
});
