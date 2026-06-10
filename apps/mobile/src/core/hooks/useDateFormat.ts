import { useEffect, useState } from 'react';
import { Preferences } from '@capacitor/preferences';
import { DateFormatType } from '@my-eb-app/shared';

// Re-export DateFormatType for convenience
export type { DateFormatType } from '@my-eb-app/shared';

const DEFAULT_DATE_FORMAT: DateFormatType = 'short';
const DATE_FORMAT_PREFERENCE_KEY = 'budgetAppDateFormat';

interface UseDateFormatResult {
  dateFormat: DateFormatType;
  setDateFormat: (format: DateFormatType) => Promise<void>;
  isLoading: boolean;
}

/**
 * Hook for managing date format preference.
 * Stores preference in localStorage (device-only setting, not synced).
 *
 * Format options use device locale with different detail levels:
 * - 'short': Compact numeric (e.g., "1/15/25" in US, "15/01/25" in UK)
 * - 'medium': Abbreviated month (e.g., "Jan 15, 2025" in US, "15 Jan 2025" in UK)
 * - 'long': Full month name (e.g., "January 15, 2025" in US, "15 January 2025" in UK)
 *
 * @returns Date format value, setter, and loading state
 */
export function useDateFormat(): UseDateFormatResult {
  const [isLoading, setIsLoading] = useState(false);
  const [dateFormat, setDateFormatState] =
    useState<DateFormatType>(DEFAULT_DATE_FORMAT);

  // Load date format from localStorage on mount
  useEffect(() => {
    const loadDateFormat = async () => {
      try {
        const { value } = await Preferences.get({
          key: DATE_FORMAT_PREFERENCE_KEY,
        });

        // Validate that the loaded value is a valid DateFormatType
        const validFormats: DateFormatType[] = ['short', 'medium', 'long'];
        const loadedFormat =
          value && validFormats.includes(value as DateFormatType)
            ? (value as DateFormatType)
            : DEFAULT_DATE_FORMAT;

        setDateFormatState(loadedFormat);
      } catch (error) {
        console.error('Error reading date format preference:', error);
        setDateFormatState(DEFAULT_DATE_FORMAT);
      }
    };

    loadDateFormat();
  }, []);

  const setDateFormat = async (format: DateFormatType): Promise<void> => {
    setIsLoading(true);
    try {
      // Update state immediately for responsive UI
      setDateFormatState(format);

      // Persist to localStorage
      await Preferences.set({
        key: DATE_FORMAT_PREFERENCE_KEY,
        value: format,
      });
    } catch (error) {
      console.error('Error saving date format preference:', error);
      throw error;
    } finally {
      setIsLoading(false);
    }
  };

  return {
    dateFormat,
    setDateFormat,
    isLoading,
  };
}
