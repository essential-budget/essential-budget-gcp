import React, { useState, useEffect, useCallback } from 'react';
import {
  IonList,
  IonItem,
  IonLabel,
  IonInput,
  IonSelect,
  IonSelectOption,
  IonDatetimeButton,
  IonModal,
  IonDatetime,
  IonSegment,
  IonSegmentButton,
  IonText,
} from '@ionic/react';
import { Schedule } from '@/types/BudgetsModel';
import { Timestamp } from 'firebase/firestore';
import { NumberUtils } from '@/utils/NumberUtils';
import CurrencyInput from '@/components/CurrencyInput';
import { useApp } from '@/contexts/AppContext';
import RadioSelector from '@/components/RadioSelector';
import FormError from '@/components/FormError';

interface ScheduleFormProps {
  schedule?: Schedule;
  onChange: (schedule: Schedule) => void;
  onValidationChange: (errors: ValidationErrors) => void;
  validateOnMount?: boolean;
  index: number;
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
  endType?: 'forever' | 'until';
  endDate?: string;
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

const MONTH_DAYS = Array.from({ length: 31 }, (_, i) => ({
  value: i + 1,
  label: `${i + 1}${getDayLabel(i + 1)}`,
}));

const WEEK_DAYS = [
  { value: 1, label: 'Sun' },
  { value: 2, label: 'Mon' },
  { value: 3, label: 'Tue' },
  { value: 4, label: 'Wed' },
  { value: 5, label: 'Thu' },
  { value: 6, label: 'Fri' },
  { value: 7, label: 'Sat' },
];

function getDayLabel(day: number): string {
  if (day >= 11 && day <= 13) return 'th';
  switch (day % 10) {
    case 1:
      return 'st';
    case 2:
      return 'nd';
    case 3:
      return 'rd';
    default:
      return 'th';
  }
}

const ScheduleForm: React.FC<ScheduleFormProps> = ({
  schedule,
  onChange,
  onValidationChange,
  validateOnMount = false,
  index,
}) => {
  const { currency } = useApp();
  const [hasBeenValidated, setHasBeenValidated] = useState(false);

  const [formState, setFormState] = useState<FormState>(() => {
    const today = new Date().toISOString();
    const nextYear = new Date();
    nextYear.setFullYear(nextYear.getFullYear() + 1);

    if (!schedule) {
      return {
        amount: '0',
        frequencyType: 'every',
        everyCount: 1,
        periodType: 'month',
        selectedDates: [],
        selectedDays: [],
        endType: 'forever',
        startDate: today,
        onDate: today,
      };
    }

    return {
      amount: NumberUtils.formatCurrency(schedule.amt, currency),
      frequencyType: schedule.rep ? 'every' : 'once',
      everyCount: schedule.evy || 1,
      periodType: schedule.weekly ? 'week' : 'month',
      selectedDates: schedule.dts || [],
      selectedDays: schedule.dys || [],
      onDate: schedule.on?.toDate().toISOString() || today,
      startDate: schedule.beg?.toDate().toISOString() || today,
      endType: schedule.hasEnd ? 'until' : 'forever',
      endDate: schedule.end?.toDate().toISOString() || nextYear.toISOString(),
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
      } else {
        // For recurring
        if (!state.startDate) {
          errors.startDate = 'Start date is required';
        }

        if (state.periodType === 'month') {
          if (!state.selectedDates || state.selectedDates.length === 0) {
            errors.selectedDates = 'At least one date must be selected';
          }
        } else if (state.periodType === 'week') {
          if (!state.selectedDays || state.selectedDays.length === 0) {
            errors.selectedDays = 'At least one day must be selected';
          }
        }

        if (state.endType === 'until' && !state.endDate) {
          errors.endDate = 'End date is required';
        }
      }

      return errors;
    },
    [currencyInputError],
  );

  // Update parent with current schedule data
  useEffect(() => {
    const newSchedule: Schedule = {
      amt: NumberUtils.currencyToMinorUnits(formState.amount, currency),
      rep: formState.frequencyType === 'every',
    };

    if (formState.frequencyType === 'once') {
      if (formState.onDate) {
        newSchedule.on = Timestamp.fromDate(new Date(formState.onDate));
      }
    } else {
      newSchedule.weekly = formState.periodType === 'week';
      newSchedule.evy = formState.everyCount;

      if (formState.startDate) {
        newSchedule.beg = Timestamp.fromDate(new Date(formState.startDate));
      }

      if (formState.endType === 'until' && formState.endDate) {
        newSchedule.hasEnd = true;
        newSchedule.end = Timestamp.fromDate(new Date(formState.endDate));
      }

      if (formState.periodType === 'month') {
        newSchedule.dts = formState.selectedDates;
      } else if (formState.periodType === 'week') {
        newSchedule.dys = formState.selectedDays;
      }
    }

    onChange(newSchedule);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [formState, currency]);

  // Update validation errors
  useEffect(() => {
    const errors = validateForm(formState);
    onValidationChange(errors);
  }, [formState, validateForm, onValidationChange]);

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

  // Period type options
  const periodTypeOptions: Array<{ label: string; value: 'month' | 'week' }> = [
    { label: 'Monthly', value: 'month' },
    { label: 'Weekly', value: 'week' },
  ];

  // End type options
  const endTypeOptions: Array<{ label: string; value: 'forever' | 'until' }> = [
    { label: 'Forever', value: 'forever' },
    { label: 'Until', value: 'until' },
  ];

  // Handle period type change
  const handlePeriodTypeChange = (value: string) => {
    if (value === 'month' || value === 'week') {
      setFormState((prev) => ({
        ...prev,
        periodType: value,
      }));
    }
  };

  // Handle end type change
  const handleEndTypeChange = (value: string) => {
    if (value === 'forever' || value === 'until') {
      setFormState((prev) => ({
        ...prev,
        endType: value,
      }));
    }
  };

  return (
    <IonList className="eb-form">
      {/* Amount Field - Using CurrencyInput */}
      <IonItem>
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
          touched={touched.amount}
          label="Pay"
          labelSide="left"
        />
      </IonItem>

      {/* Frequency Type */}
      <IonSegment
        value={formState.frequencyType}
        onIonChange={(e) =>
          setFormState((prev) => ({
            ...prev,
            frequencyType: e.detail.value as 'once' | 'every',
          }))
        }
        aria-label="Frequency"
      >
        <IonSegmentButton value="once">
          <IonLabel>One-Time</IonLabel>
        </IonSegmentButton>
        <IonSegmentButton value="every">
          <IonLabel>Recurring</IonLabel>
        </IonSegmentButton>
      </IonSegment>

      {/* One-time date picker */}
      {formState.frequencyType === 'once' && (
        <IonItem lines="none">
          <IonLabel>
            On Date <IonText color="danger">*</IonText>
          </IonLabel>
          <IonDatetimeButton
            datetime={`onDate-${index}`}
            onFocus={() => setTouched((prev) => ({ ...prev, onDate: true }))}
          />
          <IonModal keepContentsMounted={true}>
            <IonDatetime
              id={`onDate-${index}`}
              presentation="date"
              value={formState.onDate}
              onIonChange={(e) =>
                setFormState((prev) => ({
                  ...prev,
                  onDate: e.detail.value?.toString(),
                }))
              }
            />
          </IonModal>
          <FormError
            message={errors.onDate || ''}
            show={touched.onDate && !!errors.onDate}
          />
        </IonItem>
      )}

      {/* Recurring schedule fields */}
      {formState.frequencyType === 'every' && (
        <>
          <IonItem>
            <IonLabel position="stacked">Period Type</IonLabel>
            <div className="ion-padding-top ion-padding-bottom">
              <RadioSelector
                options={periodTypeOptions}
                selectedValue={formState.periodType || 'month'}
                onSelectionChange={handlePeriodTypeChange}
                direction="horizontal"
              />
            </div>
          </IonItem>

          {/* Interval input */}
          <IonItem>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '16px',
                width: '100%',
              }}
            >
              <IonLabel>Every</IonLabel>
              <IonInput
                type="number"
                min={1}
                max={999}
                value={formState.everyCount}
                onIonInput={(e) =>
                  setFormState((prev) => ({
                    ...prev,
                    everyCount: parseInt(e.detail.value!) || 1,
                  }))
                }
                style={{ maxWidth: '50px' }}
              />
              <span>
                {formState.periodType === 'month'
                  ? formState.everyCount === 1
                    ? 'month'
                    : 'months'
                  : formState.everyCount === 1
                    ? 'week'
                    : 'weeks'}
              </span>
            </div>
          </IonItem>

          {/* Monthly dates selection */}
          {formState.periodType === 'month' && (
            <IonItem>
              <div className="form-field-row">
                <div>
                  <IonLabel>
                    On the dates <IonText color="danger">*</IonText>
                  </IonLabel>
                  <IonSelect
                    interface="popover"
                    aria-label="Dates of the month selection"
                    placeholder="Select the dates"
                    multiple={true}
                    value={formState.selectedDates}
                    onIonChange={(event) => {
                      const selectedDates = event.detail.value ?? [];
                      setFormState((prev) => ({
                        ...prev,
                        selectedDates,
                      }));
                      setTouched((prev) => ({ ...prev, selectedDates: true }));
                    }}
                  >
                    {MONTH_DAYS.map((date) => (
                      <IonSelectOption key={date.value} value={date.value}>
                        {date.label}
                      </IonSelectOption>
                    ))}
                  </IonSelect>
                </div>
                <FormError
                  message={errors.selectedDates || ''}
                  show={
                    (touched.selectedDates || hasBeenValidated) &&
                    !!errors.selectedDates
                  }
                />
              </div>
            </IonItem>
          )}

          {/* Weekly days selection */}
          {formState.periodType === 'week' && (
            <IonItem>
              <div className="form-field-row">
                <div>
                  <IonLabel>
                    On weekdays <IonText color="danger">*</IonText>
                  </IonLabel>
                  <IonSelect
                    interface="popover"
                    aria-label="Days of the week selection"
                    placeholder="Select the days"
                    multiple={true}
                    value={formState.selectedDays}
                    onIonChange={(event) => {
                      const selectedDays = event.detail.value ?? [];
                      setFormState((prev) => ({
                        ...prev,
                        selectedDays,
                      }));
                      setTouched((prev) => ({ ...prev, selectedDays: true }));
                    }}
                  >
                    {WEEK_DAYS.map((day) => (
                      <IonSelectOption key={day.value} value={day.value}>
                        {day.label}
                      </IonSelectOption>
                    ))}
                  </IonSelect>
                </div>

                <FormError
                  message={errors.selectedDays || ''}
                  show={
                    (touched.selectedDays || hasBeenValidated) &&
                    !!errors.selectedDays
                  }
                />
              </div>
            </IonItem>
          )}

          {/* Start date */}
          <IonItem>
            <IonLabel>
              From start date <IonText color="danger">*</IonText>
            </IonLabel>
            <IonDatetimeButton
              datetime={`startDate-${index}`}
              onFocus={() =>
                setTouched((prev) => ({ ...prev, startDate: true }))
              }
            />
            <IonModal keepContentsMounted={true}>
              <IonDatetime
                id={`startDate-${index}`}
                presentation="date"
                value={formState.startDate}
                onIonChange={(e) =>
                  setFormState((prev) => ({
                    ...prev,
                    startDate: e.detail.value?.toString(),
                  }))
                }
              />
            </IonModal>
            <FormError
              message={errors.startDate || ''}
              show={touched.startDate && !!errors.startDate}
            />
          </IonItem>

          {/* End type selection */}
          <IonItem lines={formState.endType === 'forever' ? 'none' : 'full'}>
            <IonLabel position="stacked">Duration</IonLabel>
            <div className="ion-padding-top ion-padding-bottom">
              <RadioSelector
                options={endTypeOptions}
                selectedValue={formState.endType || 'forever'}
                onSelectionChange={handleEndTypeChange}
                direction="horizontal"
              />
            </div>
          </IonItem>

          {/* End date */}
          {formState.endType === 'until' && (
            <IonItem lines="none">
              <IonLabel>
                End date <IonText color="danger">*</IonText>
              </IonLabel>
              <IonDatetimeButton
                datetime={`endDate-${index}`}
                onFocus={() =>
                  setTouched((prev) => ({ ...prev, endDate: true }))
                }
              />
              <IonModal keepContentsMounted={true}>
                <IonDatetime
                  id={`endDate-${index}`}
                  presentation="date"
                  value={formState.endDate}
                  onIonChange={(e) =>
                    setFormState((prev) => ({
                      ...prev,
                      endDate: e.detail.value?.toString(),
                    }))
                  }
                />
              </IonModal>
              <FormError
                message={errors.endDate || ''}
                show={touched.endDate && !!errors.endDate}
              />
            </IonItem>
          )}
        </>
      )}
    </IonList>
  );
};

export default ScheduleForm;
