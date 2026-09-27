/**
 * The one occurrence generator for a single schedule.
 *
 * Every consumer that needs "which dates does this schedule produce, and at
 * which positions" goes through here: `FlowEventCalculator` builds planner
 * events from it, and `ScheduleChangeAnalyzer` uses it to find where an end
 * date cuts a schedule off. Keeping one generator is what makes the warning a
 * user sees and the rows the server clears agree.
 *
 * Positions: the Nth date returned is raw position N; the position shown to
 * the user (and stored in res/del/changes) is `startPos + N - 1`.
 */
import type { ScheduleBase } from '../schemas/budget-tracker/schedule.schema';
import { DAYS_IN_WEEK } from '../types/budget-tracker';
import { DateUtils } from './DateUtils';

/** The fields that decide when a schedule's events fall. */
export type ScheduleTiming = Pick<
  ScheduleBase,
  'rep' | 'weekly' | 'evy' | 'on' | 'dts' | 'dys' | 'beg' | 'end' | 'startPos'
>;

/**
 * Due dates of one schedule, in position order, normalized to noon.
 *
 * A repeating schedule runs from `beg` (today when unset) through its own end
 * date, inclusive, or through `until` when it has none. A one-time schedule
 * yields its `on` date when that falls on or before `until`.
 *
 * Timezone: dates are normalized to noon in the running process's zone and
 * then walked with LOCAL getters/setters (`getDay`, `getDate`, `setMonth`),
 * behavior inherited unchanged from `FlowEventCalculator`. The server also
 * runs this (via `ScheduleChangeAnalyzer`) to compute `lastKeptPosition`,
 * the cut point for which events an end date clears. Client and server
 * therefore agree only when both place each noon-normalized date on the same
 * calendar day. That holds for US zones against the UTC Cloud Run backend
 * (noon local stays the same UTC date); a zone at UTC+12 or beyond, or
 * UTC-12, can land on a different day and so a different position.
 */
export function generateScheduleDueDates(
  schedule: ScheduleTiming,
  until: Date,
): Date[] {
  if (!schedule.rep) {
    if (!schedule.on) return [];
    const dueOn = DateUtils.toDateAtNoon(schedule.on);
    return dueOn <= until ? [dueOn] : [];
  }

  const increment = schedule.evy || 1;
  const begDate = schedule.beg
    ? DateUtils.toDateAtNoon(schedule.beg)
    : DateUtils.toDateAtNoon(new Date());
  const endDate = schedule.end ? DateUtils.toDateAtNoon(schedule.end) : until;

  if (schedule.weekly && schedule.dys?.length) {
    return weeklyDueDates(schedule.dys, begDate, endDate, increment);
  }
  if (!schedule.weekly && schedule.dts?.length) {
    return monthlyDueDates(schedule.dts, begDate, endDate, increment);
  }
  return [];
}

/**
 * Display position of the schedule's last occurrence on or before `cutoff`
 * (inclusive: an occurrence ON the cutoff day counts). Returns
 * `startPos - 1` when no occurrence falls on or before it.
 */
export function lastPositionOnOrBefore(
  schedule: ScheduleTiming,
  cutoff: Date,
): number {
  const startPos = schedule.startPos || 1;
  // The schedule's own end still bounds it when that comes first.
  const bound =
    schedule.end &&
    DateUtils.toDateAtNoon(schedule.end) < DateUtils.toDateAtNoon(cutoff)
      ? schedule.end
      : cutoff;
  const count = generateScheduleDueDates(
    { ...schedule, end: bound },
    DateUtils.toDateAtNoon(bound),
  ).length;
  return startPos + count - 1;
}

function weeklyDueDates(
  days: number[],
  begDate: Date,
  endDate: Date,
  increment: number,
): Date[] {
  const dates: Date[] = [];
  const currentDay = begDate.getDay();
  const weekDays = [...days].sort((a, b) => a - b);

  // Find first weekday that's >= current day (converted to 1-based)
  let firstDay = weekDays.find((d) => d - 1 >= currentDay);
  if (!firstDay) {
    firstDay = weekDays[0];
    begDate.setDate(
      begDate.getDate() + (DAYS_IN_WEEK - currentDay) + (firstDay - 1),
    );
  } else {
    begDate.setDate(begDate.getDate() + (firstDay - 1 - currentDay));
  }

  // Ensure we're working with noon UTC to avoid timezone issues
  const currentDate = new Date(DateUtils.toDateAtNoon(begDate));
  let isFirstWeek = true;

  while (currentDate <= endDate) {
    weekDays.forEach((day) => {
      if (isFirstWeek && day - 1 < begDate.getDay()) {
        return;
      }

      const dueOn = new Date(currentDate);
      dueOn.setDate(dueOn.getDate() - dueOn.getDay() + (day - 1));
      const normalizedDueOn = DateUtils.toDateAtNoon(dueOn);

      if (normalizedDueOn <= endDate && normalizedDueOn >= begDate) {
        dates.push(normalizedDueOn);
      }
    });

    isFirstWeek = false;
    currentDate.setDate(currentDate.getDate() + DAYS_IN_WEEK * increment);
  }
  return dates;
}

function monthlyDueDates(
  monthDays: number[],
  begDate: Date,
  endDate: Date,
  increment: number,
): Date[] {
  const dates: Date[] = [];
  const currentDate = begDate.getDate();
  const monthDates = [...monthDays].sort((a, b) => a - b);

  // Find first date that's >= current date
  let firstDate = monthDates.find((d) => d >= currentDate);
  if (!firstDate) {
    firstDate = monthDates[0];
    // Set to day 1 before incrementing month to avoid JavaScript Date behavior
    // where setting month on day 31 can skip months (e.g., Jan 31 -> Mar 2)
    begDate.setDate(1);
    begDate.setMonth(begDate.getMonth() + 1);
  }

  // Adjust for months with fewer days
  const lastDayOfMonth = DateUtils.getLastDayOfMonthNumber(begDate);
  begDate.setDate(Math.min(firstDate, lastDayOfMonth));
  const iterDate = new Date(DateUtils.toDateAtNoon(begDate));
  let isFirstMonth = true;

  while (iterDate <= endDate) {
    monthDates.forEach((day) => {
      if (
        isFirstMonth &&
        day < begDate.getDate() &&
        !DateUtils.isLastDayIndicator(day)
      ) {
        return;
      }

      // setDayOfMonth already returns noon
      const dueOn = DateUtils.setDayOfMonth(iterDate, day);

      if (dueOn <= endDate && dueOn >= begDate) {
        dates.push(dueOn);
      }
    });

    isFirstMonth = false;
    // Set to day 1 before incrementing month to avoid JavaScript Date behavior
    // where setting month on day 31 can skip months (e.g., Jan 31 -> Mar 2)
    iterDate.setDate(1);
    iterDate.setMonth(iterDate.getMonth() + increment);
  }
  return dates;
}
