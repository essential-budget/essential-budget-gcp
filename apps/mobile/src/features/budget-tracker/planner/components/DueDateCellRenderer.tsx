import React from 'react';
import { ICellRendererParams } from 'ag-grid-community';
import { DateUtils, TimeUnit } from '@/core/utils/DateUtils';

// Format a date range for display in the grid
function formatDateRange(startDate: string, endDate: string): string {
  // Use DateUtils to properly parse the dates to avoid timezone issues
  const start = DateUtils.toDateAtNoonUTC(startDate);
  const end = DateUtils.toDateAtNoonUTC(endDate);

  const startMonth = start.toLocaleDateString('en-US', {
    month: 'short',
    timeZone: 'UTC',
  });
  const endMonth = end.toLocaleDateString('en-US', {
    month: 'short',
    timeZone: 'UTC',
  });
  const startYear = start.getUTCFullYear();
  const endYear = end.getUTCFullYear();
  const startDay = start.getUTCDate();
  const endDay = end.getUTCDate();

  if (startYear === endYear) {
    if (startMonth === endMonth) {
      // Same month and year: "Jan 11-17"
      return `${startMonth} ${startDay}-${endDay}`;
    } else {
      // Different months, same year: "Jan 28 - Feb 3"
      return `${startMonth} ${startDay} - ${endMonth} ${endDay}`;
    }
  } else {
    // Different years: "Dec 28, 2024 - Jan 3, 2025"
    return `${startMonth} ${startDay}, ${startYear} - ${endMonth} ${endDay}, ${endYear}`;
  }
}

const DueDateCellRenderer: React.FC<ICellRendererParams> = (params) => {
  const event = params.data;
  if (!event || !params.value) return null;

  const isTracking = event?.item?.trk === true;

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
    const normalizedDate = DateUtils.toDateAtNoonUTC(params.value);
    originalDate = DateUtils.formatDate(normalizedDate);
  } else {
    // Handle string values - parse and normalize
    const normalizedDate = DateUtils.toDateAtNoonUTC(String(params.value));
    originalDate = DateUtils.formatDate(normalizedDate);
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
          }}
        >
          {originalDate}
        </div>
        <div style={{ fontWeight: 'bold' }}>{newDate}</div>
      </div>
    );
  }

  if (isTracking && event?.periodStart && event?.periodEnd) {
    // Calculate the new period based on the actual moved date (payOn)
    // For tracking items, the period length stays the same but starts from the new date

    // Parse the original period dates properly
    const originalPeriodStart = DateUtils.toDateAtNoonUTC(event.periodStart);
    const originalPeriodEnd = DateUtils.toDateAtNoonUTC(event.periodEnd);

    // Calculate the period length in days (difference between end and start)
    // The period is inclusive, so Sep 21-27 means 7 days total
    const periodLengthMs =
      originalPeriodEnd.getTime() - originalPeriodStart.getTime();
    const periodLengthDays = Math.round(periodLengthMs / (1000 * 60 * 60 * 24));

    // Normalize the payOn date to noon UTC to match how other dates are handled
    const normalizedPayOnDate = DateUtils.toDateAtNoonUTC(payOnDate);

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
    newDate = DateUtils.formatDate(payOnDate);
  }

  return (
    <div style={{ textAlign: 'right' }}>
      <div
        style={{
          textDecoration: 'line-through',
          opacity: 0.6,
          fontSize: '0.9em',
        }}
      >
        {originalDate}
      </div>
      <div style={{ fontWeight: 'bold' }}>{newDate}</div>
    </div>
  );
};

export default DueDateCellRenderer;
