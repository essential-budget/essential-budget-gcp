import { format } from 'date-fns';
import { DateUtils, correctScheduleStartDate } from '@my-eb-app/shared';
import type { AnalysisFrequency, BaseFullSchedule } from '@my-eb-app/shared';

export interface PrefillSchedule {
  amt: number;
  rep: boolean;
  beg: Date;
  weekly?: boolean;
  evy?: number;
  dts?: number[];
  dys?: number[];
}

/**
 * Map an AI analysis frequency string to a schedule object suitable for
 * pre-filling ItemEditModal when the user clicks "Add" on a Compare Budget
 * suggestion.
 *
 * The AI returns only a frequency token (e.g. `monthly`); the day-of-week /
 * day-of-month and the start date are produced here. Without correction,
 * `beg = today` for "monthly on the 1st" yields an out-of-sync form whenever
 * today isn't the 1st. We pipe the schedule through `correctScheduleStartDate`
 * — the same shared util the backup/restore path uses — so `beg` always lands
 * on a valid pattern day.
 *
 * `today` is injectable for tests.
 */
export function frequencyToSchedule(
  freq: AnalysisFrequency,
  amt: number,
  today: Date = new Date(),
): PrefillSchedule {
  const absAmt = Math.round(Math.abs(amt));

  const scheduleMap: Record<AnalysisFrequency, PrefillSchedule> = {
    weekly: {
      amt: absAmt,
      rep: true,
      beg: today,
      weekly: true,
      evy: 1,
      dys: [2],
    },
    biweekly: {
      amt: absAmt,
      rep: true,
      beg: today,
      weekly: false,
      evy: 2,
      dts: [1],
    },
    semi_monthly: {
      amt: absAmt,
      rep: true,
      beg: today,
      weekly: false,
      evy: 1,
      dts: [1, 15],
    },
    monthly: {
      amt: absAmt,
      rep: true,
      beg: today,
      weekly: false,
      evy: 1,
      dts: [1],
    },
    quarterly: {
      amt: absAmt,
      rep: true,
      beg: today,
      weekly: false,
      evy: 3,
      dts: [1],
    },
    annually: {
      amt: absAmt,
      rep: true,
      beg: today,
      weekly: false,
      evy: 12,
      dts: [1],
    },
  };
  const base = scheduleMap[freq] || {
    amt: absAmt,
    rep: true,
    beg: today,
    weekly: false,
    evy: 1,
    dts: [1],
  };

  const corrected = correctScheduleStartDate({
    ...base,
    beg: format(base.beg, 'yyyy-MM-dd'),
  } as BaseFullSchedule);

  return {
    ...base,
    beg:
      'beg' in corrected && corrected.beg
        ? DateUtils.toDateAtNoon(corrected.beg)
        : base.beg,
  };
}
