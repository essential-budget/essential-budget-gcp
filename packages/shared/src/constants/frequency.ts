/**
 * Canonical schedule frequency vocabulary.
 *
 * Multiple producers emit frequency strings with mismatched vocabularies:
 * - `usePlannerMode.ts` (frontend): 'bi-weekly', 'yearly', 'daily',
 *   'every N weeks', 'every N months'
 * - Plaid recurring streams: 'WEEKLY', 'BIWEEKLY', 'SEMI_MONTHLY', ...
 * - `compare-budget.deterministic.ts` (backend): 'biweekly', 'semi_monthly',
 *   'annually'
 *
 * The deterministic matcher keys its date tolerances on this canonical set;
 * before this normalizer existed, every off-vocabulary string silently fell
 * through to the 5-day "unknown" window (receipt plan 1, section 4 item 1).
 * Normalize at every input boundary (route handlers, receipt pipeline) with
 * `normalizeFrequency`; never feed raw producer strings to the matcher.
 */

export const CANONICAL_FREQUENCIES = [
  'daily',
  'weekly',
  'biweekly',
  'semi_monthly',
  'monthly',
  'quarterly',
  'annually',
  'unknown',
] as const;

export type CanonicalFrequency = (typeof CANONICAL_FREQUENCIES)[number];

/** Direct synonym lookup, keyed by lowercased/trimmed input. */
const FREQUENCY_SYNONYMS: Record<string, CanonicalFrequency> = {
  daily: 'daily',
  weekly: 'weekly',
  biweekly: 'biweekly',
  'bi-weekly': 'biweekly',
  semi_monthly: 'semi_monthly',
  'semi-monthly': 'semi_monthly',
  semimonthly: 'semi_monthly',
  monthly: 'monthly',
  quarterly: 'quarterly',
  annually: 'annually',
  annual: 'annually',
  yearly: 'annually',
};

/**
 * Approximate period length in days for each canonical frequency, used to
 * bucket "every N weeks/months" strings onto the canonical set.
 * `semi_monthly` is excluded: it means "twice a month on fixed days", not a
 * period length, so no "every N ..." string should bucket onto it.
 */
const BUCKET_PERIODS: ReadonlyArray<{
  frequency: CanonicalFrequency;
  days: number;
}> = [
  { frequency: 'daily', days: 1 },
  { frequency: 'weekly', days: 7 },
  { frequency: 'biweekly', days: 14 },
  { frequency: 'monthly', days: 30 },
  { frequency: 'quarterly', days: 91 },
  { frequency: 'annually', days: 365 },
];

const EVERY_N_PATTERN = /^every\s+(\d+)\s+(day|week|month|year)s?$/;

const UNIT_DAYS: Record<string, number> = {
  day: 1,
  week: 7,
  month: 30,
  year: 365,
};

/** Nearest canonical frequency by period length; ties go to the shorter
 * period (tighter, more conservative date tolerance). */
function bucketByPeriodDays(days: number): CanonicalFrequency {
  let best = BUCKET_PERIODS[0];
  for (const candidate of BUCKET_PERIODS) {
    if (Math.abs(candidate.days - days) < Math.abs(best.days - days)) {
      best = candidate;
    }
  }
  return best.frequency;
}

/**
 * Map any producer's frequency string onto the canonical vocabulary.
 * Unrecognized or missing input maps to 'unknown' (callers treat that as
 * the widest-tolerance bucket), never throws.
 */
export function normalizeFrequency(
  raw: string | null | undefined,
): CanonicalFrequency {
  if (!raw) return 'unknown';
  const normalized = raw.toLowerCase().trim().replace(/\s+/g, ' ');
  const direct = FREQUENCY_SYNONYMS[normalized];
  if (direct) return direct;

  const everyN = normalized.match(EVERY_N_PATTERN);
  if (everyN) {
    const count = parseInt(everyN[1], 10);
    if (count > 0) {
      return bucketByPeriodDays(count * UNIT_DAYS[everyN[2]]);
    }
  }

  return 'unknown';
}
