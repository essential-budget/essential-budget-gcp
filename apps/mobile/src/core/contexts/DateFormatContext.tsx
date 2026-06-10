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
