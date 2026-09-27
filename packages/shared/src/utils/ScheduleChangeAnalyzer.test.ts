// Pin the zone before any Date work; the zone tests switch it explicitly.
process.env.TZ = 'UTC';

import { afterEach, describe, expect, it } from 'vitest';
import {
  analyzeScheduleChange,
  canDeleteScheduleWithoutWarning,
  classifyScheduleTimingChange,
  getChangesForSchedule,
  isPositionAffected,
  type ScheduleTimingChange,
} from './ScheduleChangeAnalyzer';
import type { ScheduleTiming } from './scheduleOccurrences';
import type { FlowEventChange } from '../schemas/budget-tracker/change.schema';
import { DateUtils } from './DateUtils';

const noon = (ymd: string) => new Date(`${ymd}T12:00:00.000Z`);

function useZone(zone: string) {
  process.env.TZ = zone;
  DateUtils.resetDeviceTimezoneCache();
}

afterEach(() => useZone('UTC'));

/** The bug report's schedule: monthly on the 28th from 2026-09-28. */
const monthly = (over: Partial<ScheduleTiming> = {}) => ({
  id: 'sch-1',
  rep: true,
  weekly: false,
  evy: 1,
  dts: [28],
  beg: noon('2026-09-28'),
  ...over,
});

function change(
  pos: number,
  txAmounts: number[] = [],
  schId = 'sch-1',
): FlowEventChange {
  return {
    id: `chg-${schId}-${pos}`,
    budgetId: 'budget-1',
    itemId: 'flow-1',
    schId,
    pos,
    upd: '2026-09-01T12:00:00.000Z',
    txs: txAmounts.map((amount, i) => ({
      id: `tx-${pos}-${i}`,
      amount,
      date: new Date('2026-09-01T12:00:00.000Z'),
      description: 'Payment',
    })),
  };
}

describe('classifyScheduleTimingChange', () => {
  it('classifies the bug report (end 2027-05-28 added) as truncate at position 9', () => {
    expect(
      classifyScheduleTimingChange(
        monthly(),
        monthly({ end: noon('2027-05-28') }),
      ),
    ).toEqual({
      kind: 'truncate',
      lastKeptPosition: 9,
      cutoff: DateUtils.toDateAtNoon(noon('2027-05-28')),
    });
  });

  it('treats moving an end earlier as truncate', () => {
    const result = classifyScheduleTimingChange(
      monthly({ end: noon('2027-05-28') }),
      monthly({ end: noon('2027-01-28') }),
    );
    expect(result).toMatchObject({ kind: 'truncate', lastKeptPosition: 5 });
  });

  it.each<[string, Partial<ScheduleTiming>]>([
    ['amount only (identical timing)', {}],
    ['start position only', { startPos: 4 }],
  ])('is unchanged for %s', (_label, over) => {
    expect(classifyScheduleTimingChange(monthly(), monthly(over))).toEqual({
      kind: 'unchanged',
    });
  });

  it('is unchanged when the end is pushed later or removed', () => {
    const ended = monthly({ end: noon('2027-01-28') });
    expect(
      classifyScheduleTimingChange(ended, monthly({ end: noon('2027-06-28') })),
    ).toEqual({ kind: 'unchanged' });
    expect(classifyScheduleTimingChange(ended, monthly())).toEqual({
      kind: 'unchanged',
    });
  });

  it('compares dates by calendar day, not time of day', () => {
    expect(
      classifyScheduleTimingChange(
        monthly({ end: new Date('2027-05-28T00:00:00.000Z') }),
        monthly({ end: new Date('2027-05-28T19:00:00.000Z') }),
      ),
    ).toEqual({ kind: 'unchanged' });
  });

  it.each<[string, Partial<ScheduleTiming>]>([
    ['days of month', { dts: [1, 28] }],
    ['interval', { evy: 2 }],
    ['start date', { beg: noon('2026-10-28') }],
    ['weekly toggle', { weekly: true, dys: [2], dts: undefined }],
    ['repeat toggle', { rep: false, on: noon('2026-10-01') }],
    ['end plus interval', { end: noon('2027-05-28'), evy: 2 }],
    ['end plus start position', { end: noon('2027-05-28'), startPos: 3 }],
  ])('resets on a %s change', (_label, over) => {
    expect(classifyScheduleTimingChange(monthly(), monthly(over))).toEqual({
      kind: 'reset',
    });
  });

  it('resets when a weekly schedule changes weekdays', () => {
    const weekly = monthly({ weekly: true, dys: [2], dts: undefined });
    expect(
      classifyScheduleTimingChange(weekly, { ...weekly, dys: [3] }),
    ).toEqual({ kind: 'reset' });
  });

  describe('one-time schedules', () => {
    const once = (over: Partial<ScheduleTiming> = {}) => ({
      rep: false,
      on: noon('2026-10-01'),
      end: noon('2026-10-31'),
      ...over,
    });

    it('resets when the date moves', () => {
      expect(
        classifyScheduleTimingChange(once(), once({ on: noon('2026-10-02') })),
      ).toEqual({ kind: 'reset' });
    });

    it('keeps the current reset when a range end moves earlier', () => {
      expect(
        classifyScheduleTimingChange(once(), once({ end: noon('2026-10-15') })),
      ).toEqual({ kind: 'reset' });
    });

    it('is unchanged when a range end moves later', () => {
      expect(
        classifyScheduleTimingChange(once(), once({ end: noon('2026-11-15') })),
      ).toEqual({ kind: 'unchanged' });
    });
  });

  it('truncates on a last-day (32) schedule at the month end', () => {
    const lastDay = monthly({ dts: [32], beg: noon('2027-01-31') });
    expect(
      classifyScheduleTimingChange(lastDay, {
        ...lastDay,
        end: noon('2027-04-30'),
      }),
    ).toMatchObject({ kind: 'truncate', lastKeptPosition: 4 });
  });

  it('keeps a weekly occurrence that falls on the new end date', () => {
    // Mondays from 2026-09-28: 9/28 (1), 10/5 (2), 10/12 (3).
    const weekly = monthly({ weekly: true, dys: [2], dts: undefined });
    expect(
      classifyScheduleTimingChange(weekly, {
        ...weekly,
        end: noon('2026-10-12'),
      }),
    ).toMatchObject({ kind: 'truncate', lastKeptPosition: 3 });
  });

  it.each(['America/Los_Angeles', 'Asia/Tokyo'])(
    'gives the same lastKeptPosition in %s as in UTC',
    (zone) => {
      const edited = monthly({ end: noon('2027-05-28') });
      const inUtc = classifyScheduleTimingChange(monthly(), edited);
      useZone(zone);
      expect(noon('2026-09-28').getHours()).not.toBe(12);
      const inZone = classifyScheduleTimingChange(monthly(), edited);
      expect(inZone).toMatchObject({ kind: 'truncate', lastKeptPosition: 9 });
      expect(inUtc).toMatchObject({ kind: 'truncate', lastKeptPosition: 9 });
    },
  );
});

