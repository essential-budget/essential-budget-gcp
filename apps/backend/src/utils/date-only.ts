/**
 * Date-only ('YYYY-MM-DD') arithmetic, in UTC.
 *
 * Receipt dates are stored and compared as calendar dates, never instants, so
 * these helpers deliberately avoid the timezone-aware `DateUtils` (which
 * anchors on noon local time for the planner's event math). Shifting a receipt
 * date through a local timezone is how a purchase lands in the wrong day.
 *
 * Shared by the receipt reports engine and the shopping store comparison so
 * the two never disagree about where a trailing window starts.
 */

/** Today as 'YYYY-MM-DD' in UTC. */
export function todayDateOnly(): string {
  return new Date().toISOString().slice(0, 10);
}

/** `date` moved back by `days`, as 'YYYY-MM-DD'. */
export function minusDays(date: string, days: number): string {
  const t = Date.parse(`${date}T00:00:00Z`) - days * 86_400_000;
  return new Date(t).toISOString().slice(0, 10);
}

/** Whole days between two 'YYYY-MM-DD' strings (b - a). */
export function daysBetween(a: string, b: string): number {
  return Math.round(
    (Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000,
  );
}
