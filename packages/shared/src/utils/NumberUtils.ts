/**
 * NumberUtils Module
 *
 * A comprehensive utility library for handling currency and numeric operations with
 * proper internationalization support. This module provides functions for:
 *
 * Currency Formatting and Parsing:
 * - Format numbers as locale-aware currency strings
 *   Example: NumberUtils.formatCurrency(1234, 'USD') // Returns "$12.34"
 *   Example: NumberUtils.formatCurrency(1234, 'JPY') // Returns "¥1,234"
 *
 * - Extract numeric values from formatted currency strings
 *   Example: NumberUtils.extractNumericValue('$12.34', 'USD') // Returns "12.34"
 *   Example: NumberUtils.extractNumericValue('1.234,56 €', 'EUR') // Returns "1234.56"
 *
 * - Validate currency inputs against locale and currency-specific rules
 *   Example: NumberUtils.validateCurrency('$12.34', 'USD') // Returns "" (valid)
 *   Example: NumberUtils.validateCurrency('$12.345', 'USD') // Returns error message (invalid)
 *
 * Currency Units Conversion:
 * - Convert between major units (dollars, euros) and minor units (cents, cents)
 *   Example: NumberUtils.currencyToMajorUnits(1234, 'USD') // Returns 12.34
 *   Example: NumberUtils.currencyToMajorUnits(1234, 'JPY') // Returns 1234 (JPY has no minor units)
 *
 * - Convert formatted currency string to minor units
 *   Example: NumberUtils.currencyToMinorUnits('$12.34', 'USD') // Returns 1234
 *   Example: NumberUtils.currencyToMinorUnits('¥1,234', 'JPY') // Returns 1234
 *
 * - Handle different decimal place requirements per currency (USD: 2, JPY: 0, BHD: 3)
 *   Example: NumberUtils.getDecimalPlaces('USD') // Returns 2
 *   Example: NumberUtils.getDecimalPlaces('JPY') // Returns 0
 *
 * Locale Handling:
 * - Detect and use the user's locale for appropriate formatting
 *   Example: NumberUtils.getLocale() // Returns browser locale like "en-US" or "de-DE"
 *
 * - Support different number formatting conventions (decimal separators, grouping)
 *   Example: In en-US: NumberUtils.formatCurrency(123456, 'USD') // Returns "$1,234.56"
 *   Example: In de-DE: NumberUtils.formatCurrency(123456, 'EUR') // Returns "1.234,56 €"
 *
 * - Format currency with appropriate symbols or names based on locale
 *   Example: NumberUtils.getFormatter('USD').format(12.34) // Returns "$12.34"
 *   Example: NumberUtils.getFormatter('USD', true).format(12.34) // Returns "12.34 US dollars"
 *
 * Numeric Operations:
 * - Generate evenly spaced values for sorting and ordering
 *   Example: NumberUtils.generateSortValues(3, 10, 20) // Returns [13, 16, 19]
 *
 * The module is designed to be robust across different environments and locales,
 * with careful handling of edge cases and internationalization requirements.
 * It uses the Intl API for locale-aware formatting and Decimal.js for
 * precise numeric operations critical in financial contexts.
 */

import Decimal from 'decimal.js';

const formatterCache: Record<string, Intl.NumberFormat> = {};

/**
 * Optional translation function for error messages.
 * When not provided (e.g., in backend), English fallback messages are used.
 */
type TranslateFunction = (key: string, locale: string, params?: Record<string, any>) => string;

let translateFn: TranslateFunction | null = null;

/**
 * Sets the translation function for error messages.
 * This is optional - if not set, English fallback messages are used.
 * Frontend should call this during initialization.
 */
export function setTranslateFunction(fn: TranslateFunction): void {
  translateFn = fn;
}

/**
 * Get translated error message or fallback to English
 */