describe('isPositionAffected', () => {
  const truncate: ScheduleTimingChange = {
    kind: 'truncate',
    lastKeptPosition: 9,
    cutoff: noon('2027-05-28'),
  };

  it('clears only positions after the last kept one on truncate', () => {
    expect(isPositionAffected(truncate, 9)).toBe(false);
    expect(isPositionAffected(truncate, 10)).toBe(true);
  });

  it('clears everything on reset and nothing when unchanged', () => {
    expect(isPositionAffected({ kind: 'reset' }, 1)).toBe(true);
    expect(isPositionAffected({ kind: 'unchanged' }, 99)).toBe(false);
  });
});

describe('analyzeScheduleChange', () => {
  it('the bug report: resolved position 1 survives, nothing is cleared', () => {
    const impact = analyzeScheduleChange(
      monthly(),
      monthly({ end: noon('2027-05-28') }),
      { changes: [], res: [1], del: [] },
    );
    expect(impact.timing.kind).toBe('truncate');
    expect(impact.requiresClearing).toBe(false);
    expect(impact.keptRes).toEqual([1]);
    expect(impact.affectedRes).toEqual([]);
    expect(impact.reason).toBe('No customizations affected');
  });

  it('scopes a truncate to positions after the cutoff, with counts and cents', () => {
    const impact = analyzeScheduleChange(
      monthly(),
      monthly({ end: noon('2027-05-28') }),
      {
        changes: [
          change(1),
          change(9, [-2500]),
          change(10, [-1000, 500]),
          change(11, [-300]),
        ],
        res: [1, 10],
        del: [11],
      },
    );
    expect(impact.affectedChanges.map((c) => c.pos)).toEqual([10, 11]);
    expect(impact.affectedRes).toEqual([10]);
    expect(impact.affectedDel).toEqual([11]);
    expect(impact.keptRes).toEqual([1]);
    expect(impact.keptDel).toEqual([]);
    expect(impact.transactionCount).toBe(3);
    expect(impact.transactionTotal).toBe(1800);
    expect(impact.requiresClearing).toBe(true);
    expect(impact.reason).toMatch(/End date excludes later events/);
  });

  it('shortening keeps earlier positions and clears later ones', () => {
    const impact = analyzeScheduleChange(
      monthly({ end: noon('2027-05-28') }),
      monthly({ end: noon('2026-12-28') }),
      { changes: [change(4), change(5)], res: [1, 2, 3, 4, 5], del: [6] },
    );
    expect(impact.timing).toMatchObject({ lastKeptPosition: 4 });
    expect(impact.affectedChanges.map((c) => c.pos)).toEqual([5]);
    expect(impact.keptRes).toEqual([1, 2, 3, 4]);
    expect(impact.affectedRes).toEqual([5]);
    expect(impact.affectedDel).toEqual([6]);
  });

  it('a reset clears every record on the schedule', () => {
    const impact = analyzeScheduleChange(monthly(), monthly({ dts: [1] }), {
      changes: [change(1, [-100]), change(9)],
      res: [1],
      del: [2],
    });
    expect(impact.affectedChanges).toHaveLength(2);
    expect(impact.affectedRes).toEqual([1]);
    expect(impact.affectedDel).toEqual([2]);
    expect(impact.keptRes).toEqual([]);
    expect(impact.keptDel).toEqual([]);
    expect(impact.reason).toMatch(/Schedule timing changed/);
  });

  it('an unchanged edit keeps every record', () => {
    const impact = analyzeScheduleChange(monthly(), monthly(), {
      changes: [change(1)],
      res: [1],
      del: [2],
    });
    expect(impact.requiresClearing).toBe(false);
    expect(impact.keptRes).toEqual([1]);
    expect(impact.keptDel).toEqual([2]);
    expect(impact.reason).toBe('Timing unchanged - customizations preserved');
  });

  it("ignores another schedule's changes", () => {
    const impact = analyzeScheduleChange(monthly(), monthly({ evy: 2 }), {
      changes: [change(1), change(1, [], 'sch-2')],
    });
    expect(impact.affectedChanges.map((c) => c.schId)).toEqual(['sch-1']);
  });

  it('uses every change given when the old schedule has no id', () => {
    const { id: _id, ...unsaved } = monthly();
    const impact = analyzeScheduleChange(unsaved, monthly({ evy: 2 }), {
      changes: [change(1, [], 'other')],
    });
    expect(impact.affectedChanges).toHaveLength(1);
    expect(impact.keptRes).toEqual([]);
  });
});

