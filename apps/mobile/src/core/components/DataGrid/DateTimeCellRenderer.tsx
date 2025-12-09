// DateTime Cell Renderer Component
import React from 'react';
import { ICellRendererParams } from 'ag-grid-community';
import { format, parseISO, isValid } from 'date-fns';

export interface DateTimeCellRendererProps extends ICellRendererParams {
  /** Date format style: 'short' (date only), 'medium' (date + time), 'long' (full) */
  format?: 'short' | 'medium' | 'long';
}

/**
 * Renders ISO date strings or Date objects as formatted dates
 */
const DateTimeCellRenderer: React.FC<DateTimeCellRendererProps> = (props) => {
  const { value, format: formatStyle = 'medium' } = props;

  // If no value, show empty
  if (!value) {
    return undefined;
  }

  try {
    // Handle both Date objects and ISO strings
    const date = value instanceof Date ? value : parseISO(value);

    if (!isValid(date)) {
      return <span style={{ color: 'var(--ion-color-medium)' }}>Invalid date</span>;
    }

    let formatted: string;
    switch (formatStyle) {
      case 'short':
        // Date only: Dec 7, 2025
        formatted = format(date, 'MMM d, yyyy');
        break;
      case 'long':
        // Full: December 7, 2025 at 3:45 PM
        formatted = format(date, "MMMM d, yyyy 'at' h:mm a");
        break;
      case 'medium':
      default:
        // Date + time: Dec 7, 2025 3:45 PM
        formatted = format(date, 'MMM d, yyyy h:mm a');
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
