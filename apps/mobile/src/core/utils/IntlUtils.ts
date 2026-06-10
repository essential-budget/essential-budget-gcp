export const getSupportedCurrencies = (): { code: string; label: string }[] => {
  const regionFormat = new Intl.DisplayNames(['en'], { type: 'currency' });
  const allCurrencies = Intl.supportedValuesOf('currency');

  return allCurrencies
    .map((code) => ({
      code,
      label: regionFormat.of(code) ?? code,
    }))
    .sort((a, b) => a.label.localeCompare(b.label));
};

/**
 * Fallback function for ordinal suffix generation when Intl.PluralRules is not available
 * Implements English ordinal rules manually for browser compatibility
 *
 * @param num The number to get ordinal suffix for
 * @returns The ordinal suffix (st, nd, rd, th)
 */
const getOrdinalSuffixFallback = (num: number): string => {
  // Handle special cases for 11th, 12th, 13th
  if (num >= 11 && num <= 13) return 'th';

  // Handle based on last digit
  switch (num % 10) {
    case 1:
      return 'st';
    case 2:
      return 'nd';
    case 3:
      return 'rd';
    default:
      return 'th';
  }
};

/**
 * Formats a number with its ordinal suffix (1st, 2nd, 3rd, 4th, etc.)
 * Uses the Intl.PluralRules API for proper internationalization support with fallback for older browsers
 *
 * @param num The number to format with ordinal suffix
 * @param locale The locale to use for formatting (defaults to 'en-US')
 * @returns The number with its ordinal suffix (e.g., "1st", "2nd", "3rd", "4th")
 *
 * @example
 * getOrdinal(1) // "1st"
 * getOrdinal(2) // "2nd"
 * getOrdinal(3) // "3rd"
 * getOrdinal(4) // "4th"
 * getOrdinal(21) // "21st"
 * getOrdinal(22) // "22nd"
 *
 * @note Gracefully falls back to manual English ordinal rules in browsers that don't support Intl.PluralRules (like IE)
 */
export const getOrdinal = (num: number, locale: string = 'en-US'): string => {
  // Check if Intl.PluralRules is available
  if (typeof Intl !== 'undefined' && Intl.PluralRules) {
    try {
      const pr = new Intl.PluralRules(locale, { type: 'ordinal' });
      const suffixes: Record<Intl.LDMLPluralRule, string> = {
        zero: 'th',
        one: 'st',
        two: 'nd',
        few: 'rd',
        many: 'th',
        other: 'th',
      };
      return `${num}${suffixes[pr.select(num)]}`;
    } catch (error) {
      // Fall back to manual implementation if there's an error
      console.warn('Intl.PluralRules failed, using fallback:', error);
    }
  }

  // Fallback for browsers without Intl.PluralRules support (IE, older Safari/Edge)
  return `${num}${getOrdinalSuffixFallback(num)}`;
};