describe('canDeleteScheduleWithoutWarning', () => {
  it('should return true when no changes exist for the schedule', () => {
    const changes: FlowEventChange[] = [];

    expect(canDeleteScheduleWithoutWarning('schedule-1', changes)).toBe(true);
  });

  it('should return true when changes exist only for other schedules', () => {
    const changes = [change(1, [], 'schedule-2'), change(1, [], 'schedule-3')];

    expect(canDeleteScheduleWithoutWarning('schedule-1', changes)).toBe(true);
  });

  it('should return false when changes exist for the schedule', () => {
    const changes = [change(1, [], 'schedule-1')];

    expect(canDeleteScheduleWithoutWarning('schedule-1', changes)).toBe(false);
  });

  it('should return false when at least one change exists for the schedule', () => {
    const changes = [
      { ...change(1, [], 'schedule-2'), id: 'c1' },
      { ...change(1, [], 'schedule-1'), id: 'c2' }, // One match
      { ...change(1, [], 'schedule-3'), id: 'c3' },
    ];

    expect(canDeleteScheduleWithoutWarning('schedule-1', changes)).toBe(false);
  });
});

describe('getChangesForSchedule', () => {
  it('should return empty array when no changes match', () => {
    const changes = [change(1, [], 'schedule-2'), change(1, [], 'schedule-3')];

    const result = getChangesForSchedule('schedule-1', changes);

    expect(result).toEqual([]);
  });

  it('should return only changes for the specified schedule', () => {
    const changes = [
      { ...change(1, [], 'schedule-1'), id: 'c1' },
      { ...change(1, [], 'schedule-2'), id: 'c2' },
      { ...change(1, [], 'schedule-1'), id: 'c3' },
    ];

    const result = getChangesForSchedule('schedule-1', changes);

    expect(result).toHaveLength(2);
    expect(result.map((c) => c.id)).toEqual(['c1', 'c3']);
  });

  it('should return all changes when all match', () => {
    const changes = [
      { ...change(1, [], 'schedule-1'), id: 'c1' },
      { ...change(1, [], 'schedule-1'), id: 'c2' },
    ];

    const result = getChangesForSchedule('schedule-1', changes);

    expect(result).toHaveLength(2);
  });
});