function translate(key: string, locale: string, params?: Record<string, any>): string {
  if (translateFn) {
    return translateFn(key, locale, params);
  }

  // English fallback messages for backend
  const fallbacks: Record<string, string> = {
    'currency.errors.NOT_A_NUMBER': `Invalid ${params?.currency || 'currency'} amount`,
    'currency.errors.MUST_BE_POSITIVE': `${params?.currency || 'Amount'} must be positive`,
    'currency.errors.NO_DECIMALS': `${params?.currency || 'Currency'} does not support decimal places`,
    'currency.errors.MAX_DECIMALS': `${params?.currency || 'Amount'} can have at most ${params?.decimals || 2} decimal places`,
  };

  return fallbacks[key] || 'Invalid input';
}

export const NumberUtils = {
  getLocale(): string {
    if (typeof navigator !== 'undefined') {
      return navigator.language || navigator.languages?.[0] || 'en-US';
    }
    return 'en-US';
  },

  getFormatter(
    currency: string,
    useCurrencyName: boolean = false,
  ): Intl.NumberFormat {
    const locale = this.getLocale();
    const currencyDisplay = useCurrencyName ? 'name' : 'symbol';
    const cacheKey = `${currency}|${locale}|${currencyDisplay}`;

    if (!formatterCache[cacheKey]) {
      formatterCache[cacheKey] = new Intl.NumberFormat(locale, {
        style: 'currency',
        currency,
        currencyDisplay,
      });
    }

    return formatterCache[cacheKey];
  },

  /**
   * Validates if a currency code is valid for a given locale
   * @param currency - ISO 4217 currency code (e.g., 'USD', 'JPY')
   * @returns Whether the currency code is valid
   */
  validateCurrencyCode(currency: string): boolean {
    try {
      // Try creating a formatter with this currency code
      this.getFormatter(currency);
      return true;
    } catch {
      return false; // Invalid currency code
    }
  },

  /**
   * Gets the number of decimal places for a currency
   * @param currency - ISO 4217 currency code (e.g., 'USD', 'JPY')
   * @returns Number of decimal places (0 for JPY, 2 for USD, etc.)
   */
  getDecimalPlaces(currency: string): number {
    const formatter = this.getFormatter(currency);
    const parts = formatter.formatToParts(1);
    const fractionPart = parts.find((part) => part.type === 'fraction');
    return fractionPart ? fractionPart.value.length : 0;
  },

  /**
   * Converts an amount from smallest currency unit (e.g., cents) to major units (e.g., dollars)
   * using Decimal.js for precise decimal arithmetic
   *
   * @param minorUnits Amount in smallest currency unit (e.g., cents, sen, fils)
   * @param currency - ISO 4217 currency code (e.g., 'USD', 'JPY')
   * @returns Amount in major units (e.g., dollars, yen, dinars)
   */
  currencyToMajorUnits(minorUnits: number, currency: string): number {
    const decimals = this.getDecimalPlaces(currency);
    const factor = new Decimal(10).pow(decimals);

    // Use Decimal.js for precise division and return as number
    const result = new Decimal(minorUnits ?? 0).dividedBy(factor);

    // Round to the appropriate number of decimal places for this specific currency
    return result.toDecimalPlaces(decimals).toNumber();
  },

  /**
   * Formats a whole number amount as a currency string.
   * The amount should be in the smallest unit of the currency (e.g., cents, sen, paise).
   *
   * @param minorUnits - Amount in the smallest currency unit
   * @param currency - ISO 4217 currency code (e.g., 'USD', 'JPY')
   * @returns {string} Formatted currency string
   */
  formatCurrency(minorUnits: number, currency: string): string {
    const formatter = this.getFormatter(currency);
    const majorUnits = this.currencyToMajorUnits(minorUnits ?? 0, currency);
    return formatter.format(majorUnits ?? 0);
  },

  /**
   * Validates if a string is a valid currency input according to the formatting rules
   * of the specified currency. Handles various input formats including currency symbols,
   * thousand separators, and different decimal separator conventions.
   *
   * @param value The string to validate as currency input
   * @param currency The ISO 4217 currency code (e.g., 'USD', 'JPY')
   * @returns Empty string if valid, or an error message if invalid
   */
  validateCurrency(value: string, currency: string): string {
    // Early exit for empty values
    if (!value || value.trim() === '') {
      return '';
    }

    const locale = this.getLocale();
    const trimmedValue = value.trim();

    // Get number formatting information for the specified currency
    const formatter = this.getFormatter(currency);
    const formatParts = formatter.formatToParts(1234.56);

    // Extract currency formatting elements
    const currencySymbol =
      formatParts.find((part) => part.type === 'currency')?.value || '';
    const decimalSeparator =
      formatParts.find((part) => part.type === 'decimal')?.value || '.';
    const groupSeparator =
      formatParts.find((part) => part.type === 'group')?.value || ',';

    // Get the currency name for error messages
    const currencyName =
      this.getFormatter(currency, true)
        .formatToParts(1)
        .find((part) => part.type === 'currency')?.value || currency;

    // Clean the input
    let cleanValue = trimmedValue;

    // Remove currency symbol - using proper escaping for regex special characters
    const escapedSymbol = currencySymbol.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    cleanValue = cleanValue.replace(new RegExp(escapedSymbol, 'g'), '');

    // Remove group separators
    const escapedGroupSep = groupSeparator.replace(
      /[.*+?^${}()|[\]\\]/g,
      '\\$&',
    );
    cleanValue = cleanValue.replace(new RegExp(escapedGroupSep, 'g'), '');

    // Replace decimal separator with standard period if needed
    if (decimalSeparator !== '.') {
      const escapedDecimalSep = decimalSeparator.replace(
        /[.*+?^${}()|[\]\\]/g,
        '\\$&',
      );
      cleanValue = cleanValue.replace(new RegExp(escapedDecimalSep, 'g'), '.');
    }

    // Remove all spaces
    cleanValue = cleanValue.replace(/\s+/g, '');

    // Check for basic numeric format
    if (!/^-?\d*\.?\d*$/.test(cleanValue)) {
      return translate('currency.errors.NOT_A_NUMBER', locale, {
        currency: currencyName,
      });
    }

    // Check for multiple decimal points
    if ((cleanValue.match(/\./g) || []).length > 1) {
      return translate('currency.errors.NOT_A_NUMBER', locale, {
        currency: currencyName,
      });
    }

    // Try to create a Decimal instance
    try {
      // This will validate the numeric value
      const decimalValue = new Decimal(cleanValue || '0');

      if (decimalValue.isNaN()) {
        return translate('currency.errors.NOT_A_NUMBER', locale, {
          currency: currencyName,
        });
      }

      if (decimalValue.isNegative()) {
        return translate('currency.errors.MUST_BE_POSITIVE', locale, {
          currency: currencyName,
        });
      }
    } catch {
      return translate('currency.errors.NOT_A_NUMBER', locale, {
        currency: currencyName,
      });
    }

    // Get maximum decimal places for this currency
    const maxDecimals = this.getDecimalPlaces(currency);
    const decimalPart = cleanValue.split('.')[1] || '';

    // For currencies with no decimal places (e.g., JPY)
    if (maxDecimals === 0 && decimalPart.length > 0) {
      return translate('currency.errors.NO_DECIMALS', locale, {
        currency: currencyName,
      });
    }

    // For currencies with decimal places, check if we exceed the maximum
    if (maxDecimals > 0 && decimalPart.length > maxDecimals) {
      return translate('currency.errors.MAX_DECIMALS', locale, {
        currency: currencyName,
        decimals: maxDecimals,
      });
    }

    return '';
  },

  /**
   * Extracts the numeric value from a currency string, removing all formatting
   * and currency symbols.
   *
   * @param value The currency string
   * @param currency - ISO 4217 currency code (e.g., 'USD', 'JPY')
   * @returns The cleaned numeric string or empty string if invalid
   */
  extractNumericValue(value: string, currency: string): string {
    if (!value || !value.trim()) return '';

    const formatter = this.getFormatter(currency);
    const formatParts = formatter.formatToParts(1234.56);

    const currencySymbol =
      formatParts.find((part) => part.type === 'currency')?.value || '';
    const decimalSeparator =
      formatParts.find((part) => part.type === 'decimal')?.value || '.';
    const groupSeparator =
      formatParts.find((part) => part.type === 'group')?.value || ',';

    let cleanValue = value.trim();

    // Remove currency symbol
    const escapedSymbol = currencySymbol.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    cleanValue = cleanValue.replace(new RegExp(escapedSymbol, 'g'), '');

    // Remove group separators
    const escapedGroupSep = groupSeparator.replace(
      /[.*+?^${}()|[\]\\]/g,
      '\\$&',
    );
    cleanValue = cleanValue.replace(new RegExp(escapedGroupSep, 'g'), '');

    // Replace decimal separator with standard period if needed
    if (decimalSeparator !== '.') {
      const escapedDecimalSep = decimalSeparator.replace(
        /[.*+?^${}()|[\]\\]/g,
        '\\$&',
      );
      cleanValue = cleanValue.replace(new RegExp(escapedDecimalSep, 'g'), '.');
    }

    // Remove all spaces
    cleanValue = cleanValue.replace(/\s+/g, '');

    // Return empty string if not a valid numeric format
    if (!/^-?\d*\.?\d*$/.test(cleanValue)) {
      return '';
    }

    return cleanValue;
  },

  /**
   * Converts a valid currency string to its smallest unit as an integer.
   * For example:
   * - USD: "$10.00" becomes 1000 (cents)
   * - JPY: "¥1,000" becomes 1000 (yen)
   * - KWD: "KD 1.000" becomes 1000 (fils)
   *
   * @param value - The currency string to convert
   * @param currency - ISO 4217 currency code (e.g., 'USD', 'JPY')
   * @returns {number} Number in smallest currency unit
   * @throws Error if the currency string is invalid
   */
  currencyToMinorUnits(value: string, currency: string): number {
    // Validate the currency string
    const error = this.validateCurrency(value, currency);
    if (error) {
      throw new Error(error);
    }

    // Extract the numeric value from the currency string
    const numericValue = this.extractNumericValue(value, currency);

    // Get the number of decimal places for this currency
    const decimals = this.getDecimalPlaces(currency);

    // Parse the numeric value using Decimal.js and convert to minor units
    const majorUnits = new Decimal(numericValue || '0');
    const factor = new Decimal(10).pow(decimals);

    // Multiply by factor and round to nearest integer
    return majorUnits.times(factor).round().toNumber();
  },

  /**
   * Finds n numbers that are nearly evenly spaced between x and y,
   * not including x or y,
   * with a preference for whole numbers, or if necessary, the
   * fewest decimals.
   * @param n How many numbers to find
   * @param x The starting (lowest) value in the range
   * @param y The ending (highest) value in the range
   * @returns The numbers nearly evenly spaced between x and y.
   */
  generateSortValues(n: number, x: number, y: number): number[] {
    if (n < 1) {
      throw new Error('Length must be at least 1');
    }
    if (x >= y) {
      throw new Error('x must be less than y');
    }

    // Create Decimal instances for precise calculations
    const decimalX = new Decimal(x);
    const decimalY = new Decimal(y);

    // Check if we can use sequential whole numbers
    const ceilX = decimalX.ceil();
    const floorY = decimalY.floor();
    const availableWholeNumbers = floorY.minus(ceilX).minus(1);

    // If we have enough whole numbers between x and y, use them
    if (availableWholeNumbers.greaterThanOrEqualTo(n)) {
      return Array.from({ length: n }, (_, i) => ceilX.plus(i + 1).toNumber());
    }

    // Otherwise fall back to decimal spacing
    const segmentSize = decimalY.minus(decimalX).dividedBy(n + 1);
    const decimals = Math.max(
      1,
      Math.ceil(Math.abs(Math.log10(segmentSize.toNumber()))),
    );

    return Array.from({ length: n }, (_, i) => {
      // Calculate each value with precise decimal arithmetic
      const value = decimalX.plus(segmentSize.times(i + 1));
      // Round to specific number of decimals for readability
      return value.toDecimalPlaces(decimals).toNumber();
    });
  },
};
