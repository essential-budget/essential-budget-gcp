import {
  DateUtils,
  TimeUnit,
  generateScheduleDueDates,
} from '@my-eb-app/shared';
import type { AnalysisFrequency } from '@my-eb-app/shared';

export interface PrefillSchedule {
  amt: number;
  rep: boolean;
  beg: Date;
  weekly?: boolean;
  evy?: number;
  dts?: number[];
  dys?: number[];
}

/** Weekday used when there is no anchor: Monday (schedule days are 1=Sunday). */
const DEFAULT_WEEKDAY = 2;
/** Day of month used when there is no anchor. */
const DEFAULT_MONTH_DAY = 1;
/**
 * How far past today to look for the first occurrence. The longest cadence
 * is annual, so its next occurrence is at most 12 months away; one extra
 * month covers a clamped day (e.g. the 31st landing on the 30th).
 */
const SEARCH_HORIZON_MONTHS = 13;

/**
 * Map an analysis frequency to a schedule object suitable for pre-filling
 * FlowEditModal when the user clicks "Add" on a Compare Budget suggestion.
 *
 * The analysis returns only a frequency token (e.g. `monthly`); the
 * day-of-week / day-of-month and the start date are produced here:
 *
 * - With an `anchor` (the date a payment was actually seen), the weekday
 *   (weekly, biweekly) or the day of month (monthly, quarterly, annually)
 *   comes from the anchor, and the anchor also fixes which weeks or months
 *   the interval lands on. "Paid on Aug 28, quarterly" becomes the 28th of
 *   Nov, Feb, May, Aug, not the 28th of whatever month today is.
 * - Without one (stream suggestions), the fixed defaults apply: Monday for
 *   weekly schedules and the 1st for monthly ones.
 *
 * Semi-monthly always uses the 1st and 15th: one anchor date cannot say
 * which second day of the month the payer uses.
 *
 * The start date is always the first real occurrence on or after `today`,
 * computed by the shared occurrence engine (`generateScheduleDueDates`, the
 * generator the planner builds events from) run from the anchor. Asking the
 * engine means the start agrees with the events the saved flow will produce
 * by construction, including a day the month does not have: "the 31st"
 * falls on Sep 30 and "the 30th" on Feb 28, exactly as the planner clamps
 * them. Starting on today itself would give an out-of-sync form whenever
 * today is not a pattern day, and starting on a past anchor would
 * back-create events the user would then have to resolve.
 *
 * Biweekly is a WEEKLY schedule every 2 weeks on one weekday, the shape the
 * backend's stream mapping produces (`apps/backend/src/utils/stream-matching.ts`)
 * and the weekly schedule schema requires (`dys`).
 *
 * `today` is injectable for tests.
 */
export function frequencyToSchedule(
  freq: AnalysisFrequency,
  amt: number,
  today: Date = new Date(),
  anchor?: Date,
): PrefillSchedule {
  const absAmt = Math.round(Math.abs(amt));
  // JS getDay: 0=Sunday. Schedule schema: 1=Sunday. So +1.
  const weekday = anchor ? anchor.getDay() + 1 : DEFAULT_WEEKDAY;
  const monthDay = anchor ? anchor.getDate() : DEFAULT_MONTH_DAY;
  const common = { amt: absAmt, rep: true, beg: today };

  const scheduleMap: Record<AnalysisFrequency, PrefillSchedule> = {
    weekly: { ...common, weekly: true, evy: 1, dys: [weekday] },
    biweekly: { ...common, weekly: true, evy: 2, dys: [weekday] },
    semi_monthly: { ...common, weekly: false, evy: 1, dts: [1, 15] },
    monthly: { ...common, weekly: false, evy: 1, dts: [monthDay] },
    quarterly: { ...common, weekly: false, evy: 3, dts: [monthDay] },
    annually: { ...common, weekly: false, evy: 12, dts: [monthDay] },
  };
  // No fallback cadence: a value outside the enum is a caller bug, and
  // silently turning it into "monthly" would save a schedule nobody chose.
  const base = Object.hasOwn(scheduleMap, freq) ? scheduleMap[freq] : null;
  if (!base) {
    throw new Error(`Unknown analysis frequency: ${String(freq)}`);
  }

  return { ...base, beg: firstOccurrenceOnOrAfter(base, today, anchor) };
}

/**
 * The first date the schedule produces on or after `today`. The engine walks
 * from `origin` (the anchor, else today), so the anchor decides which weeks
 * or months an every-2-weeks or every-3/12-months pattern lands on.
 */
function firstOccurrenceOnOrAfter(
  schedule: PrefillSchedule,
  today: Date,
  anchor?: Date,
): Date {
  const start = DateUtils.toDateAtNoon(today);
  const origin = anchor ? DateUtils.toDateAtNoon(anchor) : start;
  // Search from whichever is later, so an anchor dated after today still
  // finds itself.
  const horizon = DateUtils.addTime(
    origin > start ? origin : start,
    SEARCH_HORIZON_MONTHS,
    TimeUnit.Month,
  );
  const first = generateScheduleDueDates(
    { ...schedule, beg: origin },
    horizon,
  ).find((dueOn) => dueOn >= start);
  // Unreachable for the cadences above; failing beats saving a start date
  // that no occurrence backs.
  if (!first) {
    throw new Error('No schedule occurrence found for the prefilled flow');
  }
  return first;
}
