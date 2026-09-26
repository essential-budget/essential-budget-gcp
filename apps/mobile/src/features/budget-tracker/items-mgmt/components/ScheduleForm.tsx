import React, {
  useState,
  useEffect,
  useCallback,
  useMemo,
  useRef,
} from 'react';
import { addMonths, addDays } from 'date-fns';
import {
  IonList,
  IonItem,
  IonLabel,
  IonInput,
  IonSelect,
  IonSelectOption,
  IonSegment,
  IonSegmentButton,
  IonText,
  IonNote,
} from '@ionic/react';
import type {
  FlowEventChange,
  ScheduleForFlowUpdate,
} from '@my-eb-app/shared/schemas';
import { NumberUtils } from '@/core/utils/NumberUtils';
import {
  DateUtils,
  analyzeScheduleChange,
  classifyScheduleTimingChange,
  isPositionAffected,
  type ScheduleTiming,
} from '@my-eb-app/shared';
import CurrencyInput from '@/core/components/CurrencyInput';
import { useApp } from '@/core/features/app/contexts/AppContext';
import FormError from '@/core/components/FormError';
import { getOrdinal } from '@/core/utils/IntlUtils';
import DatePicker from '@/core/components/DatePicker';
import './ScheduleForm.scss';
import { useDateFormatPreference } from '@/core/contexts/DateFormatContext';

interface ScheduleFormProps {
  schedule?: ScheduleForFlowUpdate;
  onChange: (schedule: ScheduleForFlowUpdate) => void;
  onValidationChange: (errors: ValidationErrors) => void;
  validateOnMount?: boolean;
  disabled?: boolean;
  /** Whether the parent flow is Due Over a Date Range (the range needs an explicit end on a one-time schedule) */
  isTracking?: boolean;
  /** Original schedule from the item (for detecting timing changes) */
  originalSchedule?: ScheduleForFlowUpdate;
  /**
   * This schedule's active customizations, each with its active (not yet
   * archived) transactions. A timing edit clears the ones on affected
   * positions; the transactions' balance impact is NOT reversed, so the
   * warning names how many are removed.
   */
  scheduleChanges?: FlowEventChange[];
}

interface FormState {
  amount: string;
  frequencyType: 'once' | 'every';
  everyCount?: number;
  periodType?: 'month' | 'week';
  selectedDates?: number[];
  selectedDays?: number[];
  onDate?: string;
  startDate?: string;
  endDate?: string;
  startPos: number;
}

interface TouchedState {
  amount: boolean;
  onDate: boolean;
  startDate: boolean;
  selectedDates: boolean;
  selectedDays: boolean;
  endDate: boolean;
}

interface ValidationErrors {
  amount?: string;
  onDate?: string;
  startDate?: string;
  selectedDates?: string;
  selectedDays?: string;
  endDate?: string;
}

const MONTH_DAYS = [
  ...Array.from({ length: 31 }, (_, i) => ({
    value: i + 1,
    label: getOrdinal(i + 1),
  })),
  { value: 32, label: 'Last' }, // Special value for last day of month
];

// Days mapping for our schema: 1=Sunday, 2=Monday, ..., 7=Saturday
const WEEK_DAYS = [
  { value: 1, label: 'Sun' },
  { value: 2, label: 'Mon' },
  { value: 3, label: 'Tue' },
  { value: 4, label: 'Wed' },
  { value: 5, label: 'Thu' },
  { value: 6, label: 'Fri' },
  { value: 7, label: 'Sat' },
];

const FREQUENCY_OPTIONS = [
  // Most common options only
  { value: 'w1', label: 'Weekly', periodType: 'week', everyCount: 1 },
  { value: 'w2', label: 'Bi-weekly', periodType: 'week', everyCount: 2 },
  { value: 'm1', label: 'Monthly', periodType: 'month', everyCount: 1 },
  { value: 'm3', label: 'Quarterly', periodType: 'month', everyCount: 3 },
  { value: 'm6', label: 'Semi-annually', periodType: 'month', everyCount: 6 },
  { value: 'm12', label: 'Annually', periodType: 'month', everyCount: 12 },
  // Custom option for everything else
  { value: 'custom', label: 'Every ...', periodType: 'custom', everyCount: 0 },
];

const NO_CHANGES: FlowEventChange[] = [];

