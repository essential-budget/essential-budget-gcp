/**
 * Stream Matching Utility
 *
 * Maps Plaid recurring stream frequencies to budget schedule format.
 */

/**
 * Format a Date as YYYY-MM-DD string (matching backup schema date format).
 */
function toDateString(d: Date): string {
  return d.toISOString().split('T')[0];
}

/**
 * Map a Plaid frequency + predicted date to a schedule object.
 * Output matches the baseFullScheduleSchema (weekly/monthly/one-time discriminated union).
 */
export function mapFrequencyToSchedule(
  frequency: string,
  predictedNextDate: Date | null,
  amount: number,
): {
  amt: number;
  rep: boolean;
  weekly?: boolean;
  evy?: number;
  dts?: number[];
  dys?: number[];
  on?: string;
  beg?: string;
} {
  const amt = Math.round(Math.abs(amount));
  const nextDate = predictedNextDate || new Date();
  const dayOfMonth = nextDate.getDate();
  // JS getDay: 0=Sunday. Schedule schema: 1=Sunday. So +1.
  const dayOfWeek = nextDate.getDay() + 1;
  const beg = toDateString(nextDate);

  switch (frequency) {
    case 'WEEKLY':
      return { amt, rep: true, weekly: true, evy: 1, dys: [dayOfWeek], beg };
    case 'BIWEEKLY':
      return { amt, rep: true, weekly: true, evy: 2, dys: [dayOfWeek], beg };
    case 'SEMI_MONTHLY':
      return { amt, rep: true, weekly: false, evy: 1, dts: [1, 15], beg };
    case 'MONTHLY':
      return {
        amt,
        rep: true,
        weekly: false,
        evy: 1,
        dts: [dayOfMonth || 1],
        beg,
      };
    case 'ANNUALLY':
      return {
        amt,
        rep: true,
        weekly: false,
        evy: 12,
        dts: [dayOfMonth || 1],
        beg,
      };
    default:
      return { amt, rep: false, on: beg };
  }
}
