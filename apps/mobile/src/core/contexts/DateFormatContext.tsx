import React, { createContext, useContext, ReactNode } from 'react';
import { useDateFormat, DateFormatType } from '@/core/hooks/useDateFormat';

interface DateFormatContextType {
  dateFormat: DateFormatType;
  setDateFormat: (format: DateFormatType) => Promise<void>;
  isLoading: boolean;
}

const DateFormatContext = createContext<DateFormatContextType | undefined>(
  undefined,
);

interface DateFormatProviderProps {
  children: ReactNode;
}

/**
 * Provider for date format preference.
 * Wraps the app and provides access to the current date format preference.
 */
export const DateFormatProvider: React.FC<DateFormatProviderProps> = ({
  children,
}) => {
  const { dateFormat, setDateFormat, isLoading } = useDateFormat();

  return (
    <DateFormatContext.Provider
      value={{ dateFormat, setDateFormat, isLoading }}
    >
      {children}
    </DateFormatContext.Provider>
  );
};

/**
 * Hook to access the current date format preference.
 * Must be used within a DateFormatProvider.
 *
 * Use this when you need to CHANGE the preference (it exposes `setDateFormat`),
 * or when a missing provider genuinely is a bug worth failing loudly on. To
 * merely render a date, prefer `useDateFormatPreference` below.
 */
export const useDateFormatContext = (): DateFormatContextType => {
  const context = useContext(DateFormatContext);
  if (!context) {
    throw new Error(
      'useDateFormatContext must be used within a DateFormatProvider',
    );
  }
  return context;
};

/**
 * Read-only access to the date format preference, for display code.
 *
 * Returns `'medium'`, which is `DateUtils.formatDate`'s own default, when
 * there is no provider, rather than throwing. Two reasons:
 *
 * 1. A component that only RENDERS a date should degrade to the default
 *    format, not take down the dialog it sits in. Failing to read a display
 *    preference is not worth a blank screen.
 * 2. Requiring a provider to read a preference forces every component test
 *    that happens to show a date to wrap one, for no behavioural reason. That
 *    friction is exactly why so many call sites passed no format at all and
 *    the setting looked ignored app-wide (D-014).
 *
 * Anything that SETS the preference must still use `useDateFormatContext`.
 */
export const useDateFormatPreference = (): DateFormatType => {
  return useContext(DateFormatContext)?.dateFormat ?? 'medium';
};
