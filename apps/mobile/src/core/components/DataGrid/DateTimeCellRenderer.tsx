// DateTime Cell Renderer Component
import React from 'react';
import { ICellRendererParams } from 'ag-grid-community';
import { parseISO, isValid } from 'date-fns';
import { DateUtils } from '@my-eb-app/shared';
import { useDateFormatContext } from '@/core/contexts/DateFormatContext';

export interface DateTimeCellRendererProps extends ICellRendererParams {
  /** Display style: 'short' (date only), 'medium' (date + time), 'long' (full date + time) */
  format?: 'short' | 'medium' | 'long';
}

/**
 * Formats time portion using locale-aware formatting
 */
function formatTime(date: Date, style: 'short' | 'long'): string {
  return new Intl.DateTimeFormat(undefined, {
    timeStyle: style,
  }).format(date);
}

/**
 * Renders ISO date strings or Date objects as formatted dates.
 * Uses the user's date format preference for the date portion.
 */
const DateTimeCellRenderer: React.FC<DateTimeCellRendererProps> = (props) => {
  const { value, format: formatStyle = 'medium' } = props;
  const { dateFormat } = useDateFormatContext();

  // If no value, show empty
  if (!value) {
    return undefined;
  }

  try {
    // Handle both Date objects and ISO strings
    const date = value instanceof Date ? value : parseISO(value);

    if (!isValid(date)) {
      return (
        <span style={{ color: 'var(--ion-color-medium)' }}>Invalid date</span>
      );
    }

    let formatted: string;
    switch (formatStyle) {
      case 'short':
        // Date only, using user's date format preference
        formatted = DateUtils.formatDate(date, dateFormat);
        break;
      case 'long':
        // Full date + time: uses user's date preference + full time
        formatted = `${DateUtils.formatDate(date, dateFormat)} ${formatTime(date, 'short')}`;
        break;
      case 'medium':
      default:
        // Date + time: uses user's date preference + short time
        formatted = `${DateUtils.formatDate(date, dateFormat)} ${formatTime(date, 'short')}`;
        break;
    }

    // For title tooltip, use ISO string format
    const isoString = value instanceof Date ? value.toISOString() : value;

    return <span title={isoString}>{formatted}</span>;
  } catch {
    // If parsing fails, show as string (handles any type safely)
    return <span>{String(value)}</span>;
  }
};

export default DateTimeCellRenderer;
