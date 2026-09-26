// Pin the zone before any Date work; individual tests switch it explicitly.
process.env.TZ = 'UTC';

import { afterEach, describe, expect, it } from 'vitest';
import {
  generateScheduleDueDates,
  lastPositionOnOrBefore,
  type ScheduleTiming,
} from './scheduleOccurrences';
import { DateUtils } from './DateUtils';

const noon = (ymd: string) => new Date(`${ymd}T12:00:00.000Z`);
const ymd = (d: Date) => d.toISOString().slice(0, 10);
const FAR = noon('2030-01-01');

function useZone(zone: string) {
  process.env.TZ = zone;
  DateUtils.resetDeviceTimezoneCache();
}

afterEach(() => useZone('UTC'));

/** The bug report's schedule: monthly on the 28th from 2026-09-28. */
const report: ScheduleTiming = {
  rep: true,
  weekly: false,
  evy: 1,
  dts: [28],
  beg: noon('2026-09-28'),
};

describe('generateScheduleDueDates', () => {
  it('lists monthly dates in position order through the schedule end, inclusive', () => {
    const dates = generateScheduleDueDates(
      { ...report, end: noon('2027-05-28') },
      FAR,
    ).map(ymd);
    expect(dates).toEqual([
      '2026-09-28',
      '2026-10-28',
      '2026-11-28',
      '2026-12-28',
      '2027-01-28',
      '2027-02-28',
      '2027-03-28',
      '2027-04-28',
      '2027-05-28',
    ]);
  });

  it('bounds an open-ended schedule by `until`', () => {
    const dates = generateScheduleDueDates(report, noon('2026-12-01'));
    expect(dates.map(ymd)).toEqual(['2026-09-28', '2026-10-28', '2026-11-28']);
  });

  it('clamps "last day" (32) to each month end', () => {
    const dates = generateScheduleDueDates(
      {
        rep: true,
        weekly: false,
        evy: 1,
        dts: [32],
        beg: noon('2027-01-31'),
        end: noon('2027-04-30'),
      },
      FAR,
    ).map(ymd);
    expect(dates).toEqual([
      '2027-01-31',
      '2027-02-28',
      '2027-03-31',
      '2027-04-30',
    ]);
  });

  it('lists weekly dates on the selected weekdays', () => {
    // 2026-09-28 is a Monday (2); Wednesdays are 4.
    const dates = generateScheduleDueDates(
      {
        rep: true,
        weekly: true,
        evy: 1,
        dys: [2, 4],
        beg: noon('2026-09-28'),
        end: noon('2026-10-07'),
      },
      FAR,
    ).map(ymd);
    expect(dates).toEqual([
      '2026-09-28',
      '2026-09-30',
      '2026-10-05',
      '2026-10-07',
    ]);
  });

  it('yields a one-time date only when it falls on or before `until`', () => {
    const once: ScheduleTiming = { rep: false, on: noon('2026-10-01') };
    expect(generateScheduleDueDates(once, FAR).map(ymd)).toEqual([
      '2026-10-01',
    ]);
    expect(generateScheduleDueDates(once, noon('2026-09-01'))).toEqual([]);
    expect(generateScheduleDueDates({ rep: false }, FAR)).toEqual([]);
  });

  it('yields nothing for a repeating schedule with no dates or weekdays', () => {
    expect(
      generateScheduleDueDates({ rep: true, weekly: true, dys: [] }, FAR),
    ).toEqual([]);
  });
});

describe('lastPositionOnOrBefore', () => {
  it('keeps the occurrence that falls on the cutoff day (inclusive)', () => {
    expect(lastPositionOnOrBefore(report, noon('2027-05-28'))).toBe(9);
    expect(lastPositionOnOrBefore(report, noon('2027-05-27'))).toBe(8);
  });

  it('offsets by startPos', () => {
    expect(
      lastPositionOnOrBefore({ ...report, startPos: 5 }, noon('2027-05-28')),
    ).toBe(13);
  });

  it('returns startPos - 1 when nothing falls on or before the cutoff', () => {
    expect(lastPositionOnOrBefore(report, noon('2026-09-27'))).toBe(0);
    expect(
      lastPositionOnOrBefore({ ...report, startPos: 4 }, noon('2026-09-01')),
    ).toBe(3);
  });

  it("respects the schedule's own end when it comes first", () => {
    expect(
      lastPositionOnOrBefore(
        { ...report, end: noon('2026-11-28') },
        noon('2027-05-28'),
      ),
    ).toBe(3);
  });

  it('counts a weekly end that lands on a selected weekday', () => {
    const weekly: ScheduleTiming = {
      rep: true,
      weekly: true,
      evy: 1,
      dys: [2],
      beg: noon('2026-09-28'),
    };
    // Mondays: 9/28 (1), 10/5 (2), 10/12 (3).
    expect(lastPositionOnOrBefore(weekly, noon('2026-10-12'))).toBe(3);
    expect(lastPositionOnOrBefore(weekly, noon('2026-10-11'))).toBe(2);
  });

  it.each(['America/Los_Angeles', 'Asia/Tokyo'])(
    'gives the same answer in %s as in UTC',
    (zone) => {
      const cutoffs = ['2027-05-28', '2027-02-27', '2026-12-28'].map(noon);
      const inUtc = cutoffs.map((c) => lastPositionOnOrBefore(report, c));
      useZone(zone);
      // The switch really took effect: noon UTC is not noon local here.
      expect(noon('2026-09-28').getHours()).not.toBe(12);
      expect(cutoffs.map((c) => lastPositionOnOrBefore(report, c))).toEqual(
        inUtc,
      );
      expect(inUtc).toEqual([9, 5, 4]);
    },
  );
});
