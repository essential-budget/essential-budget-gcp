/**
 * How the support module renders a moment and a span of days, in ONE place.
 *
 * The queue's "last message" column, the thread's timestamps and the context
 * capsule all show the same kind of value, and a second
 * `new Intl.DateTimeFormat(...)` beside any of them is how two screens end
 * up wording the same instant differently. Every wire timestamp is an ISO
 * 8601 string the repository rendered from a `timestamptz`; the operator
 * reads it in their OWN locale and timezone, which is what the `undefined`
 * locale argument asks for.
 *
 * These are the module's only formatters, and neither is a user-facing
 * STRING: a literal an operator reads still belongs in `strings.ts` (R11).
 *
 * `formatMoment` IS TOTAL, and has to be. Every timestamp on this desk is a
 * `z.string()` on the wire - the capsule's `lastLoginAt`, the queue's
 * `lastMessageAt`, and every ticket, message and event instant - so a value
 * the platform cannot parse is CONTRACT-LEGAL and reaches this function
 * rather than being turned into a refusal upstream. `Intl.DateTimeFormat`
 * throws `RangeError: Invalid time value` on an unparseable date, and since
 * this is the module's single formatter, that throw would happen DURING
 * RENDER of the queue or the thread: React unwinds the tree, the admin app
 * has no error boundary on these routes, and the operator gets a dead screen
 * with no refusal panel and no Retry - the exact failure the stamped-reading
 * and refusal path exists to prevent, caused by one bad field out of ten.
 */

/** A date and a time, medium and short: `7 Sep 2026, 15:04`. */
const MOMENT = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeStyle: 'short',
});

/**
 * One ISO 8601 instant in the operator's locale and timezone. A value that
 * is not an instant at all is shown AS IT CAME: the operator sees exactly
 * what the backend sent for that one field, and every other field on the
 * screen still renders. Falling back to "not recorded" would be a lie about
 * a value that IS recorded, and throwing takes the whole screen down.
 */
export function formatMoment(iso: string): string {
  const at = new Date(iso);
  return Number.isNaN(at.getTime()) ? iso : MOMENT.format(at);
}

/**
 * A count of days, with its unit word supplied by ICU for the operator's
 * locale rather than by the string table. The table's response-time ban
 * (parent plan L6) is about a PROMISE made to a customer - "we reply within
 * two days" - not about a localised count of how old an account is, and a
 * bare number in the capsule would leave an operator guessing at the unit.
 */
const DAYS = new Intl.NumberFormat(undefined, {
  style: 'unit',
  unit: 'day',
  unitDisplay: 'long',
});

export function formatDays(count: number): string {
  return DAYS.format(count);
}
