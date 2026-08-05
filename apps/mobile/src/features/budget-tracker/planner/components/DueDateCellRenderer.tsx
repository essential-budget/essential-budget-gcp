import React from 'react';
import { ICellRendererParams } from 'ag-grid-community';
import { DateUtils, TimeUnit } from '@my-eb-app/shared';
import { useDateFormatContext } from '@/core/contexts/DateFormatContext';

const DueDateCellRenderer: React.FC<ICellRendererParams> = (params) => {
  const { dateFormat } = useDateFormatContext();

  // Format a date range for display in the grid using the user's date format preference
  const formatDateRange = (startDate: string, endDate: string): string => {
    // Use DateUtils to properly parse the dates to avoid timezone issues
    const start = DateUtils.toDateAtNoon(startDate);
    const end = DateUtils.toDateAtNoon(endDate);

    // Use smart date range formatting that shortens ranges when dates share month/year
    return DateUtils.formatCompactDateRange(start, end, dateFormat);
  };
  const event = params.data;
  if (!event || !params.value) return null;

  const isTracking = event?.item?.rng === true;

  // Check if the event has been moved by using the adj field
  // adj represents the number of days the event has been adjusted from its original date
  const hasMoved =
    event?.adj !== 0 && event?.adj !== undefined && event?.adj !== null;

  // Format the original due date
  let originalDate: string;
  if (isTracking && event?.periodStart && event?.periodEnd) {
    originalDate = formatDateRange(event.periodStart, event.periodEnd);
  } else if (params.value instanceof Date) {
    // Handle Date objects - normalize to noon UTC
    const normalizedDate = DateUtils.toDateAtNoon(params.value);
    originalDate = DateUtils.formatDate(normalizedDate, dateFormat);
  } else {
    // Handle string values - parse and normalize
    const normalizedDate = DateUtils.toDateAtNoon(String(params.value));
    originalDate = DateUtils.formatDate(normalizedDate, dateFormat);
  }

  // If the event hasn't been moved, just return the date
  if (!hasMoved) {
    return <div style={{ textAlign: 'right' }}>{originalDate}</div>;
  }

  // If moved, show both original (crossed out) and new date
  let newDate: string;
  let payOnDate: Date;

  // Handle different types of payOn values
  if (event.payOn instanceof Date) {
    payOnDate = event.payOn;
  } else {
    // If payOn is not a valid date, show it as unknown
    newDate = 'Unknown';
    return (
      <div style={{ textAlign: 'right' }}>
        <div
          style={{
            textDecoration: 'line-through',
            opacity: 0.6,
            fontSize: '0.9em',
            textAlign: 'left',
          }}
        >
          {originalDate}
        </div>
        <div style={{}}>{newDate}</div>
      </div>
    );
  }

  if (isTracking && event?.periodStart && event?.periodEnd) {
    // Calculate the new period based on the actual moved date (payOn)
    // For tracking flows, the period length stays the same but starts from the new date

    // Parse the original period dates properly
    const originalPeriodStart = DateUtils.toDateAtNoon(event.periodStart);
    const originalPeriodEnd = DateUtils.toDateAtNoon(event.periodEnd);

    // Calculate the period length in days (difference between end and start)
    // The period is inclusive, so Sep 21-27 means 7 days total
    const periodLengthMs =
      originalPeriodEnd.getTime() - originalPeriodStart.getTime();
    const periodLengthDays = Math.round(periodLengthMs / (1000 * 60 * 60 * 24));

    // Normalize the payOn date to noon UTC to match how other dates are handled
    const normalizedPayOnDate = DateUtils.toDateAtNoon(payOnDate);

    // New period starts on the normalized payOn date and extends for the same length
    // Period length already represents the span from start to end (e.g., 6 days from Sep 21 to Sep 27)
    const newPeriodStart = normalizedPayOnDate;
    const newPeriodEnd = DateUtils.addTime(
      normalizedPayOnDate,
      periodLengthDays,
      TimeUnit.Day,
    );

    newDate = formatDateRange(
      DateUtils.toISO(newPeriodStart).split('T')[0],
      DateUtils.toISO(newPeriodEnd).split('T')[0],
    );
  } else {
    newDate = DateUtils.formatDate(payOnDate, dateFormat);
  }

  return (
    <div style={{ textAlign: 'right' }}>
      <div
        style={{
          textDecoration: 'line-through',
          opacity: 0.6,
          fontSize: '0.9em',
          textAlign: 'left',
        }}
      >
        {originalDate}
      </div>
      <div style={{}}>{newDate}</div>
    </div>
  );
};

// React.memo (R-M3): ag-grid re-renders visible cells on every grid
// refresh; memo skips unchanged rows (row identity is stable since the
// normalizers became identity-preserving).
export default React.memo(DueDateCellRenderer);