const ScheduleForm: React.FC<ScheduleFormProps> = ({
  schedule,
  onChange,
  onValidationChange,
  validateOnMount = false,
  disabled = false,
  isTracking = false,
  originalSchedule,
  scheduleChanges = NO_CHANGES,
}) => {
  const { currency } = useApp();
  const dateFormat = useDateFormatPreference();

  // Use refs for callbacks to avoid infinite loops when passed as inline functions
  const onChangeRef = useRef(onChange);
  const onValidationChangeRef = useRef(onValidationChange);

  // Keep refs updated with latest callbacks
  useEffect(() => {
    onChangeRef.current = onChange;
    onValidationChangeRef.current = onValidationChange;
  });

  const [hasBeenValidated, setHasBeenValidated] = useState(false);
  const [isCustomFrequency, setIsCustomFrequency] = useState(() => {
    if (!schedule || !schedule.rep) return false;
    const everyCount = schedule.evy || 1;
    const periodType = schedule.weekly ? 'week' : 'month';
    // Check if this is a standard frequency option
    const isStandard = FREQUENCY_OPTIONS.some(
      (opt) =>
        opt.periodType === periodType &&
        opt.everyCount === everyCount &&
        opt.value !== 'custom',
    );
    return !isStandard;
  });

  const [formState, setFormState] = useState<FormState>(() => {
    const today = DateUtils.toDateAtNoon(new Date()).toISOString();

    if (!schedule) {
      return {
        amount: '0',
        frequencyType: 'every',
        everyCount: 1,
        periodType: 'month',
        selectedDates: [],
        selectedDays: [],
        startDate: undefined,
        onDate: today,
        endDate: undefined,
        startPos: 1,
      };
    }

    return {
      amount: NumberUtils.formatCurrency(schedule.amt, currency),
      frequencyType: schedule.rep ? 'every' : 'once',
      everyCount: schedule.evy || 1,
      periodType: schedule.weekly ? 'week' : 'month',
      selectedDates: schedule.dts || [],
      selectedDays: schedule.dys || [],
      // Extract date directly from Timestamp to preserve the stored date
      // Since our Timestamps are stored at noon UTC, we need to format them carefully
      onDate: schedule.on
        ? DateUtils.toDateAtNoon(schedule.on).toISOString()
        : today,
      startDate: schedule.beg
        ? DateUtils.toDateAtNoon(schedule.beg).toISOString()
        : undefined,
      endDate: schedule.end
        ? DateUtils.toDateAtNoon(schedule.end).toISOString()
        : undefined,
      startPos: schedule.startPos || 1,
    };
  });

  // Track touched state for fields that need validation
  const [touched, setTouched] = useState<TouchedState>({
    amount: false,
    onDate: false,
    startDate: false,
    selectedDates: false,
    selectedDays: false,
    endDate: false,
  });

  // Track currency input validation separately
  const [currencyInputError, setCurrencyInputError] = useState('');

  // Track event count for display
  const [eventCount, setEventCount] = useState(0);

  // The saved schedule and the edited one, normalized the same way, so the
  // shared classifier sees only real timing differences.
  const timingPair = useMemo((): {
    original: ScheduleTiming;
    current: ScheduleTiming;
  } | null => {
    if (!originalSchedule) return null;

    const origRep = originalSchedule.rep ?? false;
    const origWeekly = originalSchedule.weekly ?? false;

    const current: ScheduleTiming = {
      rep: formState.frequencyType === 'every',
      weekly: formState.periodType === 'week',
      evy: formState.everyCount ?? 1,
      dts:
        formState.periodType === 'month' ? (formState.selectedDates ?? []) : [],
      dys:
        formState.periodType === 'week' ? (formState.selectedDays ?? []) : [],
      beg: formState.startDate
        ? DateUtils.toDateAtNoon(formState.startDate)
        : undefined,
      end: formState.endDate
        ? DateUtils.toDateAtNoon(formState.endDate)
        : undefined,
      on:
        formState.frequencyType === 'once' && formState.onDate
          ? DateUtils.toDateAtNoon(formState.onDate)
          : undefined,
      startPos: formState.startPos,
    };

    const original: ScheduleTiming = {
      rep: origRep,
      weekly: origWeekly,
      evy: originalSchedule.evy ?? 1,
      dts: origRep && !origWeekly ? (originalSchedule.dts ?? []) : [],
      dys: origRep && origWeekly ? (originalSchedule.dys ?? []) : [],
      beg: originalSchedule.beg
        ? DateUtils.toDateAtNoon(originalSchedule.beg)
        : undefined,
      end: originalSchedule.end
        ? DateUtils.toDateAtNoon(originalSchedule.end)
        : undefined,
      on:
        !origRep && originalSchedule.on
          ? DateUtils.toDateAtNoon(originalSchedule.on)
          : undefined,
      startPos: originalSchedule.startPos || 1,
    };
    return { original, current };
  }, [
    originalSchedule,
    formState.frequencyType,
    formState.periodType,
    formState.everyCount,
    formState.selectedDates,
    formState.selectedDays,
    formState.startDate,
    formState.endDate,
    formState.onDate,
    formState.startPos,
  ]);

  // unchanged / truncate / reset: decides which res/del the form sends.
  const timingChange = useMemo(
    () =>
      timingPair
        ? classifyScheduleTimingChange(timingPair.original, timingPair.current)
        : ({ kind: 'unchanged' } as const),
    [timingPair],
  );

  // What the edit clears, for the warning (same classification as above).
  const impact = useMemo(
    () =>
      timingPair
        ? analyzeScheduleChange(timingPair.original, timingPair.current, {
            changes: scheduleChanges,
            res: originalSchedule?.res,
            del: originalSchedule?.del,
          })
        : null,
    [timingPair, scheduleChanges, originalSchedule],
  );

  // Check if start date matches selected dates/days
  const checkStartDateMatch = useCallback((state: FormState): boolean => {
    if (!state.startDate) return true;

    // Ensure we're working with a normalized date
    const startDate = DateUtils.toDateAtNoon(state.startDate);
    if (state.periodType === 'month') {
      const dayOfMonth = startDate.getDate();

      // A selected date matches when it lands on the start date in the start
      // month, using the same clamp the occurrence engine uses: 32 is the
      // last day, and the 31st falls on the 30th in a 30-day month.
      return (
        state.selectedDates?.some(
          (date) =>
            DateUtils.setDayOfMonth(startDate, date).getDate() === dayOfMonth,
        ) || false
      );
    } else if (state.periodType === 'week') {
      // Convert JS day (0=Sun, 1=Mon, ..., 6=Sat) to our schema (1=Sun, 2=Mon, ..., 7=Sat)
      const dayOfWeek = startDate.getDay() + 1; // JS: 0-6, Schema: 1-7
      return state.selectedDays?.includes(dayOfWeek) || false;
    }
    return true;
  }, []);

  // Check if end date would result in at least one event
  const checkEndDateHasEvents = useCallback((state: FormState): boolean => {
    if (!state.startDate || !state.endDate) return true;

    // Normalize dates to noon UTC to avoid timezone issues
    const start = DateUtils.toDateAtNoon(state.startDate);
    const end = DateUtils.toDateAtNoon(state.endDate);

    if (state.periodType === 'month') {
      // For monthly schedules, calculate if there's at least one occurrence
      const monthsDiff =
        (end.getFullYear() - start.getFullYear()) * 12 +
        (end.getMonth() - start.getMonth());

      // Need at least everyCount months to have a second occurrence
      // But we already have the first occurrence at start date
      // So we just need to check if end date is after start date
      if (monthsDiff < 0) return false;

      // If the end date is in the same month as start, check the day
      if (monthsDiff === 0) {
        return end.getDate() >= start.getDate();
      }

      return true;
    } else if (state.periodType === 'week') {
      // For weekly schedules, calculate days between dates
      const daysDiff = Math.floor(
        (end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24),
      );

      // At minimum, end date should be on or after start date
      return daysDiff >= 0;
    }

    return true;
  }, []);

  // Calculate the number of events that would result from the schedule
  const calculateEventCount = useCallback((state: FormState): number => {
    if (!state.startDate || !state.endDate) return 0;

    // Normalize dates to noon UTC for consistent calculations
    const start = DateUtils.toDateAtNoon(state.startDate);
    const end = DateUtils.toDateAtNoon(state.endDate);
    const everyCount = state.everyCount || 1;

    if (state.periodType === 'month') {
      // For monthly schedules
      const selectedDates = state.selectedDates || [];
      if (selectedDates.length === 0) return 0;

      let count = 0;
      const currentDate = DateUtils.toDateAtNoon(start);

      while (currentDate <= end) {
        const year = currentDate.getFullYear();
        const month = currentDate.getMonth();

        // Check each selected date in this month
        for (const dayOfMonth of selectedDates) {
          // Create base date for this month at noon UTC
          const monthBaseDate = DateUtils.toDateAtNoon(
            `${year}-${String(month + 1).padStart(2, '0')}-01`,
          );
          const eventDate = DateUtils.setDayOfMonth(monthBaseDate, dayOfMonth);

          // Check if this date is valid and within range
          if (
            eventDate.getMonth() === month &&
            eventDate >= start &&
            eventDate <= end
          ) {
            count++;
          }
        }

        // Move to next occurrence period
        currentDate.setMonth(currentDate.getMonth() + everyCount);
      }

      return count;
    } else if (state.periodType === 'week') {
      // For weekly schedules
      const selectedDays = state.selectedDays || [];
      if (selectedDays.length === 0) return 0;

      let count = 0;
      const currentDate = DateUtils.toDateAtNoon(start);
      let weekCounter = 0;

      while (currentDate <= end) {
        // Convert JS day (0=Sun, 1=Mon, ..., 6=Sat) to our schema (1=Sun, 2=Mon, ..., 7=Sat)
        const dayOfWeek = currentDate.getDay() + 1; // JS: 0-6, Schema: 1-7

        // Check if we're in an active week (based on everyCount)
        if (weekCounter % everyCount === 0) {
          // Check if this day is selected
          if (selectedDays.includes(dayOfWeek)) {
            count++;
          }
        }

        // Move to next day
        currentDate.setDate(currentDate.getDate() + 1);

        // Check if we've moved to a new week (Sunday)
        if (currentDate.getDay() === 0) {
          weekCounter++;
        }
      }

      return count;
    }

    return 0;
  }, []);

  // Calculate next upcoming date that matches selected dates/days
  const getNextMatchingDate = useCallback(
    (selectedDatesOrDays: number[], periodType: 'month' | 'week'): string => {
      if (!selectedDatesOrDays || selectedDatesOrDays.length === 0) {
        return DateUtils.toDateAtNoon(new Date()).toISOString();
      }

      // Get today at noon UTC to avoid timezone issues
      const today = DateUtils.toDateAtNoon(new Date());
      const sortedSelection = [...selectedDatesOrDays].sort((a, b) => a - b);

      if (periodType === 'month') {
        // For monthly, find next date that matches
        const currentDay = today.getDate();
        const currentMonth = today.getMonth();
        const currentYear = today.getFullYear();

        // Check this month first
        for (const day of sortedSelection) {
          if (DateUtils.isLastDayIndicator(day)) {
            // Special case: "Last" day of month
            const lastDayThisMonth = DateUtils.getLastDayOfMonthNumber(today);
            if (currentDay <= lastDayThisMonth) {
              return DateUtils.getLastDayOfMonth(today).toISOString();
            }
          } else if (day >= currentDay) {
            // Create date at noon UTC to avoid timezone issues
            const nextDate = DateUtils.toDateAtNoon(
              `${currentYear}-${String(currentMonth + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
            );
            // Validate the date exists in this month
            if (nextDate.getMonth() === currentMonth) {
              return nextDate.toISOString();
            }
          }
        }

        // Check next month - use noon UTC
        const nextMonth = DateUtils.toDateAtNoon(
          `${currentMonth === 11 ? currentYear + 1 : currentYear}-${String(((currentMonth + 1) % 12) + 1).padStart(2, '0')}-01`,
        );
        for (const day of sortedSelection) {
          if (DateUtils.isLastDayIndicator(day)) {
            // Special case: "Last" day of month
            return DateUtils.getLastDayOfMonth(nextMonth).toISOString();
          } else {
            const nextDate = DateUtils.toDateAtNoon(
              `${nextMonth.getFullYear()}-${String(nextMonth.getMonth() + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
            );
            // Validate the date exists in next month
            if (nextDate.getMonth() === nextMonth.getMonth()) {
              return nextDate.toISOString();
            }
          }
        }

        // Fallback to first valid date in following month
        const firstDay = sortedSelection[0];
        if (DateUtils.isLastDayIndicator(firstDay)) {
          const followingMonth = addMonths(nextMonth, 1);
          return DateUtils.getLastDayOfMonth(followingMonth).toISOString();
        }
        const followingMonth = addMonths(nextMonth, 1);
        return DateUtils.toDateAtNoon(
          `${followingMonth.getFullYear()}-${String(followingMonth.getMonth() + 1).padStart(2, '0')}-${String(firstDay).padStart(2, '0')}`,
        ).toISOString();
      } else {
        // For weekly, find next day that matches
        // Convert JS day (0=Sun, 1=Mon, ..., 6=Sat) to our schema (1=Sun, 2=Mon, ..., 7=Sat)
        const currentDayOfWeek = today.getDay() + 1; // JS: 0-6, Schema: 1-7

        // Check this week first
        for (const day of sortedSelection) {
          if (day > currentDayOfWeek) {
            const daysToAdd = day - currentDayOfWeek;
            const nextDate = addDays(today, daysToAdd);
            return DateUtils.toDateAtNoon(nextDate).toISOString();
          } else if (day === currentDayOfWeek) {
            // Today matches, return today
            return today.toISOString();
          }
        }

        // All selected days are earlier in the week, so check next week
        // We need to go to next Sunday (day 1) and then add days to get to the first selected day
        const daysUntilSunday = 8 - currentDayOfWeek; // Days until next Sunday (day 1)
        const firstSelectedDay = sortedSelection[0];
        const daysToAdd = daysUntilSunday + (firstSelectedDay - 1);
        const nextDate = addDays(today, daysToAdd);
        return DateUtils.toDateAtNoon(nextDate).toISOString();
      }
    },
    [],
  );

  // Validate form and return errors
  const validateForm = useCallback(
    (state: FormState): ValidationErrors => {
      const errors: ValidationErrors = {};

      // Amount validation is handled by CurrencyInput component
      if (currencyInputError) {
        errors.amount = currencyInputError;
      }

      if (state.frequencyType === 'once') {
        // For one-time, onDate is required
        if (!state.onDate) {
          errors.onDate = 'Date is required';
        }
        // A one-time schedule has no next occurrence to derive the range's end from
        if (isTracking) {
          if (!state.endDate) {
            errors.endDate =
              'End date is required when the expense is due over a date range';
          } else if (state.onDate) {
            const onDate = DateUtils.toDateAtNoon(state.onDate);
            const endDate = DateUtils.toDateAtNoon(state.endDate);
            if (endDate < onDate) {
              errors.endDate = 'End date must be on or after the start date';
            }
          }
        }
      } else {
        // For recurring
        // Only validate start date if dates/days are selected
        const hasDatesOrDays =
          (state.periodType === 'month' &&
            state.selectedDates &&
            state.selectedDates.length > 0) ||
          (state.periodType === 'week' &&
            state.selectedDays &&
            state.selectedDays.length > 0);

        if (hasDatesOrDays && !state.startDate) {
          errors.startDate = 'Start date is required';
        } else if (state.startDate && !checkStartDateMatch(state)) {
          // Create a more specific error message based on the context
          if (state.periodType === 'month') {
            const selectedDatesStr =
              state.selectedDates
                ?.map((d) => (d === 32 ? 'Last' : getOrdinal(d)))
                .join(', ') || 'none';
            errors.startDate = `Start date must match a selected date: ${selectedDatesStr}`;
          } else if (state.periodType === 'week') {
            // Map day numbers to names: 1=Sun, 2=Mon, ..., 7=Sat
            const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
            const selectedDaysStr =
              state.selectedDays?.map((d) => dayNames[d - 1]).join(', ') ||
              'none';
            errors.startDate = `Start date must match a selected day: ${selectedDaysStr}`;
          }
        }

        if (state.periodType === 'month') {
          if (!state.selectedDates || state.selectedDates.length === 0) {
            errors.selectedDates = 'Please select a date';
          }
        } else if (state.periodType === 'week') {
          if (!state.selectedDays || state.selectedDays.length === 0) {
            errors.selectedDays = 'Please select a day';
          }
        }

        // Validate end date
        if (state.endDate) {
          if (state.startDate) {
            // Normalize dates to noon UTC for comparison
            const start = DateUtils.toDateAtNoon(state.startDate);
            const end = DateUtils.toDateAtNoon(state.endDate);

            // End date must be after start date
            if (end <= start) {
              errors.endDate = 'End date must be after start date';
            } else if (!checkEndDateHasEvents(state)) {
              errors.endDate = 'End date would not result in any events';
            }
          }
        }
      }

      return errors;
    },
    [
      currencyInputError,
      checkStartDateMatch,
      checkEndDateHasEvents,
      isTracking,
    ],
  );

  // Update parent with current schedule data
  useEffect(() => {
    let amt: number;
    try {
      amt = NumberUtils.currencyToMinorUnits(formState.amount, currency);
    } catch {
      // If currency conversion fails, use 0 as fallback
      amt = 0;
    }

    // Start with the original schedule to preserve fields not managed by the form
    // (id, res, del). For new schedules, originalSchedule is undefined and we
    // start fresh - new schedules don't have fields to preserve yet.
    const baseSchedule = originalSchedule || {};
    const newSchedule: ScheduleForFlowUpdate = {
      ...baseSchedule,
      // Form-managed fields override the base
      startPos: formState.startPos,
      amt,
      rep: formState.frequencyType === 'every',
    };

    // Handle res/del arrays based on the timing change: a reset clears them,
    // a truncate keeps the positions on or before the new end date, and an
    // unchanged edit keeps the originals from the spread of baseSchedule.
    if (
      timingChange.kind !== 'unchanged' &&
      originalSchedule &&
      ((originalSchedule.res?.length || 0) > 0 ||
        (originalSchedule.del?.length || 0) > 0)
    ) {
      const kept = (positions?: number[]) =>
        (positions ?? []).filter((p) => !isPositionAffected(timingChange, p));
      newSchedule.res = kept(originalSchedule.res);
      newSchedule.del = kept(originalSchedule.del);
    }

    if (formState.frequencyType === 'once') {
      // Clear recurring-specific fields
      delete newSchedule.weekly;
      delete newSchedule.evy;
      delete newSchedule.beg;
      delete newSchedule.dts;
      delete newSchedule.dys;

      if (formState.onDate) {
        // Store as noon UTC to avoid timezone issues
        newSchedule.on = DateUtils.toDateAtNoon(formState.onDate);
      }
      // One-time range schedules carry an explicit end date for the range
      if (isTracking && formState.endDate) {
        newSchedule.hasEnd = true;
        newSchedule.end = DateUtils.toDateAtNoon(formState.endDate);
      } else {
        delete newSchedule.hasEnd;
        delete newSchedule.end;
      }
    } else {
      // Clear one-time specific fields
      delete newSchedule.on;

      newSchedule.weekly = formState.periodType === 'week';
      newSchedule.evy = formState.everyCount;

      if (formState.startDate) {
        // Store as noon UTC to avoid timezone issues
        newSchedule.beg = DateUtils.toDateAtNoon(formState.startDate);
      } else {
        delete newSchedule.beg;
      }

      if (formState.endDate) {
        newSchedule.hasEnd = true;
        // Store as noon UTC to avoid timezone issues
        newSchedule.end = DateUtils.toDateAtNoon(formState.endDate);
      } else {
        newSchedule.hasEnd = false;
        delete newSchedule.end;
      }

      if (formState.periodType === 'month') {
        newSchedule.dts = formState.selectedDates;
        delete newSchedule.dys;
      } else if (formState.periodType === 'week') {
        newSchedule.dys = formState.selectedDays;
        delete newSchedule.dts;
      }
    }

    onChangeRef.current(newSchedule);
  }, [formState, currency, isTracking, timingChange, originalSchedule]);

  // Update validation errors
  useEffect(() => {
    const errors = validateForm(formState);
    onValidationChangeRef.current(errors);
  }, [formState, validateForm]);

  // Update event count
  useEffect(() => {
    if (
      formState.frequencyType === 'every' &&
      formState.startDate &&
      formState.endDate
    ) {
      const count = calculateEventCount(formState);
      setEventCount(count);
    } else {
      setEventCount(0);
    }
  }, [formState, calculateEventCount]);

  // Handle validateOnMount
  useEffect(() => {
    if (validateOnMount) {
      setHasBeenValidated(true);
      setTouched({
        amount: true,
        onDate: true,
        startDate: true,
        selectedDates: true,
        selectedDays: true,
        endDate: true,
      });
    }
  }, [validateOnMount]);

  // Get current validation errors
  const errors = validateForm(formState);

  // Handle period type change
  const handlePeriodTypeChange = (value: string) => {
    if (value === 'month' || value === 'week') {
      setFormState((prev) => {
        const newState = {
          ...prev,
          periodType: value as 'month' | 'week',
          // Clear selections when switching period type
          selectedDates: [],
          selectedDays: [],
        };

        return newState;
      });
    }
  };

  // Handle start date change
  const handleStartDateChange = (dateString: string | undefined) => {
    setFormState((prev) => ({
      ...prev,
      startDate: dateString,
      // Clear end date if start date is cleared
      endDate: dateString ? prev.endDate : undefined,
    }));
  };

  // Handle end date change
  const handleEndDateChange = (dateString: string | undefined) => {
    setFormState((prev) => ({
      ...prev,
      endDate: dateString,
    }));
  };

  return (
    <IonList className="eb-form">
      {/* Frequency Type */}
      <IonSegment
        value={formState.frequencyType}
        color="primary"
        onIonChange={(e) => {
          if (!disabled) {
            setFormState((prev) => ({
              ...prev,
              frequencyType: e.detail.value as 'once' | 'every',
            }));
          }
        }}
        aria-label="Frequency"
        disabled={disabled}
      >
        <IonSegmentButton value="once">
          <IonLabel>One-Time</IonLabel>
        </IonSegmentButton>
        <IonSegmentButton value="every">
          <IonLabel>Recurring</IonLabel>
        </IonSegmentButton>
      </IonSegment>

      {/* How long one event's date range runs */}
      {isTracking && !disabled && (
        <IonNote
          color="medium"
          style={{
            display: 'block',
            padding: '8px 16px 8px 0',
            fontSize: 'calc(0.8125rem * var(--user-font-scale-factor, 1))',
          }}
        >
          {/* One message for every recurring shape: with several dates or
              weekdays selected the events split the interval between them, so
              a fixed day count would be wrong. */}
          {formState.frequencyType === 'once'
            ? 'One event covers the start date through the end date.'
            : 'Each event covers the days up to the next occurrence.'}
        </IonNote>
      )}

      {/* History or timing change warning - only for recurring schedules with history or event changes */}
      {formState.frequencyType === 'every' &&
        originalSchedule &&
        impact &&
        ((originalSchedule.res?.length || 0) > 0 ||
          (originalSchedule.del?.length || 0) > 0 ||
          scheduleChanges.length > 0) &&
        (() => {
          const plural = (n: number, s = 's') => (n === 1 ? '' : s);

          if (impact.requiresClearing && !disabled) {
            // Build the summary as a single string. The active-tx tail
            // stays a separate <span> so it can be queried by testid
            // and styled with <strong>.
            const truncate =
              impact.timing.kind === 'truncate' ? impact.timing : null;
            const changeCount = impact.affectedChanges.length;
            const resCount = impact.affectedRes.length;
            const delCount = impact.affectedDel.length;
            const counts: string[] = [];
            if (changeCount > 0) {
              counts.push(
                `${changeCount} ${truncate ? '' : 'event '}customization${plural(changeCount)}`,
              );
            }
            if (resCount + delCount > 0) {
              counts.push(
                `${resCount} resolved and ${delCount} deleted event${plural(resCount + delCount)}`,
              );
            }
            const summary = truncate
              ? `End date excludes later events. ${counts.join(', ')} after ${DateUtils.formatDate(truncate.cutoff, dateFormat)} will be cleared (history is preserved).`
              : `Schedule timing changed. ${counts.join(', ')} will be cleared (history is preserved).`;
            const txCount = impact.transactionCount;

            return (
              <IonNote
                data-testid="schedule-timing-change-warning"
                style={{
                  display: 'block',
                  fontSize:
                    'calc(0.8125rem * var(--user-font-scale-factor, 1))',
                  padding: '8px 12px',
                  margin: '8px 0',
                  border: '1px solid var(--ion-color-warning)',
                  borderRadius: '8px',
                  color: 'var(--ion-text-color)',
                }}
              >
                {summary}
                {txCount > 0 && (
                  <span data-testid="schedule-timing-change-tx-warning">
                    {' '}
                    <strong>
                      {txCount} active transaction
                      {plural(txCount)} will be removed,
                    </strong>{' '}
                    but the balance change they already made to your account
                    will stay in place. Update your account balance manually
                    after saving if it matters for those transactions.
                  </span>
                )}
              </IonNote>
            );
          }

          // Nothing cleared: just show the counts inline.
          const resCount = originalSchedule.res?.length || 0;
          const delCount = originalSchedule.del?.length || 0;
          const counts: string[] = [];
          if (scheduleChanges.length > 0) {
            counts.push(
              `${scheduleChanges.length} customization${plural(scheduleChanges.length)}`,
            );
          }
          if (resCount + delCount > 0) {
            counts.push(`${resCount} resolved, ${delCount} deleted`);
          }

          return (
            <IonNote
              color="medium"
              style={{
                display: 'block',
                fontSize: 'calc(0.8125rem * var(--user-font-scale-factor, 1))',
                padding: '8px 0',
              }}
            >
              {counts.join(', ')}
            </IonNote>
          );
        })()}

      {/* Starting payment number - only for recurring schedules */}
      {formState.frequencyType === 'every' && (
        <IonItem button={false} detail={false}>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              width: '100%',
            }}
          >
            <IonLabel
              style={{
                minWidth: 'calc(120px * var(--user-font-scale-factor, 1))',
                flex: '0 0 auto',
              }}
            >
              First payment #
            </IonLabel>
            {disabled ? (
              <span style={{ fontSize: '1rem' }}>{formState.startPos}</span>
            ) : (
              <IonInput
                type="number"
                inputMode="numeric"
                min={1}
                value={formState.startPos}
                onIonInput={(e) => {
                  const val = parseInt(e.detail.value || '1', 10);
                  setFormState((prev) => ({
                    ...prev,
                    startPos: val > 0 ? val : 1,
                  }));
                }}
                style={{ maxWidth: '50px', flex: '0 0 auto' }}
              />
            )}
          </div>
        </IonItem>
      )}

      {/* One-time date picker */}
      {formState.frequencyType === 'once' && (
        <>
          {/* Amount Field - Using CurrencyInput */}
          <IonItem button={false} detail={false}>
            <div
              style={{
                display: 'flex',
                alignItems: 'flex-start',
                gap: '8px',
                width: '100%',
              }}
            >
              <IonLabel
                style={{
                  minWidth: 'calc(120px * var(--user-font-scale-factor, 1))',
                  marginTop: '8px',
                }}
              >
                Amount
                {!disabled && (
                  <>
                    {' '}
                    <IonText color="danger">*</IonText>
                  </>
                )}
              </IonLabel>
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '4px',
                  flex: 1,
                }}
              >
                {disabled ? (
                  <div style={{ padding: '10px 0', fontSize: '1rem' }}>
                    {formState.amount}
                  </div>
                ) : (
                  <>
                    <CurrencyInput
                      value={formState.amount}
                      onIonChange={(e) => {
                        setFormState((prev) => ({
                          ...prev,
                          amount: e.detail.value,
                        }));
                      }}
                      onIonBlur={() => {
                        setTouched((prev) => ({ ...prev, amount: true }));
                      }}
                      onValidityChange={(error) => {
                        setCurrencyInputError(error);
                      }}
                      currency={currency}
                      touched={false}
                    />
                    <FormError
                      message={errors.amount || ''}
                      show={touched.amount && !!errors.amount}
                    />
                  </>
                )}
              </div>
            </div>
          </IonItem>

          <IonItem button={false} detail={false}>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                width: '100%',
              }}
            >
              <IonLabel
                style={{
                  minWidth: 'calc(120px * var(--user-font-scale-factor, 1))',
                }}
              >
                On Date
                {!disabled && (
                  <>
                    {' '}
                    <IonText color="danger">*</IonText>
                  </>
                )}
              </IonLabel>
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '4px',
                }}
              >
                {disabled ? (
                  <div style={{ padding: '10px 0', fontSize: '1rem' }}>
                    {formState.onDate &&
                      DateUtils.formatDate(
                        new Date(formState.onDate),
                        dateFormat,
                      )}
                  </div>
                ) : (
                  <>
                    <DatePicker
                      value={formState.onDate}
                      onChange={(value) => {
                        setFormState((prev) => ({ ...prev, onDate: value }));
                      }}
                      onFocus={() =>
                        setTouched((prev) => ({ ...prev, onDate: true }))
                      }
                      placeholder="Select date"
                      clearable={false}
                    />
                    <FormError
                      message={errors.onDate || ''}
                      show={touched.onDate && !!errors.onDate}
                    />
                  </>
                )}
              </div>
            </div>
          </IonItem>

          {/* End date for one-time range schedules - defines the date range */}
          {isTracking && formState.onDate && (
            <IonItem button={false} detail={false}>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                  width: '100%',
                }}
              >
                <IonLabel
                  style={{
                    minWidth: 'calc(120px * var(--user-font-scale-factor, 1))',
                  }}
                >
                  End Date
                  {!disabled && (
                    <>
                      {' '}
                      <IonText color="danger">*</IonText>
                    </>
                  )}
                </IonLabel>
                <div
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '4px',
                    marginTop: '8px',
                    marginBottom: '8px',
                  }}
                >
                  {disabled ? (
                    <div style={{ padding: '10px 0', fontSize: '1rem' }}>
                      {formState.endDate
                        ? DateUtils.formatDate(
                            new Date(formState.endDate),
                            dateFormat,
                          )
                        : 'Not set'}
                    </div>
                  ) : (
                    <>
                      <DatePicker
                        value={formState.endDate}
                        onChange={(value) => {
                          setFormState((prev) => ({ ...prev, endDate: value }));
                        }}
                        onFocus={() =>
                          setTouched((prev) => ({ ...prev, endDate: true }))
                        }
                        placeholder="End date"
                        clearable={false}
                      />
                      <FormError
                        message={errors.endDate || ''}
                        show={touched.endDate && !!errors.endDate}
                      />
                    </>
                  )}
                </div>
              </div>
            </IonItem>
          )}
        </>
      )}

      {/* Recurring schedule fields */}
      {formState.frequencyType === 'every' && (
        <>
          {/* Amount Field - Using CurrencyInput */}
          <IonItem button={false} detail={false}>
            <div
              style={{
                display: 'flex',
                alignItems: 'flex-start',
                gap: '8px',
                width: '100%',
              }}
            >
              <IonLabel
                style={{
                  minWidth: 'calc(120px * var(--user-font-scale-factor, 1))',
                  marginTop: '8px',
                }}
              >
                Amount
                {!disabled && (
                  <>
                    {' '}
                    <IonText color="danger">*</IonText>
                  </>
                )}
              </IonLabel>
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '4px',
                  flex: 1,
                }}
              >
                {disabled ? (
                  <div style={{ padding: '10px 0', fontSize: '1rem' }}>
                    {formState.amount}
                  </div>
                ) : (
                  <>
                    <CurrencyInput
                      value={formState.amount}
                      onIonChange={(e) => {
                        setFormState((prev) => ({
                          ...prev,
                          amount: e.detail.value,
                        }));
                      }}
                      onIonBlur={() => {
                        setTouched((prev) => ({ ...prev, amount: true }));
                      }}
                      onValidityChange={(error) => {
                        setCurrencyInputError(error);
                      }}
                      currency={currency}
                      touched={false}
                    />
                    <FormError
                      message={errors.amount || ''}
                      show={touched.amount && !!errors.amount}
                    />
                  </>
                )}
              </div>
            </div>
          </IonItem>
          {/* Remove the radio selector since frequency dropdown handles this now */}

          {/* Frequency selector */}
          <IonItem button={false} detail={false}>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                width: '100%',
              }}
            >
              <IonLabel
                style={{
                  minWidth: 'calc(120px * var(--user-font-scale-factor, 1))',
                }}
              >
                Frequency
                {!disabled && (
                  <>
                    {' '}
                    <IonText color="danger">*</IonText>
                  </>
                )}
              </IonLabel>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'flex-start',
                  gap: '8px',
                  flex: 1,
                }}
              >
                {disabled ? (
                  <div style={{ padding: '10px 0', fontSize: '1rem' }}>
                    {isCustomFrequency
                      ? `Every ${formState.everyCount} ${formState.periodType === 'week' ? (formState.everyCount === 1 ? 'week' : 'weeks') : formState.everyCount === 1 ? 'month' : 'months'}`
                      : FREQUENCY_OPTIONS.find(
                          (opt) =>
                            opt.periodType === formState.periodType &&
                            opt.everyCount === formState.everyCount,
                        )?.label || 'Custom'}
                  </div>
                ) : (
                  <>
                    <IonSelect
                      interface="alert"
                      interfaceOptions={{ header: 'Frequency' }}
                      value={
                        isCustomFrequency
                          ? 'custom'
                          : FREQUENCY_OPTIONS.find(
                              (opt) =>
                                opt.periodType === formState.periodType &&
                                opt.everyCount === formState.everyCount,
                            )?.value || 'custom'
                      }
                      onIonChange={(e) => {
                        const selectedOption = FREQUENCY_OPTIONS.find(
                          (opt) => opt.value === e.detail.value,
                        );
                        if (selectedOption) {
                          if (selectedOption.value === 'custom') {
                            setIsCustomFrequency(true);
                          } else {
                            setIsCustomFrequency(false);
                            handlePeriodTypeChange(selectedOption.periodType);
                            setFormState((prev) => ({
                              ...prev,
                              everyCount: selectedOption.everyCount,
                            }));
                          }
                        }
                      }}
                      style={{ maxWidth: isCustomFrequency && '80px' }}
                    >
                      {FREQUENCY_OPTIONS.map((option) => (
                        <IonSelectOption
                          key={option.value}
                          value={option.value}
                        >
                          {option.label}
                        </IonSelectOption>
                      ))}
                    </IonSelect>
                    {/* Custom frequency input - shown inline when "Every" is selected */}
                    {isCustomFrequency && (
                      <>
                        <IonInput
                          type="number"
                          min={1}
                          max={99}
                          value={formState.everyCount}
                          onIonInput={(e) => {
                            setFormState((prev) => ({
                              ...prev,
                              everyCount: parseInt(e.detail.value!) || 1,
                            }));
                          }}
                          style={{ width: '40px' }}
                        />
                        <IonSelect
                          interface="alert"
                          interfaceOptions={{ header: 'Period Type' }}
                          value={formState.periodType}
                          onIonChange={(e) => {
                            handlePeriodTypeChange(e.detail.value);
                          }}
                          key={`period-${formState.everyCount}`} // Force re-render when count changes
                          style={{ minWidth: '100px' }}
                        >
                          <IonSelectOption value="week">
                            {formState.everyCount === 1 ? 'week' : 'weeks'}
                          </IonSelectOption>
                          <IonSelectOption value="month">
                            {formState.everyCount === 1 ? 'month' : 'months'}
                          </IonSelectOption>
                        </IonSelect>
                      </>
                    )}
                  </>
                )}
              </div>
            </div>
          </IonItem>

          {/* Monthly dates selection */}
          {formState.periodType === 'month' && (
            <IonItem button={false} detail={false}>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: '8px',
                  width: '100%',
                }}
              >
                <IonLabel
                  style={{
                    minWidth: 'calc(120px * var(--user-font-scale-factor, 1))',
                    marginTop: '11px',
                  }}
                >
                  On the dates
                  {!disabled && (
                    <>
                      {' '}
                      <IonText color="danger">*</IonText>
                    </>
                  )}
                </IonLabel>
                <div style={{ flex: 1 }}>
                  {disabled ? (
                    <div style={{ padding: '10px 0', fontSize: '1rem' }}>
                      {formState.selectedDates &&
                      formState.selectedDates.length > 0
                        ? formState.selectedDates
                            .map(
                              (d) =>
                                MONTH_DAYS.find((md) => md.value === d)
                                  ?.label || d,
                            )
                            .join(', ')
                        : 'None'}
                    </div>
                  ) : (
                    <>
                      <IonSelect
                        interface="alert"
                        interfaceOptions={{ header: 'Day of Month' }}
                        aria-label="Date of the month selection"
                        placeholder="Select the dates"
                        multiple
                        value={formState.selectedDates}
                        onIonChange={(event) => {
                          const selectedDates = event.detail.value ?? [];
                          setFormState((prev) => {
                            const newState = {
                              ...prev,
                              selectedDates,
                            };
                            // Set start date to next matching date if dates are selected
                            if (selectedDates.length > 0) {
                              newState.startDate = getNextMatchingDate(
                                selectedDates,
                                'month',
                              );
                            } else {
                              // Clear start date and end date if no dates selected
                              newState.startDate = undefined;
                              newState.endDate = undefined;
                            }
                            return newState;
                          });
                          setTouched((prev) => ({
                            ...prev,
                            selectedDates: true,
                          }));
                        }}
                      >
                        {MONTH_DAYS.map((date) => (
                          <IonSelectOption key={date.value} value={date.value}>
                            {date.label}
                          </IonSelectOption>
                        ))}
                      </IonSelect>
                      <FormError
                        message={errors.selectedDates || ''}
                        show={
                          (touched.selectedDates || hasBeenValidated) &&
                          !!errors.selectedDates
                        }
                      />
                    </>
                  )}
                </div>
              </div>
            </IonItem>
          )}

          {/* Weekly days selection */}
          {formState.periodType === 'week' && (
            <IonItem button={false} detail={false}>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: '8px',
                  width: '100%',
                }}
              >
                <IonLabel
                  style={{
                    minWidth: 'calc(120px * var(--user-font-scale-factor, 1))',
                    marginTop: '11px',
                  }}
                >
                  On weekdays
                  {!disabled && (
                    <>
                      {' '}
                      <IonText color="danger">*</IonText>
                    </>
                  )}
                </IonLabel>
                <div style={{ flex: 1 }}>
                  {disabled ? (
                    <div style={{ padding: '10px 0', fontSize: '1rem' }}>
                      {formState.selectedDays &&
                      formState.selectedDays.length > 0
                        ? formState.selectedDays
                            .map(
                              (d) =>
                                WEEK_DAYS.find((wd) => wd.value === d)?.label ||
                                d,
                            )
                            .join(', ')
                        : 'None'}
                    </div>
                  ) : (
                    <>
                      <IonSelect
                        interface="alert"
                        interfaceOptions={{ header: 'Day of Week' }}
                        aria-label="Day of the week selection"
                        placeholder="Select the days"
                        multiple
                        value={formState.selectedDays}
                        onIonChange={(event) => {
                          const selectedDays = event.detail.value ?? [];
                          setFormState((prev) => {
                            const newState = {
                              ...prev,
                              selectedDays,
                            };
                            // Set start date to next matching date if days are selected
                            if (selectedDays.length > 0) {
                              newState.startDate = getNextMatchingDate(
                                selectedDays,
                                'week',
                              );
                            } else {
                              // Clear start date and end date if no days selected
                              newState.startDate = undefined;
                              newState.endDate = undefined;
                            }
                            return newState;
                          });
                          setTouched((prev) => ({
                            ...prev,
                            selectedDays: true,
                          }));
                        }}
                      >
                        {WEEK_DAYS.map((day) => (
                          <IonSelectOption key={day.value} value={day.value}>
                            {day.label}
                          </IonSelectOption>
                        ))}
                      </IonSelect>
                      <FormError
                        message={errors.selectedDays || ''}
                        show={
                          (touched.selectedDays || hasBeenValidated) &&
                          !!errors.selectedDays
                        }
                      />
                    </>
                  )}
                </div>
              </div>
            </IonItem>
          )}
          {/* Start date - only show if dates/days are selected */}
          {((formState.periodType === 'month' &&
            formState.selectedDates &&
            formState.selectedDates.length > 0) ||
            (formState.periodType === 'week' &&
              formState.selectedDays &&
              formState.selectedDays.length > 0)) && (
            <IonItem lines="inset" button={false} detail={false}>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                  width: '100%',
                }}
              >
                <IonLabel
                  style={{
                    minWidth: 'calc(120px * var(--user-font-scale-factor, 1))',
                  }}
                >
                  Start date
                  {!disabled && (
                    <>
                      {' '}
                      <IonText color="danger">*</IonText>
                    </>
                  )}
                </IonLabel>
                <div
                  style={{
                    display: 'flex',
                    gap: '10px',
                    flexDirection: 'column',
                    justifyContent: 'left',
                    alignItems: 'flex-start',
                  }}
                >
                  {disabled ? (
                    <div style={{ padding: '10px 0', fontSize: '1rem' }}>
                      {formState.startDate
                        ? formState.periodType === 'week'
                          ? new Date(formState.startDate).toLocaleDateString(
                              'en-US',
                              {
                                weekday: 'short',
                                month: 'short',
                                day: 'numeric',
                                year: 'numeric',
                              },
                            )
                          : DateUtils.formatDate(
                              new Date(formState.startDate),
                              dateFormat,
                            )
                        : 'None'}
                    </div>
                  ) : (
                    <>
                      <DatePicker
                        value={formState.startDate}
                        onChange={(value) => {
                          handleStartDateChange(value);
                        }}
                        onFocus={() =>
                          setTouched((prev) => ({ ...prev, startDate: true }))
                        }
                        placeholder="Select start date"
                        clearable={false}
                        locale={
                          formState.periodType === 'week' ? 'en-US' : undefined
                        }
                        formatOptions={
                          formState.periodType === 'week'
                            ? {
                                date: {
                                  weekday: 'short',
                                  month: 'short',
                                  day: 'numeric',
                                  year: 'numeric',
                                },
                              }
                            : undefined
                        }
                        wide={formState.periodType === 'week'}
                      />

                      <FormError
                        message={errors.startDate || ''}
                        show={touched.startDate && !!errors.startDate}
                      />
                    </>
                  )}
                </div>
              </div>
            </IonItem>
          )}

          {/* End date - only show if start date has a value */}
          {formState.startDate && (
            <IonItem lines="none" button={false} detail={false}>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                  width: '100%',
                }}
              >
                <IonLabel
                  style={{
                    minWidth: 'calc(120px * var(--user-font-scale-factor, 1))',
                  }}
                >
                  End date
                </IonLabel>
                <div
                  style={{
                    display: 'flex',
                    gap: '10px',
                    flexDirection: 'column',
                    justifyContent: 'left',
                    alignItems: 'flex-start',
                  }}
                >
                  {disabled ? (
                    <div style={{ padding: '10px 0', fontSize: '1rem' }}>
                      {formState.endDate
                        ? `${DateUtils.formatDate(new Date(formState.endDate), dateFormat)}${eventCount > 0 ? ` (${eventCount} ${eventCount === 1 ? 'event' : 'events'})` : ''}`
                        : 'No end date'}
                    </div>
                  ) : (
                    <>
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: '12px',
                        }}
                      >
                        <DatePicker
                          value={formState.endDate}
                          onChange={(value) => {
                            handleEndDateChange(value);
                          }}
                          onFocus={() =>
                            setTouched((prev) => ({ ...prev, endDate: true }))
                          }
                          placeholder="No end date"
                        />

                        {formState.endDate &&
                          eventCount > 0 &&
                          !errors.endDate && (
                            <IonNote
                              color="medium"
                              style={{ fontSize: '0.875rem' }}
                            >
                              ({eventCount}{' '}
                              {eventCount === 1 ? 'event' : 'events'})
                            </IonNote>
                          )}
                      </div>

                      <FormError
                        message={errors.endDate || ''}
                        show={touched.endDate && !!errors.endDate}
                      />
                    </>
                  )}
                </div>
              </div>
            </IonItem>
          )}
        </>
      )}
    </IonList>
  );
};

export default ScheduleForm;
